/**
 * FILE HANDOFF — one place that decides how a shared file opens.
 *
 * Two routes, both free:
 *   - **Archive Documents**: the built-in reader (read, edit, sign, inspect).
 *   - **Open externally**: hand the bytes to the device. In the packaged
 *     desktop shell that is `shell.openExternal`; in a browser it is a blob URL
 *     opened in a new tab, with a download fallback when a popup blocker says
 *     no. A phone hands the blob to whichever app owns the type.
 *
 * Nothing here uploads, converts or stores the file: the bytes stay in memory
 * for the handoff only.
 */

export interface OpenableFile {
  name: string;
  mime?: string;
  bytes?: ArrayBuffer | null;
  /** A remote URL, when the file already lives in storage. */
  url?: string | null;
}

function safeName(name: string): string {
  return (name || "document").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 140);
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeName(name);
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Hand a file to the device.
 *
 * Returns how it was handed off so the caller can tell the user the truth:
 * `external` (a new tab took it), `download` (no tab was allowed, so the file
 * was saved) or `none` (nothing to hand over).
 */
export async function openFileExternally(
  file: OpenableFile,
): Promise<"external" | "download" | "none"> {
  const mime = file.mime || "application/octet-stream";

  if (file.url) {
    const opened = window.open(file.url, "_blank", "noopener,noreferrer");
    if (opened) return "external";
    window.location.assign(file.url);
    return "external";
  }
  if (!file.bytes) return "none";

  const blob = new Blob([file.bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const opened = window.open(url, "_blank", "noopener,noreferrer");
  if (opened) {
    // Give the new tab a full minute to read the blob before it is revoked.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return "external";
  }
  URL.revokeObjectURL(url);
  downloadBlob(blob, file.name);
  return "download";
}

/** Save a copy of the file (never a conversion, always the exact bytes). */
export function saveFileCopy(file: OpenableFile): boolean {
  if (file.url && !file.bytes) {
    const anchor = document.createElement("a");
    anchor.href = file.url;
    anchor.download = safeName(file.name);
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return true;
  }
  if (!file.bytes) return false;
  downloadBlob(new Blob([file.bytes], { type: file.mime || "application/octet-stream" }), file.name);
  return true;
}

/**
 * True when Archive Documents can render this type itself.
 *
 * The reader covers PDF, images, text, Markdown, code, CSV and the OOXML
 * office trio. Everything else (an APK, a ZIP, a video) still opens in the
 * reader's inspector: type, size, hash, package contents and a hex view, so
 * "open in Archive Documents" is never a dead end.
 */
export function archiveReadsIt(name: string, mime = ""): boolean {
  const lower = name.toLowerCase();
  const type = mime.toLowerCase();
  return (
    type.startsWith("text/") ||
    type === "application/pdf" ||
    type.startsWith("image/") ||
    type === "application/json" ||
    type === "application/xml" ||
    /\.(pdf|png|jpe?g|gif|webp|svg|bmp|txt|md|markdown|json|csv|tsv|log|ya?ml|xml|html?|css|js|jsx|ts|tsx|py|java|c|cpp|h|hpp|cs|go|rs|rb|php|sh|sql|ini|toml|docx|xlsx|pptx|epub)$/i.test(
      lower,
    )
  );
}
