/**
 * Wipe `dist` before a production build.
 *
 * The service-worker plugin rewrites `dist/sw.js` in place and fails the build
 * when its markers are already gone — which is exactly the state left behind by
 * a previous build. Starting every build from an empty output directory removes
 * that trap (and any asset a removed module no longer emits), on every platform
 * and without shelling out to `rm`/`rmdir`.
 */
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist", import.meta.url));
rmSync(dist, { recursive: true, force: true });
