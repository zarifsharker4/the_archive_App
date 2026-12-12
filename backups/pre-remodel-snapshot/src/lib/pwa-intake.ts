/**
 * One landing strip for everything the operating system hands to The Archive.
 *
 * Three OS entry points all end up here:
 *
 *   • **Share target** — `share_target` in the manifest sends text/links to
 *     `/share`, which stages them and forwards to the dashboard.
 *   • **File handlers** — `file_handlers` launches `/dashboard?compose=1` with
 *     files in `LaunchParams`; the consumer below stages those `File` objects.
 *   • **Protocol handler** — `web+archive://…` opens `/open?target=%s`, which
 *     resolves the target to a route (see `resolveProtocolTarget`).
 *
 * The payload is held in module memory rather than `sessionStorage` because a
 * `File` cannot be serialised. If the dashboard (and therefore the composer)
 * is not mounted yet — a cold launch, or a signed-out user who still has to
 * authenticate — the intake waits as `pending` and is flushed to the first
 * subscriber, so a shared link survives the login round-trip.
 */

import {
  SHARE_PAYLOAD_ELEMENT_ID,
  decodeSharedFiles,
  parseSharePayloadJson,
} from "@/lib/share-target";

export type PwaIntakeSource = "share" | "file-handler" | "protocol";

export interface PwaIntake {
  title?: string;
  text?: string;
  url?: string;
  files?: File[];
  source: PwaIntakeSource;
}

type IntakeListener = (intake: PwaIntake) => void;

const listeners = new Set<IntakeListener>();
let pending: PwaIntake | null = null;

/** The server tolerates long captions; the composer is a short-form field. */
const CAPTION_LIMIT = 1000;

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Compose the caption a share or protocol launch should prefill.
 *
 * Text wins over title (sharing a page usually puts the selection in `text` and
 * the page title in `title`), and the URL is only appended when the shared text
 * does not already contain it — otherwise shared links arrive duplicated.
 */
export function buildIntakeCaption(intake: PwaIntake): string {
  const text = clean(intake.text);
  const title = clean(intake.title);
  const url = clean(intake.url);

  const parts: string[] = [];
  if (text) parts.push(text);
  else if (title) parts.push(title);
  if (url && !parts.some((part) => part.includes(url))) parts.push(url);

  return parts.join("\n\n").slice(0, CAPTION_LIMIT);
}

/**
 * Hand an intake to whoever is listening, or park it until someone is.
 * Staging twice (React StrictMode, a shared link opened twice) is harmless:
 * the last payload simply replaces the parked one.
 */
export function stagePwaIntake(intake: PwaIntake): void {
  const normalised: PwaIntake = {
    ...intake,
    files: intake.files?.length ? intake.files : undefined,
  };

  if (listeners.size === 0) {
    pending = normalised;
    return;
  }

  for (const listener of listeners) {
    try {
      listener(normalised);
    } catch (error) {
      console.warn("[pwa] intake listener failed", error);
    }
  }
}

/** Subscribe to intakes; a parked payload is delivered immediately. */
export function onPwaIntake(listener: IntakeListener): () => void {
  listeners.add(listener);
  if (pending) {
    const parked = pending;
    pending = null;
    try {
      listener(parked);
    } catch (error) {
      console.warn("[pwa] intake listener failed", error);
    }
  }
  return () => {
    listeners.delete(listener);
  };
}

/** True when a payload is waiting for a subscriber (used by the verify script). */
export function hasPendingIntake(): boolean {
  return pending !== null;
}

/**
 * Consume a POST share that the endpoint (or the service worker) answered with.
 *
 * A file share cannot ride in the query string, so `POST /api/share` replies
 * with the app shell plus a `<script type="application/json">` payload. Reading
 * it here — before React mounts — means the files exist as real `File` objects
 * by the time the composer subscribes, and a signed-out user still gets them
 * after the login detour. The element is removed so a later re-render (or a
 * history navigation back to the page) cannot stage the same share twice.
 */
