import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { Providers } from "./providers";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://chadtube.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "ChadTube — your personal nerd TV",
  description:
    "A hand-curated video site: 345 channels, thousands of videos, one transparent ranking and a live feed of new uploads.",
  keywords: ["ChadTube", "curated", "YouTube", "nerd TV"],
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "ChadTube",
    url: "/",
    title: "ChadTube — your personal nerd TV",
    description:
      "345 curated channels, 30k+ videos in one 60/40 shuffled feed, live new uploads from YouTube. Bookmarks, watch progress, and a Continue watching rail.",
    // 1200x630 banner rendered by src/app/api/og/route.tsx — per-video pages
    // override it with the video's real thumbnail in page.tsx.
    images: [{ url: "/api/og", width: 1200, height: 630, alt: "ChadTube — your personal nerd TV" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "ChadTube — your personal nerd TV",
    description:
      "A hand-curated video site: 345 channels, thousands of videos, one transparent ranking and a live feed of new uploads.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {/*
          Scroll discipline: the browser's native scroll restoration must not
          drop a reload back at the previous session's offset — every page
          load deals a fresh feed, so a restored offset lands on different
          videos. Flipping scrollRestoration to "manual" before first paint
          kills the restore; TubeApp's mount pass re-asserts it and resets
          any offset a stubborn embedded webview restored anyway.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{if("scrollRestoration" in history)history.scrollRestoration="manual"}catch(e){}',
          }}
        />
        {/*
          Bootstrap: start the library fetch during HTML parsing, long before
          React hydrates. TubeApp awaits this promise instead of launching a
          fresh request, so the payload downloads in parallel with the
          JS chunks instead of after them. This is the curated-core shard
          (S & A videos only) — a fast first paint; the unified feed is
          everything, so the full library swaps in right behind it.
          ?v=5 keys the CDN entry (v5 = Shorts filtered + the curated
          S-tier additions; bump when the payload shape changes).
        */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "window.__chadtubeData=fetch('/api/videos?v=5&shard=core').then(function(r){if(!r.ok)throw new Error('bad response');return r.json()});",
          }}
        />
        <Providers>{children}</Providers>
        <Toaster />
      </body>
    </html>
  );
}
