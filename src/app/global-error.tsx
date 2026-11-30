"use client";

import { useEffect } from "react";

/**
 * Root-level error boundary — the last net. The route-level error.tsx
 * covers crashes inside the page tree; anything that takes down the root
 * itself (provider failure, hydration collapse, an extension-mangled DOM)
 * would otherwise render a bare, unstyled document — which on this dark
 * theme reads as a dead black screen with no way out. global-error replaces
 * the whole document, so it ships its own <html>/<body> and inline styles.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("ChadTube root error:", error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#09090b",
          color: "#fafafa",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <div
          style={{
            textAlign: "center",
            padding: "2rem",
            maxWidth: "28rem",
          }}
        >
          <h1
            style={{
              fontSize: "1.25rem",
              fontWeight: 700,
              margin: "0 0 0.75rem",
            }}
          >
            ChadTube hit a snag
          </h1>
          <p
            style={{
              fontSize: "0.875rem",
              lineHeight: 1.5,
              color: "#a1a1aa",
              margin: "0 0 1.25rem",
            }}
          >
            Something crashed at the app root. Your saved videos and watch
            progress are untouched — reload to get back to the feed.
          </p>
          {error.digest ? (
            <p
              style={{
                fontSize: "0.75rem",
                color: "#52525b",
                margin: "0 0 1.25rem",
              }}
            >
              ref: {error.digest}
            </p>
          ) : null}
          <button
            onClick={reset}
            style={{
              background: "#e5484d",
              color: "#ffffff",
              border: 0,
              borderRadius: "0.5rem",
              padding: "0.5rem 1.1rem",
              fontSize: "0.875rem",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Reload ChadTube
          </button>
        </div>
      </body>
    </html>
  );
}
