#!/usr/bin/env node
/**
 * iOS archive → .ipa.
 *
 * Wraps the same steps the iOS GitHub Actions job runs: xcodebuild against the
 * synced Capacitor project, then the standard `Payload/App.app` zip layout.
 * It must run on macOS with Xcode — an iOS binary cannot be produced anywhere
 * else — so on Linux/Windows it explains that instead of failing mid-compile.
 *
 * Signing: set IOS_DEVELOPMENT_TEAM (and install the certificate + profile) to
 * produce a device-signed .ipa. Without it the app is built unsigned, which is
 * still a complete bundle for re-signing or sideloading.
 *
 * Run: npm run ios:archive
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

if (process.platform !== "darwin") {
  console.error(
    "[build-ios] An iOS archive needs macOS with Xcode. On this platform run `npm run ios:build` to build and sync the web bundle, then use the iOS CI job or a Mac.",
  );
  process.exit(1);
}

const project = path.resolve("ios/App/App.xcodeproj");
if (!existsSync(project)) {
  console.error(
    "[build-ios] ios/App/App.xcodeproj is missing — run `npx cap sync ios` first.",
  );
  process.exit(1);
}

const team = (process.env.IOS_DEVELOPMENT_TEAM ?? "").trim();
const derived = path.resolve("ios/build");
const args = [
  "-project",
  project,
  "-scheme",
  "App",
  "-configuration",
  "Release",
  "-destination",
  "generic/platform=iOS",
  "-derivedDataPath",
  derived,
  "-allowProvisioningUpdates",
];

if (team) {
  args.push(`DEVELOPMENT_TEAM=${team}`, "CODE_SIGN_STYLE=Automatic");
} else {
  console.log(
    "[build-ios] No IOS_DEVELOPMENT_TEAM set — producing an unsigned .app.",
  );
  args.push(
    "CODE_SIGNING_ALLOWED=NO",
    "CODE_SIGNING_REQUIRED=NO",
    "CODE_SIGN_IDENTITY=",
    "PROVISIONING_PROFILE_SPECIFIER=",
  );
}

args.push("build");

const build = spawnSync("xcodebuild", args, { stdio: "inherit" });
if (build.error) {
  console.error(
    `[build-ios] could not start xcodebuild: ${build.error.message}`,
  );
  process.exit(1);
}
if (build.status !== 0) process.exit(build.status ?? 1);

// Locate the produced App.app (Release-iphoneos is the device product).
const products = path.join(derived, "Build", "Products");
let appPath = "";
if (existsSync(products)) {
  for (const configuration of readdirSync(products)) {
    const candidate = path.join(products, configuration, "App.app");
    if (existsSync(candidate)) {
      appPath = candidate;
      break;
    }
  }
}
if (!appPath) {
  console.error("[build-ios] xcodebuild finished but no App.app was produced.");
  process.exit(1);
}

// The bundle must carry the synced web assets, or the .ipa is an empty shell.
if (!existsSync(path.join(appPath, "public", "index.html"))) {
  console.error(
    "[build-ios] App.app has no public/index.html — run `npx cap sync ios` first.",
  );
  process.exit(1);
}

const stage = path.resolve("release/ios/Payload");
const output = path.resolve("release/the-archive-ios.ipa");
rmSync(path.dirname(stage), { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(appPath, path.join(stage, "App.app"), { recursive: true });

const zip = spawnSync(
  "ditto",
  ["-c", "-k", "--sequesterRsrc", "--keepParent", stage, output],
  { stdio: "inherit" },
);
if (zip.error || zip.status !== 0) {
  console.error("[build-ios] packaging the Payload into an .ipa failed.");
  process.exit(zip.status ?? 1);
}

console.log(`[build-ios] ${path.relative(process.cwd(), output)}`);
