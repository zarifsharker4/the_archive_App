import JSZip from "jszip";
import { bytesToBlob } from "./codec";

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
 * payloads by 50–80%. Already-compressed media shows ~0% and is stored as-is.
 */
export async function compressFile(file: File): Promise<CompressionResult> {
  const buf = await file.arrayBuffer();
  const zip = new JSZip();
  zip.file(file.name, buf);
  const data = await zip.generateAsync({
    type: "arraybuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });
  const originalSize = buf.byteLength;
  const compressedSize = data.byteLength;
  return {
    data,
    originalSize,
    compressedSize,
    ratio: originalSize > 0 ? Math.max(0, 1 - compressedSize / originalSize) : 0,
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

/** Downloads a blob via a temporary anchor. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
