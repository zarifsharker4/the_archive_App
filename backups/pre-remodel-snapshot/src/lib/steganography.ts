/**
 * Steganography Image Shield — zero-knowledge LSB steganography.
 *
 * Hides arbitrary files inside standard PNG images by writing payload bits
 * into the least-significant bits of each color channel (3 bits per pixel —
 * the alpha channel is never touched, so transparency survives). The image
 * looks identical to the eye; only the pixel data carries the secret.
 *
 * Zero-knowledge: nothing ever leaves the browser. No keys, no server, no
 * network calls — the carrier image itself is the envelope.
 *
 * Note: carriers are always re-encoded as PNG. JPEG is lossy and would
 * destroy the embedded bits, so the shielded output is guaranteed
 * lossless PNG even when the input was a JPEG.
 */

const MAGIC = [0x41, 0x53, 0x54, 0x47]; // "ASTG" — Archive SteGo marker
const HEADER_BYTES = 12; // magic(4) + payloadLen u32 + nameLen u16 + flags u16 + …

export interface StegoResult {
  blob: Blob;
  capacityBytes: number;
  payloadBytes: number;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode that image"));
    img.src = src;
  });
}

async function readPixels(file: File): Promise<{
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  imageData: ImageData;
}> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { canvas, ctx, imageData };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Capacity: 3 writable LSBs per pixel (R, G, B — alpha untouched). */
function capacityBytesOf(pixels: Uint8ClampedArray): number {
  return Math.floor((pixels.length / 4) * 3 / 8);
}

function writeBits(pixels: Uint8ClampedArray, stream: Uint8Array): void {
  let bitPos = 0;
  for (let i = 0; i < stream.length; i++) {
    for (let b = 0; b < 8; b++) {
      const bit = (stream[i] >> b) & 1;
      const channel = bitPos % 3;
      const idx = Math.floor(bitPos / 3) * 4 + channel; // skip alpha (idx%4===3)
      pixels[idx] = (pixels[idx] & 0xfe) | bit;
      bitPos++;
    }
  }
}

function readBits(pixels: Uint8ClampedArray, byteCount: number, offsetBytes = 0): Uint8Array {
  const out = new Uint8Array(byteCount);
  let bitPos = offsetBytes * 8;
  for (let i = 0; i < byteCount; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) {
      const channel = bitPos % 3;
      const idx = Math.floor(bitPos / 3) * 4 + channel;
      byte |= (pixels[idx] & 1) << b;
      bitPos++;
    }
    out[i] = byte;
  }
  return out;
}

function toPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("PNG encode failed"))),
      "image/png",
    ),
  );
}

/** Embed `payload` into `carrier` and return a shielded PNG blob. */
export async function embedPayload(carrier: File, payload: File): Promise<StegoResult> {
  const { canvas, ctx, imageData } = await readPixels(carrier);
  const pixels = imageData.data;
  const capacityBytes = capacityBytesOf(pixels);

  const nameBytes = new TextEncoder().encode(payload.name);
  if (nameBytes.length > 255) throw new Error("File name too long to shield");

  const payloadBytes = new Uint8Array(await payload.arrayBuffer());
  const stream = new Uint8Array(HEADER_BYTES + nameBytes.length + payloadBytes.length);
  const view = new DataView(stream.buffer);
  stream.set(MAGIC, 0);
  view.setUint32(4, payloadBytes.length, true);
  view.setUint16(8, nameBytes.length, true);
  // 3 bytes of slack / future flags.
  stream.set(nameBytes, HEADER_BYTES);
  stream.set(payloadBytes, HEADER_BYTES + nameBytes.length);

  if (stream.length > capacityBytes) {
    throw new Error(
      `Payload too large: needs ${Math.ceil(stream.length / 1024)} KB, this image shields ${Math.ceil(capacityBytes / 1024)} KB. Pick a bigger image.`,
    );
  }

  writeBits(pixels, stream);
  ctx.putImageData(imageData, 0, 0);
  const blob = await toPngBlob(canvas);
  return { blob, capacityBytes, payloadBytes: stream.length };
}

/** Extract a previously shielded file from a PNG image. */
export async function extractPayload(carrier: File): Promise<{ name: string; data: Blob }> {
  const { imageData } = await readPixels(carrier);
  const pixels = imageData.data;

  const head = readBits(pixels, HEADER_BYTES);
  for (let i = 0; i < MAGIC.length; i++) {
    if (head[i] !== MAGIC[i]) {
      throw new Error("No Archive shield found in this image.");
    }
  }
  const view = new DataView(head.buffer);
  const payloadLen = view.getUint32(4, true);
  const nameLen = view.getUint16(8, true);
  if (nameLen === 0 || nameLen > 255 || payloadLen === 0) {
    throw new Error("Corrupted shield header.");
  }
  const capacityBytes = capacityBytesOf(pixels);
  if (HEADER_BYTES + nameLen + payloadLen > capacityBytes) {
    throw new Error("Corrupted shield: declared payload exceeds image capacity.");
  }

  const nameBytes = readBits(pixels, nameLen, HEADER_BYTES);
  const name = new TextDecoder().decode(nameBytes);
  const dataBytes = readBits(pixels, payloadLen, HEADER_BYTES + nameLen);
  return { name, data: new Blob([dataBytes.buffer as ArrayBuffer]) };
}
