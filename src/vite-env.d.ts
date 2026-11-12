/// <reference types="vite/client" />

/**
 * Deployment identifier injected at build time (see `vite.config.ts`).
 * Rendered in Settings so a live build can be identified without the dashboard.
 */
declare const __BUILD_STAMP__: string;
