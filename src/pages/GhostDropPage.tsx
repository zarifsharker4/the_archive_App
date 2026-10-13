import {
  GhostCard,
  useGhostCardExport,
  type GhostCardContent,
} from "@/components/archive/GhostCard";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import { bufToBase64 } from "@/lib/codec";
import {
  convexErrorMessage,
  toWireAttachment,
  type WireAttachment,
} from "@/lib/convex-wire";
import { formatBytes, kindIconOf, savingsPercent } from "@/lib/format";
import { makeThumb } from "@/lib/thumb";
import { compressFile } from "@/lib/zip";
import { uploadToConvexStorage } from "@/lib/storage";
import { useMutation, useQuery } from "convex/react";
import {
  CloudOff,
  FileText,
  Ghost,
  Loader2,
  Paperclip,
  Send,
  X,
} from "lucide-react";
import { createElement, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/** Mirrors the relay cap (850k base64 chars ≈ 630k raw bytes). */
const RELAY_BYTE_CAP = 630_000;
/** Anonymous drops travel through cloud storage, so they are no longer tiny. */
const MAX_ANON_BYTES = 25 * 1024 * 1024;

type Prepared = {
  file: File;
  status: "compressing" | "ready" | "error";
  originalSize: number;
  compressedSize?: number;
  thumb?: string;
  zipData?: ArrayBuffer;
};

export default function GhostDropPage() {
  const { tag = "" } = useParams();
  const normalized = tag.startsWith("@") ? tag : `@${tag}`;

  const receiver = useQuery(api.profile.getByTag, { tag: normalized });
  const sendGhost = useMutation(api.ghost.send);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);

  const [body, setBody] = useState("");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<GhostCardContent | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const { download, share, busy: rendering } = useGhostCardExport(cardRef);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFile = async (file: File) => {
    if (prepared) {
      toast.error("One file per ghost drop");
      return;
    }
    setPrepared({ file, status: "compressing", originalSize: file.size });
    try {
      const [res, thumb] = await Promise.all([
        compressFile(file),
        makeThumb(file),
      ]);
      if (res.compressedSize > MAX_ANON_BYTES) {
        toast.error("File too large for anonymous delivery", {
          description: `Compresses to ${formatBytes(res.compressedSize)} — anonymous drops cap at ${formatBytes(MAX_ANON_BYTES)}.`,
        });
        setPrepared(null);
        return;
      }
      setPrepared({
        file,
        status: "ready",
        originalSize: res.originalSize,
        compressedSize: res.compressedSize,
        thumb,
        zipData: res.data,
      });
    } catch {
      toast.error("Could not read that file");
      setPrepared(null);
    }
  };

  const send = async () => {
    if (sending) return;
    if (!body.trim() && !prepared) {
      toast.error("Write something or attach a file");
      return;
    }
    setSending(true);
    try {
      let attachment: WireAttachment | undefined;
      if (prepared?.status === "ready" && prepared.zipData) {
        // Cloud storage is the canonical copy so the receiver can fetch it from
        // any device; the inline relay is only the fallback.
        // This page is public and session-less by design, so the upload names
        // its recipient — the access check `files.generateUploadUrl` applies
        // to anonymous callers (see src/convex/files.ts).
        const storageId = await uploadToConvexStorage(prepared.zipData, () =>
          generateUploadUrl({ toTag: normalized }),
        );
        const relayable = prepared.zipData.byteLength <= RELAY_BYTE_CAP;
        if (!storageId && !relayable) {
          throw new Error(
            "Upload failed — this file is too large for the fallback relay. Try again.",
          );
        }
        attachment = toWireAttachment({
          fileName: prepared.file.name,
          mime: prepared.file.type || "application/octet-stream",
          originalSize: prepared.originalSize,
          compressedSize: prepared.compressedSize ?? 0,
          storageId,
          payload:
            storageId || !relayable ? undefined : bufToBase64(prepared.zipData),
          thumb: prepared.thumb,
          onDeviceOnly: !storageId && !relayable,
        });
      }

      const { id } = await sendGhost({
        toTag: normalized,
        body: body.trim() || undefined,
        attachment,
      });

      setSent({
        toTag: normalized,
        body: body.trim() || undefined,
        attachment: attachment
          ? {
              fileName: attachment.fileName,
              mime: attachment.mime,
              originalSize: attachment.originalSize,
              compressedSize: attachment.compressedSize,
              onDeviceOnly: false,
            }
          : undefined,
        colorSeed: (id.length * 47) % 360,
        createdAt: Date.now(),
      });
    } catch (err) {
      toast.error(convexErrorMessage(err, "Send failed"));
    } finally {
      setSending(false);
    }
  };

  // ── Ghost box not found ───────────────────────────────────────────────────
  if (receiver === null) {
    return (
      <Shell>
        <div className="glass scanlines rounded-2xl p-10 text-center">
          <Ghost className="mx-auto mb-4 size-10 text-muted-foreground" />
          <h1 className="font-mono text-lg text-muted-foreground">
            {normalized} has no Nina inbox
          </h1>
          <p className="mt-2 text-sm text-muted-foreground/70">
            The link may be mistyped or the tag no longer exists.
          </p>
        </div>
      </Shell>
    );
  }

  // ── Sent: show the shareable card ─────────────────────────────────────────
  if (sent) {
    return (
      <Shell>
        <div className="flex w-full flex-col items-center gap-5">
          <p className="font-mono text-[11px] tracking-[0.3em] text-primary uppercase neon-cyan">
            Delivered into the dark
          </p>
          <GhostCard ref={cardRef} {...sent} />
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button onClick={download} disabled={rendering} className="font-semibold">
              {rendering ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />}
              Save as image
            </Button>
            <Button variant="outline" onClick={share} disabled={rendering}>
              <Send className="size-4" /> Share card
            </Button>
          </div>
          <p className="max-w-xs text-center font-mono text-[10px] leading-5 text-muted-foreground">
            The receiver sees this card in their Ghost Inbox. No name, no
            account, no trace.
          </p>
          <Button
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => {
              setSent(null);
              setBody("");
              setPrepared(null);
            }}
          >
            Send another ghost drop
          </Button>
        </div>
      </Shell>
    );
  }

  // ── Compose ───────────────────────────────────────────────────────────────
  const ready = prepared?.status === "ready";
  // Build the per-type icon as a plain element instead of a component value:
  // a component created during render would remount (and lose state) on every
  // keystroke in the message box.
  const fileIconEl = prepared
    ? createElement(
        kindIconOf(prepared.file.type, prepared.file.name),
        { className: "size-5 shrink-0 text-muted-foreground" },
      )
    : <Paperclip className="size-5 shrink-0 text-muted-foreground" />;

  return (
    <Shell>
      <div className="glass scanlines w-full max-w-md rounded-2xl p-6">
        <div className="mb-1 flex items-center gap-2.5">
          <span className="glow-cyan flex size-10 items-center justify-center rounded-xl bg-primary/10">
            <Ghost className="size-5 text-primary" />
          </span>
          <div>
            <h1 className="text-base font-black tracking-tight">
              Ghost <span className="text-primary">Drop</span>
            </h1>
            <p className="font-mono text-[10px] text-muted-foreground">
              to <span className="text-primary">{normalized}</span>
              {receiver?.bio ? ` · ${receiver.bio.slice(0, 36)}` : ""}
            </p>
          </div>
        </div>

        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          Send an anonymous message or file. No login, no name — the receiver
          only sees a ghost.
        </p>

        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write from the dark…"
          maxLength={1000}
          className="mt-4 min-h-28 resize-none bg-muted/40 text-sm"
        />
        <p className="mt-1 text-right font-mono text-[10px] text-muted-foreground">
          {body.length}/1000
        </p>

        {/* attachment */}
        {prepared ? (
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-border bg-card/60 p-2.5">
            {prepared.thumb ? (
              <img src={prepared.thumb} alt="" className="size-10 rounded-lg object-cover" />
            ) : (
              fileIconEl
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono text-xs font-medium">{prepared.file.name}</p>
              {prepared.status === "compressing" && (
                <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" /> Compressing…
                </p>
              )}
              {ready && (
                <p className="font-mono text-[11px] text-muted-foreground">
                  <span className="line-through">{formatBytes(prepared.originalSize)}</span>{" "}
                  <span className="text-primary">
                    {formatBytes(prepared.compressedSize ?? 0)}
                  </span>{" "}
                  <span className="rounded-full bg-primary/15 px-1.5 py-px text-[10px] text-primary">
                    −{savingsPercent(prepared.originalSize, prepared.compressedSize ?? 0)}%
                  </span>
                </p>
              )}
            </div>
            <button
              type="button"
              aria-label="Remove file"
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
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
              "mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed px-3 py-4 text-xs transition-colors",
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

        <Button
          className="glow-cyan mt-5 w-full font-bold"
          disabled={sending || (!body.trim() && !prepared) || prepared?.status === "compressing"}
          onClick={() => void send()}
        >
          {sending ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Releasing…
            </>
          ) : (
            <>
              <Send className="size-4" /> Send ghost drop
            </>
          )}
        </Button>

        <p className="mt-3 flex items-center justify-center gap-1.5 text-center font-mono text-[10px] text-muted-foreground">
          <CloudOff className="size-3" /> zero-trace · files compress in-browser
        </p>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-background p-5">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-44 left-1/2 h-96 w-[44rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />
      <div className="relative z-10 flex w-full flex-col items-center gap-6">
        {children}
        <Link
          to="/"
          className="font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary"
        >
          what is The Archive? →
        </Link>
      </div>
    </main>
  );
}
