/**
 * ALL-DOCUMENTS READER — the free, on-device document engine.
 *
 * Everything here runs in the browser: bytes never leave the device, no coin is
 * charged and no add-on is required. The module answers three questions for the
 * reader UI:
 *
 *   1. What kind of document is this? (`documentKind`)
 *   2. What text can we get out of it? (`readDocument`)
 *   3. How do we hand a document from one screen to another?
 *      (`stageReaderDocument` / `takeReaderDocument`)
 *
 * Supported directly: PDF (rendered), plain text, Markdown, code, HTML, JSON,
 * CSV/TSV and images. Office files are opened through their OOXML package
 * (DOCX / XLSX / PPTX are ZIP containers, so the text is extracted locally with
 * JSZip). Anything else — a legacy binary .doc, an archive, a video — degrades
 * to a clean, honest fallback card that still offers download and the OS reader.
 */
import JSZip from "jszip";
import { unwrapLegacyFile } from "./archive-unwrap";

export type DocumentKind =
  | "pdf"
  | "text"
  | "markdown"
  | "html"
  | "json"
  | "csv"
  | "code"
  | "word"
  | "sheet"
  | "slides"
  | "epub"
  | "image"
  | "binary";

export interface ReaderDocument {
  /** File name, extension included — drives every format decision. */
  name: string;
  /** Best-known MIME type. May be empty for a file the OS did not label. */
  mime: string;
  /** The original bytes, untouched. */
  bytes: ArrayBuffer;
  /** Where it came from (for the little breadcrumb in the header). */
  source?: string;
}

/** Kinds whose content is text we can show, edit and sign as text. */
const TEXT_KINDS: DocumentKind[] = ["text", "markdown", "html", "json", "csv", "code"];

const EXTENSION_KINDS: Record<string, DocumentKind> = {
  pdf: "pdf",
  docx: "word",
  docm: "word",
  dotx: "word",
  odt: "word",
  xlsx: "sheet",
  xlsm: "sheet",
  ods: "sheet",
  pptx: "slides",
  pptm: "slides",
  odp: "slides",
  epub: "epub",
  csv: "csv",
  tsv: "csv",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  html: "html",
  htm: "html",
  xhtml: "html",
  json: "json",
  txt: "text",
  text: "text",
  log: "text",
  rtf: "text",
  srt: "text",
  vtt: "text",
  env: "text",
  ini: "text",
  cfg: "code",
  conf: "code",
  toml: "code",
  yml: "code",
  yaml: "code",
  xml: "code",
  svg: "code",
  js: "code",
  mjs: "code",
  cjs: "code",
  ts: "code",
  tsx: "code",
  jsx: "code",
  py: "code",
  rb: "code",
  go: "code",
  rs: "code",
  java: "code",
  kt: "code",
  swift: "code",
  c: "code",
  h: "code",
  cpp: "code",
  hpp: "code",
  cs: "code",
  php: "code",
  sh: "code",
  bash: "code",
  zsh: "code",
  sql: "code",
  css: "code",
  scss: "code",
  less: "code",
  graphql: "code",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  avif: "image",
  bmp: "image",
};

export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  pdf: "PDF",
  text: "Text",
  markdown: "Markdown",
  html: "HTML",
  json: "JSON",
  csv: "CSV",
  code: "Code",
  word: "Word document",
  sheet: "Spreadsheet",
  slides: "Slides",
  epub: "EPUB book",
  image: "Image",
  binary: "File",
};

export function extensionOf(name: string): string {
  const match = /\.([^.\\/]+)$/.exec(name.trim());
  return match ? match[1].toLowerCase() : "";
}

