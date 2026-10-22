import { TagAvatar } from "@/components/archive/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { ScrollArea } from "@/components/ui/scroll-area";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import { checkUnlocked, downloadRelayed, rememberUnlock } from "@/lib/drops";
import { formatBytes, kindIconOf, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowLeft,
  Download,
  Loader2,
  Lock,
  LockOpen,
  MessageSquarePlus,
  Paperclip,
  Search,
  Send,
  ShieldAlert,
} from "lucide-react";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { useComposer } from "./composer-context";
import { MorseConverter } from "./MorseConverter";

type Message = Doc<"messages">;

export function ChatPanel({
  variant,
  initialTag,
}: {
  variant: "rail" | "page";
  initialTag?: string | null;
}) {
  const [activeTag, setActiveTag] = useState<string | null>(initialTag ?? null);
  const [startingNew, setStartingNew] = useState(false);

  return (
    <div
      className={cn(
        "flex h-full flex-col",
        variant === "rail" ? "" : "min-h-[calc(100dvh-9rem)]",
      )}
    >
      {activeTag ? (
        <ThreadView
          otherTag={activeTag}
          onBack={() => {
            setActiveTag(null);
            setStartingNew(false);
          }}
        />
      ) : (
        <ThreadList
          startingNew={startingNew}
          onToggleNew={() => setStartingNew((s) => !s)}
          onOpen={(tag) => {
            setActiveTag(tag);
            setStartingNew(false);
          }}
        />
      )}
    </div>
  );
}

