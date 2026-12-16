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
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import { useAuth } from "@/hooks/use-auth";
import { downloadRelayed } from "@/lib/drops";
import { formatBytes, timeAgo } from "@/lib/format";
import { uploadToConvexStorage } from "@/lib/storage";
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
  MessageSquare,
  Radio,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { bufToBase64 } from "@/lib/codec";
import { convexErrorMessage, toWireAttachment } from "@/lib/convex-wire";
import { readFileBytes } from "@/lib/zip";
import { TagPinReveal } from "@/components/archive/TagPins";
import { InboxSettingsButton, InboxSettingsDialog } from "./InboxSettings";
import { MorseTranslator } from "./MorseConverter";
import { GrammarFixerButton, GrammarFixerDialog } from "./GrammarFixer";
import { convertDraft, looksLikeMorse } from "@/lib/morse";

/** Cap for the inline fallback when the storage upload fails. */
const RELAY_BYTE_CAP = 630_000;

/**
 * Read a file at its real size and mirror the bytes to Convex Storage so the
 * receiver can download it from any device. Falls back to the inline base64
 * payload when the upload fails and the file is small enough for the relay.
 *
 * The result is normalised through `toWireAttachment` so the mutation receives
 * exactly the fields its validator declares — a stray key or a malformed
 * storage id would otherwise abort `ghost:send` before it ever ran.
 */
async function buildGhostAttachment(
  file: File,
  generateUploadUrl: () => Promise<string>,
) {
  const raw = await readFileBytes(file);
  const storageId = await uploadToConvexStorage(raw.data, generateUploadUrl, file.type);
  const relayable = raw.size <= RELAY_BYTE_CAP;
  if (!storageId && !relayable) {
    throw new Error(
      "Upload failed — this file is too large for the fallback relay. Try again.",
    );
  }
  return toWireAttachment({
    fileName: file.name,
    // The stored bytes are the picked bytes, so the MIME type is the file's own.
    mime: file.type || "application/octet-stream",
    originalSize: raw.size,
    compressedSize: raw.size,
    storageId,
    payload: storageId || !relayable ? undefined : bufToBase64(raw.data),
    onDeviceOnly: !storageId && !relayable,
  });
}

/**
 * Nina Project — anonymous drops *to* you, plus first-class direct
 * messaging. The product name is fixed: every header, card and label in this
 * module reads "Nina Project".
 */
export function GhostInbox() {
  const { user } = useAuth();
  const isGuest = user?.tag?.startsWith("@guest_");
  // Hooks run unconditionally, including the guest (send-only) path below.
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);

  // Guest accounts cannot view an inbox - they can only send outbound drops.
  if (isGuest) {
    return (
      <div className="px-4 py-6 sm:px-6">
        <div className="glass rounded-2xl p-6 text-center">
          <Ghost className="mx-auto mb-4 size-10 text-muted-foreground/60" />
          <h2 className="text-lg font-bold">Nina Project</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Guest accounts have{" "}
            <strong className="text-foreground">send-only</strong> access.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            You can send messages and files to other users, but cannot view
            inbox history.
          </p>
          <div className="mt-4 rounded-xl border border-dashed border-border p-4">
            <p className="text-xs font-semibold text-muted-foreground">
              Send a message or file
            </p>
            <GhostOutboundForm />
          </div>
          {/* The secret keypad is exactly what a guest CAN use: type a
              registered PIN and it reveals the tag it carries (PIN 1 →
              `@Zarif_Sarker` when the Dungeon Master binds it). */}
          <div className="mt-4">
            <TagPinReveal />
          </div>
        </div>
      </div>
    );
  }

  return <GhostInboxBody generateUploadUrl={generateUploadUrl} />;
}