/** Resolve a document's kind from its extension first, then its MIME type. */
export function documentKind(name: string, mime = ""): DocumentKind {
  const ext = extensionOf(name);
  if (ext && EXTENSION_KINDS[ext]) return EXTENSION_KINDS[ext];
  const type = (mime || "").toLowerCase();
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("text/markdown")) return "markdown";
  if (type.startsWith("text/html")) return "html";
  if (type.includes("json")) return "json";
  if (type.includes("csv")) return "csv";
  if (type.startsWith("text/")) return "text";
  if (
    type.includes("wordprocessingml") ||
    type.includes("opendocument.text") ||
    type === "application/msword"
  ) {
    return "word";
  }
  if (type.includes("spreadsheetml") || type.includes("opendocument.spreadsheet")) {
    return "sheet";
  }
  if (type.includes("presentationml") || type.includes("opendocument.presentation")) {
    return "slides";
  }
  return "binary";
}

export function isTextKind(kind: DocumentKind): boolean {
  return TEXT_KINDS.includes(kind);
}

export function isOfficeKind(kind: DocumentKind): boolean {
  return kind === "word" || kind === "sheet" || kind === "slides";
}

/** Bytes that contain NUL characters early on are almost certainly binary. */
export function looksBinary(bytes: ArrayBuffer): boolean {
  const view = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 4096));
  let nulls = 0;
  for (const byte of view) if (byte === 0) nulls += 1;
  return nulls > 4;
}

/**
 * Decode bytes as text. Honours the UTF-8 BOM and UTF-16 LE/BE BOMs so a
 * document saved by Windows Notepad still opens readable instead of mojibake.
 */
export function decodeText(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  if (view.length >= 2 && view[0] === 0xff && view[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(view.subarray(2));
  }
  if (view.length >= 2 && view[0] === 0xfe && view[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(view.subarray(2));
  }
  let text = new TextDecoder("utf-8").decode(view);
  if (text.includes("\u0000")) {
    // Some legacy exports are single-byte; latin1 keeps them readable.
    text = new TextDecoder("windows-1252").decode(view);
  }
  return text;
}

export function bytesToBlob(bytes: ArrayBuffer, mime: string): Blob {
  return new Blob([bytes], { type: mime || "application/octet-stream" });
}

export function textToBlob(text: string): Blob {
  return new Blob([text], { type: "text/plain;charset=utf-8" });
}

export function baseNameWithoutExtension(name: string): string {
  return name.replace(/\.[^./\\]+$/, "") || "document";
}

// ── Office (OOXML / ODF) text extraction, all local ────────────────────────

const ENTITY_MAP: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#39;": "'",
  "&nbsp;": " ",
};

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, ENTITY_MAP["&lt;"])
    .replace(/&gt;/g, ENTITY_MAP["&gt;"])
    .replace(/&quot;/g, ENTITY_MAP["&quot;"])
    .replace(/&apos;/g, ENTITY_MAP["&apos;"])
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/** Strip one XML fragment down to its visible text, keeping line breaks. */
function xmlInline(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<w:br\s*\/?>/g, "\n")
      .replace(/<w:tab\s*\/?>/g, "\t")
      .replace(/<w:cr\s*\/?>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

function xmlParagraphs(xml: string): string {
  return xml
    .replace(/<w:p[ >]/g, "\n<w:p ")
    .replace(/<a:p[ >]/g, "\n<a:p ")
    .replace(/<text:p[ >]/g, "\n<text:p ")
    .replace(/<w:br\s*\/?>/g, "\n")
    .replace(/<w:tab\s*\/?>/g, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extractWord(bytes: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const entry =
    zip.file("word/document.xml") ??
    zip.file("content.xml") ??
    Object.values(zip.files).find((file) => /document\.xml$/.test(file.name));
  if (!entry) throw new Error("This document has no readable text part.");
  const xml = await entry.async("string");
  return decodeEntities(xmlParagraphs(xml));
}

async function extractSheet(bytes: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);

  const sharedRaw = await zip.file("xl/sharedStrings.xml")?.async("string");
  const shared: string[] = [];
  if (sharedRaw) {
    for (const match of sharedRaw.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push(xmlInline(match[1]).trim());
    }
  }

  const sheets = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((a, b) => {
      const num = (value: string) => Number(/(\d+)\.xml$/.exec(value)?.[1] ?? 0);
      return num(a) - num(b);
    });

  if (sheets.length === 0) {
    // ODF spreadsheet: content.xml holds the rows as repeated <text:p> cells.
    const odf = await zip.file("content.xml")?.async("string");
    if (!odf) throw new Error("This spreadsheet has no readable sheet part.");
    return decodeEntities(xmlParagraphs(odf));
  }

  const lines: string[] = [];
  for (const sheetName of sheets.slice(0, 5)) {
    const raw = await zip.file(sheetName)?.async("string");
    if (!raw) continue;
    if (lines.length > 0) lines.push("");
    lines.push(`— ${sheetName.replace(/^.*\//, "").replace(/\.xml$/, "")} —`);
    for (const row of raw.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const cell of row[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cell[1];
        const body = cell[2];
        const rawValue = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
        const inline = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body)?.[1];
        if (/t="s"/.test(attrs)) cells.push(shared[Number(rawValue)] ?? "");
        else if (inline !== undefined) cells.push(xmlInline(inline));
        else cells.push(rawValue === "" ? "" : decodeEntities(rawValue));
      }
      if (cells.some((value) => value.trim() !== "")) lines.push(cells.join("\t"));
    }
  }
  return lines.join("\n").trim();
}

async function extractSlides(bytes: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const slides = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => {
      const num = (value: string) => Number(/(\d+)\.xml$/.exec(value)?.[1] ?? 0);
      return num(a) - num(b);
    });
  if (slides.length === 0) {
    const odf = await zip.file("content.xml")?.async("string");
    if (!odf) throw new Error("This deck has no readable slide part.");
    return decodeEntities(xmlParagraphs(odf));
  }
  const out: string[] = [];
  for (let index = 0; index < slides.length; index++) {
    const raw = await zip.file(slides[index])?.async("string");
    if (!raw) continue;
    out.push(`— Slide ${index + 1} —`);
    out.push(decodeEntities(xmlParagraphs(raw)));
  }
  return out.join("\n\n").trim();
}

