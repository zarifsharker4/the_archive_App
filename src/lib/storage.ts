import type { Id } from "@/convex/_generated/dataModel";

/**
 * Upload compressed file bytes to Convex Storage so ANY device — including
 * signed-out guests — can download the file cross-device.
 *
 * Returns the `storageId` to embed on the drop/message, or `undefined` if the
 * upload failed (callers fall back to the legacy inline payload / local vault).
 */
export async function uploadToConvexStorage(
  data: ArrayBuffer | Blob,
  generateUploadUrl: () => Promise<string>,
  mime?: string,
): Promise<Id<"_storage"> | undefined> {
  try {
    const uploadUrl = await generateUploadUrl();
    // Keep the file's real MIME type: the old hard-coded `application/zip`
    // made every uploaded video/audio refuse to play from cloud storage.
    const type =
      data instanceof Blob
        ? data.type || mime || "application/octet-stream"
        : mime || "application/octet-stream";
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    const res = await fetch(uploadUrl, {
      method: "POST",
      // The URL is one-shot and already authenticates, so send raw bytes.
      headers: {
        "Content-Type": blob.type || "application/octet-stream",
      },
      body: blob,
    });
    if (!res.ok) return undefined;
    const json = (await res.json()) as { storageId?: string };
    return json.storageId ? (json.storageId as Id<"_storage">) : undefined;
  } catch {
    return undefined;
  }
}

/** Fetch a stored file's bytes by its Convex Storage URL. */
export async function fetchStorageBytes(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Storage fetch failed (${res.status})`);
  return await res.arrayBuffer();
}
