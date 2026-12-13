import { vlyPlugin } from "@vly-ai/integrations";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import {
  SHARE_ENDPOINT,
  SHARE_ROUTE,
  isEmptyShare,
  parseShareFormData,
  renderShareDocument,
  renderShareError,
} from "./src/lib/share-target";
import { appVersionManifest } from "./scripts/app-version.mjs";

/** Extensions that belong in the offline precache. */
const PRECACHE_EXTENSIONS = /\.(?:js|css|woff2?)$/;

/**
 * Injects the real deploy into `dist/sw.js`.
 *
 * `public/sw.js` is a static file, so without this step the service worker can
 * only learn about hashed bundles by fetching them at runtime — a first load
 * offline would fail. This plugin rewrites two markers after the bundle is
 * written:
 *
 *   `"__ARCHIVE_BUILD_ID__"` → a hash of the emitted asset names, which renames
 *   every cache so a deploy never mixes old and new shells.
 *   `@archive-precache`      → one quoted URL per emitted asset.
 *
 * A marker that cannot be found fails the build: shipping a service worker
 * that silently forgets to version itself would pin every user to a stale
 * cache forever.
 */
function archiveServiceWorker(): Plugin {
  let root = process.cwd();
  let outDir = "dist";

  return {
    name: "archive-service-worker",
    apply: "build",
    configResolved(config) {
      root = config.root;
      outDir = config.build.outDir;
    },
    closeBundle() {
      const resolvedOut = path.isAbsolute(outDir) ? outDir : path.join(root, outDir);
      const read = (dir: string, file: string) => {
        try {
          return readFileSync(path.join(dir, file), "utf8");
        } catch {
          return "";
        }
      };
      const swPath = path.join(resolvedOut, "sw.js");
      if (!existsSync(swPath)) {
        this.warn("dist/sw.js not found — service worker left unversioned");
        return;
      }

      const assets: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else if (PRECACHE_EXTENSIONS.test(entry.name)) {
            const relative = path.relative(resolvedOut, full).split(path.sep).join("/");
            assets.push(`/${relative}`);
          }
        }
      };
      const assetsDir = path.join(resolvedOut, "assets");
      if (existsSync(assetsDir)) walk(assetsDir);

      assets.sort();
      const source = readFileSync(swPath, "utf8");
      // The manifest and the offline page are precached too, and they are not
      // hashed by Vite — folding their bytes in means editing either one
      // re-versions the caches instead of leaving a stale copy installed. The
      // worker's own text is hashed *before* substitution (so this is not
      // circular): a cache-policy change also starts from a clean cache.
      const pwaSurface = ["manifest.webmanifest", "offline.html"]
        .map((file) => read(resolvedOut, file))
        .join("\n");
      const buildId = createHash("sha256")
        .update(`${assets.join("\n")}\n${pwaSurface}\n${source}`)
        .digest("hex")
        .slice(0, 12);
      const precache = assets.map((asset) => JSON.stringify(asset)).join(",\n  ");

      const transformed = source
        .replace('"__ARCHIVE_BUILD_ID__"', JSON.stringify(buildId))
        .replace("/* @archive-precache */", precache);

      if (transformed === source) {
        throw new Error(
          "sw.js markers were not replaced — the service worker would ship without a build id or precache list",
        );
      }

      writeFileSync(swPath, transformed);
      this.info(`service worker → build ${buildId}, ${assets.length} precached assets`);
    },
  };
}

/**
 * Writes `/app-version.json` into every web build.
 *
 * The installed Android app reads this file from the live site to learn which
 * APK is current. It is a plain public file on purpose: no token, no GitHub
 * login, no API call — the same values the Android workflow stamps into
 * `android/app/build.gradle`, so a build never disagrees with itself.
 */
function archiveAppVersion(): Plugin {
  let outDir = "dist";
  let root = process.cwd();

  return {
    name: "archive-app-version",
    apply: "build",
    configResolved(config) {
      root = config.root;
      outDir = config.build.outDir;
    },
    writeBundle() {
      const resolvedOut = path.isAbsolute(outDir) ? outDir : path.join(root, outDir);
      const manifest = appVersionManifest();
      writeFileSync(
        path.join(resolvedOut, "app-version.json"),
        `${JSON.stringify(manifest, null, 2)}\n`,
      );
      this.info(
        `app version → ${manifest.versionName} (${manifest.versionCode}), apk ${manifest.apkUrl}`,
      );
    },
  };
}

/**
 * Serves `POST /api/share` during `vite dev`.
 *
 * In production the share target is answered by `api/share.ts` (or, once the
 * app is installed, by the service worker). `vite` alone has no function
 * runtime, so without this a share posted to the dev server 404s and the
 * endpoint could only be tested after a deploy. The middleware is the same
 * code path the Edge Function uses, with the dev `index.html` as the shell.
 */
