import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import { bufToBase64 } from "@/lib/codec";
import { convexErrorMessage } from "@/lib/convex-wire";
import { formatBytes, kindIconOf } from "@/lib/format";
import { isValidPin, makePinHash } from "@/lib/pin";
import { makeThumb } from "@/lib/thumb";
import { uploadToConvexStorage } from "@/lib/storage";
import { mimeFromName } from "@/lib/archive-unwrap";
import { readFileBytes } from "@/lib/zip";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import {
  FileUp,
  Hash,
  Loader2,
  Lock,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/** Mirrors the server relay cap (850k base64 chars ≈ 630k raw bytes). */
const RELAY_BYTE_CAP = 630_000;
const SOFT_SIZE_WARN = 200 * 1024 * 1024;

/**
 * Parse the free-form tag field into the canonical list the backend stores.
 * Mirrors `normalizeTags` in `convex/posts.ts` so the pills preview matches
 * exactly what will be persisted.
 */
function parseTags(input: string): string[] {
  return Array.from(
    new Set(
      input
        .split(/[,\s]+/)
        .map((t) => t.trim().toLowerCase().replace(/^#+/, ""))
        .filter((t) => /^[a-z0-9_-]{1,24}$/.test(t)),
    ),
  ).slice(0, 12);
}

interface Prepared {
  id: string;
  file: File;
  status: "reading" | "ready" | "error";
  /** Real byte length — the file itself, never a rewritten archive. */
  size: number;
  thumb?: string;
  bytes?: ArrayBuffer;
  error?: string;
}

export default function Composer({
  open,
  onClose,
  preloadFiles,
  initialCaption,
  dmTag,
  dmGroupId,
  nonce,
}: {
  open: boolean;
  onClose: () => void;
  /** Files handed over by the OS or another surface (share sheet, file handler). */
  preloadFiles?: File[];
  /** Caption to start the session with — never overwrites user typing. */
  initialCaption?: string;
  /** Cerebro (1:1) recipient @tag. */
  dmTag?: string;
  /** Hellfire (group) recipient. Sent by id, so a group name is never a tag. */
  dmGroupId?: Id<"dmGroups">;
  nonce: number;
}) {
  const dmMode = Boolean(dmTag) || Boolean(dmGroupId);
  const createDrop = useMutation(api.posts.createDrop);
  const createTextPost = useMutation(api.posts.createTextPost);
  const sendMessage = useMutation(api.messages.sendMessage);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);

  const [mode, setMode] = useState<"media" | "text">("media");
  const [textBody, setTextBody] = useState("");
  const [queue, setQueue] = useState<Prepared[]>([]);
  const [caption, setCaption] = useState("");
  const [pinOn, setPinOn] = useState(false);
  const [pin, setPin] = useState("");
  const [reserve, setReserve] = useState(false);
  const [tagsInput, setTagsInput] = useState("");
  const [dragging, setDragging] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Fresh session each time the dialog opens. The reset is a render-time
  // state adjustment (sanctioned alternative to a synchronous setState in an
  // effect), so opening the dialog never commits a pass with the previous
  // session's queue, caption or PIN still visible.
  const [sessionNonce, setSessionNonce] = useState<number | null>(
    open ? nonce : null,
  );
  if (open && nonce !== sessionNonce) {
    setSessionNonce(nonce);
    setMode("media");
    setTextBody("");
    setQueue([]);
    setCaption(initialCaption ?? "");
    setPinOn(false);
    setPin("");
    setReserve(false);
    setTagsInput("");
  }

  // Ingesting preloaded files (a generated PDF, files the OS opened, the share
  // sheet's payload) is an async action, so it stays in an effect — once per
  // newly-opened session.
  const ingestedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!open || ingestedRef.current === nonce) return;
    ingestedRef.current = nonce;
    if (preloadFiles && preloadFiles.length > 0) void addFiles(preloadFiles);
  }, [open, nonce, preloadFiles]);

  async function addFiles(files: FileList | File[]) {
    const incoming = Array.from(files);
    for (const file of incoming) {
      if (file.size > SOFT_SIZE_WARN) {
        toast.warning("Large file", {
          description: `${file.name} is ${formatBytes(file.size)} — uploading it may take a while on this device.`,
        });
      }
    }
    const items: Prepared[] = incoming.map((file) => ({
      id: crypto.randomUUID(),
      file,
      status: "reading",
      size: file.size,
    }));
    setQueue((q) => [...q, ...items]);

    for (const item of items) {
      try {
        const [raw, thumb] = await Promise.all([
          readFileBytes(item.file),
          makeThumb(item.file),
        ]);
        setQueue((q) =>
          q.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  status: "ready",
                  size: raw.size,
                  bytes: raw.data,
                  thumb,
                }
              : x,
          ),
        );
      } catch {
        setQueue((q) =>
          q.map((x) =>
            x.id === item.id
              ? { ...x, status: "error", error: "Could not read that file" }
              : x,
          ),
        );
      }
    }
  }

  const ready = queue.filter((f) => f.status === "ready" && f.bytes);
  const totalSize = ready.reduce((s, f) => s + f.size, 0);
  const busy = queue.some((f) => f.status === "reading");
  const pinValid = !pinOn || isValidPin(pin);
  // A feed post can be text alone. With no attachment, the caption is written
  // into a small .txt drop so it is stored and downloadable exactly like any
  // other file — no schema change, and the Feed stays one posting surface.
  const noteOnly = !dmMode && ready.length === 0 && caption.trim().length > 0;
  const textMode = !dmMode && mode === "text";
  const canPublish = textMode
    ? textBody.trim().length > 0 && !publishing
    : (ready.length > 0 || noteOnly) && !busy && !publishing && pinValid;

  async function publish() {
    if (!canPublish) return;
    if (textMode) {
      setPublishing(true);
      try {
        await createTextPost({
          text: textBody.trim(),
          caption: caption.trim() || undefined,
          reserved: reserve,
          tags: parseTags(tagsInput),
        });
        toast.success(reserve ? "Shielded in your Personal Reserve" : "Text post published to The Feed");
        onClose();
      } catch (err) {
        toast.error("Post failed", {
          description: convexErrorMessage(err, "Try again"),
        });
      } finally {
        setPublishing(false);
      }
      return;
    }
    if (ready.length === 0 && !noteOnly) return;
    setPublishing(true);
    try {
      const targets: Array<{
        fileName: string;
        mime: string;
        size: number;
        bytes: ArrayBuffer;
        thumb?: string;
      }> = noteOnly
        ? [
            (() => {
              const text = caption.trim();
              const encoded = new TextEncoder().encode(text);
              const stamp = new Date()
                .toISOString()
                .slice(0, 16)
                .replace(/[:T]/g, "-");
              return {
                fileName: `note-${stamp}.txt`,
                mime: "text/plain",
                size: encoded.byteLength,
                bytes: encoded.buffer as ArrayBuffer,
                thumb: undefined,
              };
            })(),
          ]
        : ready.map((f) => ({
            fileName: f.file.name,
            mime: mimeFromName(f.file.name, f.file.type),
            size: f.size,
            bytes: f.bytes!,
            thumb: f.thumb,
          }));
      const count = targets.length;
      const totalTargetSize = targets.reduce((sum, f) => sum + f.size, 0);

      for (const f of targets) {
        const bytes = f.bytes;
        const relayable = bytes.byteLength <= RELAY_BYTE_CAP;
        // Mandatory cloud copy: a published drop must be reachable from any
        // device. First attempt, then one clean retry (the upload URL is
        // one-shot and its failures can be transient); when neither lands and
        // the inline relay cannot carry the bytes (oversized file), the drop
        // is NOT published at all — a half-published, unopenable drop is
        // exactly the failure this guard exists to prevent.
        let storageId = await uploadToConvexStorage(
          bytes,
          () => generateUploadUrl({}),
          f.mime,
        );
        if (!storageId) {
          storageId = await uploadToConvexStorage(
            bytes,
            () => generateUploadUrl({}),
            f.mime,
          );
        }
        if (!storageId && !relayable) {
          throw new Error(
            `Cloud upload failed for ${f.fileName} — nothing was published. Check your connection and try again; the file would otherwise be unreachable from any other device.`,
          );
        }
        const attachment = {
          fileName: f.fileName,
          mime: f.mime,
          originalSize: f.size,
          // Retained for schema compatibility: the stored size IS the real
          // size now, because nothing is compressed on the way in.
          compressedSize: f.size,
          storageId,
          // With storage in place (or a relayable inline payload as a
          // smaller-file fallback) the drop always carries a reachable copy.
          payload:
            storageId || !relayable ? undefined : bufToBase64(bytes),
          thumb: f.thumb,
          pinHash: pinOn ? makePinHash(pin) : undefined,
          // Not on-device-only anymore once the bytes live in Convex Storage.
          onDeviceOnly: !storageId && !relayable,
        };

        if (dmMode) {
          await sendMessage({
            // A Hellfire is addressed by id: its name is a label, never a @tag.
            toTag: dmGroupId ? undefined : dmTag,
            groupId: dmGroupId,
            body: caption.trim() || undefined,
            attachment,
          });
        } else {
          await createDrop({
            fileName: attachment.fileName,
            mime: attachment.mime,
            caption: caption.trim() || undefined,
            originalSize: attachment.originalSize,
            compressedSize: attachment.compressedSize,
            thumb: attachment.thumb,
            payload: attachment.payload,
            storageId: attachment.storageId,
            pinHash: attachment.pinHash,
            reserved: reserve,
            tags: parseTags(tagsInput),
            onDeviceOnly: attachment.onDeviceOnly,
          });
          // Bytes are already in Convex Cloud Storage — nothing is pinned to
          // this device, so there is no per-device vault copy to keep.
        }
      }

      toast.success(
        dmMode
          ? `Dropped ${count} file${count > 1 ? "s" : ""} to ${dmTag ?? "this Hellfire"}`
          : reserve
            ? `Shielded in your Personal Reserve (#pin)`
            : noteOnly
              ? "Note posted to The Feed"
              : `${count} drop${count > 1 ? "s" : ""} published to The Feed`,
        {
          description: `${formatBytes(totalTargetSize)} uploaded at full size`,
        },
      );
      onClose();
    } catch (err) {
      toast.error("Drop failed", {
        description: convexErrorMessage(err, "Try again"),
      });
    } finally {
      setPublishing(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !publishing && onClose()}>
      <DialogContent className="glass max-h-[90dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl p-6 sm:rounded-2xl">
        <DialogHeader className="space-y-1 text-left">
          <DialogTitle className="flex items-center gap-2 text-lg font-bold">
            <span className="glow-cyan flex size-7 items-center justify-center rounded-lg bg-primary/10">
              <Sparkles className="size-4 text-primary" />
            </span>
            {dmMode ? (
              <span>
                Drop to <span className="font-mono text-primary">{dmTag}</span>
              </span>
            ) : (
              "New Drop"
            )}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Files are uploaded at full size to universal cloud storage, so any
            device can download them exactly as you attached them. No
            per-device vault, no device capacity limit.
          </DialogDescription>
        </DialogHeader>

        {/* Media or pure text */}
        {!dmMode && (
          <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-0.5">
            {([["media", "Media"], ["text", "Text post"]] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                aria-pressed={mode === value}
                className={cn(
                  "flex-1 cursor-pointer rounded-md px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide transition-colors",
                  mode === value
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Dropzone */}
        {textMode ? (
          <div>
            <Textarea
              value={textBody}
              onChange={(e) => setTextBody(e.target.value.slice(0, 4000))}
              placeholder="Say something to The Feed…"
              aria-label="Text post body"
              className="min-h-40 resize-y bg-muted/40"
              maxLength={4000}
            />
            <p className="mt-1 text-right font-mono text-[10px] text-muted-foreground">
              {textBody.length}/4000
            </p>
          </div>
        ) : (
        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
          }}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-7 text-center transition-colors",
            dragging
              ? "border-primary bg-primary/10"
              : "border-border bg-muted/30 hover:border-primary/50 hover:bg-muted/50",
          )}
        >
          <FileUp className={cn("size-6", dragging ? "text-primary" : "text-muted-foreground")} />
          <p className="text-sm font-medium">
            {dragging ? "Release to ingest" : "Drag files or click to browse"}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Any format — APK, OBB, ZIP, RAR, PDF, JPG, DOCX, XLSX, MP4, MP3…
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        )}

        {/* Attachment queue */}
        {!textMode && queue.length > 0 && (
          <div className="space-y-2">
            {queue.map((item) => {
              const Icon = kindIconOf(item.file.type, item.file.name);
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-3 rounded-xl border border-border bg-card/60 p-2.5"
                >
                  {item.thumb ? (
                    <img
                      src={item.thumb}
                      alt=""
                      className="size-10 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <Icon className="size-4 text-muted-foreground" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-xs font-medium">
                      {item.file.name}
                    </p>
                    {item.status === "reading" && (
                      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Loader2 className="size-3 animate-spin" />
                        Reading…
                      </p>
                    )}
                    {item.status === "error" && (
                      <p className="text-[11px] text-destructive">{item.error}</p>
                    )}
                    {item.status === "ready" && (
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {formatBytes(item.size)}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={publishing}
                    onClick={() =>
                      setQueue((q) => q.filter((x) => x.id !== item.id))
                    }
                    className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                    aria-label={`Remove ${item.file.name}`}
                  >
                    <X className="size-4" />
                  </button>
                </div>
              );
            })}

            {ready.length > 1 && (
              <p className="px-1 text-right font-mono text-[11px] text-muted-foreground">
                total {formatBytes(totalSize)}
              </p>
            )}
          </div>
        )}

        {/* Caption / message */}
        {!textMode && <Textarea
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder={
            dmMode
              ? "Add a message…"
              : "Write a note, or caption your drop (optional)"
          }
          className="min-h-16 resize-none bg-muted/40"
          maxLength={1000}
        />}

        {/* PIN lock */}
        <div className="rounded-xl border border-border bg-muted/30 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Lock className={cn("size-4", pinOn ? "text-primary" : "text-muted-foreground")} />
              <div>
                <p className="text-sm font-medium">PIN lock</p>
                <p className="text-[11px] text-muted-foreground">
                  {dmMode
                    ? "Receiver must unlock with your 4-digit PIN"
                    : "Unlock requires your 4-digit PIN"}
                </p>
              </div>
            </div>
            <Switch checked={pinOn} onCheckedChange={setPinOn} />
          </div>
          {pinOn && (
            <div className="mt-3 flex justify-center">
              <InputOTP maxLength={4} value={pin} onChange={setPin}>
                <InputOTPGroup>
                  <InputOTPSlot index={0} />
                  <InputOTPSlot index={1} />
                  <InputOTPSlot index={2} />
                  <InputOTPSlot index={3} />
                </InputOTPGroup>
              </InputOTP>
            </div>
          )}
        </div>

        {/* Tag association (feed mode only) — one-tap filtering in the grid */}
        {!dmMode && (
          <div className="rounded-xl border border-border bg-muted/30 p-3">
            <div className="mb-1.5 flex items-center gap-2">
              <Hash className="size-4 text-muted-foreground" />
              <p className="text-sm font-medium">Tags</p>
              <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                comma or space separated
              </span>
            </div>
            <input
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="work, urgent, q3"
              className="w-full rounded-lg border border-border bg-input/60 px-3 py-2 font-mono text-xs outline-none focus:border-primary"
            />
            {parseTags(tagsInput).length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {parseTags(tagsInput).map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-0.5 rounded-full border border-primary/40 bg-primary/10 px-1.5 py-px font-mono text-[10px] text-primary"
                  >
                    <Hash className="size-2.5" />
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Personal Reserve (feed mode only) */}
        {!dmMode && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">
                  Personal Reserve <span className="font-mono text-primary">#pin</span>
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Keep it out of the feed, shield it from auto-purge
                </p>
              </div>
            </div>
            <Switch checked={reserve} onCheckedChange={setReserve} />
          </div>
        )}

        <Button
          className="w-full font-semibold"
          disabled={!canPublish}
          onClick={() => void publish()}
        >
          {publishing ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {dmMode ? "Sending…" : "Publishing…"}
            </>
          ) : dmMode ? (
            <>
              <Send className="size-4" />
              Send {ready.length > 1 ? `${ready.length} drops` : "drop"}
            </>
          ) : (
            <>
              <Sparkles className="size-4" />
              {textMode
                ? "Publish text post"
                : noteOnly
                  ? "Publish note"
                  : `Publish ${ready.length > 1 ? `${ready.length} drops` : "drop"}`}
            </>
          )}
        </Button>
        {!pinValid && (
          <p className="text-center text-xs text-destructive">
            Enter the full 4-digit PIN
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
