import {
  GhostCard,
  useGhostCardExport,
  type GhostCardContent,
} from "@/components/tagdrop/GhostCard";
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
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

export function GhostInbox() {
  const { user } = useAuth();
  const inbox = useQuery(api.ghost.listInbox);
  const markRead = useMutation(api.ghost.markRead);
  const removeGhost = useMutation(api.ghost.remove);

  const [selected, setSelected] = useState<Doc<"ghostMessages"> | null>(null);
  const [copied, setCopied] = useState(false);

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
      toast.success("Ghost link copied");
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
          title: `Ghost Drop me — ${user?.tag}`,
          text: "Send me an anonymous message or file — no login needed.",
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
          Ghost <span className="neon-cyan text-primary">Inbox</span>
        </h1>
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
          anonymous drops to {user?.tag} · no sender identity stored
        </p>
      </header>

      {/* Link card */}
      <div className="glass mb-6 rounded-2xl p-4">
        <div className="flex items-start gap-3">
          <span className="glow-cyan flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <Ghost className="size-5 text-primary" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Your ghost link</p>
            <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
              {ghostLink ?? "claim your @tag first"}
            </p>
          </div>
          <div className="flex shrink-0 gap-1.5">
            <Button
              size="icon"
              variant="outline"
              className="size-8"
              onClick={() => void copyLink()}
              aria-label="Copy ghost link"
            >
              {copied ? <Check className="size-3.5 text-primary" /> : <Copy className="size-3.5" />}
            </Button>
            <Button
              size="icon"
              variant="outline"
              className="size-8"
              onClick={() => void shareLink()}
              aria-label="Share ghost link"
            >
              <Send className="size-3.5" />
            </Button>
          </div>
        </div>
        <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
          Anyone with this link can drop an anonymous message or file into your
          inbox — no account required.
        </p>
      </div>

      {/* Messages */}
      {inbox === undefined ? (
        <div className="flex h-40 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : inbox.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <Ghost className="mx-auto mb-3 size-8 text-muted-foreground/60" />
          <p className="text-sm font-medium">The dark is quiet</p>
          <p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
            Share your ghost link and anonymous messages will materialize here.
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
                <Ghost className="size-4.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  {m.body || `📎 ${m.attachment?.fileName ?? "file drop"}`}
                </span>
                <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground">
                  {timeAgo(m.createdAt)}
                  {m.attachment &&
                    ` · ${formatBytes(m.attachment.compressedSize)} file`}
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
