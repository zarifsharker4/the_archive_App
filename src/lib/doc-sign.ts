/**
 * DOCUMENT SIGNING — free, on-device, no account and no add-on.
 *
 * Two signature sources are supported:
 *   - typed  → rendered to a transparent PNG with a script-style font;
 *   - drawn  → the canvas strokes from the signature pad, used as-is.
 *
 * Two outputs are produced:
 *   - a PDF keeps its original pages (rasterised with pdfjs, laid back out at
 *     the same physical size with jsPDF) and the signature is placed on the
 *     chosen page in the chosen corner;
 *   - a text/Office document is typeset into a paginated A4 PDF with the
 *     signature block at the end. A plain-text signed copy is offered too, for
 *     anyone who wants to stay in .txt.
 */
import { jsPDF } from "jspdf";
import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { baseNameWithoutExtension, decodeText } from "./doc-reader";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export type SignatureStyle = "script" | "serif" | "mono";
export type SignatureCorner = "bottom-right" | "bottom-left" | "bottom-center" | "top-right";

export interface SignatureState {
  mode: "typed" | "drawn";
  /** Typed name — also the printed caption under a drawn signature. */
  text: string;
  style: SignatureStyle;
  /** PNG data URL of a drawn signature (mode === "drawn"). */
  dataUrl: string | null;
  /** Local ISO day shown under the signature. */
  date: string;
}

export const SIGNATURE_STYLES: Array<{ id: SignatureStyle; label: string; css: string }> = [
  { id: "script", label: "Script", css: "'Segoe Script', 'Brush Script MT', 'Snell Roundhand', cursive" },
  { id: "serif", label: "Formal", css: "'Times New Roman', Georgia, serif" },
  { id: "mono", label: "Technical", css: "'Courier New', monospace" },
];

export function signatureCss(style: SignatureStyle): string {
  return SIGNATURE_STYLES.find((item) => item.id === style)?.css ?? SIGNATURE_STYLES[0].css;
}

/** Render a typed name into a transparent PNG bigger than it needs to be. */
export function renderTypedSignature(text: string, style: SignatureStyle): string | null {
  const value = text.trim();
  if (!value) return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const fontSize = 96;
  const font = `${style === "script" ? "italic " : ""}${fontSize}px ${signatureCss(style)}`;
  ctx.font = font;
  const width = Math.ceil(ctx.measureText(value).width) + 48;
  const height = Math.ceil(fontSize * 1.6);
  canvas.width = Math.max(1, width);
  canvas.height = height;
  ctx.font = font;
  ctx.fillStyle = "#101010";
  ctx.textBaseline = "middle";
  ctx.fillText(value, 24, height / 2);
  return canvas.toDataURL("image/png");
}

/** The PNG the signer will place on the document, from either source. */
export function signatureImage(sig: SignatureState): string | null {
  if (sig.mode === "drawn") return sig.dataUrl;
  return renderTypedSignature(sig.text, sig.style);
}

function todayLabel(): string {
  return new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** Signature caption for text output (a .txt cannot hold the image). */
export function signatureTextBlock(sig: SignatureState): string {
  const name = sig.text.trim() || "Signed in The Archive";
  const drawn = sig.mode === "drawn" && sig.dataUrl ? " (drawn signature)" : "";
  return [
    "",
    "",
    "— Signed electronically —",
    `${name}${drawn}`,
    todayLabel(),
    "The Archive · built-in document reader",
  ].join("\n");
}

/** Append the signature block to a plain-text document. */
export function appendSignatureToText(text: string, sig: SignatureState): string {
  return `${text.replace(/\s+$/, "")}${signatureTextBlock(sig)}`;
}

// ── Shared drawing helpers ─────────────────────────────────────────────────

function a4Document(title: string): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  doc.setProperties({ title, creator: "The Archive · Document Reader" });
  return doc;
}

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 18;

