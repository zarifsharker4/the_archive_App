/**
 * The file-sharing half of the PWA share target.
 *
 * `share_target` used to be a GET with `title`/`text`/`url` in the query string,
 * which a static host can serve for free but which cannot carry a file. Sharing
 * a photo or a PDF needs a POST with `multipart/form-data`, and a static build
 * has nowhere to put that body — so this module is the shared middle:
 *
 *   • `parseShareFormData()` turns a multipart body into a size-capped payload
 *     (files base64-encoded, everything validated).
 *   • `renderShareDocument()` takes the app shell and injects that payload as a
 *     `<script type="application/json">` block plus a one-line history rewrite,
 *     so the SPA boots on `/share` with the files already in hand.
 *   • `decodeSharedFiles()` is the browser half: it turns the base64 back into
 *     real `File` objects for the composer.
 *
 * The same three functions are used by `api/share.ts` (the deployed endpoint),
 * the Vite dev middleware and `scripts/verify-share-target.ts`, so the endpoint
 * behaviour is exercised outside the browser too.
 *
 * `public/sw.js` cannot import from here — it is a static file — so it keeps an
 * equivalent (smaller) implementation and a larger budget, because the worker
 * answers a share without a network round-trip.
 */

/** DOM id of the injected payload. Read once at boot, then removed. */
export const SHARE_PAYLOAD_ELEMENT_ID = "archive-share-payload";

/** The URL the manifest points `share_target.action` at. */
export const SHARE_ENDPOINT = "/api/share";

/** Where the app lands once the payload has been staged. */
export const SHARE_ROUTE = "/share";

export interface SharedFilePayload {
  name: string;
  type: string;
  size: number;
  lastModified: number;
  /** Standard base64 (no data-URL prefix). */
  data: string;
}

export interface SharedPayload {
  v: 1;
  source: "share";
  title?: string;
  text?: string;
  url?: string;
  files: SharedFilePayload[];
}

export interface ShareLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}

/**
 * The deployed endpoint is an Edge Function, whose request body is capped at
 * 4.5 MB. Base64 inflates by a third and multipart adds framing, so the file
 * budget is deliberately below that rather than being discovered at runtime.
 */
export const SHARE_LIMITS: ShareLimits = {
  maxFiles: 10,
  maxFileBytes: 3 * 1024 * 1024,
  maxTotalBytes: 4 * 1024 * 1024,
};

/** A caption the composer will happily accept. */
const TEXT_LIMIT = 4000;
/** File names are user data, not trusted markup. */
const NAME_LIMIT = 200;

export type ParseOutcome =
  | { ok: true; payload: SharedPayload }
  | { ok: false; status: number; message: string };

/** Base64 without blowing the argument limit on a large `String.fromCharCode`. */
export function encodeBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** Duck-typed so it works for the edge runtime's `File` as well. */
function asFile(value: unknown): File | null {
  if (!value || typeof value === "string") return null;
  const candidate = value as File;
  return typeof candidate.name === "string" &&
    typeof candidate.size === "number" &&
    typeof candidate.arrayBuffer === "function"
    ? candidate
    : null;
}

function readString(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim().slice(0, TEXT_LIMIT) : "";
}

function safeName(name: string): string {
  // Strip any path a misbehaving client might send; the composer only needs a
  // display name.
  return (name.split(/[\\/]/).pop() || "file").slice(0, NAME_LIMIT);
}

/**
 * Turn a multipart share body into a payload, or explain why it cannot be one.
 *
 * Every rejection is a real HTTP status: 400 for a body that is not a form, 413
 * for anything over the budget. The caller renders them as a page, so the user
 * sees why their share did not arrive instead of a white screen.
 */
