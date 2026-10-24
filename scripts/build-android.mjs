#!/usr/bin/env node
/**
 * Cross-platform Android build launcher.
 *
 * `cd android && ./gradlew assembleDebug` only works in a POSIX shell: Windows
 * shells need `gradlew.bat`, and npm scripts run under cmd.exe there. This
 * wrapper picks the right launcher, keeps the wrapper executable in POSIX
 * checkouts, and forwards every extra argument to Gradle.
 *
 * Usage: node scripts/build-android.mjs [assembleDebug|bundleRelease] [...args]
 *
 * Assumes `npx cap sync android` has already copied `dist/` into the project.
 */
import { chmodSync, existsSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const task = process.argv[2] ?? "assembleDebug";
const extra = process.argv.slice(3);
const androidDir = path.resolve("android");
const isWindows = process.platform === "win32";
const gradle = path.join(androidDir, isWindows ? "gradlew.bat" : "gradlew");

if (!existsSync(gradle)) {
  console.error(
    `[build-android] ${path.relative(process.cwd(), gradle)} is missing. Run \`npx cap sync android\` first.`,
  );
  process.exit(1);
}

if (!isWindows) {
  try {
    chmodSync(gradle, 0o755);
  } catch {
    /* a read-only checkout still often carries the exec bit from git */
  }
}

const child = spawn(gradle, [task, "--no-daemon", ...extra], {
  cwd: androidDir,
  stdio: "inherit",
  // A .bat launcher must be resolved by cmd.exe; the POSIX script is executed
  // directly so its shebang and environment are preserved.
  shell: isWindows,
  env: {
    ...process.env,
    // Keep Gradle's JVM inside the memory a CI runner comfortably provides.
    GRADLE_OPTS: process.env.GRADLE_OPTS ?? "-Xmx2g -Dorg.gradle.daemon=false",
  },
});

child.on("error", (error) => {
  console.error(`[build-android] could not start Gradle: ${error.message}`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    console.error(`[build-android] Gradle terminated by ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
