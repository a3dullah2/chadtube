import type { BookmarkEntry, Chan, HistEntry, ProgressEntry, Tier, Vid } from "./types";
import { interleaveChannels } from "./utils";

/**
 * The feed engine.
 *
 * bestScore() is the transparent quality term every ordering builds on:
 *
 *   score = (0.45 · tier + 0.35 · engagement + 0.20 · recency)
 *           × channel affinity × watched demotion
 *
 * Every term is explainable:
 *
 *  - tier: the hand-curated channel grade (S masterpieces score 1.0, R
 *    leftovers 0.2).
 *  - engagement: view count relative to the channel's own median. A 200K-view
 *    video is a hit on a niche channel and a flop on a firehose one, so the
 *    baseline is per-channel rather than global. Log-scaled: 8× the channel
 *    median ≈ 0.8, one-eighth ≈ 0.2, channel-typical ≈ 0.5.
 *  - recency: a gentle curve with a high floor. The catalog spans
 *    2006 → now and its ten-year-old gems must not be buried (10 years old
 *    ≈ 0.5, 20 ≈ 0.43, brand new = 1).
 *  - channel affinity (the one personal term): channels this browser has
 *    watched, finished or bookmarked float up — capped at ×1.35 so a binge
 *    can never flatten the curation. Built purely from localStorage history,
 *    progress and saves; nothing leaves the browser.
 *  - watched demotion: videos you already engaged with sink (×0.35) instead
 *    of disappearing.
 *
 * shuffleFeed() turns that score into the actual feed — see its doc below.
 * similarTo() powers the watch page's "More like this" rail.
 */

/** Hand-tier weight. ★ is the raw playlist pseudo-channel, same as R. */
export const TIER_SCORE: Record<Tier, number> = {
  S: 1.0,
  A: 0.8,
  B: 0.65,
  C: 0.5,
  D: 0.35,
  R: 0.2,
  "★": 0.2,
};

/** Videos this browser already engaged with sink but stay visible. */
export const WATCHED_DEMOTE = 0.35;

/** Affinity cap: watching 10+ videos of a channel lifts it by at most 35%. */
const AFFINITY_MAX = 0.35;
/** Each watch-ish event is worth this much raw affinity (saves count double). */
const AFFINITY_PER_EVENT = 0.08;

/** Personal signals distilled from localStorage. All maps are small: history
    is capped at 300, progress at 3000, saves at 1000 (see store.ts). */
export interface PersonalSignals {
  /** Channel key (up || String(c)) → multiplier ≥ 1. */
  affinity: Map<string, number>;
  /** Video ids with recorded progress or a history entry. */
  watched: Set<string>;
}

/** The channel key a video ranks under: playlist rows group by real uploader. */
export function channelKeyOf(v: Pick<Vid, "up" | "c">): string {
  return v.up || String(v.c);
}

/**
 * Median view count per channel index — the engagement baseline. One O(n)
 * pass over the library, re-run only when the data (or shard swap) changes.
 */
export function channelMedianViews(videos: Vid[]): Map<number, number> {
  const buckets = new Map<number, number[]>();
  for (const v of videos) {
    if (!v.v || v.v <= 0) continue;
    const b = buckets.get(v.c);
    if (b) b.push(v.v);
    else buckets.set(v.c, [v.v]);
  }
  const out = new Map<number, number>();
  for (const [c, arr] of buckets) {
    arr.sort((a, b) => a - b);
    const mid = arr.length >> 1;
    out.set(c, arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2);
  }
  return out;
}

/**
 * Upload-age term with a high floor, in 0..1. Unknown age (1.3% of rows)
 * scores mildly below average instead of vanishing.
 */
export function recencyScore(ts: number | undefined, now: number): number {
  if (!ts || ts <= 0) return 0.45;
  const years = Math.max(0, (now - ts) / 31_557_600);
  return 0.35 + 0.65 / (1 + years / 3);
}

/**
 * Engagement term in 0..1 against the channel's own median views.
 * 0.2 (flop) … 0.5 (channel-typical) … 1.0 (8×+ median). No view data at
 * all lands slightly below average so it can't game the top of the feed.
 */
export function engagementScore(views: number | undefined, median: number | undefined): number {
  if (!views || views <= 0) return 0.35;
  const med = median && median > 0 ? median : 1000;
  const rel = Math.log2(views + 1) - Math.log2(med + 1);
  const clamped = Math.min(3, Math.max(-2, rel));
  return (clamped + 2) / 5;
}

/**
 * Distill hist + progress + saves into the two personal terms. `keyById`
 * maps video id → channel key (built once per data load upstream). Pure:
 * same inputs, same maps — the feed stays reproducible.
 */
