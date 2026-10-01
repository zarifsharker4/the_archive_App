// Grid thumbnails are generated in-browser (canvas → JPEG dataURL) and stored
// as lightweight metadata so the global feed renders instantly without any
// server-side image processing.
export async function makeThumb(
  file: File,
  max = 512,
  quality = 0.72,
): Promise<string | undefined> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    return undefined;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const url = canvas.toDataURL("image/jpeg", quality);
    // Skip pathological thumbs (giant PNGs with no compression win).
    return url.length < 140_000 ? url : undefined;
  } catch {
    return undefined;
  }
}

export async function loadImage(src: string): Promise<HTMLImageElement> {
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image"));
    img.src = src;
  });
}
