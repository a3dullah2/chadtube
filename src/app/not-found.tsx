import Link from "next/link";

/** 404 for addresses outside the single-route app (everything lives on /). */
export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        This address doesn’t match anything on ChadTube. The whole feed — and
        every video — lives on the home page.
      </p>
      <Link
        href="/"
        className="text-sm font-medium underline underline-offset-4 hover:text-foreground"
      >
        Back to the feed
      </Link>
    </div>
  );
}
