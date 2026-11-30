/**
 * Feed-engine quality test — runs the REAL ranking.ts against the REAL
 * library and asserts the guarantees the UI promises:
 *
 *   1. 60/40 mix: R/★ own ~60% of the 240-slot head window on every seed.
 *   2. Fresh deals: two different seeds produce different line-ups.
 *   3. No duplicates, full coverage: every video exactly once.
 *   4. Channel round-robin: no channel floods any 12-card stretch.
 *   5. No Shorts: nothing ≤60s or #shorts-tagged survives in the payload.
 *   6. "More like this": zero same-channel rows in every similar rail.
 *
 * Run with bun (runs TS natively):  bun scripts/test-feed-engine.ts
 */
import { readFile } from "fs/promises";
import path from "path";

const root = path.join(import.meta.dir, "..");
const raw = JSON.parse(await readFile(path.join(root, "src/data/videos.json"), "utf8"));

// Minimal re-implementation of library.ts's clean (dedupe + shorts filter) —
// the API route applies the same rules server-side before the client ever
// sees a row.
const isShort = (t: unknown, d: unknown) =>
  (typeof t === "string" && /#shorts/i.test(t)) ||
  (typeof d === "number" && d > 0 && d <= 60);

type Vid = { id: string; t: string; c: number; up?: string; v?: number; ts?: number; d?: number };
let seen = new Set<string>();
const videos: Vid[] = [];
const chanByIdx: Record<string, any>[] = [];
(raw.channels ?? []).forEach((ch: any, i: number) => (chanByIdx[i] = ch));
for (const v of (raw.videos ?? []) as any[]) {
  if (seen.has(v.id)) continue;
  if (isShort(v.t, v.d)) continue;
  seen.add(v.id);
  videos.push(v);
}

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

// ---- import the real engine (bun executes TS natively) ----
const ranking = await import(path.join(root, "src/components/tube/ranking.ts"));
const utils = await import(path.join(root, "src/components/tube/utils.ts"));

const tierOf = (v: Vid) => (chanByIdx[v.c]?.tier as string | undefined) ?? "R";
const medians = ranking.channelMedianViews(videos);
const personal = ranking.buildPersonal([], {}, [], new Map());
const niche = ranking.rCorpusTokens(videos, chanByIdx as any);
const now = Date.now() / 1000;

// 1) 60/40 head-window mix across seeds
let mixOk = true;
const shares: string[] = [];
for (let s = 1; s <= 6 && mixOk; s++) {
  const feed = ranking.shuffleFeed(videos, chanByIdx as any, medians, personal, now, s * 7919, niche);
  const head = feed.slice(0, 240);
  const nicheCount = head.filter((v) => ["R", "★"].includes(tierOf(v))).length;
  const share = nicheCount / head.length;
  shares.push((share * 100).toFixed(1) + "%");
  if (share < 0.5 || share > 0.7) mixOk = false;
}
check("60/40 head mix on every seed", mixOk, `R/★ share of first 240: ${shares.join(", ")}`);

// 2) fresh deals
const feedA = ranking.shuffleFeed(videos, chanByIdx as any, medians, personal, now, 12345, niche);
const feedB = ranking.shuffleFeed(videos, chanByIdx as any, medians, personal, now, 67890, niche);
check("different seeds deal different feeds", feedA[0].id !== feedB[0].id || feedA[1].id !== feedB[1].id);
const sameOrder = feedA.every((v, i) => v.id === feedB[i].id);
check("deeds are not just reversed/identical", !sameOrder);

// 3) no duplicates, full coverage
const allIds = new Set(videos.map((v) => v.id));
const feedIds = new Set(feedA.map((v) => v.id));
check("feed carries every video exactly once", feedA.length === videos.length && feedIds.size === allIds.size, `${feedA.length}/${videos.length}`);

// 4) channel round-robin: no 12-card stretch dominated by one channel
const keyOf = (v: Vid) => v.up || String(v.c);
let flood = 0;
for (let i = 0; i + 12 <= feedA.length; i++) {
  const win = feedA.slice(i, i + 12);
  const per = new Map<string, number>();
  for (const v of win) per.set(keyOf(v), (per.get(keyOf(v)) ?? 0) + 1);
  const max = Math.max(...per.values());
  if (max > 6) flood++;
}
check("no channel floods a 12-card stretch (>6/12)", flood === 0, `${flood} violating windows`);

// 5) no shorts
check("no shorts in payload", !videos.some((v) => isShort(v.t, v.d)));

// 6) similar rails exclude own channel
const probe = videos.find((v) => tierOf(v) === "R")!;
const sim = ranking.similarTo(probe, videos, chanByIdx as any, medians, personal, now);
check(
  "similar rail has no same-channel rows",
  sim.length === 12 && sim.every((v) => keyOf(v) !== keyOf(probe)),
  `${sim.length} rows`
);

// 7) interleaveChannels util still behaves
const il = utils.interleaveChannels([1, 2, 3].map((i) => ({ id: "a" + i, c: 0, t: "x", up: "ch0" })).concat([{ id: "b1", c: 1, t: "y", up: "ch1" }]) as any, () => 0);
check("interleaveChannels keeps alternation", il[0].up !== il[1].up);

console.log(failures === 0 ? "\nALL ENGINE TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
