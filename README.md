# ChadTube

A personal video site built around curation instead of engagement bait: hand-tiered channels, one unified ever-reshuffling feed fed live from YouTube, zero tracking. Built with Next.js + React 19 + Tailwind 4 + shadcn/ui.

## Features

- **One feed, everything in it** — original channels, R, the ★ niche playlist and S-tier all rank in a single unified list; the old per-tier feeds are gone
- **No Shorts, no sidebar, no sort options** — long-form only (≤60s clips and anything tagged #shorts are dropped server-side), the channel side panel is replaced by header navigation, and the dice button reshuffles instead of a sort menu
- **Live data** — new uploads are pulled from YouTube's public RSS (`/api/live`) and merged over the harvested snapshot, so the feed stays current between re-harvests. See [Live feed](#live-feed)
- **345 curated channels / 30k+ videos** organized by topic, with a Tristan Hume-style quality grading (S / A / B / C / D / R / ★)
- **Curated S-tier additions** — 12 hand-picked channels deepening the feed's existing themes (Veritasium, Practical Engineering, Real Engineering, The Efficient Engineer, Mark Rober, Wintergatan, colinfurze, SmarterEveryDay, Tom Stanton, Technology Connections, CuriousMarc, Usagi Electric), merged in at load time by `src/lib/extra-channels.ts` and fed live from YouTube RSS; every channel id verified against the channel's own feed before landing
- **Shuffled niche feed, 60/40 mix** — a fresh weighted shuffle on every page load: the head of the feed is dealt exactly 60% R/★ and 40% new, the new half led by S-tier and niche-echoing titles; the header dice deals again on demand. See [The feed](#the-feed)
- **Reloads open at the top** — the browser's native scroll restoration is disabled (`history.scrollRestoration = "manual"` before first paint), because a restored offset would land on a feed that has since been re-dealt. Returning from the player still puts you back where you were in the grid — as long as the deal and filters haven't changed
- **Back button** — a header arrow appears whenever there is somewhere to go back (watch, history, saved, a filtered grid); real browser Back keeps working too since view state lives in the URL
- **More like this** — the watch page recommends similar videos from *other* channels: title overlap first, the same feed score as tie-break
- **Bookmarks** — hover any card (or long-press on touch) to save it; manage everything in the Saved view
- **Watch progress** — positions are sampled every 5s, so the home screen shows a red watched-ratio bar on thumbnails and a "Continue watching" strip that resumes 5 seconds back
- **History** — everything you watched, with per-item remove and clear-all
- Single-player YouTube embed with native controls; no URL routing (views are pure client state)

## The feed

One feed, freshly dealt on every page load — a refresh always shows a different order of the same weighted mix, and the header dice button deals again without a reload.

The catalog splits into two pools: the **niche** (R channels + the ★ playlist) and the **new half** (S/A/B/C/D — the curated S additions among them, their uploads riding in live). Each pool is drawn in weighted-random order, then the two line-ups are dealt into the feed:

- **the mix** — the first 240 slots (every window you actually scroll) are dealt exactly **60% niche / 40% new**; which slots go to which pool is itself shuffled, so the pattern never goes rigid. The tail keeps offering the new pool a 40% share until it runs dry (the catalog only carries ~30% non-R videos), then the niche pool fills the rest.
- **per-pool draw weight** —

```
weight = bestScore × tier weight × niche-echo boost
```

- **bestScore** — the transparent quality term:

  ```
  (0.45 · tier + 0.35 · engagement + 0.20 · recency) × channel affinity × watched demotion
  ```

  - **tier** — the hand-curated channel grade (S = 1.0 … R = 0.2)
  - **engagement** — views relative to the channel's own median (log-scaled), so niche-channel hits outrank firehose filler
  - **recency** — gentle decay with a high floor; ten-year-old gems are not buried, and brand-new uploads score highest
  - **channel affinity** — channels you watch, finish or bookmark float up, capped at ×1.35, computed only from your browser's localStorage
  - **watched demotion** — videos you already engaged with sink (×0.35) but stay visible; the Unwatched filter does the hard hiding
- **tier weight** — ranks the line-up *within* each pool: S (1.3) leads the new half, A (1.15) follows, B/C/D trail; R and ★ share the niche pool evenly
- **niche-echo boost** — every 4 title words shared with the R/★ vocabulary add up to ×1.8, so videos that sound like the niche surface fast in both pools — the new half leads with uploads that fit what the playlist was about
- **the deal** — draws use ln(U)/weight order (weighted-random without replacement, Efraimidis–Spirakis) with a seed that is fresh on every page load; each pool then runs through a channel round-robin so firehose channels can't cluster

There are no sort options — the shuffle IS the feed.

## Live feed

The yt-dlp dataset is a snapshot; the live layer keeps the feed current without re-harvesting:

- `GET /api/live` sweeps YouTube's unauthenticated RSS feed for every channel (`channel_id=…`) plus the ★ niche playlist (`playlist_id=…`) — 345 feeds (the 333 harvested channels + the 12 curated S additions), ~1 s at concurrency 30 — and returns only entries published after the snapshot's newest upload (minus a 7-day overlap window), mapped onto their channel index. The curated additions are "bare" channels (no snapshot rows), so their whole RSS window ships regardless of the cutoff — otherwise a channel added by curation would stay invisible until its next upload.
- Each row carries id, title, publish time and view count. RSS has no duration, so live rows show no duration badge. Live rows inherit their channel's tier, so they rank, filter and search exactly like harvested rows; rows tagged #shorts are dropped, matching the snapshot-side Shorts filter in `src/lib/library.ts`.
- The client fetches the overlay once the full library lands, dedupes by id and merges it into the feed; the meta line shows how many rows came in live ("716 new from YouTube").
- Caching is layered: an in-module 15-minute result cache under a CDN `s-maxage=900` + `stale-while-revalidate`, plus a daily Vercel cron (`vercel.json`, once a day — the Hobby-plan limit) so the overlay is pre-warmed; on-traffic SWR keeps it fresh in between. An outage answers `502` + `no-store` so nothing caches an empty result.
- Live rows are ephemeral by design — they are not persisted anywhere, and a row leaves the overlay once the next yt-dlp harvest includes it in the snapshot (with duration and full metadata).

## Data pipeline

Videos are collected with `yt-dlp` into `videos.json`, served through `/api/videos` with ETag + gzip (a small S & A "core" shard bootstraps the first paint; the full library swaps in behind it), and injected pre-hydration as `window.__chadtubeData`.

## Quality tests

`bun scripts/test-feed-engine.ts` runs the real feed engine (`src/components/tube/ranking.ts`) against the real library and asserts the promises the UI makes: the exact 60/40 head mix on every seed, fresh deals per seed, full no-duplicate coverage, the channel round-robin cap, the server-side Shorts filter, and that every "More like this" rail excludes the playing video's own channel. Browser-level checks (reload opens at the top of the feed, back restores grid position, dice re-deals) ride on the scroll discipline in `layout.tsx` + `tube-app.tsx`.

## Persistence

Bookmarks and watch progress live in `localStorage` (`chadtube.saved`, `chadtube.progress`) with LRU caps (1000 / 3000 entries) so quota is never hit.

## Develop

```bash
bun install
bun run dev
```
