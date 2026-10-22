import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

/**
 * Native-aware file save.
 *
 * The classic `a[download]` + blob: URL anchor works in every browser tab, but
 * an Android WebView — which is what the Capacitor APK really is — silently
 * ignores it for `blob:` URLs: the "Download PDF" tap does nothing, with no
 * error and no file. Electron and iOS WebViews have the same blind spot for
 * programmatic blob downloads.
 *
 * So `saveExport` branches on the shell:
 *   - **browser tab** → unchanged anchor download;
 *   - **Capacitor native** → flush the bytes to the app's cache directory with
 *     `Filesystem.writeFile` and open the system **share sheet** on the file
 *     URI — the user then saves it to Documents / Drive / sends it wherever.
 *     The cache directory needs no storage permission, and the share sheet is
 *     the standard Android hand-off (the plugin's Cache is exposed through a
 *     FileProvider, so no FileProvider wiring of our own is required).
 *
 * Every previous `saveBlob` / `downloadBlob` call site routes through this
 * helper, so one function fixes the silent-download failure for the Slide →
 * PDF Studio, drop downloads, voice-note exports, QR cards and VHS captures
 * all at once.
 */

/** Read a blob as raw base64 (no data: URL prefix) for Filesystem.writeFile. */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file bytes."));
    reader.onload = () => {
      const url = String(reader.result ?? "");
      const comma = url.indexOf(",");
      resolve(comma === -1 ? url : url.slice(comma + 1));
    };
    reader.readAsDataURL(blob);
  });
}

/** Cuts "my-report" / "slide.01" down to anything FUSE happily accepts. */
function sanitizeNativeName(fileName: string): string {
  return fileName.replace(/[^A-Za-z0-9._ ()-]/g, "_").slice(0, 120) || "archive-file";
}

/** Original browser-tab path: anchor download with a `download` attribute. */
function anchorSave(blob: Blob, fileName: string): void {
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

export async function saveExport(blob: Blob, fileName: string): Promise<void> {
  // `web` — desktop and mobile browser tabs keep the direct download.
  if (!Capacitor.isNativePlatform() || typeof document === "undefined") {
    anchorSave(blob, fileName);
    return;
  }

  const name = sanitizeNativeName(fileName);
  try {
    // Android Filesystem.writeFile wants base64 for binary data (UTF8 would
    // corrupt PDFs); access is app-scoped, so no storage permission is asked.
    const file = await Filesystem.writeFile({
      path: name,
      // Cache is transient by design: once the share sheet has the URI the
      // bytes live wherever the user saved them, and stale copies never pile
      // up inside the app's private storage.
      directory: Directory.Cache,
      // No `encoding`: with it unset the plugin treats `data` as base64 and
      // decodes it to raw bytes. Passing UTF8 here would wrap binary PDF bytes
      // in a string encode and corrupt the file.
      data: await blobToBase64(blob),
      recursive: true,
    });
    // The sheet is the only way an app-private file becomes user-reachable —
    // and on iOS it doubles as "Save to Files". If the user cancels the sheet
    // that is a deliberate no-op, not an error.
    await Share.share({
      title: name,
      url: file.uri,
      dialogTitle: `Save or send ${name}`,
    });
  } catch (err) {
    // Share cancelled is fine; anything else (plugin missing on an older OTA
    // bundle, cache full) still deserves a download attempt.
    if (err instanceof Error && /cancel(ed)?|aborted/i.test(err.message)) return;
    anchorSave(blob, fileName);
    throw err;
  }
}
