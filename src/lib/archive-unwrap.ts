import JSZip from "jszip";

/**
 * Legacy drops were stored as a ZIP archive around the real file. New uploads
 * store the file bytes untouched. Every reader, player and "open in browser"
 * path passes its bytes through `unwrapLegacyFile` so a legacy drop opens as
 * the file it really is, with the right name and MIME type.
 */

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  flac: "audio/flac",
  aac: "audio/aac",
  pdf: "application/pdf",
  txt: "text/plain",
  text: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  csv: "text/csv",
  xml: "application/xml",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  apk: "application/vnd.android.package-archive",
  epub: "application/epub+zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
};

export function extensionOfName(name: string): string {
  const match = /\.([^.\\/]+)$/.exec((name ?? "").trim());
  return match ? match[1].toLowerCase() : "";
}

/** Best MIME type for a file name; keeps a useful given type when it has one. */
export function mimeFromName(name: string, given = ""): string {
  const ext = extensionOfName(name);
  const known = MIME_BY_EXT[ext];
  const clean = (given || "").toLowerCase();
  if (known && (!clean || clean === "application/octet-stream" || clean === "application/zip")) {
    return known;
  }
  return given || known || "application/octet-stream";
}

function toArrayBuffer(bytes: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) return bytes;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function isZipBytes(bytes: Uint8Array | ArrayBuffer): boolean {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view.length < 4) return false;
  if (view[0] !== 0x50 || view[1] !== 0x4b) return false;
  return (
    (view[2] === 0x03 && view[3] === 0x04) ||
    (view[2] === 0x05 && view[3] === 0x06) ||
    (view[2] === 0x07 && view[3] === 0x08)
  );
}

/** Archives that are legitimately ZIP containers and must never be unwrapped. */
const ARCHIVE_EXTS = new Set(["zip", "apk", "jar", "rar", "7z", "gz", "tar", "bz2"]);
/** Formats whose own file is a ZIP container (Office, EPUB, ODF). */
const ZIP_BASED_EXTS = new Set([
  "docx",
  "docm",
  "dotx",
  "xlsx",
  "xlsm",
  "pptx",
  "pptm",
  "epub",
  "odt",
  "ods",
  "odp",
]);

export interface UnwrappedFile {
  name: string;
  mime: string;
  bytes: ArrayBuffer;
  unwrapped: boolean;
}

/**
 * Unwrap a legacy single-file ZIP drop. Real archives and genuine Office/EPUB
 * containers come back untouched. Never throws: on any failure the original
 * bytes are returned.
 */
export async function unwrapLegacyFile(
  name: string,
  mime: string,
  bytes: Uint8Array | ArrayBuffer,
): Promise<UnwrappedFile> {
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const original: UnwrappedFile = {
    name,
    mime: mimeFromName(name, mime),
    bytes: toArrayBuffer(raw),
    unwrapped: false,
  };
  const ext = extensionOfName(name);
  if (!isZipBytes(raw) || ARCHIVE_EXTS.has(ext)) return original;
  try {
    const zip = await JSZip.loadAsync(raw);
    const entries = Object.values(zip.files).filter((entry) => !entry.dir);
    if (entries.length !== 1) return original;
    const entry = entries[0];
    const innerName = entry.name.split("/").pop() || entry.name;
    const innerExt = extensionOfName(innerName);
    if (!innerExt) return original;
    if (ZIP_BASED_EXTS.has(ext) && innerExt !== ext) return original;
    const innerBytes = await entry.async("uint8array");
    return {
      name: innerName,
      mime: mimeFromName(innerName, ""),
      bytes: toArrayBuffer(innerBytes),
      unwrapped: true,
    };
  } catch {
    return original;
  }
}
