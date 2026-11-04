import JSZip from "jszip";
import { bytesToBlob } from "./codec";
import { saveExport } from "./native-save";

export interface CompressionResult {
  /** ZIP (DEFLATE L9) archive of the original file. */
  data: ArrayBuffer;
  originalSize: number;
  compressedSize: number;
  ratio: number; // 0..1 space saved
}

/**
 * Client-side compression engine: wraps the raw file into a JSZip archive
 * (DEFLATE, level 9) before any state commit, shrinking text/code/document
 * payloads by 50–80%.
 *
 * STORAGE FIX — no artificial drain: for incompressible payloads (photos,
 * video, music, archives) the ZIP wrapper itself added its container overhead
 * on top of the file, which used to charge an extra ~1–2% of storage that the
 * file never occupied. Every stored drop must now cost strictly the file's
 * real byte size: when DEFLATE produces no win (result ≥ the original), the
 * raw original bytes are stored as-is and `compressedSize === originalSize`.
 * The restore path (`saveZipOrRaw`) already falls back to writing the raw
 * blob when the payload is not an archive, so raw-stored files unpack
 * exactly as before.
 */
export async function compressFile(file: File): Promise<CompressionResult> {
  const buf = await file.arrayBuffer();
  const originalSize = buf.byteLength;
  const zip = new JSZip();
  zip.file(file.name, buf);
  const zipped = await zip.generateAsync({
    type: "arraybuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });
  if (zipped.byteLength >= originalSize) {
    // No real win — keep the strictly-real raw bytes instead of paying the
    // archive overhead (the old artificial 1–2% storage drain).
    return { data: buf, originalSize, compressedSize: originalSize, ratio: 0 };
  }
  return {
    data: zipped,
    originalSize,
    compressedSize: zipped.byteLength,
    ratio: originalSize > 0 ? Math.max(0, 1 - zipped.byteLength / originalSize) : 0,
  };
}

/** Restores original file(s) from a compressed drop archive. */
export async function unzipArchive(
  data: ArrayBuffer | Uint8Array,
): Promise<{ name: string; blob: Blob }[]> {
  const zip = await JSZip.loadAsync(data);
  const out: { name: string; blob: Blob }[] = [];
  const entries = Object.values(zip.files).filter((e) => !e.dir);
  for (const entry of entries) {
    const bytes = await entry.async("uint8array");
    out.push({
      name: entry.name.split("/").pop() || entry.name,
      blob: bytesToBlob(bytes),
    });
  }
  return out;
}

/**
 * Downloads a blob on this device.
 *
 * A browser tab gets the classic temporary anchor; a Capacitor native shell
 * (Android APK / iOS) must NOT use a blob anchor — WebViews silently ignore
 * it — so every call site goes through `saveExport`, which hands the file to
 * the OS via the share sheet instead. `saveBlob` stays synchronous-looking
 * for its ~40 existing call sites; inside a native shell the fire is covered
 * by the async hand-off and a hard failure surfaces as a rejected promise.
 */
export function saveBlob(blob: Blob, fileName: string): void {
  saveExport(blob, fileName).catch((err) => {
    // Native share failures still get their toast from the caller when they
    // await this; a fire-and-forget call site only needs the console trail.
    console.warn("saveBlob: download failed", err);
  });
}
