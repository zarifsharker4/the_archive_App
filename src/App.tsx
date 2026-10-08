/**
 * ENTRY POINT NOTE
 *
 * `index.html` loads `/src/main.tsx`, and that file is the single render root
 * for The Archive (providers, gates, router and the PWA registration).
 *
 * This file used to hold a second, near-identical copy of that tree — a
 * `createRoot(...)` call with its own `<Routes>` table. Because only one of the
 * two routers was ever loaded, fixes applied here silently did nothing and the
 * live app kept its old routes (missing Grid modules, a `path="*"` 404 page).
 * It now intentionally mounts nothing: importing `@/App` can never start a
 * second React root or diverge from the real routes.
 *
 * Add routes in `src/main.tsx`.
 */
export {};
