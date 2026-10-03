import { jsPDF } from "jspdf";

export interface SlideToPdfOptions {
  /** Fit the slide inside the page (preserve aspect) or fill the page. */
  fit: "contain" | "cover";
  page: "auto" | "a4-portrait" | "a4-landscape";
  margin: number; // px at 96dpi, scaled onto the PDF
}

const A4 = { w: 210, h: 297 }; // mm
const MAX_RASTER = 2400; // keep canvas memory sane on lab PCs

/** data URL (JPEG) + explicit dims — jsPDF-safe and smaller than raw PNG. */
async function rasterize(
  file: File,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not read ${file.name}`));
      el.src = url;
    });
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const scale = Math.min(1, MAX_RASTER / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return { dataUrl: canvas.toDataURL("image/jpeg", 0.88), width: iw, height: ih };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Combines presentation slides / screenshots / images into a single formatted
 * PDF — built for lab PCs: everything runs client-side via jsPDF.
 */
export async function slidesToPdf(
  files: File[],
  opts: SlideToPdfOptions,
): Promise<{ blob: Blob; fileName: string }> {
  if (files.length === 0) throw new Error("Add at least one slide");

  let doc: jsPDF | null = null;

  for (const file of files) {
    const { dataUrl, width: iw, height: ih } = await rasterize(file);

    let pw: number;
    let ph: number;
    if (opts.page === "a4-portrait") {
      pw = A4.w;
      ph = A4.h;
    } else if (opts.page === "a4-landscape") {
      pw = A4.h;
      ph = A4.w;
    } else {
      // Auto page mirrors the slide aspect (96dpi → mm, 1px = 0.2646mm)
      pw = iw * 0.2646;
      ph = ih * 0.2646;
    }

    if (!doc) {
      doc = new jsPDF({
        orientation: pw >= ph ? "landscape" : "portrait",
        unit: "mm",
        format: [pw, ph],
      });
    } else {
      doc.addPage([pw, ph], pw >= ph ? "landscape" : "portrait");
    }

    const margin = opts.margin * 0.2646;
    const availW = pw - margin * 2;
    const availH = ph - margin * 2;
    const scale =
      opts.fit === "cover"
        ? Math.max(availW / iw, availH / ih)
        : Math.min(availW / iw, availH / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (pw - dw) / 2;
    const dy = (ph - dh) / 2;

    doc.addImage(dataUrl, "JPEG", dx, dy, dw, dh, undefined, "FAST");
  }

  if (!doc) throw new Error("Conversion failed");
  const blob = doc.output("blob");
  return { blob, fileName: `archive-slides-${Date.now()}.pdf` };
}

/**
 * Typeset a plain-text transcript as a paginated A4 PDF (Specification
 * Section 7). Wraps on word boundaries, paginates on overflow, and measures
 * real glyph widths so nothing runs off the page.
 */
export async function textToPdf(
  title: string,
  body: string,
  meta: { subtitle?: string } = {},
): Promise<{ blob: Blob; fileName: string }> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const margin = 18;
  const pageW = A4.w;
  const pageH = A4.h;
  const contentW = pageW - margin * 2;
  const lineH = 5.4;
  let y = margin;

  const newPage = () => {
    doc.addPage([pageW, pageH], "portrait");
    y = margin;
  };

  // Header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(17, 17, 17);
  const titleLines = doc.splitTextToSize(title, contentW) as string[];
  for (const line of titleLines) {
    doc.text(line, margin, y);
    y += 8;
  }
  if (meta.subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(110, 110, 110);
    for (const line of doc.splitTextToSize(meta.subtitle, contentW) as string[]) {
      doc.text(line, margin, y);
      y += 5;
    }
  }
  y += 3;
  doc.setDrawColor(200, 200, 200);
  doc.line(margin, y, pageW - margin, y);
  y += 8;

  // Body — word-wrapped, paginated.
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(25, 25, 25);
  const paragraphs = body.split("\n");
  for (const para of paragraphs) {
    if (y + lineH > pageH - margin) newPage();
    if (!para.trim()) {
      y += lineH * 0.6;
      continue;
    }
    const lines = doc.splitTextToSize(para, contentW) as string[];
    for (const line of lines) {
      if (y + lineH > pageH - margin) newPage();
      doc.text(line, margin, y);
      y += lineH;
    }
  }

  const blob = doc.output("blob");
  const safe = title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "transcript";
  return { blob, fileName: `${safe}-${Date.now()}.pdf` };
}

/** Trigger a browser download for any blob. */
export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on the next tick so Safari has time to start the download.
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
