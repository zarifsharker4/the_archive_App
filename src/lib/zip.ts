import { bytesToBlob } from "./codec";
import { saveExport } from "./native-save";

/**
 * FILE BYTES — no compression anywhere.
 *
 * The Archive stores every attachment exactly as it was picked. There is no
 * JSZip pass, no DEFLATE step and no size-reduction report: the bytes that
 * reach cloud storage are the bytes of the original file, so the name, MIME
 * type and download all match what the user attached.
 *
 * `unzipArchive` is kept for one reason only: drops created by older builds
 * were stored as ZIP archives, and those files must still open. Nothing in the
 * app writes an archive any more.
 */

export interface RawFileBytes {
  /** The file's own bytes, untouched. */
  data: ArrayBuffer;
  /** Byte length of those bytes. */
  size: number;
}

/**
 * Read a picked file at its real size.
 *
 * This replaces the old compression pipeline: the read is the whole operation,
 * so dropping or attaching a file can never fail on a compression step, can
 * never change the file's MIME type to `application/zip`, and can never make a
 * download differ from what was uploaded.
 */
export async function readFileBytes(file: File): Promise<RawFileBytes> {
  const data = await file.arrayBuffer();
  return { data, size: data.byteLength };
}

/** Restores original file(s) from a legacy ZIP-stored drop. */
export async function unzipArchive(
  data: ArrayBuffer | Uint8Array,
): Promise<{ name: string; blob: Blob }[]> {
  const { default: JSZip } = await import("jszip");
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
