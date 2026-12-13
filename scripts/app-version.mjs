/**
 * One source of truth for The Archive's Android version.
 *
 * The APK's `versionCode` has to grow on every build, otherwise Android treats
 * a new file as the same app and the in-app update check can never fire. The
 * build uses the git commit count as that number, because it is monotonic and
 * it is identical for the Vercel build and the GitHub Actions build of the same
 * commit — no extra file, no state to keep.
 *
 *   versionCode = `git rev-list --count HEAD`
 *   versionName = `1.0.<versionCode>`
 *
 * Used by:
 *   - `vite.config.ts`, which writes `/app-version.json` into every web build;
 *   - the Android workflow, which patches `android/app/build.gradle` before
 *     Gradle runs, so the installed app and the published JSON always agree.
 *
 * Run directly to patch the Gradle file:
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

/** Commit count of the checked-out branch. Falls back to 1 on a bare tree. */
function gitVersionCode() {
  try {
    const count = Number(
      execFileSync("git", ["rev-list", "--count", "HEAD"], {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim(),
    );
    return Number.isFinite(count) && count > 0 ? Math.floor(count) : 1;
  } catch {
    return 1;
  }
}

/**
 * The version this build carries.
 *
 * `VERSION_CODE` lets the workflow force a number if it ever needs to (for
 * example on a shallow checkout); otherwise the commit count is used.
 */
export function appVersion() {
  const forced = Number(process.env.VERSION_CODE);
  const versionCode =
    Number.isFinite(forced) && forced > 0 ? Math.floor(forced) : gitVersionCode();
  return {
    versionCode,
    versionName: `1.0.${versionCode}`,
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
