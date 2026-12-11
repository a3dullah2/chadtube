"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Maximize,
  Minimize,
  Pause,
  Play,
  RectangleHorizontal,
  RotateCcw,
  RotateCw,
  SkipForward,
  Subtitles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useYTPlayer } from "./use-yt";
import { chanName, fmtAge, fmtDur, fmtViews, metaJoin, TIER_COLORS, thumbUrl } from "./utils";
import type { Chan, Tier, Vid } from "./types";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

function fmtClock(sec: number): string {
  if (!isFinite(sec) || sec <= 0) return "0:00";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

interface WatchViewProps {
  video: Vid;
  queue: Vid[];
  channels: Chan[];
  /** Similar videos from other channels — ranked by ranking.similarTo(). */
  similar: Vid[];
  autoplay: boolean;
  theater: boolean;
  /** Resume position in seconds; undefined = start from the top. */
  startAt?: number;
  /** True when the video is in the saved (bookmarked) list. */
  bookmarked: boolean;
  onAutoplayChange: (v: boolean) => void;
  onTheaterChange: (v: boolean) => void;
  onToggleBookmark: () => void;
  /** Persist the last playback position (called on a 5s poll and on unmount). */
  onProgress: (id: string, pos: number, dur: number) => void;
  onBack: () => void;
  onSelect: (v: Vid) => void;
  /** Open a "More like this" recommendation: rebuilds the queue around it. */
  onOpenSimilar: (v: Vid) => void;
}

export function WatchView({
  video,
  queue,
  channels,
  similar,
  autoplay,
  theater,
  startAt,
  bookmarked,
  onAutoplayChange,
  onTheaterChange,
  onToggleBookmark,
  onProgress,
  onBack,
  onSelect,
  onOpenSimilar,
}: WatchViewProps) {
  const idx = queue.findIndex((v) => v.id === video.id);
  const next =
    queue.length > 1 ? (queue[(idx + 1) % queue.length] ?? null) : null;
  const prev = idx > 0 ? (queue[idx - 1] ?? null) : null;
  const chan = channels[video.c];
  const upNext = idx >= 0 ? queue.slice(idx + 1, idx + 26) : queue.slice(0, 25);

  const playerBoxRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideBarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Playback UI state — kept local to WatchView so 250ms progress updates
  // never re-render the rest of the app.
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(startAt ?? 0);
  const [dur, setDur] = useState(video.d || 0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(100);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [captions, setCaptions] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsBarVisible, setFsBarVisible] = useState(true);
  const [seeking, setSeeking] = useState(false);

  const lastRef = useRef<{ pos: number; dur: number }>({ pos: 0, dur: 0 });
  const onProgressRef = useRef(onProgress);
  useEffect(() => {
    onProgressRef.current = onProgress;
  });

  const clearEnd = () => {
    if (endRef.current) {
      clearTimeout(endRef.current);
      endRef.current = null;
    }
  };

  const { hostRef, playerRef } = useYTPlayer({
    videoId: video.id,
    autoplay: true,
    start: startAt,
    captions,
    onReady: () => {
      const p = playerRef.current;
      if (!p) return;
      try {
        // Re-apply user's chosen volume, mute, and speed after a CC remount.
        if (muted) p.mute?.();
        else p.setVolume?.(volume);
        if (speed !== 1) p.setPlaybackRate?.(speed);
        const d = typeof p.getDuration === "function" ? p.getDuration() : 0;
        if (d > 0) setDur(d);
      } catch {
        /* player initializing */
      }
    },
    onState: (state) => {
      // YT.PlayerState: 1 = PLAYING, 2 = PAUSED, 3 = BUFFERING, 0 = ENDED
      setPlaying(state === 1 || state === 3);
      const p = playerRef.current;
      if (p && typeof p.getDuration === "function") {
        try {
          const d = p.getDuration();
          if (d > 0) setDur(d);
          const t = p.getCurrentTime();
          if (isFinite(t) && t >= 0) setPos(t);
        } catch {
          /* noop */
        }
      }
    },
    onEnd: () => {
      setPlaying(false);
      clearEnd();
      const d = lastRef.current.dur || dur;
      if (d > 0) {
        setPos(d);
        onProgressRef.current(video.id, d, d);
      }
      if (autoplay && next) {
        endRef.current = setTimeout(() => onSelect(next), 2000);
      }
    },
  });

  // Reset local clock state ONLY when switching to a different video.
  // Do NOT depend on `startAt`: TubeApp recomputes `startAt` from saved
  // progress every 5 seconds while playing.
  const startAtRef = useRef(startAt);
  startAtRef.current = startAt;
  const videoDurRef = useRef(video.d);
  videoDurRef.current = video.d;
  useEffect(() => {
    clearEnd();
    setPlaying(false);
    setPos(startAtRef.current ?? 0);
    setDur(videoDurRef.current || 0);
    setBuffered(0);
    setCaptions(false);
  }, [video.id]);

  // Smooth 250ms progress bar poll while mounted (skipped while dragging).
  useEffect(() => {
    const iv = setInterval(() => {
      if (seeking) return;
      const p = playerRef.current;
      if (!p || typeof p.getCurrentTime !== "function") return;
      try {
        const t = p.getCurrentTime();
        const d = p.getDuration();
        if (isFinite(t) && t >= 0) setPos(t);
        if (isFinite(d) && d > 0) setDur(d);
        if (typeof p.getVideoLoadedFraction === "function") {
          const frac = p.getVideoLoadedFraction();
          if (isFinite(frac) && frac >= 0) setBuffered(Math.min(1, frac));
        }
      } catch {
        /* player not ready yet */
      }
    }, 250);
    return () => clearInterval(iv);
  }, [seeking, playerRef]);

  // Watch-progress persistence (5s poll + unmount).
  useEffect(() => {
    lastRef.current = { pos: 0, dur: 0 };
    const sample = () => {
      const p = playerRef.current;
      if (!p || typeof p.getCurrentTime !== "function") return;
      try {
        const curPos = p.getCurrentTime();
        const curDur = p.getDuration();
        if (!curDur || !isFinite(curPos) || curPos <= 0) return;
        lastRef.current = { pos: curPos, dur: curDur };
        onProgressRef.current(video.id, curPos, curDur);
      } catch {
        /* player not ready yet */
      }
    };
    const iv = setInterval(sample, 5000);
    return () => {
      clearInterval(iv);
      const { pos: curPos, dur: curDur } = lastRef.current;
      if (curDur > 0 && curPos > 0) onProgressRef.current(video.id, curPos, curDur);
    };
  }, [video.id, playerRef]);

  // Track browser fullscreen state.
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      setFsBarVisible(true);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Player imperative controls.
  const togglePlay = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    try {
      const state = typeof p.getPlayerState === "function" ? p.getPlayerState() : -1;
      if (state === 1 || state === 3) {
        setPlaying(false);
        p.pauseVideo?.();
      } else {
        setPlaying(true);
        p.playVideo?.();
      }
    } catch {
      /* noop */
    }
  }, [playerRef]);

  const seekTo = useCallback(
    (seconds: number) => {
      const p = playerRef.current;
      const clamped = Math.max(0, dur > 0 ? Math.min(dur, seconds) : Math.max(0, seconds));
      setPos(clamped);
      try {
        p?.seekTo?.(clamped, true);
      } catch {
        /* noop */
      }
    },
    [dur, playerRef]
  );

  const skipBy = useCallback(
    (delta: number) => {
      const p = playerRef.current;
      let cur = pos;
      try {
        const t = p?.getCurrentTime?.();
        if (typeof t === "number" && isFinite(t)) cur = t;
      } catch {
        /* noop */
      }
      seekTo(cur + delta);
    },
    [pos, seekTo, playerRef]
  );

  const changeVolume = useCallback(
    (v: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(v)));
      setVolume(clamped);
      const p = playerRef.current;
      try {
        p?.setVolume?.(clamped);
        if (clamped === 0) {
          p?.mute?.();
          setMuted(true);
        } else if (muted) {
          p?.unMute?.();
          setMuted(false);
        }
      } catch {
        /* noop */
      }
    },
    [muted, playerRef]
  );

  const toggleMute = useCallback(() => {
    const p = playerRef.current;
    try {
      if (muted) {
        p?.unMute?.();
        if (volume === 0) {
          p?.setVolume?.(50);
          setVolume(50);
        }
        setMuted(false);
      } else {
        p?.mute?.();
        setMuted(true);
      }
    } catch {
      /* noop */
    }
  }, [muted, volume, playerRef]);

  const changeSpeed = useCallback(
    (rate: number) => {
      setSpeed(rate);
      try {
        playerRef.current?.setPlaybackRate?.(rate);
      } catch {
        /* noop */
      }
    },
    [playerRef]
  );

  const toggleCaptions = useCallback(() => {
    setCaptions((prev) => !prev);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = playerBoxRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  }, []);

  // Pointer scrubbing on the minimal progress bar.
  const ratioFromClientX = (clientX: number) => {
    const el = barRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const onBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dur <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSeeking(true);
    const nextPos = ratioFromClientX(e.clientX) * dur;
    setPos(nextPos);
  };

  const onBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!seeking || dur <= 0) return;
    setPos(ratioFromClientX(e.clientX) * dur);
  };

  const onBarPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!seeking) return;
    setSeeking(false);
    if (dur > 0) seekTo(ratioFromClientX(e.clientX) * dur);
  };

  // Auto-hide the floating bar in fullscreen after 2.5s of mouse inactivity.
  const bumpFsBar = () => {
    if (!isFullscreen) return;
    setFsBarVisible(true);
    if (hideBarTimerRef.current) clearTimeout(hideBarTimerRef.current);
    hideBarTimerRef.current = setTimeout(() => {
      if (playing) setFsBarVisible(false);
    }, 2500);
  };

  // Keyboard shortcuts (disablekb: 1 means our handler owns all playback keys).
  const keysRef = useRef({
    next,
    prev,
    theater,
    onBack,
    onSelect,
    onTheaterChange,
    togglePlay,
    skipBy,
    toggleMute,
    toggleFullscreen,
  });
  useEffect(() => {
    keysRef.current = {
      next,
      prev,
      theater,
      onBack,
      onSelect,
      onTheaterChange,
      togglePlay,
      skipBy,
      toggleMute,
      toggleFullscreen,
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const k = keysRef.current;
      if (e.key === " " || e.key === "k" || e.key === "K") {
        e.preventDefault();
        k.togglePlay();
      } else if (e.key === "j" || e.key === "J" || (e.key === "ArrowLeft" && !e.shiftKey)) {
        e.preventDefault();
        k.skipBy(-10);
      } else if (e.key === "l" || e.key === "L" || (e.key === "ArrowRight" && !e.shiftKey)) {
        e.preventDefault();
        k.skipBy(10);
      } else if (e.key === "ArrowRight" && e.shiftKey && k.next) {
        e.preventDefault();
        k.onSelect(k.next);
      } else if (e.key === "ArrowLeft" && e.shiftKey && k.prev) {
        e.preventDefault();
        k.onSelect(k.prev);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        k.toggleMute();
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        k.toggleFullscreen();
      } else if (e.key === "t" || e.key === "T") {
        k.onTheaterChange(!k.theater);
      } else if (e.key === "Escape" && !document.fullscreenElement) {
        e.preventDefault();
        k.onBack();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(
    () => () => {
      if (endRef.current) clearTimeout(endRef.current);
      if (hideBarTimerRef.current) clearTimeout(hideBarTimerRef.current);
    },
    []
  );

  const pct = dur > 0 ? Math.max(0, Math.min(100, (pos / dur) * 100)) : 0;
  const bufPct = Math.max(pct, Math.min(100, buffered * 100));

  /** Sidebar controls panel — keeps volume, speed, CC, fullscreen, theater,
      save, autoplay, and seek buttons completely away from the video frame. */
  const controlsPanel = (
    <div className="rounded-xl border bg-card/60 p-3.5">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Controls
        </span>
        <a
          href={`https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          title="Open on YouTube"
        >
          YouTube <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {/* Transport row */}
      <div className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          onClick={() => skipBy(-10)}
          title="Back 10s (j)"
          className="h-8 flex-1 gap-1 px-2 text-xs"
        >
          <RotateCcw className="h-3.5 w-3.5" /> 10s
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={togglePlay}
          title={playing ? "Pause (Space)" : "Play (Space)"}
          className="h-8 flex-1 gap-1.5 px-2 text-xs font-medium"
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {playing ? "Pause" : "Play"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => skipBy(10)}
          title="Forward 10s (l)"
          className="h-8 flex-1 gap-1 px-2 text-xs"
        >
          10s <RotateCw className="h-3.5 w-3.5" />
        </Button>
        {next && (
          <Button
            size="sm"
            onClick={() => onSelect(next)}
            title="Next video (→)"
            className="h-8 gap-1 bg-[#e5484d] px-2.5 text-xs text-white hover:bg-[#d23c41]"
          >
            Next <SkipForward className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {/* Volume */}
      <div className="mt-3 flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleMute}
          title={muted ? "Unmute (m)" : "Mute (m)"}
          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
        >
          {muted || volume === 0 ? (
            <VolumeX className="h-4 w-4" />
          ) : (
            <Volume2 className="h-4 w-4" />
          )}
        </Button>
        <input
          type="range"
          min={0}
          max={100}
          value={muted ? 0 : volume}
          onChange={(e) => changeVolume(Number(e.target.value))}
          aria-label="Volume"
          className="h-1.5 flex-1 cursor-pointer accent-[#e5484d]"
        />
        <span className="w-8 text-right font-mono text-[11px] text-muted-foreground">
          {muted ? 0 : volume}%
        </span>
      </div>

      {/* Playback speed */}
      <div className="mt-3 flex items-center gap-1">
        {SPEEDS.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => changeSpeed(r)}
            className={cn(
              "flex-1 rounded-md py-1 font-mono text-xs transition-colors",
              speed === r
                ? "bg-foreground text-background font-medium"
                : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            {r}×
          </button>
        ))}
      </div>

      {/* Secondary options */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t pt-3">
        <Button
          variant="outline"
          size="sm"
          onClick={toggleCaptions}
          aria-pressed={captions}
          title={captions ? "Turn captions off" : "Turn captions on"}
          className={cn(
            "h-7 gap-1.5 px-2.5 text-xs",
            captions &&
              "border-[#e5484d] bg-[#e5484d]/15 text-[#e5484d] hover:bg-[#e5484d]/25 hover:text-[#e5484d]"
          )}
        >
          <Subtitles className="h-3.5 w-3.5" /> {captions ? "CC On" : "CC"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={toggleFullscreen}
          title="Fullscreen (f)"
          className="h-7 gap-1.5 px-2.5 text-xs"
        >
          {isFullscreen ? (
            <Minimize className="h-3.5 w-3.5" />
          ) : (
            <Maximize className="h-3.5 w-3.5" />
          )}
          Full
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onTheaterChange(!theater)}
          aria-pressed={theater}
          title="Theater mode (t)"
          className={cn(
            "h-7 gap-1.5 px-2.5 text-xs",
            theater &&
              "border-[#e5484d] bg-[#e5484d]/15 text-[#e5484d] hover:bg-[#e5484d]/25 hover:text-[#e5484d]"
          )}
        >
          <RectangleHorizontal className="h-3.5 w-3.5" /> Theater
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onToggleBookmark}
          aria-pressed={bookmarked}
          title={bookmarked ? "Remove from saved" : "Save for later"}
          className={cn(
            "h-7 gap-1.5 px-2.5 text-xs",
            bookmarked && "border-[#e5484d]/50 text-[#e5484d] hover:text-[#e5484d]"
          )}
        >
          {bookmarked ? (
            <BookmarkCheck className="h-3.5 w-3.5" />
          ) : (
            <Bookmark className="h-3.5 w-3.5" />
          )}
          {bookmarked ? "Saved" : "Save"}
        </Button>
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <Switch
            checked={autoplay}
            onCheckedChange={onAutoplayChange}
            aria-label="Autoplay next"
          />
          Autoplay
        </label>
      </div>
    </div>
  );

  return (
    <>
      <div className="mx-auto flex max-w-[1700px] items-center gap-3 px-4 pb-3 pt-4">
        <Button variant="ghost" size="sm" onClick={onBack} className="gap-2">
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
        {idx >= 0 && queue.length <= 200 && (
          <span className="text-sm text-muted-foreground">
            {idx + 1} / {queue.length} in queue
          </span>
        )}
      </div>

      <div className={theater ? "pb-6" : "mx-auto max-w-[1700px] px-4 pb-4"}>
        <div
          className={
            theater
              ? ""
              : "grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]"
          }
        >
          <div className="min-w-0">
            {/* Player shell: clean video frame + minimal Play/Pause & progress bar */}
            <div
              ref={playerBoxRef}
              onMouseMove={bumpFsBar}
              className={cn(
                "overflow-hidden bg-black",
                isFullscreen
                  ? "relative flex h-screen w-screen flex-col justify-center"
                  : theater
                    ? "w-full"
                    : "rounded-xl"
              )}
            >
              <div
                className={cn(
                  "relative isolate w-full overflow-hidden bg-black",
                  isFullscreen ? "h-full flex-1" : theater ? "" : "aspect-video"
                )}
                style={
                  !isFullscreen && theater
                    ? { height: "min(82vh, 56.25vw)" }
                    : undefined
                }
              >
                {/* Oversize the YouTube iframe vertically by 140px top & bottom
                    inside the overflow-hidden 16:9 frame: YouTube centers 16:9
                    video with zero crop while pinning its top title bar and
                    bottom "More videos" / link / YouTube overlay outside the
                    visible box. When captions are ON and playing, drop back to
                    exact 100% height so YouTube's bottom-anchored subtitles
                    aren't clipped out of view (and re-clip on pause). */}
                <div
                  ref={hostRef}
                  className="pointer-events-none absolute inset-x-0 z-0"
                  style={
                    captions
                      ? { top: 0, height: "100%" }
                      : { top: "-140px", height: "calc(100% + 280px)" }
                  }
                />
                {/* Pure transparent click shield — no veil, no YouTube hover
                    chrome; single click toggles play/pause, double click
                    toggles fullscreen. */}
                <div
                  role="button"
                  tabIndex={-1}
                  aria-label={playing ? "Pause video" : "Play video"}
                  onClick={togglePlay}
                  onDoubleClick={toggleFullscreen}
                  className="absolute inset-0 z-10 cursor-pointer"
                />
              </div>

              {/* Minimal player bar: -10s / Play-Pause / +10s + scrubbable progress bar + time */}
              <div
                className={cn(
                  "z-20 flex items-center gap-2 bg-zinc-950/95 px-3 py-2 text-white transition-opacity duration-200",
                  isFullscreen &&
                    "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/70 to-transparent px-5 pb-4 pt-8",
                  isFullscreen && playing && !fsBarVisible && "pointer-events-none opacity-0"
                )}
              >
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => skipBy(-10)}
                    aria-label="Back 10 seconds"
                    title="Back 10s (← / j)"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={playing ? "Pause" : "Play"}
                    title={playing ? "Pause (Space)" : "Play (Space)"}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-white/95 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    {playing ? (
                      <Pause className="h-4 w-4 fill-current" />
                    ) : (
                      <Play className="h-4 w-4 translate-x-[1px] fill-current" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => skipBy(10)}
                    aria-label="Forward 10 seconds"
                    title="Forward 10s (→ / l)"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <RotateCw className="h-4 w-4" />
                  </button>
                </div>

                <div
                  ref={barRef}
                  role="slider"
                  aria-label="Seek"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(dur)}
                  aria-valuenow={Math.round(pos)}
                  tabIndex={0}
                  onPointerDown={onBarPointerDown}
                  onPointerMove={onBarPointerMove}
                  onPointerUp={onBarPointerUp}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      e.stopPropagation();
                      skipBy(-10);
                    } else if (e.key === "ArrowRight") {
                      e.preventDefault();
                      e.stopPropagation();
                      skipBy(10);
                    }
                  }}
                  className="group relative flex h-6 flex-1 cursor-pointer items-center touch-none select-none"
                >
                  <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-all group-hover:h-1.5">
                    <div
                      className="absolute inset-y-0 left-0 bg-white/30"
                      style={{ width: `${bufPct}%` }}
                    />
                    <div
                      className="absolute inset-y-0 left-0 bg-[#e5484d]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#e5484d] opacity-0 shadow transition-opacity group-hover:opacity-100"
                    style={{ left: `${pct}%` }}
                  />
                </div>

                <span className="shrink-0 font-mono text-xs tabular-nums text-white/75">
                  {fmtClock(pos)} / {fmtClock(dur)}
                </span>
              </div>
            </div>

            <h1
              className={cn(
                "text-lg font-semibold leading-snug",
                theater ? "mt-4 px-4" : "mt-3"
              )}
            >
              {video.t}
            </h1>
            <div
              className={cn(
                "mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground",
                theater && "px-4"
              )}
            >
              <span className="font-medium text-foreground">
                {video.up || chan?.n}
              </span>
              {chan?.tier && chan.tier !== "R" && (
                <Badge
                  style={{
                    backgroundColor: TIER_COLORS[(chan?.tier ?? "D") as Tier],
                    color: "#111",
                  }}
                  className="border-0"
                >
                  {chan?.tier} tier
                </Badge>
              )}
              {fmtViews(video.v) && <span>{fmtViews(video.v)}</span>}
              {fmtAge(video.ts) && <span>{fmtAge(video.ts)}</span>}
              {fmtDur(video.d) && <span>{fmtDur(video.d)}</span>}
            </div>

            {theater && <div className="mt-4 max-w-2xl px-4">{controlsPanel}</div>}
          </div>

          {theater ? (
            <>
              <div className="mt-5 px-4">
                <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
                  Up next
                </h2>
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {upNext.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => onSelect(u)}
                      className="w-64 shrink-0 rounded-lg p-2 text-left hover:bg-accent"
                    >
                      <div className="relative aspect-video w-full overflow-hidden rounded-md bg-muted">
                        <img
                          src={thumbUrl(u.id)}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                        {fmtDur(u.d) && (
                          <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[10px] text-white">
                            {fmtDur(u.d)}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 line-clamp-2 text-sm font-medium">
                        {u.t}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {metaJoin(chanName(u, channels), fmtViews(u.v), fmtAge(u.ts))}
                      </div>
                    </button>
                  ))}
                  {upNext.length === 0 && (
                    <p className="p-4 text-sm text-muted-foreground">
                      End of queue.
                    </p>
                  )}
                </div>
              </div>
              {similar.length > 0 && (
                <div className="mt-5 px-4">
                  <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
                    More like this
                  </h2>
                  <div className="flex gap-3 overflow-x-auto pb-2">
                    {similar.map((u) => (
                      <button
                        key={u.id}
                        onClick={() => onOpenSimilar(u)}
                        className="w-64 shrink-0 rounded-lg p-2 text-left hover:bg-accent"
                      >
                        <div className="relative aspect-video w-full overflow-hidden rounded-md bg-muted">
                          <img
                            src={thumbUrl(u.id)}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                          {fmtDur(u.d) && (
                            <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[10px] text-white">
                              {fmtDur(u.d)}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 line-clamp-2 text-sm font-medium">
                          {u.t}
                        </div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {metaJoin(chanName(u, channels), fmtViews(u.v), fmtAge(u.ts))}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-4">
              {controlsPanel}
              <div>
                <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
                  Up next
                </h2>
                <ScrollArea className="h-[420px] rounded-xl lg:h-[calc(100vh-370px)]">
                  <div className="flex flex-col gap-1 pr-3">
                    {upNext.map((u) => (
                      <button
                        key={u.id}
                        onClick={() => onSelect(u)}
                        className="flex gap-3 rounded-lg p-2 text-left hover:bg-accent"
                      >
                        <div className="relative aspect-video w-36 shrink-0 overflow-hidden rounded-md bg-muted">
                          <img
                            src={thumbUrl(u.id)}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                          {fmtDur(u.d) && (
                            <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[10px] text-white">
                              {fmtDur(u.d)}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="line-clamp-2 text-sm font-medium">
                            {u.t}
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {metaJoin(chanName(u, channels), fmtViews(u.v), fmtAge(u.ts))}
                          </div>
                        </div>
                      </button>
                    ))}
                    {upNext.length === 0 && (
                      <p className="p-4 text-sm text-muted-foreground">
                        End of queue.
                      </p>
                    )}
                    {similar.length > 0 && (
                      <div className="mt-3 border-t pt-3">
                        <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
                          More like this
                        </h2>
                        <div className="flex flex-col gap-1">
                          {similar.map((u) => (
                            <button
                              key={u.id}
                              onClick={() => onOpenSimilar(u)}
                              className="flex gap-3 rounded-lg p-2 text-left hover:bg-accent"
                            >
                              <div className="relative aspect-video w-36 shrink-0 overflow-hidden rounded-md bg-muted">
                                <img
                                  src={thumbUrl(u.id)}
                                  alt=""
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                />
                                {fmtDur(u.d) && (
                                  <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[10px] text-white">
                                    {fmtDur(u.d)}
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="line-clamp-2 text-sm font-medium">
                                  {u.t}
                                </div>
                                <div className="mt-0.5 text-xs text-muted-foreground">
                                  {metaJoin(chanName(u, channels), fmtViews(u.v), fmtAge(u.ts))}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </ScrollArea>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
