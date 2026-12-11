/**
 * Post-build fixup for `output: "standalone"`.
 *
 * Next.js copies static assets to .next/standalone/.next/static — but the
 * runnable server.js lives at the PROJECT PATH MIRRORED INSIDE the
 * standalone folder (here .next/standalone/work/chadtube/server.js, because
 * the repo is checked out under work/chadtube). Serve from there and every
 * /_next/static/* request 404s: the page renders unstyled and React never
 * hydrates.
 *
 * This script locates the deepest server.js under .next/standalone and
 * copies .next/static and public/ next to it, so the local production build
 * works no matter where the repo is checked out. (Vercel is unaffected —
 * its platform wires the build output up itself.)
 */
import { cpSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)); // repo root
const standaloneDir = join(root, ".next", "standalone");

/** Deepest server.js under .next/standalone (breadth-first, deepest last). */
function findServerJs(dir) {
  const out = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...findServerJs(p));
    else if (e.name === "server.js") out.push(p);
  }
  return out;
}

const candidates = findServerJs(standaloneDir).filter(
  (p) => !p.split(/[\\/]/).includes("node_modules")
);
if (!candidates.length) {
  console.error("[fix-standalone] no server.js found under .next/standalone — nothing to fix");
  process.exit(1);
}
// Deepest path wins among the non-node_modules copies: the path mirroring
// makes the app server the innermost one (e.g. work/chadtube/server.js).
const appDir = dirname(candidates.sort((a, b) => b.length - a.length)[0]);

for (const [from, to] of [
  [join(root, ".next", "static"), join(appDir, ".next", "static")],
  [join(root, "public"), join(appDir, "public")],
]) {
  if (!existsSync(from)) {
    console.error(`[fix-standalone] missing ${from} — did next build run?`);
    process.exit(1);
  }
  cpSync(from, to, { recursive: true, force: true });
  console.log(`[fix-standalone] ${from} -> ${to}`);
}
console.log(`[fix-standalone] server: ${join(appDir, "server.js")}`);