export function buildPersonal(
  hist: HistEntry[],
  progress: Record<string, ProgressEntry>,
  saved: BookmarkEntry[],
  keyById: Map<string, string>
): PersonalSignals {
  const watched = new Set<string>();
  for (const [id, e] of Object.entries(progress)) if (e && e.pos > 0) watched.add(id);
  for (const h of hist) watched.add(h.id);

  // Per-channel event counts + mean completion of recorded progress.
  const events = new Map<string, number>();
  const completion = new Map<string, number[]>(); // key → [acc, n]
  const bump = (id: string, weight: number) => {
    const key = keyById.get(id);
    if (!key) return;
    events.set(key, (events.get(key) ?? 0) + weight);
  };
  for (const h of hist) bump(h.id, 1);
  for (const b of saved) bump(b.id, 2);
  for (const [id, e] of Object.entries(progress)) {
    const key = keyById.get(id);
    if (!key || !e) continue;
    bump(id, 1);
    if (e.dur > 0) {
      const acc = completion.get(key) ?? [0, 0];
      acc[0] += Math.min(1, Math.max(0, e.pos / e.dur));
      acc[1] += 1;
      completion.set(key, acc);
    }
  }

  const affinity = new Map<string, number>();
  for (const [key, n] of events) {
    const comp = completion.get(key);
    const meanComp = comp && comp[1] > 0 ? comp[0] / comp[1] : 0.5;
    const lift = Math.min(AFFINITY_MAX, n * AFFINITY_PER_EVENT) * (0.5 + 0.5 * meanComp);
    affinity.set(key, 1 + lift);
  }
  return { affinity, watched };
}

/**
 * The blended Best score for one video. Deterministic; `now` is passed in
 * so callers can share one timestamp across the whole pass.
 */
export function bestScore(
  v: Vid,
  channels: Chan[],
  medians: Map<number, number>,
  personal: PersonalSignals,
  now: number
): number {
  const tier = TIER_SCORE[(channels[v.c]?.tier as Tier | undefined) ?? "R"] ?? 0.2;
  const eng = engagementScore(v.v, medians.get(v.c));
  const rec = recencyScore(v.ts, now);
  const base = 0.45 * tier + 0.35 * eng + 0.2 * rec;
  const boost = personal.affinity.get(channelKeyOf(v)) ?? 1;
  const demote = personal.watched.has(v.id) ? WATCHED_DEMOTE : 1;
  return base * boost * demote;
}

/** Draw weight per tier in the feed shuffle. R (channels discovered from
    the niche playlist) and ★ (the playlist itself) are the point of this
    site — they draw far harder than the polished S/A tiers, which still
    land steadily but no longer own the top of the feed. */
export const FEED_TIER_WEIGHT: Record<Tier, number> = {
  S: 1.3,
  A: 1.15,
  B: 0.8,
  C: 0.6,
  D: 0.45,
  R: 3.2,
  "★": 3.2,
};

/** Niche-echo boost: every 4 title words shared with the R/★ vocabulary
    add this much relative draw weight, capped at +×1.8 (→ ×2.8 total) so
    one buzzword can't carry a video to the top on its own. */
const NICHE_ECHO_PER_HIT = 0.45;
const NICHE_ECHO_CAP = 1.8;

/** mulberry32 — tiny seeded PRNG, so a seed fully determines the deal. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fresh feed seed — one per page load (so a refresh deals a new feed)
    and one per dice press. Deliberately not stored in the URL: the shuffle
    is a deal, not a setting. */
export function newFeedSeed(): number {
  return (Math.random() * 0x100000000) >>> 0;
}

/** Tokens the similar-content matcher compares: lowercase words ≥3 chars,
    minus a small stopword list. Titles are the only text signal the
    dataset carries — no descriptions, no embeddings, nothing to fake.
    Cached per Vid object — titles never change mid-session and the feed
    re-runs on every keystroke. */
const tokCache = new WeakMap<Vid, string[]>();
function tokensOf(v: Vid): string[] {
  let t = tokCache.get(v);
  if (!t) {
    t = titleTokens(v.t);
    tokCache.set(v, t);
  }
  return t;
}

/**
 * The niche vocabulary: title tokens across every R-tier video and ★
 * playlist row. This is what "videos like the R ones" means downstream —
 * a video echoing these words draws harder in the feed shuffle.
 */
export function rCorpusTokens(videos: Vid[], channels: Chan[]): Set<string> {
  const corpus = new Set<string>();
  for (const v of videos) {
    const tier = (channels[v.c]?.tier as Tier | undefined) ?? "R";
    if (tier === "R" || tier === "★") for (const t of tokensOf(v)) corpus.add(t);
  }
  return corpus;
}

