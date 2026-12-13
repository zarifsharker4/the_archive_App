/**
 * One source of truth for The Archive's Android version.
 *
 * The APK's `versionCode` has to grow on every build, otherwise Android treats
 * a new file as the same app and the in-app update check can never fire.
 *
 * The number is derived from the commit's timestamp (Unix minutes): it is
 * monotonic across commits, and it is identical for the Vercel build and the
 * GitHub Actions build of the same commit — Vercel checks out a shallow clone,
 * so a commit *count* would differ between the two, but the commit object and
 * its date are always present.
 *
 *   versionCode = floor(commit time / 60)
 *   versionName = 1.0.<YYYYMMDD>.<HHMM>   (commit time, UTC)
 *
 * Used by:
 *   - `vite.config.ts`, which writes `/app-version.json` into every web build;
 *   - the Android workflow, which patches `android/app/build.gradle` before
 *     Gradle runs, so the installed app and the published JSON always agree.
 *
 * Run directly to print the manifest, or to patch the Gradle file:
 *   node scripts/app-version.mjs
 *   node scripts/app-version.mjs --gradle
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Owner/repo that hosts the public release assets. */
export const RELEASE_OWNER = "zarifsharker4";
export const RELEASE_REPO = "the_archive_App";
/** Tag of the rolling release that always holds the newest APK. */
export const RELEASE_TAG = "apk-latest";
/** Asset name inside that release — must stay fixed for a stable URL. */
export const APK_ASSET = "TheArchive-android.apk";

export const APK_URL = `https://github.com/${RELEASE_OWNER}/${RELEASE_REPO}/releases/download/${RELEASE_TAG}/${APK_ASSET}`;
export const RELEASE_URL = `https://github.com/${RELEASE_OWNER}/${RELEASE_REPO}/releases/tag/${RELEASE_TAG}`;

/** Last commit, short form — shown in the JSON so a build can be traced. */
function gitCommit() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

/** Unix seconds of the commit. Falls back to "now" on a bare tree. */
function commitSeconds() {
  try {
    const seconds = Number(
      execFileSync("git", ["log", "-1", "--format=%ct"], {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim(),
    );
    if (Number.isFinite(seconds) && seconds > 0) return Math.floor(seconds);
  } catch {
    /* not a git checkout */
  }
  return Math.floor(Date.now() / 1000);
}

/** `20261213.0952` — the commit date, UTC, as an Android-legal version name. */
function readableStamp(seconds) {
  const iso = new Date(seconds * 1000).toISOString();
  return `${iso.slice(0, 10).replace(/-/g, "")}.${iso.slice(11, 13)}${iso.slice(14, 16)}`;
}

/**
 * The version this build carries.
 *
 * `VERSION_CODE` lets CI force a number if it ever needs to; otherwise the
 * commit time is used.
 */
export function appVersion() {
  const seconds = commitSeconds();
  const forced = Number(process.env.VERSION_CODE);
  const versionCode =
    Number.isFinite(forced) && forced > 0
      ? Math.floor(forced)
      : Math.floor(seconds / 60);
  return {
    versionCode,
    versionName: `1.0.${readableStamp(seconds)}`,
    commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || gitCommit(),
  };
}

/** The public version file the installed app reads from the live site. */
export function appVersionManifest(buildTime = new Date().toISOString()) {
  const { versionCode, versionName, commit } = appVersion();
  return {
    versionName,
    versionCode,
    buildTime,
    commit,
    apkUrl: APK_URL,
    releaseUrl: RELEASE_URL,
  };
}

/** Write `android/app/build.gradle` version fields to the computed version. */
export function stampGradleVersion(filePath = path.join(ROOT, "android/app/build.gradle")) {
  const { versionCode, versionName } = appVersion();
  const source = readFileSync(filePath, "utf8");
  const patched = source
    .replace(/versionCode\s+\d+/, `versionCode ${versionCode}`)
    .replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
  if (patched === source) {
    throw new Error(`versionCode/versionName markers not found in ${filePath}`);
  }
  writeFileSync(filePath, patched);
  return { versionCode, versionName };
}

// CLI: `node scripts/app-version.mjs --gradle`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--gradle")) {
    const stamped = stampGradleVersion();
    process.stdout.write(
      `android version -> ${stamped.versionName} (${stamped.versionCode})\n`,
    );
  } else {
    process.stdout.write(`${JSON.stringify(appVersionManifest(), null, 2)}\n`);
  }
}