export async function parseShareFormData(
  form: FormData,
  limits: ShareLimits = SHARE_LIMITS,
): Promise<ParseOutcome> {
  const payload: SharedPayload = { v: 1, source: "share", files: [] };

  const title = readString(form, "title");
  const text = readString(form, "text");
  const url = readString(form, "url");
  if (title) payload.title = title;
  if (text) payload.text = text;
  if (url) payload.url = url;

  const files: File[] = [];
  for (const value of form.values()) {
    const file = asFile(value);
    // An empty file input is sent as a zero-byte placeholder; it is not a share.
    if (file && file.size > 0) files.push(file);
  }

  if (files.length === 0) return { ok: true, payload };

  if (files.length > limits.maxFiles) {
    return {
      ok: false,
      status: 413,
      message: `Share up to ${limits.maxFiles} files at a time — ${files.length} were attached.`,
    };
  }

  const tooBig = files.find((file) => file.size > limits.maxFileBytes);
  if (tooBig) {
    return {
      ok: false,
      status: 413,
      message: `${safeName(tooBig.name)} is larger than the ${formatBytes(limits.maxFileBytes)} share limit. Get it onto the device and drop it in the app instead.`,
    };
  }

  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > limits.maxTotalBytes) {
    return {
      ok: false,
      status: 413,
      message: `Those files add up to ${formatBytes(total)} — the share limit is ${formatBytes(limits.maxTotalBytes)}.`,
    };
  }

  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    payload.files.push({
      name: safeName(file.name),
      type: file.type || "application/octet-stream",
      size: bytes.byteLength,
      lastModified: file.lastModified || Date.now(),
      data: encodeBase64(bytes),
    });
  }

  return { ok: true, payload };
}

/** A share with no files and no text would open an empty composer. */
export function isEmptyShare(payload: SharedPayload): boolean {
  return (
    payload.files.length === 0 &&
    !payload.title &&
    !payload.text &&
    !payload.url
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Serialise a payload for embedding in HTML.
 *
 * `<` is escaped so a shared file name containing `</script>` cannot close the
 * block early — a shared name is attacker-controlled text.
 */
function toScriptJson(payload: SharedPayload): string {
  return JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Inject the payload into a copy of the app shell.
 *
 * The history rewrite runs inline in `<head>`, before the (deferred) module
 * script, so React Router boots on `/share` and the OS-populated `/api/share`
 * URL never enters history — Back must not re-share.
 */
export function renderShareDocument(shell: string, payload: SharedPayload): string {
  const head =
    `<script id="${SHARE_PAYLOAD_ELEMENT_ID}" type="application/json">${toScriptJson(payload)}</script>` +
    `<script>try{history.replaceState(null,"","${SHARE_ROUTE}")}catch(e){}</script>`;
  return shell.includes("</head>")
    ? shell.replace("</head>", `${head}</head>`)
    : `${head}${shell}`;
}

/** A self-contained page for a share that could not be accepted. */
export function renderShareError(status: number, message: string): string {
  const safe = message
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#070203" />
<meta name="robots" content="noindex" />
<title>The Archive — share not accepted</title></head>
<body style="margin:0;min-height:100dvh;display:grid;place-items:center;background:#070203;color:#f5f5f5;font:16px/1.55 system-ui,sans-serif;padding:24px">
  <main style="max-width:26rem;text-align:center">
    <p style="font-size:12px;letter-spacing:0.28em;text-transform:uppercase;color:#9a9a9a;margin:0 0 12px">The Archive</p>
    <h1 style="font-size:20px;margin:0 0 10px">That share did not arrive</h1>
    <p style="color:#b9b9b9;font-size:14px;margin:0 0 20px">${safe}</p>
    <a href="/dashboard?compose=1" style="display:inline-block;border-radius:10px;border:1px solid #333;padding:10px 18px;color:#f5f5f5;text-decoration:none;font-size:14px">Open the drop composer</a>
  </main>
</body></html>`;
}

/** Turn the base64 payload back into `File`s the composer can attach. */
export function decodeSharedFiles(files: unknown): File[] {
  if (!Array.isArray(files)) return [];
  const out: File[] = [];
  for (const entry of files.slice(0, 32)) {
    if (!entry || typeof entry !== "object") continue;
    const file = entry as Partial<SharedFilePayload>;
    if (typeof file.data !== "string") continue;
    try {
      const bytes = decodeBase64(file.data);
      out.push(
        new File([bytes], safeName(String(file.name ?? "shared-file")), {
          type: typeof file.type === "string" && file.type ? file.type : "application/octet-stream",
          lastModified: typeof file.lastModified === "number" ? file.lastModified : Date.now(),
        }),
      );
    } catch (error) {
      console.warn("[pwa] could not restore a shared file", error);
    }
  }
  return out;
}

/** Validate a payload read back out of the DOM. */
export function parseSharePayloadJson(raw: string | null | undefined): SharedPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SharedPayload>;
    return {
      v: 1,
      source: "share",
      title: typeof parsed.title === "string" ? parsed.title : undefined,
      text: typeof parsed.text === "string" ? parsed.text : undefined,
      url: typeof parsed.url === "string" ? parsed.url : undefined,
      files: Array.isArray(parsed.files) ? (parsed.files as SharedFilePayload[]) : [],
    };
  } catch {
    return null;
  }
}
