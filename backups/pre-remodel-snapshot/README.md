# Pre-Remodel Backup Snapshot — DO NOT MODIFY

This directory is a **frozen, protected copy** of The Archive exactly as it was
before the master remodel started.

- **Source commit:** `65bd12fb3b67d4be1461d270bc6434b9e87bb757` (`main`)
- **Git tag:** `pre-remodel-baseline`
- **Captured:** 2026-12-03
- **Contents:** every file tracked by Git at that commit (516 files) — source,
  Convex backend, styles, routes, config, scripts, native shells and the
  generated Convex bindings.

## Rules for the coding agent ("Free Buffy") and every future change

1. **No writes.** This folder has **zero permission** to be edited, overwritten,
   re-snapshotted, renamed, moved or deleted — during this remodel or any later
   feature push.
2. **`main` may advance; this snapshot does not.** Remodel commits and feature
   updates move `main` forward. The bytes in this folder and the
   `pre-remodel-baseline` tag stay pinned to the pre-remodel state.
3. **Restoring is a separate, explicit act.** Only run the restore script when
   the owner asks to go back. Restoring never edits the snapshot itself — it
   copies *out* of it.

## Verifying the snapshot is intact

```bash
cd backups/pre-remodel-snapshot
sha256sum -c MANIFEST.sha256
```

Any `FAILED` line means the snapshot was modified after capture.

## Restoring the pre-remodel app onto `main`

```bash
# 1. Confirm the snapshot is pristine
cd backups/pre-remodel-snapshot && sha256sum -c MANIFEST.sha256 && cd ../..

# 2. Dry run first (lists what would change, writes nothing)
node scripts/restore-pre-remodel.mjs --dry-run

# 3. Restore tracked files to the snapshot state
node scripts/restore-pre-remodel.mjs

# 4. Review, commit and push to main
git status
git add -A -- . ':!backups'
git commit -m "Restore the pre-remodel baseline onto main"
git push origin main
```

The restore script only ever writes paths that existed in the snapshot. It
leaves `backups/` untouched (it refuses to write inside it) and never deletes
files that the remodel added — remove those by hand if a byte-for-byte restore
is required.

## Branching from the baseline without touching it

```bash
git switch -c experiment/from-baseline pre-remodel-baseline
```

That creates a new branch at the pre-remodel commit; the snapshot folder and the
tag are unaffected. Alternatively copy this folder out to an ordinary working
checkout:

```bash
cp -a backups/pre-remodel-snapshot /tmp/archive-baseline-work
```

Never copy *into* `backups/pre-remodel-snapshot`.