// ── EPUB (a ZIP of XHTML chapters) ─────────────────────────────────────────

function epubTextOf(xhtml: string): string {
  return decodeEntities(
    xhtml
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote|pre)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n+/g, "\n\n")
      .trim(),
  );
}

async function extractEpub(bytes: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const texts: string[] = [];
  let opfPath: string | null = null;
  const container = await zip.file("META-INF/container.xml")?.async("string");
  if (container) {
    const match = /full-path="([^"]+)"/.exec(container);
    if (match) opfPath = match[1];
  }
  if (opfPath) {
    const opf = await zip.file(opfPath)?.async("string");
    if (opf) {
      const baseDir = opfPath.includes("/")
        ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1)
        : "";
      const manifest = new Map<string, string>();
      for (const item of opf.matchAll(/<item\b[^>]*>/gi)) {
        const tag = item[0];
        const id = /\bid="([^"]+)"/.exec(tag)?.[1];
        const href = /\bhref="([^"]+)"/.exec(tag)?.[1];
        if (id && href) manifest.set(id, href);
      }
      const spine: string[] = [];
      for (const item of opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/gi)) {
        spine.push(item[1]);
      }
      const order = spine.length > 0 ? spine : [...manifest.keys()];
      for (const id of order) {
        const href = manifest.get(id);
        if (!href) continue;
        let path = `${baseDir}${href}`.replace(/^\/+/, "");
        try {
          path = decodeURIComponent(path);
        } catch {
          /* keep the raw spelling */
        }
        const entry = zip.file(path) ?? zip.file(path.split("/").pop() ?? "");
        if (!entry) continue;
        const text = epubTextOf(await entry.async("string"));
        if (text) texts.push(text);
        if (texts.length >= 60) break;
      }
    }
  }
  if (texts.length === 0) {
    const docs = Object.keys(zip.files)
      .filter((name) => /\.(x?html?|xhtml)$/i.test(name))
      .sort();
    for (const name of docs.slice(0, 60)) {
      const raw = await zip.file(name)?.async("string");
      if (!raw) continue;
      const text = epubTextOf(raw);
      if (text) texts.push(text);
    }
  }
  return texts.join("\n\n").trim();
}