function archiveShareEndpoint(): Plugin {
  let root = process.cwd();

  return {
    name: "archive-share-endpoint",
    apply: "serve",
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "/").split("?")[0];
        if (pathname !== SHARE_ENDPOINT) {
          next();
          return;
        }

        if (req.method === "GET" || req.method === "HEAD") {
          res.statusCode = 303;
          res.setHeader("Location", SHARE_ROUTE);
          res.end();
          return;
        }
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.setHeader("Allow", "GET, HEAD, POST");
          res.end("Method Not Allowed");
          return;
        }

        void (async () => {
          const send = (status: number, body: string) => {
            res.statusCode = status;
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.setHeader("Cache-Control", "no-store");
            res.end(body);
          };

          try {
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(Buffer.from(chunk));
            const headers = new Headers();
            for (const [key, value] of Object.entries(req.headers)) {
              if (typeof value === "string") headers.set(key, value);
            }
            const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
              method: "POST",
              headers,
              body: Buffer.concat(chunks),
            });
            const outcome = await parseShareFormData(await request.formData());
            if (!outcome.ok) {
              send(outcome.status, renderShareError(outcome.status, outcome.message));
              return;
            }
            if (isEmptyShare(outcome.payload)) {
              send(
                400,
                renderShareError(400, "There was nothing in that share — attach a file, a link or some text."),
              );
              return;
            }
            const shell = readFileSync(path.join(root, "index.html"), "utf8");
            send(200, renderShareDocument(shell, outcome.payload));
          } catch (error) {
            this.error(`share endpoint failed: ${(error as Error).message}`);
            send(400, renderShareError(400, "The share arrived without a readable body. Try again."));
          }
        })();
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    vlyPlugin(),
    tailwindcss(),
    archiveServiceWorker(),
    archiveAppVersion(),
    archiveShareEndpoint(),
  ],
  define: {
    // Stamped into the bundle so the running deployment can be identified from
    // Settings alone. Vercel supplies the commit SHA; local builds say "dev".
    __BUILD_STAMP__: JSON.stringify(
      process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev",
    ),
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    // Force a single copy of React across all packages (including vlyPlugin).
    // Without this, @vly-ai/integrations can resolve its own React copy, which
    // triggers "Invalid hook call" errors at runtime.
    dedupe: ["react", "react/jsx-runtime", "react-dom", "react-dom/client"],
  },
  build: {
    // Enable source maps for better debugging (disable in production if needed)
    sourcemap: false,
    // Optimize chunk splitting
    rollupOptions: {
      output: {
        // Manual chunk splitting for better caching and lazy loading
        manualChunks: {
          // Vendor chunks for large libraries
          'react-vendor': ['react', 'react-dom', 'react-router'],
          'convex-vendor': ['convex'],
          // Large UI library chunks
          'radix-ui': [
            '@radix-ui/react-accordion',
            '@radix-ui/react-alert-dialog',
            '@radix-ui/react-avatar',
            '@radix-ui/react-checkbox',
            '@radix-ui/react-collapsible',
            '@radix-ui/react-context-menu',
            '@radix-ui/react-dialog',
            '@radix-ui/react-dropdown-menu',
            '@radix-ui/react-hover-card',
            '@radix-ui/react-label',
            '@radix-ui/react-menubar',
            '@radix-ui/react-navigation-menu',
            '@radix-ui/react-popover',
            '@radix-ui/react-progress',
            '@radix-ui/react-radio-group',
            '@radix-ui/react-scroll-area',
            '@radix-ui/react-select',
            '@radix-ui/react-separator',
            '@radix-ui/react-slider',
            '@radix-ui/react-switch',
            '@radix-ui/react-tabs',
            '@radix-ui/react-toggle',
            '@radix-ui/react-toggle-group',
            '@radix-ui/react-tooltip',
          ],
          // Heavy optional libraries - separate chunks for better lazy loading
          'framer-motion': ['framer-motion'],
          'charts': ['recharts'],
          'forms': ['react-hook-form', '@hookform/resolvers', 'zod'],
          // Tools that only a lazy route imports (Studio, Vault, the AI hub).
          // Splitting them keeps the first mobile paint free of the PDF engine,
          // the archive/zip writer and the carousel runtime.
          'pdf-vendor': ['pdfjs-dist', 'jspdf'],
          'media-vendor': ['jszip', 'dexie', 'qrcode', 'embla-carousel-react'],
        },
        // Optimize chunk size
        chunkFileNames: 'assets/[name]-[hash].js',
        entryFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
      },
    },
    // Increase chunk size warning limit for better chunking
    chunkSizeWarningLimit: 1000,
    // Target modern browsers for better optimization
    target: 'esnext',
    // Minify options - using esbuild (faster than terser)
    minify: 'esbuild',
  },
  // Optimize dependencies
  optimizeDeps: {
    // Only scan the app entry HTML; avoids crawling unrelated *.html files
    // if a legacy snapshot accidentally contains leaked package folders.
    entries: ['index.html'],
    include: [
      'react',
      'react/jsx-runtime',
      'react-dom',
      'react-dom/client',
      'react-router',
      '@convex-dev/auth/react',
      'framer-motion',
      // vlyPlugin() injects this import at serve time, so the dep scanner
      // never sees it. Without it here the first page load discovers it,
      // re-optimizes and full-reloads the preview mid-screenshot.
      '@vly-ai/integrations',
    ],
  },
  // Performance hints
  server: {
    // Bind to all interfaces so the browser runtime's server-ready event fires.
    host: true,
    port: 5173,
    // Freebuff's browser runtime requires HMR to stay off: the preview pane is
    // driven by the platform, and a live HMR socket makes the served HTML and
    // the compiled bundle drift apart mid-capture. This is dev-only and has no
    // effect on `vite build`, so the Vercel output is unaffected.
    hmr: false,
  },
});
