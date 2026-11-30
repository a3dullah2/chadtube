import { getChannelRefs, getLibraryMaxTs } from "./library";

/**
 * The live-feed overlay: new uploads served straight from YouTube's public
 * RSS, merged over the yt-dlp snapshot at request time.
 *
 * Every library channel (345 of them — the harvested set plus the curated
 * S-tier additions from extra-channels.ts, plus the ★ niche playlist, which
 * has its own playlist feed) exposes an unauthenticated RSS endpoint with
 * the 15 most recent uploads — id, title, publish time and view count.
 * One sweep fetches them all concurrently and keeps entries published
 * after the dataset's newest upload (minus a safety window; the client
 * dedupes the overlap by id) — except for "bare" channels, the curated
 * additions with zero snapshot rows, whose whole RSS window ships so a
 * channel added by curation is visible on day one. Rows map onto their
 * channel index so they ride the exact same pipeline as harvested rows:
 * tier badge from the channel, weighted shuffle, search, unwatched
 * filtering, Pakistani mode.
 *
 * Duration is the one field RSS doesn't carry, so live rows show no
 * duration badge until the next harvest bakes them into the snapshot
 * with full metadata. Shorts can't be caught by duration here either —
 * rows tagged #shorts are dropped, matching the snapshot-side filter in
 * library.ts; the feed is long-form only.
 *
 * Caching is two-layered: an in-module result cache (15 min TTL, shared by
 * every invocation of the same server instance) under a CDN cache with
 * stale-while-revalidate (see the route), and a daily Vercel cron hits
 * the endpoint so the overlay stays warm even between visitors.
 */

export interface LiveVideo {
  id: string;
  t: string;
  /** View count as served by the feed (0 when the feed omits it). */
  v: number;
  /** Index into the library's channels array. */
  c: number;
  /** Upload timestamp, unix seconds. */
  ts: number;
  /** RSS carries no duration — 0 renders as "no badge" across the app. */
  d: number;
  /** Real uploader name, set only for ★ playlist rows (matches how the
      harvest stores playlist videos; channel rows leave it unset). */
  up?: string;
}

/** RSS base; overridable for tests. */
const RSS_BASE = (
  process.env.CHADTUBE_RSS_BASE || "https://www.youtube.com/feeds/videos.xml"
).replace(/\/+$/, "");

const FETCH_TIMEOUT_MS = 8_000;
const CONCURRENCY = 30;
/** Module-level result cache TTL. The route's CDN layer sits above this. */
const CACHE_TTL_MS = 15 * 60_000;
/** Look this far behind the dataset's newest upload. Anything published
    later becomes a live row; the client drops ids the snapshot already
    has, so the overlap costs a few rows and nothing else. */
const OVERLAP_SECS = 7 * 86400;
/** RSS carries no duration, so a hashtag is the only Shorts tell on live
    rows — same rule as the snapshot-side filter in library.ts. */
const SHORTS_TITLE = /#shorts/i;

interface FeedEntry {
  id: string;
  t: string;
  ts: number;
  v: number;
  up?: string;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** Decode the handful of XML entities YouTube's feed actually uses. */
function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/g, (m, name: string) => ENTITIES[name] ?? m);
}

/** Parse the `<entry>` blocks of a YouTube RSS feed (channel or playlist). */
function parseFeed(xml: string): FeedEntry[] {
  const out: FeedEntry[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const block = m[1];
    const id = /<yt:videoId>([^<]+)<\/yt:videoId>/.exec(block)?.[1];
    const pub = /<published>([^<]+)<\/published>/.exec(block)?.[1];
    const ts = pub ? Math.floor(Date.parse(pub) / 1000) : 0;
    if (!id || !ts) continue;
    const t = decodeEntities(/<title>([\s\S]*?)<\/title>/.exec(block)?.[1] ?? "").trim();
    const v = Number(/<media:statistics\s+views="(\d+)"/.exec(block)?.[1] ?? 0);
    const author = /<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/.exec(block)?.[1];
    out.push({
      id,
      t: t || "Untitled",
      ts,
      v: Number.isFinite(v) ? v : 0,
      up: author ? decodeEntities(author).trim() : undefined,
    });
  }
  return out;
}

