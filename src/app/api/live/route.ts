import { getLiveFeed } from "@/lib/live";

/**
 * GET /api/live — new uploads from YouTube, served as a merge-ready overlay.
 *
 * Response: { generatedAt, channels: { total, ok }, videos: LiveVideo[] }.
 * Only rows the yt-dlp snapshot can't know about (published after the
 * dataset's newest upload, minus a 7-day overlap window) are returned, so
 * the payload is tiny and the client merges by id without chit-chat.
 *
 * Caching mirrors /api/videos's pattern: s-maxage keeps the sweep result
 * at the CDN edge for 15 minutes, stale-while-revalidate serves the
 * previous result instantly while the next sweep runs, and the daily
 * Vercel cron (vercel.json, Hobby's one-trigger-per-day limit) pings this
 * endpoint so the first visitor of the day never waits on a cold sweep. An
 * outage (no feeds reachable) answers 502 + no-store so
 * neither the edge nor the client caches an empty overlay.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control":
    "public, max-age=0, must-revalidate, s-maxage=900, stale-while-revalidate=86400",
  Vary: "Accept-Encoding",
};

export async function GET() {
  try {
    const feed = await getLiveFeed();
    if (feed.channels.total > 0 && feed.channels.ok === 0) {
      return Response.json(feed, {
        status: 502,
        headers: { ...HEADERS, "Cache-Control": "no-store" },
      });
    }
    return Response.json(feed, { headers: HEADERS });
  } catch {
    return Response.json(
      { generatedAt: 0, channels: { total: 0, ok: 0 }, videos: [] },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