/** Draw the signature image plus its caption, anchored at (x, y) in mm. */
function drawSignatureBlock(
  doc: jsPDF,
  image: string | null,
  caption: string,
  x: number,
  y: number,
  widthMm: number,
) {
  const imageWidth = Math.min(widthMm, PAGE_W - MARGIN * 2);
  const imageHeight = imageWidth * 0.34;
  doc.setDrawColor(190, 190, 190);
  doc.setLineWidth(0.3);
  doc.line(x, y, x + imageWidth, y);
  if (image) {
    doc.addImage(image, "PNG", x, y - imageHeight - 2, imageWidth, imageHeight, undefined, "FAST");
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(20, 20, 20);
    doc.text(caption, x, y - 5);
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(110, 110, 110);
  doc.text(`${caption} · signed ${todayLabel()}`, x, y + 5);
  doc.setTextColor(25, 25, 25);
}

/** Typeset text into an A4 PDF, then sign its last page. */
export function signedTextToPdf(title: string, body: string, sig: SignatureState): Blob {
  const doc = a4Document(title);
  const contentW = PAGE_W - MARGIN * 2;
  const lineH = 5.2;
  let y = MARGIN + 6;

  const newPage = () => {
    doc.addPage([PAGE_W, PAGE_H], "portrait");
    y = MARGIN;
  };

  if (title.trim()) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(17);
    for (const line of doc.splitTextToSize(title.trim(), contentW) as string[]) {
      doc.text(line, MARGIN, y);
      y += 7.5;
    }
    doc.setDrawColor(205, 205, 205);
    doc.line(MARGIN, y, PAGE_W - MARGIN, y);
    y += 7;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(25, 25, 25);

  const paragraphs = body.replace(/\r\n/g, "\n").split("\n");
  for (const paragraph of paragraphs) {
    if (y + lineH > PAGE_H - MARGIN - 42) newPage();
    if (!paragraph.trim()) {
      y += lineH * 0.5;
      continue;
    }
    for (const line of doc.splitTextToSize(paragraph, contentW) as string[]) {
      if (y + lineH > PAGE_H - MARGIN - 42) newPage();
      doc.text(line, MARGIN, y);
      y += lineH;
    }
  }

  // Signature sits at the end of the document, on its own page if it is tight.
  if (y > PAGE_H - MARGIN - 45) newPage();
  y += 8;
  drawSignatureBlock(
    doc,
    signatureImage(sig),
    sig.text.trim() || "Signed in The Archive",
    MARGIN,
    y + 16,
    Math.min(70, contentW),
  );

  return doc.output("blob");
}

// ── PDF signing ────────────────────────────────────────────────────────────

export type ProgressCallback = (done: number, total: number) => void;

/**
 * Flatten a PDF's pages into a new PDF and place the signature on the target
 * page. The page keeps its original physical size (PDF points → millimetres),
 * so print layout is unchanged.
 */
export async function signedPdf(
  bytes: ArrayBuffer,
  sig: SignatureState,
  opts: { corner?: SignatureCorner; targetPage?: number; onProgress?: ProgressCallback } = {},
): Promise<Blob> {
  const corner = opts.corner ?? "bottom-right";
  // pdfjs takes ownership of the buffer it is handed, so sign a clone.
  const source = await pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  const total = source.numPages;
  const target = opts.targetPage ?? total;
  const image = signatureImage(sig);

  let out: jsPDF | null = null;
  try {
    for (let index = 1; index <= total; index++) {
      const page = await source.getPage(index);
      const baseViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;

      const pageW = baseViewport.width * 0.3528;
      const pageH = baseViewport.height * 0.3528;

      if (!out) {
        out = new jsPDF({
          orientation: pageW >= pageH ? "landscape" : "portrait",
          unit: "mm",
          format: [pageW, pageH],
        });
        out.setProperties({ title: "Signed document", creator: "The Archive · Document Reader" });
      } else {
        out.addPage([pageW, pageH], pageW >= pageH ? "landscape" : "portrait");
      }

      out.addImage(
        canvas.toDataURL("image/jpeg", 0.9),
        "JPEG",
        0,
        0,
        pageW,
        pageH,
        undefined,
        "FAST",
      );

      if (index === target) {
        const width = Math.min(64, pageW * 0.42);
        const height = width * 0.34;
        const x =
          corner === "bottom-left"
            ? 12
            : corner === "bottom-center"
              ? (pageW - width) / 2
              : pageW - width - 12;
        const y = corner === "top-right" ? 12 : pageH - height - 20;

        // A very light plate keeps the signature legible over dense print.
        out.setFillColor(255, 255, 255);
        out.setDrawColor(200, 200, 200);
        out.setLineWidth(0.2);
        out.roundedRect(x - 3, y - 3, width + 6, height + 12, 1.5, 1.5, "FD");
        if (image) {
          out.addImage(image, "PNG", x, y, width, height, undefined, "FAST");
        } else {
          out.setFont("helvetica", "bold");
          out.setFontSize(11);
          out.setTextColor(20, 20, 20);
          out.text(sig.text.trim() || "Signed", x, y + height / 2);
        }
        out.setFont("helvetica", "normal");
        out.setFontSize(6.5);
        out.setTextColor(110, 110, 110);
        out.text(`${sig.text.trim() || "Signed"} · ${todayLabel()}`, x, y + height + 4);
      }

      opts.onProgress?.(index, total);
    }
  } finally {
    await source.loadingTask.destroy();
  }

  if (!out) throw new Error("This PDF has no pages to sign.");
  return out.output("blob");
}

/** Text of a PDF, used only to offer "copy text" on a signed/PDF document. */
export async function pdfText(bytes: ArrayBuffer): Promise<string> {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  let text = "";
  for (let index = 1; index <= doc.numPages; index++) {
    const page = await doc.getPage(index);
    const content = await page.getTextContent();
    for (const item of content.items) {
      if (!("str" in item)) continue;
      text += item.str + ("hasEOL" in item && item.hasEOL ? "\n" : "");
    }
    text += "\n\n";
  }
  await doc.loadingTask.destroy();
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** File name for a signed copy. */
export function signedFileName(name: string, kind: "pdf" | "txt"): string {
  return `${baseNameWithoutExtension(name)}-signed.${kind}`;
}

/** Decode a text document's bytes for the signer. */
export function textOfDocument(bytes: ArrayBuffer): string {
  return decodeText(bytes);
}