// ── Delimited text (CSV / TSV) ─────────────────────────────────────────────

export function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts: Array<[string, number]> = [
    [",", (firstLine.match(/,/g) ?? []).length],
    [";", (firstLine.match(/;/g) ?? []).length],
    ["\t", (firstLine.match(/\t/g) ?? []).length],
    ["|", (firstLine.match(/\|/g) ?? []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

/** RFC-4180-ish parser: quoted fields, escaped quotes, embedded newlines. */
export function parseDelimited(text: string, delimiter?: string): string[][] {
  const sep = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === sep) {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

export function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

// ── One entry point for "give me the text of this document" ────────────────

export interface ReadResult {
  kind: DocumentKind;
  /** Text to show, or null when the document is rendered some other way. */
  text: string | null;
  /** Why there is no text (shown as a calm note, never an error wall). */
  note?: string;
}

export async function readDocument(doc: ReaderDocument): Promise<ReadResult> {
  // Legacy drops wrap the real file in a ZIP; unwrap before choosing the kind.
  const unwrapped = await unwrapLegacyFile(doc.name, doc.mime, doc.bytes);
  const name = unwrapped.name;
  const mime = unwrapped.mime;
  const bytes = unwrapped.bytes;
  const kind = documentKind(name, mime);
  if (kind === "pdf" || kind === "image") return { kind, text: null };

  if (isTextKind(kind)) {
    if (looksBinary(bytes)) {
      return {
        kind: "binary",
        text: null,
        note: "This file is labelled as text but holds binary data, so it is shown as a file.",
      };
    }
    return { kind, text: decodeText(bytes) };
  }

  if (kind === "epub") {
    try {
      const text = await extractEpub(bytes);
      if (!text.trim()) {
        return {
          kind: "epub",
          text: null,
          note: "This EPUB has no readable text inside. Download it or use the OS reader.",
        };
      }
      return { kind: "epub", text };
    } catch {
      return {
        kind: "epub",
        text: null,
        note: "This EPUB could not be opened on this device. Download it or use the OS reader.",
      };
    }
  }

  if (isOfficeKind(kind)) {
    try {
      const text =
        kind === "word"
          ? await extractWord(bytes)
          : kind === "sheet"
            ? await extractSheet(bytes)
            : await extractSlides(bytes);
      if (!text.trim()) {
        return {
          kind,
          text: null,
          note: "This document's text layer is empty — it may be scans or shapes only. Use the OS reader for the original layout.",
        };
      }
      return { kind, text };
    } catch {
      return {
        kind,
        text: null,
        note: "This Office file could not be unpacked on this device. The original still downloads and opens in your system reader.",
      };
    }
  }

  return {
    kind: "binary",
    text: null,
    note: "This format has no readable text layer here. Download it or hand it to your device's document reader — both work from the ⋮ menu.",
  };
}

// ── Screen-to-screen handoff (Hawkins Archive → Reader) ────────────────────

let staged: ReaderDocument | null = null;

/** Park a document for the reader. Bytes stay in memory only. */
export function stageReaderDocument(doc: ReaderDocument): void {
  staged = doc;
}

/**
 * The document the reader should show.
 *
 * Deliberately non-consuming: the shell renders a mobile and a desktop copy of
 * the page, so the reader mounts twice for one opening. A consume-once handoff
 * was taken by whichever copy mounted first and left the visible copy empty.
 * Keeping the document also gives the reader a natural "resume last document"
 * behaviour for the rest of the session; only its bytes are held, never saved.
 */
export function takeReaderDocument(): ReaderDocument | null {
  return staged;
}

/** Drop the parked document (e.g. when the session closes). */
export function clearReaderDocument(): void {
  staged = null;
}

/** True when a document is waiting for the reader (used by the archive). */
export function hasStagedReaderDocument(): boolean {
  return staged !== null;
}
