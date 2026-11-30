# ChadTube

A personal video site built around curation instead of engagement bait: hand-tiered channels, one unified ranked feed fed live from YouTube, zero tracking. Built with Next.js + React 19 + Tailwind 4 + shadcn/ui.

## Features

- **One feed, everything in it** — original channels, R, the ★ niche playlist and S-tier all rank in a single unified list; the old per-tier feeds are gone
- **No Shorts, no sidebar, no sort options** — long-form only (≤60s clips and anything tagged #shorts are dropped server-side), the channel side panel is replaced by header navigation, and the feed has exactly one order
- **Live data** — new uploads are pulled from YouTube's public RSS (`/api/live`) and merged over the harvested snapshot, so the feed stays current between re-harvests. See [Live feed](#live-feed)
- **333 curated channels / 30k+ videos** organized by topic, with a Tristan Hume-style quality grading (S / A / B / C / D / R / ★)
- **Ranked feed** — a transparent ranking, not a black box. See [Feed ranking](#feed-ranking)
- **More like this** — the watch page recommends similar videos from *other* channels: title overlap first, the same feed score as tie-break
- **Bookmarks** — hover any card (or long-press on touch) to save it; manage everything in the Saved view
- **Watch progress** — positions are sampled every 5s, so the home screen shows a red watched-ratio bar on thumbnails and a "Continue watching" strip that resumes 5 seconds back
- **History** — everything you watched, with per-item remove and clear-all
- Single-player YouTube embed with native controls; no URL routing (views are pure client state)

## Feed ranking

The feed's single ranking scores every video as:

```
(0.45 · tier + 0.35 · engagement + 0.20 · recency) × channel affinity × watched demotion
```

- **tier** — the hand-curated channel grade (S = 1.0 … R = 0.2); curation stays the backbone, so the unified feed still leads with S & A while R-tier gems surface through engagement and your own watch habits
- **engagement** — views relative to the channel's own median (log-scaled), so niche-channel hits outrank firehose filler
- **recency** — gentle decay with a high floor; ten-year-old gems are not buried, and brand-new uploads score highest
- **channel affinity** — channels you watch, finish or bookmark float up, capped at ×1.35, computed only from your browser's localStorage
- **watched demotion** — videos you already engaged with sink (×0.35) but stay visible; the Unwatched filter does the hard hiding

After scoring, the feed runs a channel round-robin so firehose channels can't cluster at the top. Deterministic: same data + same signals = same order, no dice. There are no sort options — this ranking is the one feed order.

## Live feed

The yt-dlp dataset is a snapshot; the live layer keeps the feed current without re-harvesting:

- `GET /api/live` sweeps YouTube's unauthenticated RSS feed for every channel (`channel_id=…`) plus the ★ niche playlist (`playlist_id=…`) — 333 feeds, ~1 s at concurrency 30 — and returns only entries published after the snapshot's newest upload (minus a 7-day overlap window), mapped onto their channel index.
- Each row carries id, title, publish time and view count. RSS has no duration, so live rows show no duration badge. Live rows inherit their channel's tier, so they rank, filter and search exactly like harvested rows; rows tagged #shorts are dropped, matching the snapshot-side Shorts filter in `src/lib/library.ts`.
- The client fetches the overlay once the full library lands, dedupes by id and merges it into the feed; the meta line shows how many rows came in live ("716 new from YouTube").
- Caching is layered: an in-module 15-minute result cache under a CDN `s-maxage=900` + `stale-while-revalidate`, plus a daily Vercel cron (`vercel.json`, once a day — the Hobby-plan limit) so the overlay is pre-warmed; on-traffic SWR keeps it fresh in between. An outage answers `502` + `no-store` so nothing caches an empty result.
- Live rows are ephemeral by design — they are not persisted anywhere, and a row leaves the overlay once the next yt-dlp harvest includes it in the snapshot (with duration and full metadata).

## Data pipeline

Videos are collected with `yt-dlp` into `videos.json`, served through `/api/videos` with ETag + gzip (a small S & A "core" shard bootstraps the first paint; the full library swaps in behind it), and injected pre-hydration as `window.__chadtubeData`.

## Persistence

Bookmarks and watch progress live in `localStorage` (`chadtube.saved`, `chadtube.progress`) with LRU caps (1000 / 3000 entries) so quota is never hit.

## Develop

```bash
bun install
bun run dev
```
