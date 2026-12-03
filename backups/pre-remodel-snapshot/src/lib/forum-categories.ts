/**
 * Forum category metadata — shared by the Convex backend and the browser.
 *
 * This used to live in `src/convex/forums.ts`, which imports
 * `./_generated/server`. The generated server module runs
 * `export const env = process.env` at module scope, so the moment the Forums UI
 * imported `CATEGORIES` from there the whole page bundle evaluated
 * `process.env` in the browser and threw `ReferenceError: process is not
 * defined` — the Forums screen crashed into the error boundary.
 *
 * The table therefore lives in this dependency-free module: the backend
 * re-exports it, the UI imports it directly, and no client chunk can pull a
 * server-only module in.
 */

export const CATEGORIES = [
  { slug: "assignment-help", name: "Assignment Help", description: "Academic writing & problem solving", kind: "global" as const, order: 10 },
  { slug: "mod-apks", name: "Mod APK Requests & Downloads", description: "Modified APKs, mirrors and version notes", kind: "global" as const, order: 20 },
  { slug: "feature-suggestions", name: "App Feature Suggestions", description: "Ideas, requests and feedback", kind: "global" as const, order: 30 },
  { slug: "tech-support", name: "General Tech Support", description: "Troubleshooting, setup and bugs", kind: "global" as const, order: 40 },
  { slug: "media-assets", name: "Media Assets", description: "Sounds, images, templates, references", kind: "global" as const, order: 50 },
  { slug: "hawkins", name: "Hawkins / Upside-Down", description: "Restricted sector — Thursday exclusives apply", kind: "hawkins" as const, order: 90 },
] as const;

export type ForumCategory = (typeof CATEGORIES)[number];
