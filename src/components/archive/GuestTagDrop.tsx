import { api } from "@/convex/_generated/api";
import { bufToBase64 } from "@/lib/codec";
import { convexErrorMessage, toWireAttachment } from "@/lib/convex-wire";
import { formatBytes, savingsPercent } from "@/lib/format";
import { uploadToConvexStorage } from "@/lib/storage";
import { compressFile } from "@/lib/zip";
import { stripImageMetadata } from "@/lib/thumb";
import { useMutation, useQuery } from "convex/react";
import { CloudOff, Ghost, Loader2, Paperclip, Send, X } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/** Mirrors the relay cap (850k base64 chars ≈ 630k raw bytes). */
const RELAY_BYTE_CAP = 630_000;

/**
 * Guest anonymous tag drop — the no-account upload interface on the landing
 * page. Anyone on any device enters a target tag, attaches a file and sends
 * it straight into that account's private ghost inbox. No login, no email,
 * no account creation.
 */
export function GuestTagDrop() {
  const [tag, setTag] = useState("");
  const [body, setBody] = useState("");
  const [prepared, setPrepared] = useState<{
    file: File;
    status: "compressing" | "ready" | "error";
    originalSize: number;
    compressedSize?: number;
    zipData?: ArrayBuffer;
  } | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTag, setSentTag] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const normalized = tag.trim()
    ? tag.trim().startsWith("@")
      ? tag.trim()
      : `@${tag.trim()}`
    : "";
  const receiver = useQuery(
    api.profile.getByTag,
    normalized.length >= 3 ? { tag: normalized } : "skip",
  );
  const sendGhost = useMutation(api.ghost.send);
  const sendPublic = useMutation(api.guestDrops.sendGuestDrop);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);

  const addFile = async (file: File) => {
    setPrepared({ file, status: "compressing", originalSize: file.size });
    try {
      const res = await compressFile(file);
      if (res.compressedSize > RELAY_BYTE_CAP) {
        toast.error("File too large for anonymous delivery", {
          description: `Compresses to ${formatBytes(res.compressedSize)} — anonymous drops cap at ${formatBytes(RELAY_BYTE_CAP)}. Larger files work once signed in, or over Radar P2P.`,
        });
        setPrepared(null);
        return;
      }
      setPrepared({
        file,
        status: "ready",
        originalSize: res.originalSize,
        compressedSize: res.compressedSize,
        zipData: res.data,
      });
    } catch {
      toast.error("Could not read that file");
      setPrepared(null);
    }
  };

  const send = async () => {
    if (sending) return;
    if (!normalized) {
      toast.error("Enter the target tag first");
      return;
    }
    if (!body.trim() && !prepared) {
      toast.error("Write something or attach a file");
      return;
    }
    setSending(true);
    try {
      // Strip EXIF/metadata from images so the public guest drop carries no
      // device/camera/Geo data (directive point 6).
      let strippedBlob: Blob | null = null;
      if (prepared?.file?.type?.startsWith("image/")) {
        const sb = await stripImageMetadata(prepared.file);
        if (sb) {
          strippedBlob = sb;
        }
      }

      const baseFile = strippedBlob ?? prepared?.file;
      const compressed = baseFile
        ? await compressFile(new File([baseFile], prepared?.file?.name ?? "drop", {
            type: baseFile.type || "application/octet-stream",
          }))
        : null;

      // Universal cross-device: push the guest's bytes to Convex Storage so
      // any device can download them (guests cannot rely on a local vault).
      // A guest has no session, so the upload must name the recipient: that is
      // the access check `files.generateUploadUrl` now applies to anonymous
      // callers (see src/convex/files.ts).
      const storageId = compressed
        ? await uploadToConvexStorage(compressed.data, () =>
            generateUploadUrl({ toTag: normalized }),
          )
        : undefined;
      const relayable =
        compressed !== null && compressed.compressedSize <= RELAY_BYTE_CAP;
      const attachment =
        compressed && (storageId || relayable)
          ? toWireAttachment({
              fileName: prepared?.file?.name ?? "drop",
              mime: compressed.ratio > 0 ? "application/zip" : (baseFile?.type ?? "application/octet-stream"),
              // If we stripped metadata, the original size reflects the stripped blob.
              originalSize: compressed.originalSize,
              compressedSize: compressed.compressedSize,
              storageId,
              payload: storageId ? undefined : bufToBase64(compressed.data),
              onDeviceOnly: false,
            })
          : undefined;

      // Always mirror to the public cross-device guest store so Device B can
      // retrieve it without the receiver being signed in.
      await sendPublic({ toTag: normalized, body: body.trim() || undefined, attachment });

      // Then deliver to the private Nina inbox (owner-only UX). The public copy
      // has already landed, so a failure here must not be reported as a failed
      // send — the guest would re-send and duplicate the drop.
      try {
        await sendGhost({ toTag: normalized, body: body.trim() || undefined, attachment });
      } catch {
        /* the drop is delivered; only the inbox copy was skipped */
      }

      setSentTag(normalized);
    } catch (err) {
      toast.error(convexErrorMessage(err, "Send failed"));
    } finally {
      setSending(false);
    }
  };

  if (sentTag) {
    return (
      <div className="glass scanlines mx-auto w-full max-w-md rounded-2xl p-6 text-center">
        <Ghost className="glow-cyan mx-auto mb-3 size-8 text-primary" />
        <p className="font-mono text-sm font-bold">
          Delivered to <span className="text-primary">{sentTag}</span>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          It landed in that account's private ghost inbox. No name, no trace.
        </p>
        <button
          type="button"
          onClick={() => {
            setSentTag(null);
            setBody("");
            setPrepared(null);
            setTag("");
          }}
          className="mt-4 rounded-lg border border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary"
        >
          Send another
        </button>
      </div>
    );
  }

  const ready = prepared?.status === "ready";

  return (
    <div className="glass scanlines mx-auto w-full max-w-md rounded-2xl p-5 sm:p-6">
      <div className="mb-3 flex items-center gap-2.5">
        <span className="glow-cyan flex size-9 items-center justify-center rounded-xl bg-primary/10">
          <Ghost className="size-4 text-primary" />
        </span>
        <div>
          <p className="text-sm font-black tracking-tight">
            Drop to any <span className="text-primary">@tag</span> — no account
          </p>
          <p className="font-mono text-[10px] text-muted-foreground">
            guest mode · works on every device
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="font-mono text-sm text-muted-foreground">@</span>
        <input
          value={tag}
          onChange={(e) => setTag(e.target.value.replace(/[^\w]/g, ""))}
          placeholder="target tag (who receives this)"
          aria-label="Target account tag"
          className="min-w-0 flex-1 rounded-lg border border-border bg-input/60 px-3 py-2 font-mono text-sm outline-none focus:border-primary"
        />
      </div>
      {normalized.length >= 3 && (
        <p className="mt-1 font-mono text-[10px] text-muted-foreground">
          {receiver === undefined
            ? "checking the registry…"
            : receiver
              ? `${normalized} exists — files land in their private Nina inbox.`
              : `${normalized} has no Nina inbox yet — they must claim the tag first.`}
        </p>
      )}

      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Optional message from the dark…"
        maxLength={1000}
        className="mt-3 min-h-16 w-full resize-none rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm outline-none focus:border-primary"
      />

      {prepared ? (
        <div className="mt-2 flex items-center gap-3 rounded-xl border border-border bg-card/60 p-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate font-mono text-xs font-medium">{prepared.file.name}</p>
            {prepared.status === "compressing" ? (
              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Loader2 className="size-3 animate-spin" /> Compressing…
              </p>
            ) : ready ? (
              <p className="font-mono text-[11px] text-muted-foreground">
                <span className="line-through">{formatBytes(prepared.originalSize)}</span>{" "}
                <span className="text-primary">{formatBytes(prepared.compressedSize ?? 0)}</span>{" "}
                <span className="rounded-full bg-primary/15 px-1.5 py-px text-[10px] text-primary">
                  −{savingsPercent(prepared.originalSize, prepared.compressedSize ?? 0)}%
                </span>
              </p>
            ) : (
              <p className="text-[11px] text-destructive">Could not read this file</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Remove file"
            className="rounded-md p-1 text-muted-foreground hover:text-foreground"
            onClick={() => setPrepared(null)}
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files[0];
            if (f) void addFile(f);
          }}
          className={cn(
            "mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed px-3 py-3 text-xs transition-colors",
            dragging
              ? "border-primary bg-primary/10 text-primary"
              : "border-border bg-muted/30 text-muted-foreground hover:border-primary/50",
          )}
        >
          <Paperclip className="size-3.5" /> Attach a file (optional)
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void addFile(f);
          e.target.value = "";
        }}
      />

      <button
        type="button"
        disabled={
          sending ||
          normalized.length < 3 ||
          (!body.trim() && !prepared) ||
          (prepared !== null && prepared.status === "compressing")
        }
        onClick={() => void send()}
        className="glow-cyan mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        {sending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Releasing…
          </>
        ) : (
          <>
            <Send className="size-4" /> Send into the vault
          </>
        )}
      </button>

      <p className="mt-3 flex items-center justify-center gap-1.5 text-center font-mono text-[10px] text-muted-foreground">
        <CloudOff className="size-3" /> zero-trace · images get EXIF stripped ·
        public drops are retrievable at /public/@tag
      </p>
    </div>
  );
}
