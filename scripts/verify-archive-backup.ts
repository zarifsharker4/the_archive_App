/**
 * Behavioural check for the JSON backup/restore utilities (Module 2).
 *
 * Builds a real backup from a file stored in the IndexedDB vault, serialises
 * it, parses it back and restores it — asserting the bytes survive the
 * base64 round-trip and that a second import is a no-op.
 *
 * Run: bun --preload ./scripts/fake-idb-preload.ts scripts/verify-archive-backup.ts
 */

const { vault, saveVaultFile } = await import("../src/lib/vault");
const backup = await import("../src/lib/archive-backup");

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.error(`  FAIL ${name}`);
  }
}

// Seed the vault with one file whose bytes are easy to verify.
const bytes = new Uint8Array([1, 2, 3, 250, 251, 252]).buffer;
await saveVaultFile({
  name: "spec.bin",
  mime: "application/octet-stream",
  originalSize: 6,
  compressedSize: 6,
  data: bytes,
  reserved: false,
});

const drop = {
  postId: "post-1",
  fileName: "report.pdf",
  mime: "application/pdf",
  caption: "quarterly",
  originalSize: 1000,
  compressedSize: 400,
  tags: ["work", "q3"],
  reserved: true,
  createdAt: 42,
};

const archive = await backup.createArchiveBackup([drop], "@tester");
check("drop metadata captured", archive.drops.length === 1);
check("vault file captured", archive.vaultFiles.length === 1);
check("format marker set", archive.format === "the-archive-backup");

const text = backup.serializeArchiveBackup(archive);
const parsed = backup.parseArchiveBackup(text);
check("round-trip keeps drops", parsed.drops[0].postId === "post-1");
check("round-trip keeps tags", parsed.drops[0].tags.join(",") === "work,q3");
check("round-trip keeps tag", parsed.tag === "@tester");

// Wipe and restore.
await vault.files.clear();
check("vault emptied", (await vault.files.toArray()).length === 0);
const restored = await backup.restoreVaultFiles(parsed);
check("one file written", restored.written === 1);

const [file] = await vault.files.toArray();
const got = Array.from(new Uint8Array(file.data));
check("bytes survive base64 round-trip", got.join(",") === "1,2,3,250,251,252");
check("name preserved", file.name === "spec.bin");

// Idempotent re-import.
const again = await backup.restoreVaultFiles(parsed);
check("re-import is a no-op", again.written === 0 && again.skipped === 1);

// Bad input is rejected, not silently accepted.
let rejected = false;
try {
  backup.parseArchiveBackup("{\"format\":\"nope\"}");
} catch {
  rejected = true;
}
check("non-archive JSON rejected", rejected);

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
