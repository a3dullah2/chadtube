import { createHash } from "crypto";
import { readFile, stat } from "fs/promises";
import { gzipSync } from "zlib";
import path from "path";
import { EXTRA_CHANNELS } from "./extra-channels";

/**
 * Server-side loader for the video library.
 *
 * The raw videos.json is the output of successive yt-dlp harvest scripts and
 * carries three problems we fix here once per (re)load, instead of shipping
 * them to every client:
 *
 *  1. Nested per-channel `videos` arrays that duplicate 9,432 of the flat
 *     list's records — the client builds its own channel→videos mapping and
 *     never reads them. Stripped.
 *  2. 38 duplicate video ids (same video harvested twice). Deduped, first
 *     occurrence wins — matching the client's feed-level dedupe.
 *  3. The pre-gzipped file on disk went stale whenever videos.json changed
 *     without re-running the compress script (ETag/gzip mismatch hazard).
 *     We gzip the cleaned body in memory now, so it can never drift.
 *  4. Shorts — YouTube's vertical ≤60s clips and anything tagged #shorts.
 *     The feed is long-form only, so they are dropped once here (and in
 *     live.ts for fresh RSS rows) instead of at every render.
 *
 * On top of the cleaned full library, the same parse also serves a
 * "curated core" shard: S & A tier videos only (~2k of ~31k) with the full
 * channel list and a `shard: "core"` marker. The landing page bootstraps
 * with the shard and swaps in the full library lazily (see tube-app.tsx),
 * so a fresh visit downloads a fraction of the bytes.
 *
 * All payload variants share this module's cache, so the 4.9 MB file is
 * parsed at most once per server instance.
 */

const RAW_PATH = path.join(process.cwd(), "src/data/videos.json");

/**
 * Shorts filter: anything tagged #shorts, or at most 60 seconds long when
 * the duration is known (YouTube's classic Shorts threshold). Unknown or
 * zero durations can't call a row a short — only the hashtag can.
 */
