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
          autoplay: cbRef.current.autoplay ? 1 : 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          ...(cbRef.current.start
            ? { start: Math.floor(cbRef.current.start) }
            : {}),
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
  }, []);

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