function GhostInboxBody({
  generateUploadUrl,
}: {
  generateUploadUrl: (args: Record<string, never>) => Promise<string>;
}) {
  const { user } = useAuth();
  const inbox = useQuery(api.ghost.listInbox);
  const removeGhost = useMutation(api.ghost.remove);
  const sendGhost = useMutation(api.ghost.send);

  const [recipientTag, setRecipientTag] = useState("");
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [selected, setSelected] = useState<Doc<"ghostMessages"> | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [morseOpen, setMorseOpen] = useState(false);
  const [fixerOpen, setFixerOpen] = useState(false);
  const settings = useQuery(api.inboxSettings.get);
  const markOneRead = useMutation(api.ghost.markOneRead);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Inbox Settings, read from the account: an opened drop clears its unread
  // flag automatically when the receiver asked for that, and opened drops can
  // be hidden entirely. Both are receiver-side preferences, never a client
  // secret.
  const visibleInbox = (inbox ?? []).filter(
    (message) => !(settings?.hideSeen && message.opened),
  );
  const unreadCount = settings?.notifyOnMessage
    ? (inbox ?? []).filter((message) => !message.opened).length
    : 0;

  useEffect(() => {
    if (!selected || !settings?.autoMarkRead) return;
    if (selected.opened) return;
    void markOneRead({ id: selected._id }).catch(() => undefined);
  }, [selected, settings?.autoMarkRead, markOneRead]);

  const handleSend = async (override?: string) => {
    if (!recipientTag.trim() || sending) return;
    const body = (override ?? message).trim();
    if (!body && !file) {
      toast.error("Write a message or attach a file");
      return;
    }
    setSending(true);
    try {
      const attachment = file
        ? await buildGhostAttachment(file, () => generateUploadUrl({}))
        : undefined;
      await sendGhost({
        toTag: recipientTag.trim(),
        body: body || undefined,
        attachment,
      });
      toast.success(`Sent to ${recipientTag.trim()}`);
      setRecipientTag("");
      setMessage("");
      setFile(null);
    } catch (err) {
      toast.error(convexErrorMessage(err, "Send failed"));
    } finally {
      setSending(false);
    }
  };

  const remove = async (id: Doc<"ghostMessages">["_id"]) => {
    try {
      await removeGhost({ id });
      setSelected(null);
      toast.success("Message deleted");
    } catch (err) {
      toast.error(convexErrorMessage(err, "Failed to delete"));
    }
  };

  return (
    <div className="px-4 py-6 sm:px-6">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-black tracking-tight sm:text-2xl">
            The <span className="neon-cyan text-primary">Nina Project</span>
          </h1>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            Anonymous ghost drops &amp; direct messaging · {user?.tag}
            {unreadCount > 0 ? ` · ${unreadCount} unread` : " · secure delivery"}
          </p>
        </div>
        <InboxSettingsButton onOpen={() => setSettingsOpen(true)} />
      </header>

      {/* Composer: target @tag + message body + optional attachment. */}
      <div className="glass mb-6 rounded-2xl p-4">
        <div className="flex items-start gap-3">
          <span className="glow-cyan flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <MessageSquare className="size-5 text-primary" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Send a message or file</p>
            <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
              Type a @tag to send directly — no link sharing
            </p>
          </div>
        </div>

        <label
          htmlFor="nina-target-tag"
          className="mt-3 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Target username / tag
        </label>
        <input
          id="nina-target-tag"
          value={recipientTag}
          onChange={(e) => setRecipientTag(e.target.value)}
          placeholder="@username"
          className="mt-1.5 w-full rounded-lg border border-border bg-input px-3 py-2 font-mono text-sm outline-none focus:border-primary"
        />

        <label
          htmlFor="nina-message-body"
          className="mt-3 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Message body
        </label>
        <Textarea
          id="nina-message-body"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Write your message…"
          maxLength={1000}
          className="mt-1.5 min-h-24 resize-none bg-muted/40 text-sm"
        />
        <p className="mt-1 text-right font-mono text-[10px] text-muted-foreground">
          {message.length}/1000
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setFile(f);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/50"
          >
            <Paperclip className="size-3.5" /> Attach file
          </button>
          {file && (
            <span className="flex min-w-0 max-w-[220px] items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2 py-1 font-mono text-[11px]">
              <span className="truncate">{file.name}</span>
              <button
                type="button"
                onClick={() => setFile(null)}
                aria-label="Remove attachment"
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </span>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (!message.trim()) {
                setMorseOpen(true);
                return;
              }
              setMessage(convertDraft(message));
              toast.success(
                looksLikeMorse(message)
                  ? "Decoded to English"
                  : "Converted to Morse code",
              );
            }}
            aria-label="Convert the message to or from Morse code"
            title="Morse translator"
          >
            <Radio className="size-4" /> Morse
          </Button>
          <GrammarFixerButton
            onOpen={() => setFixerOpen(true)}
            disabled={!message.trim()}
          />
          <Button
            size="sm"
            onClick={() => void handleSend()}
            disabled={!recipientTag.trim() || sending}
            className="ml-auto font-semibold"
          >
            {sending ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Sending…
              </>
            ) : (
              <>
                <Send className="size-4" /> Send
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Messages */}
      {inbox === undefined ? (
        <div className="flex h-40 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : visibleInbox.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <Ghost className="mx-auto mb-3 size-8 text-muted-foreground/60" />
          <p className="text-sm font-medium">No messages yet</p>
          <p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
            Cerebro threads and anonymous ghost drops addressed to you appear
            here.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {visibleInbox.map((m) => (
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
                  {timeAgo(m.createdAt)}
                  {m.attachment && ` · ${formatBytes(m.attachment.compressedSize)}`}
                  {!m.opened && " · new"}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Secret keypad — project-level tag reveal (works for guests too). */}
      <TagPinReveal />

      {/* Card dialog */}
      <GhostCardDialog
        message={selected}
        onClose={() => setSelected(null)}
        onDelete={() => selected && void remove(selected._id)}
      />

      <InboxSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
      />

      <MorseTranslator
        key={morseOpen ? "nina-morse-open" : "nina-morse-closed"}
        open={morseOpen}
        onOpenChange={setMorseOpen}
        initialText={message}
        onInsert={(value) => setMessage(value)}
      />

      <GrammarFixerDialog
        open={fixerOpen}
        onOpenChange={setFixerOpen}
        draft={message}
        context={`anonymous Nina Project message to ${recipientTag.trim() || "@tag"}`}
        onApply={(value) => setMessage(value)}
        onSend={(value) => {
          setMessage(value);
          void handleSend(value);
        }}
      />
    </div>
  );
}

function GhostOutboundForm() {
  const sendGhost = useMutation(api.ghost.send);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  const [recipient, setRecipient] = useState("");
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [morseOpen, setMorseOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const send = async () => {
    if (!recipient.trim() || sending) return;
    setSending(true);
    try {
      const attachment = file
        ? await buildGhostAttachment(file, () => generateUploadUrl({}))
        : undefined;

      await sendGhost({
        toTag: recipient.trim(),
        body: message.trim() || undefined,
        attachment,
      });
      toast.success(`Sent to ${recipient.trim()}`);
      setRecipient("");
      setMessage("");
      setFile(null);
    } catch (err) {
      toast.error(convexErrorMessage(err, "Send failed"));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3 text-left">
      {/* Same two-field contract as the signed-in composer: a target @tag
          first, then the message body, so nobody has to guess where the
          text goes. */}
      <div>
        <label
          htmlFor="nina-guest-tag"
          className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Target username / tag
        </label>
        <input
          id="nina-guest-tag"
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          placeholder="@username"
          className="mt-1.5 w-full rounded-lg border border-border bg-input px-3 py-2 font-mono text-sm outline-none focus:border-primary"
        />
      </div>
      <div>
        <label
          htmlFor="nina-guest-body"
          className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Message body
        </label>
        <Textarea
          id="nina-guest-body"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Write your message…"
          maxLength={1000}
          className="mt-1.5 min-h-24 resize-none bg-muted/40 text-sm"
        />
        <p className="mt-1 text-right font-mono text-[10px] text-muted-foreground">
          {message.length}/1000
        </p>
      </div>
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
        variant="outline"
        size="sm"
        className="w-full gap-1.5"
        onClick={() => {
          if (!message.trim()) {
            setMorseOpen(true);
            return;
          }
          setMessage(convertDraft(message));
          toast.success(
            looksLikeMorse(message)
              ? "Decoded to English"
              : "Converted to Morse code",
          );
        }}
        aria-label="Convert the message to or from Morse code"
      >
        <Radio className="size-3.5" /> Convert Morse
      </Button>
      <Button
        type="button"
        onClick={() => void send()}
        disabled={!recipient.trim() || sending}
        className="w-full font-semibold"
      >
        {sending ? "Sending…" : "Send to " + (recipient || "@tag")}
      </Button>
      <p className="text-[10px] text-muted-foreground text-center">
        Guest accounts can only send outbound messages. Cannot view an inbox.
      </p>
      <MorseTranslator
        key={morseOpen ? "guest-morse-open" : "guest-morse-closed"}
        open={morseOpen}
        onOpenChange={setMorseOpen}
        initialText={message}
        onInsert={(value) => setMessage(value)}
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
          storageId?: string;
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
  const [copiedTag, setCopiedTag] = useState(false);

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

  const downloadable = Boolean(
    message.attachment?.storageId || message.attachment?.payload,
  );

  return (
    <Dialog open={!!message} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="glass max-h-[92dvh] w-[calc(100vw-2rem)] max-w-md overflow-y-auto rounded-2xl">
        <DialogHeader className="sr-only">
          <DialogTitle>Nina Project — message card</DialogTitle>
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
          <Button
            variant="outline"
            onClick={() => {
              void navigator.clipboard
                .writeText(message.toTag)
                .then(() => {
                  setCopiedTag(true);
                  setTimeout(() => setCopiedTag(false), 1500);
                })
                .catch(() => toast.error("Could not copy tag"));
            }}
          >
            {copiedTag ? <Check className="size-4" /> : <Copy className="size-4" />}
            {message.toTag}
          </Button>
          {message.attachment && (
            <Button
              variant="outline"
              disabled={!downloadable}
              onClick={() =>
                void downloadRelayed(
                  {
                    fileName: message.attachment!.fileName,
                    storageId: message.attachment!.storageId,
                    payload: message.attachment!.payload,
                    onDeviceOnly: message.attachment!.onDeviceOnly,
                  },
                  message.attachment!.fileName,
                )
              }
            >
              <Download className="size-4" />
              {downloadable ? "Get file" : "Unavailable"}
            </Button>
          )}
          <Button
            variant="outline"
            size="icon"
            className="text-destructive hover:bg-destructive/10"
            onClick={onDelete}
            aria-label="Delete message"
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The canonical module name. */
export const NinaProject = GhostInbox;
/** @deprecated older imports — use `NinaProject` / `GhostInbox`. */
export const GhostInboxModule = GhostInbox;
