#!/usr/bin/env node
/**
 * Restore the pre-remodel baseline from the protected snapshot.
 *
 * The snapshot in `backups/pre-remodel-snapshot/` is read-only by policy: this
 * script only ever READS from it and writes the restored files into the working
 * tree. It refuses to write inside `backups/`, so a restore can never mutate
 * the backup it is restoring from.
 *
 *   node scripts/restore-pre-remodel.mjs --dry-run   # show what would change
 *   node scripts/restore-pre-remodel.mjs             # write the files
 *
 * Files that the remodel added (and that are absent from the snapshot) are left
 * alone — delete them by hand for a byte-for-byte baseline.
 */
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const SNAPSHOT = join(ROOT, "backups", "pre-remodel-snapshot");
const MANIFEST = join(SNAPSHOT, "MANIFEST.sha256");

const dryRun = process.argv.includes("--dry-run");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

if (!statSync(SNAPSHOT, { throwIfNoEntry: false })?.isDirectory()) {
  console.error(`No snapshot found at ${relative(ROOT, SNAPSHOT)}`);
  process.exit(1);
}

// ── 1. Verify the snapshot against its manifest first ─────────────────────
const manifest = statSync(MANIFEST, { throwIfNoEntry: false })
  ? readFileSync(MANIFEST, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [hash, ...path] = line.split(/\s+/);
        return { hash, path: path.join(" ") };
      })
  : [];

const failures = manifest.filter(
  ({ hash, path }) => sha256(join(SNAPSHOT, path)) !== hash,
);
if (failures.length) {
  console.error(
    `Snapshot is NOT pristine — ${failures.length} file(s) differ from MANIFEST.sha256:`,
  );
  for (const f of failures.slice(0, 20)) console.error(`  ${f.path}`);
  console.error("Refusing to restore from a modified snapshot.");
  process.exit(1);
}
console.log(`Snapshot verified: ${manifest.length} files match MANIFEST.sha256`);

// ── 2. Copy every snapshot file back into the working tree ────────────────
const backupRoot = join(ROOT, "backups") + sep;
let restored = 0;
let unchanged = 0;

for (const file of walk(SNAPSHOT)) {
  const rel = relative(SNAPSHOT, file);
  if (rel === "MANIFEST.sha256" || rel === "README.md") continue;
  const target = join(ROOT, rel);
  if (target.startsWith(backupRoot)) continue; // never write inside backups/
  if (statSync(target, { throwIfNoEntry: false })?.isFile()) {
    if (sha256(target) === sha256(file)) {
      unchanged += 1;
      continue;
    }
  }
  restored += 1;
  if (dryRun) {
    console.log(`  would restore  ${rel}`);
    continue;
  }
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(file, target);
}

console.log(
  dryRun
    ? `Dry run: ${restored} file(s) would be restored, ${unchanged} already match.`
    : `Restored ${restored} file(s); ${unchanged} already matched.`,
);
if (!dryRun && restored > 0) {
  console.log(
    "Next: `git status`, then commit and push to main. The snapshot itself was not touched.",
  );
}