// ── Thread list ─────────────────────────────────────────────────────────────
function ThreadList({
  startingNew,
  onToggleNew,
  onOpen,
}: {
  startingNew: boolean;
  onToggleNew: () => void;
  onOpen: (tag: string) => void;
}) {
  const conversations = useQuery(api.messages.listConversations);

  const main = (conversations ?? []).filter((c) => !c.filtered);
  const filteredRequests = (conversations ?? []).filter((c) => c.filtered);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold tracking-tight">
            Direct <span className="text-primary">Drops</span>
          </h2>
          <p className="font-mono text-[10px] text-muted-foreground">
            real-time · cloud storage
          </p>
        </div>
        <Button
          size="sm"
          variant={startingNew ? "secondary" : "outline"}
          className="h-8 gap-1.5 text-xs"
          onClick={onToggleNew}
        >
          <MessageSquarePlus className="size-3.5" />
          New
        </Button>
      </div>

      {startingNew ? (
        <StartChat onPick={onOpen} />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-2">
            {conversations === undefined ? (
              <div className="flex h-24 items-center justify-center text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
              </div>
            ) : main.length === 0 && filteredRequests.length === 0 ? (
              <p className="px-3 py-8 text-center text-xs text-muted-foreground">
                No conversations yet. Hit <span className="text-primary">New</span> to
                start one.
              </p>
            ) : (
              <>
                {main.map((c) => (
                  <ThreadRow key={c.otherId} conversation={c} onOpen={onOpen} />
                ))}
                {filteredRequests.length > 0 && (
                  <details className="mt-2 rounded-lg border border-border bg-muted/20">
                    <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-[11px] text-muted-foreground">
                      <ShieldAlert className="size-3.5 text-[var(--neon-2)]" />
                      Filtered requests ({filteredRequests.length})
                      <span className="ml-auto font-mono text-[10px]">restricted
                        senders</span>
                    </summary>
                    <div className="p-1">
                      {filteredRequests.map((c) => (
                        <ThreadRow key={c.otherId} conversation={c} onOpen={onOpen} />
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}

type Conversation = NonNullable<
  Awaited<ReturnType<typeof useQuery<typeof api.messages.listConversations>>>
>[number];

function ThreadRow({
  conversation: c,
  onOpen,
}: {
  conversation: Conversation;
  onOpen: (tag: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(c.otherTag)}
      className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-muted/60"
    >
      <TagAvatar tag={c.otherTag} image={c.otherImage} className="size-9 text-[10px]" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate font-mono text-xs font-semibold">
            {c.otherTag}
          </span>
          <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
            {timeAgo(c.lastAt)}
          </span>
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span
            className={cn(
              "truncate text-[11px]",
              c.unread > 0 ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {c.lastMine && <span className="text-primary">You: </span>}
            {c.lastFileName ? `📎 ${c.lastFileName}` : c.lastText || "—"}
          </span>
          {c.unread > 0 && (
            <span className="ml-auto shrink-0 rounded-full bg-[var(--neon-2)] px-1.5 font-mono text-[9px] font-bold text-background">
              {c.unread > 9 ? "9+" : c.unread}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

function StartChat({ onPick }: { onPick: (tag: string) => void }) {
  const users = useQuery(api.profile.listDirectory);
  const [q, setQ] = useState("");

  const results = useMemo(() => {
    const list = users ?? [];
    if (!q.trim()) return list.slice(0, 20);
    const needle = q.trim().toLowerCase().replace(/^@/, "");
    return list.filter((u) => u.tag.toLowerCase().includes(needle)).slice(0, 20);
  }, [users, q]);

  const [flashing, setFlashing] = useState(false);

  useEffect(() => {
    if (!flashing) return;
    const id = window.setTimeout(() => setFlashing(false), 900);
    return () => window.clearTimeout(id);
  }, [flashing]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <div className="relative mb-3">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (e.target.value === "011") setFlashing(true);
          }}
          placeholder="Find a @tag…"
          className={cn("pl-9 font-mono text-xs", flashing && "neon-011-flicker")}
          autoFocus
        />
      </div>
      {users === undefined ? (
        <div className="flex h-20 items-center justify-center text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
        </div>
      ) : results.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">No users found</p>
      ) : (
        results.map((u) => (
          <button
            key={u._id}
            type="button"
            onClick={() => onPick(u.tag)}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted/60"
          >
            <TagAvatar tag={u.tag} image={u.image} className="size-8 text-[9px]" />
            <span className="min-w-0">
              <span className="block truncate font-mono text-xs font-semibold">{u.tag}</span>
              {u.name && (
                <span className="block truncate text-[11px] text-muted-foreground">{u.name}</span>
              )}
            </span>
          </button>
        ))
      )}
    </div>
  );
}

// ── Thread view ─────────────────────────────────────────────────────────────
function ThreadView({ otherTag, onBack }: { otherTag: string; onBack: () => void }) {
  const { user } = useAuth();
  const { openComposer } = useComposer();
  const sendMessage = useMutation(api.messages.sendMessage);
  const markThreadRead = useMutation(api.messages.markThreadRead);

  const messages = useQuery(api.messages.listMessages, { otherTag });
  const other = useQuery(api.profile.getByTag, { tag: otherTag });

  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const myId = user?._id;

  useEffect(() => {
    if (messages === undefined) return;
    // Failure here is not actionable for the user (the thread still renders)
    // but an uncaught rejection would still surface as a runtime error.
    void markThreadRead({ otherTag }).catch(() => undefined);
  }, [messages, otherTag, markThreadRead]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages?.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await sendMessage({ toTag: otherTag, body });
      setText("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Send failed");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2.5">
        <Button
          size="icon"
          variant="ghost"
          className="size-8 shrink-0"
          onClick={onBack}
          aria-label="Back to conversations"
        >
          <ArrowLeft className="size-4" />
        </Button>
        <Link
          to={`/dashboard/u/${encodeURIComponent(otherTag)}`}
          className="flex min-w-0 items-center gap-2.5"
        >
          <TagAvatar tag={otherTag} image={other?.image} className="size-9 text-[10px]" />
          <span className="min-w-0">
            <span className="block truncate font-mono text-sm font-semibold text-primary">
              {otherTag}
            </span>
            <span className="block text-[10px] text-muted-foreground">
              {other?.bio ? other.bio.slice(0, 44) : "view profile"}
            </span>
          </span>
        </Link>
        <Button
          size="icon"
          variant="outline"
          className="ml-auto size-8 shrink-0"
          onClick={() => openComposer({ dmTag: otherTag })}
          aria-label="Drop a file into this chat"
        >
          <Paperclip className="size-3.5" />
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2.5 p-3">
          {messages === undefined ? (
            <div className="flex h-24 items-center justify-center text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
            </div>
          ) : messages.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium">Say hi to {otherTag}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Text, Morse, or drop a file — PIN-locked drops supported.
              </p>
            </div>
          ) : (
            messages.map((m) => (
              <Bubble key={m._id} message={m} mine={myId !== undefined && m.fromId === myId} />
            ))
          )}
          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      <div className="flex items-center gap-2 border-t border-border/70 p-2.5">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && void send()}
          placeholder={`Message ${otherTag}`}
          className="flex-1 bg-muted/40 text-sm"
        />
        <Button
          size="icon"
          variant="outline"
          className="size-10 shrink-0"
          onClick={() => openComposer({ dmTag: otherTag })}
          aria-label="Attach a drop"
        >
          <Paperclip className="size-4" />
        </Button>
        <Button
          size="icon"
          className="size-10 shrink-0"
          disabled={!text.trim() || sending}
          onClick={() => void send()}
          aria-label="Send"
        >
          {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        </Button>
      </div>

      {/* Transmogrifier — Morse code encryptor/decryptor (Specification Section 1). */}
      <MorseConverter />
    </div>
  );
}

function Bubble({ message: m, mine }: { message: Message; mine: boolean }) {
  const verifyPin = useMutation(api.posts.verifyMessagePin);
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const ok = await checkUnlocked(m._id, m.attachment?.pinHash);
      if (alive) setUnlocked(ok);
    })();
    return () => {
      alive = false;
    };
  }, [m._id, m.attachment?.pinHash]);

  const a = m.attachment;
  const time = new Date(m.createdAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  const tryUnlock = async () => {
    setError(null);
    try {
      const ok = await verifyPin({ messageId: m._id, pin });
      if (ok) {
        rememberUnlock(m._id);
        setUnlocked(true);
      } else {
        setError("Wrong PIN");
        setPin("");
      }
    } catch {
      setError("Unlock failed");
    }
  };

  // Pre-built element, not a component value: a component created during
  // render would remount (and re-run the unlock check) on every keystroke.
  const iconEl = a
    ? createElement(kindIconOf(a.mime, a.fileName), {
        className: "size-8 text-muted-foreground",
      })
    : null;

  return (
    <div className={cn("flex max-w-[88%] flex-col", mine ? "self-end items-end" : "self-start items-start")}>
      <div className="flex items-center gap-1.5 px-1">
        <span className={cn("font-mono text-[10px]", mine ? "text-primary" : "text-muted-foreground")}>
          {m.fromTag}
        </span>
        <span className="text-[10px] text-muted-foreground/60">{time}</span>
      </div>

      {m.body && (
        <div
          className={cn(
            "mt-1 rounded-2xl px-3.5 py-2 text-sm leading-6",
            mine
              ? "rounded-br-md border border-primary/30 bg-primary/15"
              : "rounded-bl-md border border-border bg-card",
          )}
        >
          {m.body}
        </div>
      )}

      {a && (
        <div className="mt-1 w-56 overflow-hidden rounded-2xl border border-border bg-card">
          <div className="relative aspect-video bg-black/40">
            {a.thumb ? (
              <img src={a.thumb} alt={a.fileName} className="size-full object-cover" />
            ) : (
              <div className="flex size-full items-center justify-center">
                {iconEl}
              </div>
            )}
            {a.pinHash && (
              <span className="absolute right-1.5 top-1.5 rounded-full bg-black/70 p-1 text-[var(--neon-2)]">
                <Lock className="size-3" />
              </span>
            )}
          </div>
          <div className="p-2">
            <p className="truncate font-mono text-[11px] font-medium">{a.fileName}</p>
            <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
              {formatBytes(a.originalSize)} → {formatBytes(a.compressedSize)}
            </p>

            {a.pinHash && unlocked === false ? (
              <div className="mt-2 space-y-1.5">
                <InputOTP maxLength={4} value={pin} onChange={setPin}>
                  <InputOTPGroup>
                    <InputOTPSlot index={0} />
                    <InputOTPSlot index={1} />
                    <InputOTPSlot index={2} />
                    <InputOTPSlot index={3} />
                  </InputOTPGroup>
                </InputOTP>
                <Button
                  size="sm"
                  className="h-7 w-full text-[11px]"
                  disabled={pin.length !== 4}
                  onClick={() => void tryUnlock()}
                >
                  <LockOpen className="mr-1 size-3" /> Unlock
                </Button>
                {error && <p className="text-[10px] text-destructive">{error}</p>}
              </div>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="mt-2 h-7 w-full gap-1 text-[11px]"
                disabled={!a.payload && !a.storageId}
                onClick={() =>
                  void downloadRelayed(
                    {
                      fileName: a.fileName,
                      storageId: a.storageId,
                      payload: a.payload,
                      pinHash: a.pinHash,
                      onDeviceOnly: a.onDeviceOnly,
                    },
                    a.fileName,
                  )
                }
              >
                <Download className="size-3" />
                {a.payload || a.storageId ? "Download" : "Unavailable"}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
