// Grid thumbnails are generated in-browser (canvas → JPEG dataURL) and stored
// as lightweight metadata so the global feed renders instantly without any
// server-side image processing.

/**
 * Strip metadata (EXIF/main/secondary chunks) from an image before it leaves
 * the uploader's device. Operates on the pixel data only by re-encoding via
 * canvas → Blob, so device/camera/Geo/software tags are removed.
 */
export async function stripImageMetadata(
  file: File,
): Promise<Blob | null> {
  if (!file.type.startsWith("image/")) return null;
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const type = file.type === "image/png" || file.type === "image/svg+xml"
      ? "image/png"
      : "image/jpeg";
    const quality = type === "image/png" ? undefined : 0.82;
    return await new Promise((resolve) => {
      canvas.toBlob(
        (b) => resolve(b ?? null),
        type,
        quality,
      );
    });
  } catch {
    return null;
  }
}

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