function isShort(t: unknown, d: unknown): boolean {
  if (typeof t === "string" && /#shorts/i.test(t)) return true;
  return typeof d === "number" && d > 0 && d <= 60;
}

interface VideoMeta {
  title: string;
  channel: string;
  /** Approximate upload timestamp (unix seconds), when known. */
  ts?: number;
  /** Duration in seconds, when known. */
  d?: number;
}

interface CleanData {
  channels: Record<string, unknown>[];
  videos: Record<string, unknown>[];
  meta: Map<string, VideoMeta>;
}

interface ApiPayload {
  /** JSON body of the cleaned library, UTF-8. */
  body: Buffer;
  /** gzip(body) — computed once so it can never disagree with `body`. */
  gz: Buffer;
  /** Strong ETag over the body. */
  etag: string;
}

/** Payload variants: the whole library, or the S & A "core" shard. */
type Shard = "full" | "core";

interface CacheEntry {
  mtimeMs: number;
  data: CleanData;
  /** Newest upload timestamp in the library (unix seconds) — the live
      feed's reference point for "anything newer is not in the snapshot". */
  maxTs: number;
  payloads: Partial<Record<Shard, ApiPayload>>;
}

let cache: CacheEntry | null = null;

async function entry(): Promise<CacheEntry> {
  const m = await stat(RAW_PATH);
  if (cache && m.mtimeMs === cache.mtimeMs) return cache;

  const raw = JSON.parse((await readFile(RAW_PATH)).toString("utf8")) as {
    channels?: Record<string, unknown>[];
    videos?: Record<string, unknown>[];
  };

  // Videos: dedupe by id, drop records without one, drop Shorts.
  const seen = new Set<string>();
  const videos = (raw.videos ?? []).filter((v) => {
    const id = v?.id;
    if (typeof id !== "string" || id.length === 0 || seen.has(id)) return false;
    seen.add(id);
    return !isShort(v.t, v.d);
  });

  // Channel names for OG tags: playlist videos carry their real uploader.
  const channels = raw.channels ?? [];
  const meta = new Map<string, VideoMeta>();
  for (const v of videos) {
    const chan = channels[v.c as number] as { n?: string } | undefined;
    const channel =
      (typeof v.up === "string" && v.up) || (typeof chan?.n === "string" && chan.n) || "ChadTube";
    meta.set(v.id as string, {
      title: String(v.t ?? "Untitled"),
      channel,
      ts: typeof v.ts === "number" && v.ts > 0 ? v.ts : undefined,
      d: typeof v.d === "number" && v.d > 0 ? v.d : undefined,
    });
  }

  // Channels: strip the nested videos arrays (never consumed client-side),
  // then append the curated S-tier additions (see extra-channels.ts).
  // Appending — never splicing — keeps every harvested video's channel
  // index valid; the additions carry no snapshot rows and surface through
  // the live RSS overlay, which picks them up via getChannelRefs below.
  const data: CleanData = {
    channels: [
      ...channels.map((c) => {
        const { videos: _stripped, ...rest } = c;
        return rest;
      }),
      ...EXTRA_CHANNELS,
    ],
    videos,
    meta,
  };

  let maxTs = 0;
  for (const v of videos) {
    const ts = v.ts;
    if (typeof ts === "number" && ts > maxTs) maxTs = ts;
  }

  cache = { mtimeMs: m.mtimeMs, data, maxTs, payloads: {} };
  return cache;
}

/** Minimal channel facts the live feed needs to address YouTube's RSS. */
export interface ChannelRef {
  /** Exact index in `data.channels` so live rows never drift if a channel lacks a cid. */
  idx: number;
  n: string;
  tier: string;
  /** YouTube channel id (UC…) or playlist id (PL…, the ★ pseudo-channel). */
  cid: string;
  pk?: number;
  /** True when the snapshot carries no videos for this channel — the
      curated S-tier additions (see extra-channels.ts). The live sweep
      lifts the recency cutoff for them: with zero harvested rows they
      would otherwise stay invisible until their next upload. */
  bare?: boolean;
}

/** All library channels with their ids — the live sweep's work list. */
export async function getChannelRefs(): Promise<ChannelRef[]> {
  const e = await entry();
  // Snapshot row count per channel index: the basis of the `bare` flag.
  const counts = new Array<number>(e.data.channels.length).fill(0);
  for (const v of e.data.videos) {
    const c = v.c as number;
    if (typeof c === "number" && c >= 0 && c < counts.length) counts[c]++;
  }
  const out: ChannelRef[] = [];
  let i = 0;
  for (const c of e.data.channels) {
    const cid = typeof c.cid === "string" ? c.cid : "";
    if (cid) {
      out.push({
        idx: i,
        n: typeof c.n === "string" ? c.n : "",
        tier: typeof c.tier === "string" ? c.tier : "R",
        cid,
        pk: c.pk === 1 ? 1 : undefined,
        bare: counts[i] === 0 || undefined,
      });
    }
    i++;
  }
  return out;
}

/** Newest upload timestamp across the library (unix seconds). */
export async function getLibraryMaxTs(): Promise<number> {
  return (await entry()).maxTs;
}

/** A video belongs to the curated core when its channel is tier S or A. */
function isCoreVideo(v: Record<string, unknown>, channels: Record<string, unknown>[]): boolean {
  const c = channels[v.c as number] as { tier?: string } | undefined;
  return c?.tier === "S" || c?.tier === "A";
}

function buildPayload(data: CleanData, shard: Shard): ApiPayload {
  const videos =
    shard === "core"
      ? data.videos.filter((v) => isCoreVideo(v, data.channels))
      : data.videos;
  // `shard` marks the sharded body so the client knows the full library
  // still has to be fetched for non-curated views.
  const bodyObj =
    shard === "core"
      ? { channels: data.channels, videos, shard }
      : { channels: data.channels, videos };

  const body = Buffer.from(JSON.stringify(bodyObj), "utf8");
  const gz = gzipSync(body, { level: 6 });
  const etag = `"${createHash("md5").update(body).digest("hex")}"`;
  return { body, gz, etag };
}

/** Full library payload (cleaned + gzipped + ETagged, cached per mtime). */
export async function getApiPayload(): Promise<ApiPayload> {
  const e = await entry();
  if (!e.payloads.full) e.payloads.full = buildPayload(e.data, "full");
  return e.payloads.full;
}

/** Curated-core shard: S & A videos only, full channel list (same cache). */
export async function getCorePayload(): Promise<ApiPayload> {
  const e = await entry();
  if (!e.payloads.core) e.payloads.core = buildPayload(e.data, "core");
  return e.payloads.core;
}

/** OG/JSON-LD lookup for a single video (same cache, no extra parsing). */
export async function getVideoMeta(id: string): Promise<VideoMeta | null> {
  return (await entry()).data.meta.get(id) ?? null;
}
