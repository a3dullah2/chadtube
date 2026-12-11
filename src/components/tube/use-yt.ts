"use client";

import { useEffect, useRef } from "react";

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<any> | null = null;

/** Load the YouTube IFrame API once. */
export function loadYTApi(): Promise<any> {
  if (!apiPromise) {
    apiPromise = new Promise((resolve) => {
      if (window.YT && window.YT.Player) {
        resolve(window.YT);
        return;
      }
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prev?.();
        resolve(window.YT);
      };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(s);
    });
  }
  return apiPromise;
}

export interface PlayerOpts {
  videoId: string;
  autoplay?: boolean;
  /** Resume position in seconds (mapped to the standard `start` playerVar). */
  start?: number;
  /** Force captions on via `cc_load_policy: 1`. Changing this remounts the
      embed at the current timestamp since YouTube's IFrame API ignores
      runtime `loadModule("captions")` calls on nocookie embeds. */
  captions?: boolean;
  onReady?: () => void;
  onEnd?: () => void;
  onState?: (state: number) => void;
}

/**
 * Mount a YouTube IFrame player into a div.
 * The host div must live inside a sized container (e.g. aspect-video).
 * A plain mount div is managed manually so React never fights the iframe swap.
 */
export function useYTPlayer(opts: PlayerOpts) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<any>(null);
  const readyRef = useRef(false);
  const loadedIdRef = useRef<string | null>(null);
  const cbRef = useRef(opts);
  useEffect(() => {
    cbRef.current = opts;
  });

  // Preserve current playback position & state across captions remounts.
  const resumeStateRef = useRef<{ time?: number; playing?: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let player: any = null;
    readyRef.current = false;
    const host = hostRef.current;
    if (!host) return;
    const mount = document.createElement("div");
    mount.style.width = "100%";
    mount.style.height = "100%";
    host.appendChild(mount);

    const saved = resumeStateRef.current;
    resumeStateRef.current = null;
    const startSec =
      saved?.time !== undefined
        ? Math.floor(saved.time)
        : cbRef.current.start
          ? Math.floor(cbRef.current.start)
          : undefined;
    const shouldAutoplay =
      saved?.playing !== undefined ? saved.playing : Boolean(cbRef.current.autoplay);

    loadYTApi().then((YT) => {
      if (cancelled || !YT) return;
      const initialId = cbRef.current.videoId;
      loadedIdRef.current = initialId;
      player = new YT.Player(mount, {
        width: "100%",
        height: "100%",
        videoId: initialId,
        // Privacy-enhanced embed with native chrome hidden so ChadTube renders
        // its own minimal play/pause + progress bar and puts all other controls
        // in the sidebar away from the video frame.
        host: "https://www.youtube-nocookie.com",
        playerVars: {
          autoplay: shouldAutoplay ? 1 : 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          ...(cbRef.current.captions
            ? { cc_load_policy: 1, cc_lang_pref: "en" }
            : { cc_load_policy: 0 }),
          ...(startSec ? { start: startSec } : {}),
        },
        events: {
          onReady: () => {
            if (cancelled) return;
            readyRef.current = true;
            cbRef.current.onReady?.();
            // If the user switched videos before onReady fired, catch up now.
            const want = cbRef.current;
            if (want.videoId !== loadedIdRef.current && typeof player?.loadVideoById === "function") {
              loadedIdRef.current = want.videoId;
              try {
                player.loadVideoById({
                  videoId: want.videoId,
                  startSeconds: want.start ? Math.floor(want.start) : 0,
                });
              } catch {
                /* noop */
              }
            }
          },
          onStateChange: (e: any) => {
            cbRef.current.onState?.(e.data);
            if (e.data === 0) cbRef.current.onEnd?.();
          },
        },
      });
      playerRef.current = player;
    });

    return () => {
      cancelled = true;
      // Snapshot current playback position before tearing down (e.g. for a
      // captions toggle remount) so playback resumes seamlessly.
      if (player) {
        try {
          const t = typeof player.getCurrentTime === "function" ? player.getCurrentTime() : undefined;
          const st = typeof player.getPlayerState === "function" ? player.getPlayerState() : -1;
          if (typeof t === "number" && isFinite(t) && t > 0) {
            resumeStateRef.current = { time: t, playing: st === 1 || st === 3 };
          }
        } catch {
          /* noop */
        }
      }
      readyRef.current = false;
      loadedIdRef.current = null;
      try {
        player?.destroy?.();
      } catch {
        /* noop */
      }
      playerRef.current = null;
      host.innerHTML = "";
    };
  }, [opts.captions]);

  // Swap videos without remounting the player, preserving resume startSeconds.
  const vidRef = useRef(opts.videoId);
  useEffect(() => {
    if (vidRef.current === opts.videoId) return;
    vidRef.current = opts.videoId;
    const p = playerRef.current;
    if (readyRef.current && p && typeof p.loadVideoById === "function") {
      loadedIdRef.current = opts.videoId;
      try {
        p.loadVideoById({
          videoId: opts.videoId,
          startSeconds: opts.start ? Math.floor(opts.start) : 0,
        });
      } catch {
        /* not ready yet */
      }
    }
  }, [opts.videoId, opts.start]);

  return { hostRef, playerRef };
}
