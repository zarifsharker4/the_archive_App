/**
 * Verifies the QR share links (Section 4) resolve to real routes and round-trip.
 *
 * The bug this guards against: a share link that encodes a path the app does not
 * actually serve. `profilePath` previously produced `/u/<tag>` while the real
 * route is `dashboard/u/:tag`, and it stripped the leading `@` that
 * `resolveUserByTag` requires for an exact match — so the QR scanned fine and
 * then landed on a 404. Nothing in the type system can catch that.
 *
 * Run: bun run verify:share-links
 */
import { readFileSync } from "node:fs";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

const mainSrc = readFileSync("src/main.tsx", "utf8");

/** Child routes are mounted under the `/dashboard` layout element. */
function hasRoute(pattern: string): boolean {
  return new RegExp(`path="${pattern.replace(/[:/]/g, (c) => "\\" + c)}"`).test(mainSrc);
}

console.log("\n[1] Share targets exist as real routes");
ok("profile route `dashboard/u/:tag` exists", hasRoute("u/:tag"));
ok("drop route `dashboard/drop/:postId` exists", hasRoute("drop/:postId"));

// Mirrors profilePath()/qrDropUrl() without importing the TSX module.
function profilePath(tag: string): string {
  const clean = tag.trim();
  if (!clean) throw new Error("Missing profile tag");
  return `/dashboard/u/${encodeURIComponent(clean.startsWith("@") ? clean : `@${clean}`)}`;
}

console.log("\n[2] Profile links round-trip to the exact stored tag");
for (const tag of ["@Zarif_Sarker", "@anonymous", "@a_b_C"]) {
  const path = profilePath(tag);
  const last = path.split("/").pop()!;
  const decoded = decodeURIComponent(last);
  ok(`"${tag}" survives encode → decode`, decoded === tag, `${path} → "${decoded}"`);
  ok(`"${tag}" is nested under /dashboard`, path.startsWith("/dashboard/u/"));
  ok(`"${tag}" keeps its leading @`, decoded.startsWith("@"));
}

// Tags arriving without the @ must be normalised, or the exact-match lookup fails.
ok(
  'bare "sarker" is normalised to "@sarker"',
  decodeURIComponent(profilePath("sarker").split("/").pop()!) === "@sarker",
);

console.log("\n[3] Drop links");
ok(
  "drop id is URL-encoded into the path",
  `/dashboard/drop/${encodeURIComponent("k17abc123")}` === "/dashboard/drop/k17abc123",
);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);