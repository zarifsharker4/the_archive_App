import { jsPDF } from "jspdf";

export interface SlideToPdfOptions {
  /** Fit the slide inside the page (preserve aspect) or fill the page. */
  fit: "contain" | "cover";
  page: "auto" | "a4-portrait" | "a4-landscape";
  margin: number; // px at 96dpi, scaled onto the PDF
}

const A4 = { w: 210, h: 297 }; // mm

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
    const url = URL.createObjectURL(file);
    try {
      const img = await loadHtmlImage(url);
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;

      let pw: number;
      let ph: number;
      if (opts.page === "a4-portrait") {
        pw = A4.w;
        ph = A4.h;
      } else if (opts.page === "a4-landscape") {
        pw = A4.h;
        ph = A4.w;
      } else {
        // Auto page size mirrors the slide aspect at 96dpi → mm (1px = 0.2646mm)
        pw = (iw * 0.2646) / 1;
        ph = (ih * 0.2646) / 1;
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

      const margin = (opts.margin * 0.2646) / 1;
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

      doc.addImage(url, undefined, dx, dy, dw, dh, undefined, "FAST");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  if (!doc) throw new Error("Conversion failed");
  const blob = doc.output("blob");
  return { blob, fileName: `tagdrop-slides-${Date.now()}.pdf` };
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not read ${src}`));
    img.src = src;
  });
}
