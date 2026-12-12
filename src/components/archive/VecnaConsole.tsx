import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import { cn } from "@/lib/utils";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Check,
  Crown,
  Eye,
  FileText,
  Film,
  ImageIcon,
  Loader2,
  Lock,
  Paperclip,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useVoice } from "@/hooks/use-voice";

/**
 * VECNA — the Dungeon Master's console inside The Grid.
 *
 * Access is a server decision twice over: `vecnaConsole.getConsole` answers
 * `isOwner: false` for every non-Dungeon-Master session, and each mutation and
 * action re-reads the session and the owner tag. Hiding the tile and showing
 * the lock card below is presentation, never the security boundary.
 *
 * The thread is the same `vecnaChat` row set the Discord channel reads and
 * writes, so a message typed in The Grid appears in the channel (and vice
 * versa) without a second store. Attachments go to Convex Storage; the compact
 * preview (a downscaled image or one decoded video frame) is what the vision
 * pool inspects, while the original is what Discord receives.
 */

type Attachment = {
  mediaId: string;
  fileName: string;
  mime: string;
  kind: string;
  size: number;
  previewUrl: string | null;
  analysis: string | null;
};

type HistoryRow = {
  _id: string;
  role: "owner" | "vecna";
  text: string;
  source: "app" | "discord";
  createdAt: number;
  media: {
    mediaId: string;
    fileName: string;
    mime: string;
    kind: string;
    size: number;
    analysis?: string;
  } | null;
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

function kindIcon(kind: string) {
  if (kind === "image") return ImageIcon;
  if (kind === "video") return Film;
  return FileText;
}

/** Upload one blob to Convex Storage and return its storage id. */
async function uploadBlob(
  generateUploadUrl: () => Promise<string>,
  blob: Blob,
): Promise<string> {
  const url = await generateUploadUrl();
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": blob.type || "application/octet-stream" },
    body: blob,
  });
  if (!response.ok) throw new Error("The upload was rejected. Try again.");
  const payload = (await response.json()) as { storageId?: string };
  if (!payload.storageId) throw new Error("The upload returned no storage id.");
  return payload.storageId;
}

/** Downscale an image so vision stays inside provider limits. */
async function imagePreview(file: File): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const max = 1400;
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  } catch {
    return null;
  }
}