/**
 * The feed: a seeded weighted shuffle, not a static ranking.
 *
 * Draw weight = bestScore × FEED_TIER_WEIGHT × niche-echo boost. Videos are
 * ordered by ln(U)/weight — the Efraimidis–Spirakis trick, weighted-random
 * sampling without replacement: heavier videos surface sooner, and the
 * whole order re-deals with the seed. The seed is fresh on every page load,
 * so a refresh deals a different feed; the dice button deals again. After
 * the draw, the channel round-robin (interleaveChannels) still keeps
 * firehose channels from clustering, and bestScore's watched demotion
 * keeps the deal leaning unwatched.
 */
export function shuffleFeed(
  videos: Vid[],
  channels: Chan[],
  medians: Map<number, number>,
  personal: PersonalSignals,
  now: number,
  seed: number,
  niche: Set<string>
): Vid[] {
  const rng = mulberry32(seed);
  const weighted: { v: Vid; key: number }[] = [];
  for (const v of videos) {
    const quality = Math.max(bestScore(v, channels, medians, personal, now), 0.08);
    const tier = (channels[v.c]?.tier as Tier | undefined) ?? "R";
    const tw = FEED_TIER_WEIGHT[tier] ?? 1;
    let hits = 0;
    if (niche.size) for (const t of tokensOf(v)) if (niche.has(t)) hits++;
    const echo = Math.min(NICHE_ECHO_CAP, hits * NICHE_ECHO_PER_HIT);
    const w = quality * tw * (1 + echo);
    weighted.push({ v, key: Math.log(Math.max(rng(), 1e-12)) / w });
  }
  weighted.sort((a, b) => b.key - a.key);
  const keyById = new Map<string, number>(
    weighted.map((x): [string, number] => [x.v.id, x.key])
  );
  return interleaveChannels(
    weighted.map((x) => x.v),
    (a, b) => (keyById.get(b.id) ?? 0) - (keyById.get(a.id) ?? 0)
  );
}

/** Original token extractor — kept as the one place that regexes a title;
    everything else goes through the per-video cache above. */
const STOP_TOKENS = new Set([
  "the", "and", "for", "with", "this", "that", "from", "your", "you",
  "are", "was", "have", "has", "not", "but", "all", "can", "will", "who",
  "its", "how", "why", "what", "when", "new", "part", "full", "official",
  "video", "videos", "shorts", "episode",
]);

export function titleTokens(s: string): string[] {
  const words = s.toLowerCase().match(/[a-z0-9][a-z0-9'+’-]{2,}/g) ?? [];
  return words.filter((w) => !STOP_TOKENS.has(w));
}

/**
 * "More like this" — similar content from OTHER channels for one video.
 *
 * Two transparent signals, ranked, no embeddings:
 *
 *  1. Title overlap (dominant): how many of the current video's tokens —
 *     from its title plus its channel/uploader name — appear in the
 *     candidate's title, as a fraction. One more matching token always
 *     outranks any quality difference, so topical similarity leads.
 *  2. Feed quality (tie-break): the same Best score as the feed, so among
 *     equally-similar candidates the tier, engagement and recency math
 *     decides.
 *
 * Same-channel rows are excluded — the Up-next queue already covers the
 * video's own channel — and zero-overlap candidates backfill the tail in
 * Best order so the rail is never empty on odd titles. Deterministic:
 * same data + signals = same rail.
 */
export function similarTo(
  current: Vid,
  videos: Vid[],
  channels: Chan[],
  medians: Map<number, number>,
  personal: PersonalSignals,
  now: number,
  limit = 12
): Vid[] {
  const ownKey = channelKeyOf(current);
  const cur = new Set(
    titleTokens(`${current.t} ${current.up || channels[current.c]?.n || ""}`)
  );
  if (!cur.size) return [];
  const matched: { v: Vid; s: number }[] = [];
  const rest: { v: Vid; s: number }[] = [];
  for (const v of videos) {
    if (v.id === current.id || channelKeyOf(v) === ownKey) continue;
    const quality = bestScore(v, channels, medians, personal, now);
    const toks = tokensOf(v);
    let hits = 0;
    for (const t of toks) if (cur.has(t)) hits++;
    if (hits === 0) rest.push({ v, s: quality });
    else matched.push({ v, s: (hits / cur.size) * 10 + quality });
  }
  const byScore = (a: { s: number }, b: { s: number }) => b.s - a.s;
  matched.sort(byScore);
  rest.sort(byScore);
  return [...matched, ...rest].slice(0, limit).map((x) => x.v);
}
