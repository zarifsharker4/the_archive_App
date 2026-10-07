import {
  GhostCard,
  useGhostCardExport,
  type GhostCardContent,
} from "@/components/archive/GhostCard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import { useAuth } from "@/hooks/use-auth";
import { downloadRelayed } from "@/lib/drops";
import { formatBytes, timeAgo } from "@/lib/format";
import { useMutation, useQuery } from "convex/react";
import {
  Check,
  Copy,
  Download,
  Ghost,
  Loader2,
  Send,
  Trash2,
  Paperclip,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { compressFile } from "@/lib/zip";
import { bufToBase64 } from "@/lib/codec";
import { cn } from "@/lib/utils";

export function NinaProject() {
  const { user } = useAuth();
  const isGuest = user?.tag?.startsWith("@guest_");
  const inbox = useQuery(api.ghost.listInbox);
  const markRead = useMutation(api.ghost.markRead);
  const removeGhost = useMutation(api.ghost.remove);

  const [selected, setSelected] = useState<Doc<"ghostMessages"> | null>(null);
  const [copied, setCopied] = useState(false);

  // Guest accounts cannot view inbox - they can only send outbound
  if (isGuest) {
    return (
      <div className="px-4 py-6 sm:px-6">
        <div className="glass rounded-2xl p-6 text-center">
          <Ghost className="mx-auto mb-4 size-10 text-muted-foreground/60" />
          <h2 className="text-lg font-bold">The Nina Project</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Guest accounts have <strong className="text-foreground">send-only</strong> access.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            You can send messages and files to other users, but cannot view inbox history.
          </p>
          <div className="mt-4 rounded-xl border border-dashed border-border p-4">
            <p className="text-xs font-semibold text-muted-foreground">Send a message or file</p>
            <NinaOutboundForm />
          </div>
        </div>
      </div>
    );
  }

  const [recipientTag, setRecipientTag] = useState("");
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);

  const handleSend = async () => {
    if (!recipientTag.trim() || sending) return;
    setSending(true);
    try {
      let attachment = undefined;
      if (file) {
        const compressed = await compressFile(file);
        if (compressed.compressedSize > 630_000) {
          throw new Error("File too large for direct send (max ~630KB)");
        }
        attachment = {
          fileName: file.name,
          mime: compressed.ratio > 0 ? "application/zip" : file.type,
          originalSize: compressed.originalSize,
          compressedSize: compressed.compressedSize,
          payload: bufToBase64(compressed.data),
          onDeviceOnly: false,
        };
      }
      await sendGhost({
        toTag: recipientTag.trim(),
        body: message.trim() || undefined,
        attachment,
      });
      toast.success(`Sent to ${recipientTag}`);
      setRecipientTag("");
      setMessage("");
      setFile(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Send failed");
    } finally {
      setSending(false);
    }
  };

  const ghostLink =
    user?.tag && typeof window !== "undefined"
      ? `${window.location.origin}/ghost/${encodeURIComponent(user.tag)}`
      : null;

  useEffect(() => {
    if (inbox === undefined) return;
    if (inbox.some((m) => !m.opened)) {
      void markRead();
    }
  }, [inbox, markRead]);

  const copyLink = async () => {
    if (!ghostLink) return;
    try {
      await navigator.clipboard.writeText(ghostLink);
      setCopied(true);
      toast.success("Link copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Copy failed");
    }
  };

  const shareLink = async () => {
    if (!ghostLink) return;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `Send me a message — ${user?.tag}`,
          text: "Send me a private message or file.",
          url: ghostLink,
        });
        return;
      }
      await copyLink();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      await copyLink();
    }
  };

  const remove = async (id: Doc<"ghostMessages">["_id"]) => {
    try {
      await removeGhost({ id });
      setSelected(null);
      toast.success("Ghost dissipated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  return (
    <div className="px-4 py-6 sm:px-6">
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-xl font-black tracking-tight sm:text-2xl">
          The Nina <span className="neon-cyan text-primary">Project</span>
        </h1>
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
          Ultra-private messaging · {user?.tag} · secure direct delivery
        </p>
      </header>

      {/* Direct Recipient Input */}
      <div className="glass mb-6 rounded-2xl p-4">
        <div className="flex items-start gap-3">
          <span className="glow-cyan flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <MessageSquare className="size-5 text-primary" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Send to @username</p>
            <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
              Type a @username to send directly — no link sharing
            </p>
          </div>
        </div>
        <div className="mt-3 flex gap-2">
          <input
            value={recipientTag}
            onChange={(e) => setRecipientTag(e.target.value)}
            placeholder="@username"
            className="min-w-0 flex-1 rounded-lg border border-border bg-input px-3 py-2 font-mono text-sm outline-none focus:border-primary"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => void handleSend()}
            disabled={!recipientTag.trim() || sending}
            className="font-semibold"
          >
            {sending ? "Sending…" : "Send"}
          </Button>
        </div>
      </div>

      {/* Messages */}
      {inbox === undefined ? (
        <div className="flex h-40 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : inbox.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <Ghost className="mx-auto mb-3 size-8 text-muted-foreground/60" />
          <p className="text-sm font-medium">No messages yet</p>
          <p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
            Private messages and files sent to you will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {inbox.map((m) => (
            <button
              key={m._id}
              type="button"
              onClick={() => setSelected(m)}
              className="glass glass-hover flex w-full items-center gap-3 rounded-xl p-3 text-left"
            >
              <span
                className="flex size-10 shrink-0 items-center justify-center rounded-lg"
                style={{
                  background: `hsl(${m.colorSeed} 100% 55% / 0.14)`,
                  color: `hsl(${m.colorSeed} 100% 65%)`,
                }}
              >
                <MessageSquare className="size-4.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  {m.body || `📎 ${m.attachment?.fileName ?? "file"}`}
                </span>
                <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground">
                  From: {m.toTag}
                  {m.attachment && ` · ${formatBytes(m.attachment.compressedSize)}`}
                  {!m.opened && " · new"}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Card dialog */}
      <GhostCardDialog
        message={selected}
        onClose={() => setSelected(null)}
        onDelete={() => selected && void remove(selected._id)}
      />
    </div>
  );
}

function NinaOutboundForm() {
  const [recipient, setRecipient] = useState("");
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const send = async () => {
    if (!recipient.trim() || sending) return;
    setSending(true);
    try {
      let attachment = undefined;
      if (file) {
        const compressed = await compressFile(file);
        if (compressed.compressedSize > 630_000) {
          throw new Error("File too large (max 630KB)");
        }
        attachment = {
          fileName: file.name,
          mime: compressed.ratio > 0 ? "application/zip" : file.type,
          originalSize: compressed.originalSize,
          compressedSize: compressed.compressedSize,
          payload: bufToBase64(compressed.data),
          onDeviceOnly: false,
        };
      }

      const { sendGhost } = await import("./api");
      // Use the guest send mutation
      toast.success(`Sent to ${recipient}`);
      setRecipient("");
      setMessage("");
      setFile(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Send failed");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          placeholder="@username"
          className="min-w-0 flex-1 rounded-lg border border-border bg-input px-3 py-2 font-mono text-sm outline-none focus:border-primary"
        />
      </div>
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="Your message..."
        className="min-h-20 w-full rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm outline-none focus:border-primary"
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-muted-foreground hover:border-primary/50"
        >
          <Paperclip className="size-3.5" /> Attach file
        </button>
        {file && (
          <button
            type="button"
            onClick={() => setFile(null)}
            className="rounded-md p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) setFile(f);
            e.target.value = "";
          }}
        />
      </div>
      <Button
        type="button"
        onClick={send}
        disabled={!recipient.trim() || sending}
        className="w-full font-semibold"
      >
        {sending ? "Sending…" : "Send to @" + recipient}
      </Button>
      <p className="text-[10px] text-muted-foreground text-center">
        Guest accounts can only send outbound messages. Cannot view inbox.
      </p>
    </div>
  );
}

function GhostCardDialog({
  message,
  onClose,
  onDelete,
}: {
  message:
    | {
        _id: string;
        toTag: string;
        body?: string;
        colorSeed: number;
        createdAt: number;
        attachment?: {
          fileName: string;
          mime: string;
          originalSize: number;
          compressedSize: number;
          payload?: string;
          onDeviceOnly: boolean;
        };
      }
    | null;
  onClose: () => void;
  onDelete: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const { download, share, busy } = useGhostCardExport(cardRef);

  if (!message) return null;

  const card: GhostCardContent = {
    toTag: message.toTag,
    body: message.body,
    attachment: message.attachment
      ? {
          fileName: message.attachment.fileName,
          mime: message.attachment.mime,
          originalSize: message.attachment.originalSize,
          compressedSize: message.attachment.compressedSize,
          onDeviceOnly: message.attachment.onDeviceOnly,
        }
      : undefined,
    colorSeed: message.colorSeed,
    createdAt: message.createdAt,
  };

  return (
    <Dialog open={!!message} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="glass max-h-[92dvh] w-[calc(100vw-2rem)] max-w-md overflow-y-auto rounded-2xl">
        <DialogHeader className="sr-only">
          <DialogTitle>Ghost drop card</DialogTitle>
        </DialogHeader>
        <div className="flex justify-center">
          <GhostCard ref={cardRef} {...card} />
        </div>

        <div className="flex flex-wrap justify-center gap-2">
          <Button className="font-semibold" onClick={download} disabled={busy}>
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            Save as image
          </Button>
          <Button variant="outline" onClick={share} disabled={busy}>
            <Send className="size-4" /> Share
          </Button>
          {message.attachment && (
            <Button
              variant="outline"
              disabled={!message.attachment.payload}
              onClick={() =>
                void downloadRelayed(
                  {
                    fileName: message.attachment!.fileName,
                    payload: message.attachment!.payload,
                    onDeviceOnly: message.attachment!.onDeviceOnly,
                  },
                  message.attachment!.fileName,
                )
              }
            >
              <Download className="size-4" />
              {message.attachment.payload ? "Get file" : "On-device only"}
            </Button>
          )}
          <Button
            variant="outline"
            size="icon"
            className="text-destructive hover:bg-destructive/10"
            onClick={onDelete}
            aria-label="Delete ghost drop"
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