export function stageDocumentShareIntake(doc: Document = document): boolean {
  const element = doc.getElementById(SHARE_PAYLOAD_ELEMENT_ID);
  if (!element) return false;

  const parsed = parseSharePayloadJson(element.textContent);
  element.remove();
  if (!parsed) return false;

  const files = decodeSharedFiles(parsed.files);
  stagePwaIntake({
    source: "share",
    title: parsed.title,
    text: parsed.text,
    url: parsed.url,
    files: files.length > 0 ? files : undefined,
  });
  return true;
}

/* ── File handlers ───────────────────────────────────────────────────────
 * `launchQueue` is only defined where file handling is supported (Chromium
 * desktop, installed). The params are queued per client until a consumer is
 * registered, so registering this after auth still receives the files the OS
 * launched us with.
 */

interface LaunchFileHandle {
  getFile: () => Promise<File>;
}

interface LaunchParamsLike {
  files?: LaunchFileHandle[];
  targetURL?: string;
}

interface LaunchQueueLike {
  setConsumer: (consumer: (params: LaunchParamsLike) => void) => void;
}

function launchQueue(): LaunchQueueLike | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as Window & { launchQueue?: LaunchQueueLike })
    .launchQueue;
  return candidate && typeof candidate.setConsumer === "function"
    ? candidate
    : null;
}

/** Whether this browser can hand files to the app at all. */
export function supportsFileHandling(): boolean {
  return launchQueue() !== null;
}

/**
 * Register the `launchQueue` consumer. Safe to call more than once — a second
 * call replaces the consumer, and params are not replayed twice.
 */
export function installLaunchQueueConsumer(): () => void {
  const queue = launchQueue();
  if (!queue) return () => {};

  queue.setConsumer((params) => {
    void (async () => {
      const handles = params.files ?? [];
      if (handles.length === 0) return;
      const files: File[] = [];
      for (const handle of handles) {
        try {
          files.push(await handle.getFile());
        } catch (error) {
          console.warn("[pwa] could not read a launched file", error);
        }
      }
      if (files.length === 0) return;
      stagePwaIntake({ files, source: "file-handler" });
    })();
  });

  return () => {
    // There is no `unsetConsumer`; an empty consumer parks nothing.
    queue.setConsumer(() => {});
  };
}

/* ── Protocol handler ────────────────────────────────────────────────────
 * `web+archive://…` links resolve to in-app routes. Only same-origin paths and
 * the two known deep-link shapes are accepted, so a crafted protocol URL can
 * never bounce a signed-in user to an attacker's origin.
 */

const TAG_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DROP_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** The canonical host is the only absolute origin we re-enter as a path. */
const TRUSTED_ORIGINS = new Set([
  "https://thearchiveapp.vercel.app",
]);

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Map a protocol target to an in-app route.
 *
 *   web+archive://drop/<id>   → /dashboard/drop/<id>
 *   web+archive://u/<tag>     → /dashboard/u/<tag>
 *   web+archive://tag/<tag>   → /public/<tag>
 *   https://thearchiveapp.vercel.app/dashboard/… → the same path
 *
 * Anything else returns `/`, the app's safe default.
 */
export function resolveProtocolTarget(raw: string | null | undefined): string {
  const target = decode(clean(raw)).trim();
  if (!target) return "/";

  const withoutScheme = target.replace(/^web\+archive:(\/\/)?/i, "");

  if (withoutScheme !== target) {
    const [head, ...rest] = withoutScheme.replace(/^\/+/, "").split(/[/?#]/);
    const tail = rest.join("/").replace(/[/?#].*$/, "");
    const kind = (head ?? "").toLowerCase();
    if (kind === "drop" && DROP_ID_PATTERN.test(tail)) {
      return `/dashboard/drop/${tail}`;
    }
    if ((kind === "u" || kind === "user" || kind === "profile") && TAG_PATTERN.test(tail)) {
      return `/dashboard/u/${tail}`;
    }
    if ((kind === "tag" || kind === "public") && TAG_PATTERN.test(tail)) {
      return `/public/${tail}`;
    }
    return "/";
  }

  try {
    const parsed = new URL(target, window.location.origin);
    if (parsed.origin !== window.location.origin && !TRUSTED_ORIGINS.has(parsed.origin)) {
      return "/";
    }
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    // A path must stay a path: no `//host` protocol-relative escapes.
    return path.startsWith("/") && !path.startsWith("//") ? path : "/";
  } catch {
    return "/";
  }
}
