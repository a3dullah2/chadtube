"use client";

import { useEffect } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Route-level error boundary. A crash inside TubeApp (a malformed payload
 * row, an odd browser API) must never leave a blank white page — this
 * renders the site chrome around a retry affordance instead. The digest
 * line matches what Vercel logs, so a reported glitch can be traced.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("ChadTube render error:", error);
  }, [error]);

  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-xl font-bold">Something went wrong</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        ChadTube hit an unexpected error rendering this view. Your saved
        videos and watch progress are untouched — try again.
      </p>
      {error.digest && (
        <p className="text-xs text-muted-foreground/70">ref: {error.digest}</p>
      )}
      <Button variant="outline" size="sm" className="gap-2" onClick={reset}>
        <RotateCcw className="h-4 w-4" /> Try again
      </Button>
    </div>
  );
}
