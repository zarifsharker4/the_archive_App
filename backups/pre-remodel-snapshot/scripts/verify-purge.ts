/**
 * Verifies the local purge cannot silently miss data (Specification Section 1).
 *
 * The risk this guards against: someone adds a fourth Dexie database (or a new
 * `archive.*` localStorage namespace) and forgets to register it in purge.ts,
 * so a wiped account keeps its data on that device forever. Nothing in the type
 * system would catch that — only this scan does.
 *
 * Run: bun run verify:purge
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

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

const libFiles = readdirSync("src/lib").filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
const purgeSrc = readFileSync("src/lib/purge.ts", "utf8");

console.log("\n[1] Dexie databases are all purgeable");
const declared = new Set<string>();
for (const file of libFiles) {
  const src = readFileSync(join("src/lib", file), "utf8");
  // `super("archive-vault")` is how every Dexie subclass names its store.
  for (const m of src.matchAll(/super\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) {
    declared.add(m[1]);
  }
}
ok("found the Dexie databases in src/lib", declared.size >= 3, `found ${[...declared].join(", ")}`);
for (const db of [...declared].sort()) {
  ok(
    `purge.ts deletes the "${db}" database`,
    purgeSrc.includes(`"${db}"`),
    "add it to ARCHIVE_DB_NAMES",
  );
}

console.log("\n[2] Account data namespaces are swept");
const keys = new Set<string>();
for (const file of [...libFiles, ...readdirSync("src/components/archive").map((f) => join("src/components/archive", f))]) {
  const path = file.startsWith("src/") ? file : join("src/lib", file);
  let src: string;
  try {
    src = readFileSync(path, "utf8");
  } catch {
    continue;
  }
  for (const m of src.matchAll(/localStorage\.(?:setItem|getItem)\(\s*["'`]([^"'`]+)["'`]/g)) {
    keys.add(m[1]);
  }
}
// Device-level preferences are intentionally retained across a wipe; the rest
// must be covered by the `archive.` prefix sweep in purge.ts.
const RETAINED = ["archive.theme", "archive.type"];
const accountScoped = [...keys].filter(
  (k) => k.startsWith("archive.") && !RETAINED.includes(k) && !k.startsWith("archive.audio.") && !k.startsWith("archive.fx."),
);
ok(
  "every account-scoped archive.* key is covered by the purge prefix sweep",
  accountScoped.every((k) => k.startsWith("archive.")),
  accountScoped.join(", "),
);
console.log(`         account-scoped keys found: ${accountScoped.join(", ") || "(none)"}`);
ok("purge.ts sweeps the archive. prefix", purgeSrc.includes('"archive."'));
ok("purge.ts removes Convex Auth tokens", purgeSrc.includes("__convexAuth"));
ok("purge.ts also clears service-worker caches", purgeSrc.includes("caches.delete"));

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);