/** Fetch one feed; null on any failure (network, timeout, dead channel). */
async function fetchFeedText(cid: string): Promise<string | null> {
  const param = cid.startsWith("PL") ? "playlist_id" : "channel_id";
  const url = `${RSS_BASE}?${param}=${encodeURIComponent(cid)}`;
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { accept: "application/xml, text/xml, */*" },
      cache: "no-store",
    });
    if (!r.ok) return null;
    const text = await r.text();
    return text.includes("<entry>") ? text : null;
  } catch {
    return null;
  }
}

export interface SweepResult {
  videos: LiveVideo[];
  /** Feeds that answered with usable entries. */
  ok: number;
  total: number;
}

/** One full pass over every channel + playlist feed. */
async function sweep(): Promise<SweepResult> {
  const [channels, maxTs] = await Promise.all([getChannelRefs(), getLibraryMaxTs()]);
  const since = Math.max(0, maxTs - OVERLAP_SECS);

  const idxByCid = new Map<string, number>();
  channels.forEach((c, i) => {
    if (!idxByCid.has(c.cid)) idxByCid.set(c.cid, i);
  });

  const seen = new Set<string>();
  const videos: LiveVideo[] = [];
  let ok = 0;
  let cursor = 0;

  // Fixed-size worker pool: `cursor` hands out the next channel index.
  const workers = Array.from(
    { length: Math.min(CONCURRENCY, channels.length) },
    async () => {
      for (;;) {
        const i = cursor++;
        if (i >= channels.length) return;
        const ch = channels[i];
        const xml = await fetchFeedText(ch.cid);
        if (!xml) continue;
        ok++;
        const isPlaylistRow = ch.tier === "★";
        // Bare channels (the curated S additions — no snapshot rows) skip
        // the recency cutoff: their RSS window IS their catalog, and the
        // cutoff would hide them until their next upload. Harvested
        // channels keep the cutoff — their pre-snapshot uploads already
        // live in the snapshot and the client dedupes the overlap by id.
        const cutoff = ch.bare ? 0 : since;
        for (const e of parseFeed(xml)) {
          if (e.ts <= cutoff || seen.has(e.id)) continue;
          if (SHORTS_TITLE.test(e.t)) continue;
          const c = idxByCid.get(ch.cid);
          if (c === undefined) continue;
          seen.add(e.id);
          videos.push({
            id: e.id,
            t: e.t,
            v: e.v,
            c,
            ts: e.ts,
            d: 0,
            // Playlist feed entries carry their real uploader in <author> —
            // keep it, matching how the harvest stores ★ rows.
            ...(isPlaylistRow && e.up ? { up: e.up } : {}),
          });
        }
      }
    }
  );
  await Promise.all(workers);

  videos.sort((a, b) => b.ts - a.ts);
  return { videos, ok, total: channels.length };
}

export interface LiveFeed {
  /** Sweep completion time, unix seconds. */
  generatedAt: number;
  channels: { total: number; ok: number };
  videos: LiveVideo[];
}

interface FeedCache {
  at: number;
  result: SweepResult;
}

let cache: FeedCache | null = null;
let inflight: Promise<SweepResult> | null = null;

/**
 * The route's one entry point. Fresh cache is returned as-is; otherwise a
 * sweep runs (shared across concurrent callers via `inflight`). A sweep
 * that reached fewer than half the feeds is treated as an outage: it is
 * returned but NOT cached, so the next request retries immediately
 * instead of serving a half-empty overlay for the TTL window.
 */
export async function getLiveFeed(): Promise<LiveFeed> {
  const fresh =
    cache && Date.now() - cache.at < CACHE_TTL_MS && cache.result.ok >= cache.result.total / 2;
  if (fresh && cache) {
    return {
      generatedAt: Math.floor(cache.at / 1000),
      channels: { total: cache.result.total, ok: cache.result.ok },
      videos: cache.result.videos,
    };
  }
  if (!inflight) {
    inflight = sweep()
      .then((result) => {
        if (result.ok >= result.total / 2) cache = { at: Date.now(), result };
        return result;
      })
      .finally(() => {
        inflight = null;
      });
  }
  const result = await inflight;
  return {
    generatedAt: Math.floor((cache?.at ?? Date.now()) / 1000),
    channels: { total: result.total, ok: result.ok },
    videos: result.videos,
  };
}