/** Decode one frame from a video so Vecna can describe it. */
async function videoFrame(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("timeout")), 8000);
      video.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("decode"));
      };
    });
    try {
      video.currentTime = Math.min(0.2, (video.duration || 1) / 2);
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => resolve(), 1500);
        video.onseeked = () => {
          window.clearTimeout(timer);
          resolve();
        };
      });
    } catch {
      /* first frame is still usable */
    }
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const max = 1400;
    const scale = Math.min(1, max / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function VecnaConsole() {
  const access = useQuery(api.vecnaConsole.getConsole);
  const listener = useQuery(api.discordBridge.bridgeStatus);
  const syncDiscord = useAction(api.discordBridge.syncNow);
  const history = useQuery(api.vecna.chatHistory) as HistoryRow[] | undefined;
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  const registerMedia = useMutation(api.vecnaConsole.registerMedia);
  const consoleChat = useAction(api.vecnaConsole.consoleChat);
  const inspectMedia = useAction(api.vecnaConsole.inspectMedia);
  const forwardMedia = useAction(api.vecnaConsole.forwardMedia);

  const [draft, setDraft] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  // ElevenLabs voice: every new Vecna reply is spoken (the Master can mute it),
  // and any failure falls back to the device voice inside `useVoice`.
  const [voiceOn, setVoiceOn] = useState(true);
  const { speak, stop, engine, enabledFor } = useVoice();
  const spokenRef = useRef<Set<string>>(new Set());
  const mountedAtRef = useRef(Date.now());
  const rows = (history ?? []) as HistoryRow[];

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const previewUrls = useRef<string[]>([]);

  useEffect(() => {
    if (!voiceOn || !enabledFor("vecna")) return;
    const last = rows[rows.length - 1];
    // Only speak what arrived while this console was open — never replay the
    // thread's history on mount.
    if (!last || last.role !== "vecna" || last.createdAt <= mountedAtRef.current) return;
    if (spokenRef.current.has(last._id)) return;
    spokenRef.current.add(last._id);
    void speak("vecna", last.text);
  }, [rows, speak, voiceOn, enabledFor]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [history, busy, attachment]);

  useEffect(
    () => () => {
      for (const url of previewUrls.current) URL.revokeObjectURL(url);
    },
    [],
  );

  if (access === undefined) {
    return (
      <div className="flex min-h-[50dvh] items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (!access.isOwner) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-3 px-4 py-16 text-center">
        <span className="grid size-12 place-items-center rounded-2xl border border-destructive/40 bg-destructive/10 text-destructive">
          <Lock className="size-6" />
        </span>
        <h1 className="text-xl font-black tracking-tight">Vecna is sealed</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          This console, its Discord bridge and its file dispatch are exclusive to
          the Dungeon Master account. Your session does not carry that role.
        </p>
      </div>
    );
  }

  const attach = async (file: File) => {
    if (uploading || busy) return;
    setUploading(true);
    try {
      const kind = file.type.startsWith("image/")
        ? "image"
        : file.type.startsWith("video/")
          ? "video"
          : "file";

      const storageId = await uploadBlob(() => generateUploadUrl({}), file);

      let previewStorageId: string | undefined;
      const previewBlob =
        kind === "image" ? await imagePreview(file) : kind === "video" ? await videoFrame(file) : null;
      if (previewBlob) previewStorageId = await uploadBlob(() => generateUploadUrl({}), previewBlob);

      const { mediaId } = await registerMedia({
        storageId,
        previewStorageId,
        fileName: file.name || "attachment",
        mime: file.type || "application/octet-stream",
        size: file.size,
      });

      const objectUrl =
        kind === "image" || previewBlob ? URL.createObjectURL(previewBlob ?? file) : null;
      if (objectUrl) previewUrls.current.push(objectUrl);

      setAttachment({
        mediaId,
        fileName: file.name || "attachment",
        mime: file.type || "application/octet-stream",
        kind,
        size: file.size,
        previewUrl: objectUrl,
        analysis: null,
      });
      toast.success("Attached", {
        description: "Vecna can inspect it, or send it straight to Discord.",
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The upload failed.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const send = async () => {
    const text = draft.trim();
    if ((!text && !attachment) || busy || uploading) return;
    setBusy(true);
    try {
      const result = await consoleChat({
        text,
        ...(attachment ? { mediaId: attachment.mediaId } : {}),
      });
      setDraft("");
      setAttachment(null);
      if (result.forwarded) toast.success(result.forwardMessage ?? "Sent to Discord.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Vecna could not answer.");
    } finally {
      setBusy(false);
    }
  };

  const inspect = async () => {
    if (!attachment || inspecting) return;
    setInspecting(true);
    try {
      const result = await inspectMedia({ mediaId: attachment.mediaId });
      setAttachment((current) =>
        current ? { ...current, analysis: result.analysis } : current,
      );
      toast.success("Vecna inspected the file.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Vecna could not read that file.");
    } finally {
      setInspecting(false);
    }
  };

  const forward = async () => {
    if (!attachment || forwarding) return;
    setForwarding(true);
    try {
      const result = await forwardMedia({
        mediaId: attachment.mediaId,
        ...(draft.trim() ? { text: draft.trim() } : {}),
      });
      toast.success(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Discord dispatch failed.");
    } finally {
      setForwarding(false);
    }
  };

  // The cron writes `lastPollAt` on every tick, so "armed" and "actually
  // polling" are two different facts and the console states both.
  const pollAge = listener?.lastPollAt
    ? Date.now() - listener.lastPollAt
    : null;
  const pollState = !listener?.configured
    ? { label: "waiting for a bot token", tone: "text-amber-300" }
    : listener.lastError
      ? { label: listener.lastError, tone: "text-red-300" }
      : pollAge !== null && pollAge < 90_000
        ? {
            label: `running · tick ${new Date(listener.lastPollAt ?? 0).toLocaleTimeString()}`,
            tone: "text-emerald-300",
          }
        : {
            label: listener?.lastPollAt
              ? `last tick ${new Date(listener.lastPollAt).toLocaleTimeString()} — cron looks paused`
              : "cron has not run yet",
            tone: "text-amber-300",
          };

  // Liveness of the optional long-running relay. A stale heartbeat means the
  // cron is answering alone, not that the channel is dead.
  const relayAge = listener?.relay?.ageMs ?? null;
  const relayState = !listener?.relay?.seen
    ? { label: "not running — cron only", tone: "text-muted-foreground" }
    : listener.relay.online
      ? {
          label: `${listener.relay.transport ?? "gateway"} · ${
            relayAge === null ? "just now" : `${Math.round(relayAge / 1000)}s ago`
          }${listener.relay.restarts ? ` · ${listener.relay.restarts} restarts` : ""}`,
          tone: "text-emerald-300",
        }
      : listener.relay.running
        ? {
            label: `${listener.relay.state ?? "reconnecting"} · ${
              relayAge === null ? "just now" : `${Math.round(relayAge / 1000)}s ago`
            } — cron still answers`,
            tone: "text-amber-300",
          }
        : {
            label: `offline ${
              relayAge === null ? "" : `${Math.round(relayAge / 1000)}s ago`
            } — cron still answers`,
            tone: "text-amber-300",
          };

  const sync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const result = await syncDiscord({});
      if (result.reason === "no-token") {
        toast.error("No bot token — paste one in Master Controls → Vecna.");
      } else if (result.reason === "unreachable" || result.reason === "http-error") {
        toast.error(listener?.lastError ?? "The poll reached Discord but was refused.");
      } else {
        toast.success(
          result.reason === "primed"
            ? "Listener primed. A new channel message is answered within ten seconds."
            : `${result.replied ?? 0} message(s) answered.`,
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The Discord sync failed.");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 px-0 pb-4 pt-2">
      <header className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-3 sm:p-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <Eye className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-black tracking-tight sm:text-xl">Vecna</h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-[var(--neon-2)]">
              <Crown className="size-2.5" /> Dungeon Master only
            </span>
          </div>
          <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
            discord #{access.channelId} · {access.botConfigured ? "bot online" : "webhook dispatch"}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const next = !voiceOn;
              setVoiceOn(next);
              if (!next) stop();
            }}
            aria-pressed={voiceOn}
            title={
              voiceOn
                ? `Vecna speaks${engine === "browser" ? " (device voice)" : " with ElevenLabs"}`
                : "Vecna is muted"
            }
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider transition-colors",
              voiceOn
                ? "border-primary/50 bg-primary/10 text-primary"
                : "border-border text-muted-foreground",
            )}
          >
            {voiceOn ? <Volume2 className="size-2.5" /> : <VolumeX className="size-2.5" />}
            {voiceOn ? "voice on" : "voice off"}
          </button>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-emerald-300">
            <ShieldCheck className="size-2.5" /> live sync
          </span>
        </div>
      </header>

      <section className="rounded-xl border border-border bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold">
            <Radio className="size-3 text-primary" /> Discord inbound
          </p>
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "font-mono text-[9px] uppercase tracking-wider",
                listener?.configured ? "text-emerald-300" : "text-amber-300",
              )}
            >
              {listener?.configured ? "poller armed" : "needs bot token"}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={syncing}
              onClick={() => void sync()}
              className="h-6 cursor-pointer gap-1 px-2 text-[10px]"
            >
              {syncing ? (
                <Loader2 className="size-2.5 animate-spin" />
              ) : (
                <Radio className="size-2.5" />
              )}
              Sync now
            </Button>
          </div>
        </div>
        <dl className="mt-1.5 space-y-0.5 font-mono text-[9px] leading-4 text-muted-foreground">
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">inbound</dt>
            <dd className="min-w-0 flex-1 break-all text-foreground">
              {listener?.endpoint ?? "—"}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">outbound</dt>
            <dd className="min-w-0 flex-1">
              vecna webhook · {listener?.outboundWebhook ?? "compiled"}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">poller</dt>
            <dd className={cn("min-w-0 flex-1", pollState.tone)}>{pollState.label}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">relay</dt>
            <dd className={cn("min-w-0 flex-1 break-all", relayState.tone)}>
              {relayState.label}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">received</dt>
            <dd className="min-w-0 flex-1 break-all">
              {listener?.lastMessageAt
                ? `${new Date(listener.lastMessageAt).toLocaleString()}${
                    listener.lastMessageText
                      ? ` · “${listener.lastMessageText.slice(0, 48)}”`
                      : ""
                  }`
                : "nothing yet"}
            </dd>
          </div>
        </dl>
        <p className="mt-1 font-mono text-[9px] leading-4 text-muted-foreground">
          Reading a channel needs a bot token — a Discord webhook can only post.
          Paste one in Master Controls → Vecna → Live listener.
        </p>
      </section>

      <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/20 px-3 py-2 text-[10px] leading-4 text-muted-foreground">
        <Sparkles className="mt-0.5 size-3 shrink-0 text-primary" />
        One thread with the Discord channel. Attach images, video or documents and
        Vecna reads them; say “send this to Discord” — or press Send to Discord — to
        forward the original file.
      </p>

      <div className="min-h-[38dvh] flex-1 space-y-3 overflow-y-auto rounded-2xl border border-border bg-card/30 p-3">
        {history === undefined ? (
          <div className="flex h-32 items-center justify-center text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center font-mono text-[11px] text-muted-foreground">
            The thread is empty. Say hello, ask for a status report, or attach a file.
          </p>
        ) : (
          rows.map((row) => {
            const mine = row.role === "owner";
            const MediaIcon = row.media ? kindIcon(row.media.kind) : null;
            return (
              <div
                key={row._id}
                className={cn("flex max-w-[94%] flex-col gap-1", mine ? "ml-auto items-end" : "items-start")}
              >
                <span className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  {mine ? "Dungeon Master" : "Vecna"}
                  {row.source === "discord" && (
                    <span className="rounded-full border border-indigo-400/40 px-1 text-indigo-300">
                      discord
                    </span>
                  )}
                </span>
                <div
                  className={cn(
                    "rounded-xl px-3 py-2 text-xs leading-5",
                    mine
                      ? "border border-primary/40 bg-primary/10 text-foreground"
                      : "border border-border bg-background text-foreground",
                  )}
                >
                  <p className="whitespace-pre-wrap break-words">{row.text}</p>
                  {row.media && MediaIcon && (
                    <div className="mt-2 rounded-lg border border-border bg-muted/30 p-2">
                      <p className="flex items-center gap-1.5 font-mono text-[10px] text-foreground">
                        <MediaIcon className="size-3" /> {row.media.fileName}
                        <span className="text-muted-foreground">
                          · {formatBytes(row.media.size)}
                        </span>
                      </p>
                      {row.media.analysis && (
                        <details className="mt-1">
                          <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-wider text-primary">
                            Vecna's read
                          </summary>
                          <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-5 text-muted-foreground">
                            {row.media.analysis}
                          </p>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {busy && (
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin text-primary" /> Vecna is reading…
          </div>
        )}
        <div ref={endRef} />
      </div>

      {attachment && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-primary/30 bg-primary/5 p-2.5">
          {attachment.previewUrl && attachment.kind === "image" ? (
            <img
              src={attachment.previewUrl}
              alt={attachment.fileName}
              className="size-12 rounded-lg border border-border object-cover"
            />
          ) : (
            (() => {
              const Icon = kindIcon(attachment.kind);
              return (
                <span className="grid size-12 place-items-center rounded-lg border border-border bg-muted/40 text-primary">
                  <Icon className="size-5" />
                </span>
              );
            })()
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold">{attachment.fileName}</p>
            <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
              {attachment.kind} · {formatBytes(attachment.size)}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 px-2 text-[11px]"
            disabled={inspecting}
            onClick={() => void inspect()}
          >
            {inspecting ? <Loader2 className="size-3 animate-spin" /> : <Eye className="size-3" />}
            Inspect
          </Button>
          <Button
            size="sm"
            className="h-7 gap-1 px-2 text-[11px]"
            disabled={forwarding}
            onClick={() => void forward()}
          >
            {forwarding ? <Loader2 className="size-3 animate-spin" /> : <Send className="size-3" />}
            Send to Discord
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label="Remove attachment"
            onClick={() => setAttachment(null)}
          >
            <Trash2 className="size-3.5" />
          </Button>
          {attachment.analysis && (
            <p className="w-full whitespace-pre-wrap break-words rounded-lg border border-border bg-background/70 p-2 text-[11px] leading-5 text-muted-foreground">
              {attachment.analysis}
            </p>
          )}
        </div>
      )}

      <div className="rounded-2xl border border-border bg-background p-2.5">
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          rows={2}
          placeholder="Tell Vecna what to do — or attach an image, video or file…"
          aria-label="Message Vecna"
          className="min-h-10 max-h-32 resize-none text-xs"
          disabled={busy || uploading}
        />
        <div className="mt-1.5 flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*,*/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void attach(file);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-[11px]"
            disabled={uploading || busy}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Paperclip className="size-3.5" />}
            {uploading ? "Uploading…" : "Attach"}
          </Button>
          <span className="hidden items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground sm:flex">
            <UploadCloud className="size-3" /> image · video · document
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <span className="hidden font-mono text-[9px] uppercase tracking-wider text-muted-foreground sm:inline">
              Enter sends
            </span>
            <Button
              size="sm"
              className="h-8 gap-1.5 text-[11px]"
              disabled={busy || uploading || (!draft.trim() && !attachment)}
              onClick={() => void send()}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
              Send
            </Button>
          </div>
        </div>
        {attachment && (
          <p className="mt-1.5 flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-emerald-300">
            <Check className="size-2.5" /> attached — Vecna reads it on send
          </p>
        )}
      </div>
    </div>
  );
}
