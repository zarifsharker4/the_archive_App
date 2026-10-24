import { TagAvatar } from "@/components/archive/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/convex/_generated/api";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { checkUnlocked, downloadRelayed, rememberUnlock } from "@/lib/drops";
import { formatBytes, kindIconOf, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowLeft,
  Download,
  EllipsisVertical,
  Loader2,
  Lock,
  LockOpen,
  MessageSquarePlus,
  Paperclip,
  Search,
  Send,
  ShieldAlert,
  Users,
} from "lucide-react";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { useComposer } from "./composer-context";
import { MorseTranslator, MorseTranslatorButton } from "./MorseConverter";

type Message = Doc<"messages">;

/** A thread is either a 1:1 DM (keyed by @tag) or a Group DM (keyed by id). */
export type ChatThread =
  | { kind: "dm"; tag: string }
  | { kind: "group"; groupId: Id<"dmGroups">; name: string };

export function ChatPanel({
  variant,
  initialTag,
}: {
  variant: "rail" | "page";
  initialTag?: string | null;
}) {
  const [active, setActive] = useState<ChatThread | null>(
    initialTag ? { kind: "dm", tag: initialTag } : null,
  );
  const [startingNew, setStartingNew] = useState(false);

  // A deep link reload that resolves to no thread (deleted user, removed
  // group) simply falls back to the list.
  return (
    <div
      className={cn(
        "flex h-full flex-col",
        variant === "rail" ? "" : "min-h-[calc(100dvh-9rem)]",
      )}
    >
      {active ? (
        active.kind === "dm" ? (
          <ThreadView
            key={`dm:${active.tag}`}
            thread={active}
            onBack={() => {
              setActive(null);
              setStartingNew(false);
            }}
          />
        ) : (
          <ThreadView
            key={`group:${active.groupId}`}
            thread={active}
            onBack={() => {
              setActive(null);
              setStartingNew(false);
            }}
          />
        )
      ) : (
        <ThreadList
          startingNew={startingNew}
          onToggleNew={() => setStartingNew((s) => !s)}
          onOpenDm={(tag) => {
            setActive({ kind: "dm", tag });
            setStartingNew(false);
          }}
          onOpenGroup={(groupId: Id<"dmGroups">, name) => {
            setActive({ kind: "group", groupId, name });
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
  onOpenDm,
  onOpenGroup,
}: {
  startingNew: boolean;
  onToggleNew: () => void;
  onOpenDm: (tag: string) => void;
  onOpenGroup: (groupId: Id<"dmGroups">, name: string) => void;
}) {
  const conversations = useQuery(api.messages.listConversations);
  const groups = useQuery(api.messages.listGroups);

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
        <StartChat onPick={onOpenDm} onOpenGroup={onOpenGroup} />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-2">
            {conversations === undefined ? (
              <div className="flex h-24 items-center justify-center text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
              </div>
            ) : main.length === 0 &&
              filteredRequests.length === 0 &&
              (groups ?? []).length === 0 ? (
              <p className="px-3 py-8 text-center text-xs text-muted-foreground">
                No conversations yet. Hit <span className="text-primary">New</span> to
                start one.
              </p>
            ) : (
              <>
                {main.map((c) => (
                  <ThreadRow key={c.otherId} conversation={c} onOpen={onOpenDm} />
                ))}

                {groups !== undefined && groups.length > 0 && (
                  <>
                    <p className="px-2 pt-3 pb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                      Group chats
                    </p>
                    {groups.map((g) => (
                      <GroupRow key={g._id} group={g} onOpen={onOpenGroup} />
                    ))}
                  </>
                )}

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
                        <ThreadRow key={c.otherId} conversation={c} onOpen={onOpenDm} />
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

type DmGroup = NonNullable<
  Awaited<ReturnType<typeof useQuery<typeof api.messages.listGroups>>>
>[number];

function GroupRow({
  group,
  onOpen,
}: {
  group: DmGroup;
  onOpen: (groupId: Id<"dmGroups">, name: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(group._id, group.name)}
      className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-muted/60"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
        <Users className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-xs font-bold">{group.name}</span>
          <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
            {timeAgo(group.lastAt)}
          </span>
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
          group · by @{group.ownerTag}
        </span>
      </span>
    </button>
  );
}

function StartChat({
  onPick,
  onOpenGroup,
}: {
  onPick: (tag: string) => void;
  onOpenGroup: (groupId: Id<"dmGroups">, name: string) => void;
}) {
  const [mode, setMode] = useState<"dm" | "group">("dm");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex gap-2 px-3 pt-3">
        <Button
          size="sm"
          variant={mode === "dm" ? "default" : "outline"}
          className="h-8 flex-1 text-xs"
          onClick={() => setMode("dm")}
        >
          Direct message
        </Button>
        <Button
          size="sm"
          variant={mode === "group" ? "default" : "outline"}
          className="h-8 flex-1 gap-1.5 text-xs"
          onClick={() => setMode("group")}
        >
          <Users className="size-3.5" /> Group chat
        </Button>
      </div>
      {mode === "dm" ? <PickDm onPick={onPick} /> : <CreateGroup onDone={onOpenGroup} />}
    </div>
  );
}

function PickDm({ onPick }: { onPick: (tag: string) => void }) {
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

const MAX_GROUP_MEMBERS = 20;

function CreateGroup({
  onDone,
}: {
  onDone: (groupId: Id<"dmGroups">, name: string) => void;
}) {
  const users = useQuery(api.profile.listDirectory);
  const createGroup = useMutation(api.messages.createDmGroup);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);

  const toggle = (id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_GROUP_MEMBERS) next.add(id);
      else toast.error(`Group chats max out at ${MAX_GROUP_MEMBERS + 1} members`);
      return next;
    });
  };

  const create = async () => {
    const clean = name.trim();
    if (!clean) {
      toast.error("Give the group a name");
      return;
    }
    if (picked.size < 2) {
      toast.error("Pick at least two members");
      return;
    }
    setCreating(true);
    try {
      const memberTags = (users ?? [])
        .filter((u) => picked.has(u._id))
        .map((u) => u.tag ?? "");
      const groupId = await createGroup({ name: clean, memberTags });
      toast.success("Group created", { description: clean });
      onDone(groupId, clean);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the group");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Group name…"
        maxLength={60}
        className="mb-2 text-sm"
        autoFocus
      />
      <p className="mb-2 px-1 text-[11px] text-muted-foreground">
        Pick members ({picked.size} selected) — you'll be the group owner.
      </p>
      {(users ?? []).length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          No other users on the grid yet.
        </p>
      ) : (
        (users ?? []).map((u) => (
          <button
            key={u._id}
            type="button"
            onClick={() => toggle(u._id)}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors",
              picked.has(u._id) ? "bg-primary/10" : "hover:bg-muted/60",
            )}
          >
            <TagAvatar tag={u.tag} image={u.image} className="size-8 text-[9px]" />
            <span className="min-w-0">
              <span className="block truncate font-mono text-xs font-semibold">{u.tag}</span>
            </span>
            <span
              className={cn(
                "ml-auto size-4 shrink-0 rounded-full border",
                picked.has(u._id) ? "border-primary bg-primary" : "border-border",
              )}
            />
          </button>
        ))
      )}
      <Button
        className="mt-3 w-full"
        disabled={creating || picked.size < 2 || !name.trim()}
        onClick={() => void create()}
      >
        {creating ? <Loader2 className="size-4 animate-spin" /> : null}
        Create group ({picked.size + 1})
      </Button>
    </div>
  );
}

// ── Thread view ─────────────────────────────────────────────────────────────
function ThreadView({ thread, onBack }: { thread: ChatThread; onBack: () => void }) {
  const { user } = useAuth();
  const { openComposer } = useComposer();
  const sendMessage = useMutation(api.messages.sendMessage);
  const markThreadRead = useMutation(api.messages.markThreadRead);
  const isGroup = thread.kind === "group";

  const dmMessages = useQuery(
    api.messages.listMessages,
    thread.kind === "group" ? "skip" : { otherTag: thread.tag },
  );
  const groupMessages = useQuery(
    api.messages.listGroupMessages,
    thread.kind === "group" ? { groupId: thread.groupId } : "skip",
  );
  const messages = thread.kind === "group" ? groupMessages : dmMessages;
  const other = useQuery(
    api.profile.getByTag,
    thread.kind === "group" ? "skip" : { tag: thread.tag },
  );

  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [morseOpen, setMorseOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const myId = user?._id;

  useEffect(() => {
    if (messages === undefined) return;
    if (thread.kind === "group") return; // groups have no per-tag read marker yet
    // Failure here is not actionable for the user (the thread still renders)
    // but an uncaught rejection would still surface as a runtime error.
    void markThreadRead({ otherTag: thread.tag }).catch(() => undefined);
  }, [messages, thread, markThreadRead]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages?.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      if (thread.kind === "group") {
        await sendMessage({ groupId: thread.groupId, body });
      } else {
        await sendMessage({ toTag: thread.tag, body });
      }
      setText("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Send failed");
    } finally {
      setSending(false);
    }
  };

  const roomName = isGroup ? thread.name : thread.tag;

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
        {isGroup ? (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
              <Users className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold text-primary">
                {roomName}
              </span>
              <span className="block text-[10px] text-muted-foreground">
                group chat
              </span>
            </span>
          </div>
        ) : (
          <Link
            to={`/dashboard/u/${encodeURIComponent(thread.tag)}`}
            className="flex min-w-0 items-center gap-2.5"
          >
            <TagAvatar tag={thread.tag} image={other?.image} className="size-9 text-[10px]" />
            <span className="min-w-0">
              <span className="block truncate font-mono text-sm font-semibold text-primary">
                {thread.tag}
              </span>
              <span className="block text-[10px] text-muted-foreground">
                {other?.bio ? other.bio.slice(0, 44) : "view profile"}
              </span>
            </span>
          </Link>
        )}
        {/* The Morse translator lives here, in the room's top bar — never
            inline with the messages. */}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <MorseTranslatorButton onOpen={() => setMorseOpen(true)} />
          <Button
            size="icon"
            variant="outline"
            className="size-8"
            onClick={() => openComposer({ dmTag: thread.kind === "group" ? thread.name : thread.tag })}
            aria-label="Drop a file into this chat"
          >
            <Paperclip className="size-3.5" />
          </Button>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2.5 p-3">
          {messages === undefined ? (
            <div className="flex h-24 items-center justify-center text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
            </div>
          ) : messages.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium">
                {isGroup ? `Say hi to the ${roomName} crew` : `Say hi to ${roomName}`}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Text, Morse, or drop a file — PIN-locked drops supported.
              </p>
            </div>
          ) : (
            messages.map((m) => (
              <Bubble
                key={m._id}
                message={m}
                mine={myId !== undefined && m.fromId === myId}
                showSender={isGroup || !mineCheck(m, myId)}
              />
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
          placeholder={`Message ${roomName}`}
          className="flex-1 bg-muted/40 text-sm"
        />
        <Button
          size="icon"
          variant="outline"
          className="size-10 shrink-0"
          onClick={() => openComposer({ dmTag: thread.kind === "group" ? thread.name : thread.tag })}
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

      {/* The dedicated Morse translator modal — isolated from the feed. */}
      <MorseTranslator open={morseOpen} onOpenChange={setMorseOpen} />
    </div>
  );
}

function mineCheck(m: Message, myId: string | undefined): boolean {
  return myId !== undefined && m.fromId === myId;
}

function Bubble({
  message: m,
  mine,
  showSender,
}: {
  message: Message;
  mine: boolean;
  showSender: boolean;
}) {
  const verifyPin = useMutation(api.posts.verifyMessagePin);
  const deleteForMe = useMutation(api.messages.deleteMessageForMe);
  const deleteForEveryone = useMutation(api.messages.deleteMessageForEveryone);
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);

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

  const hideForMe = async () => {
    try {
      await deleteForMe({ messageId: m._id });
      setRemoved(true);
      toast.success("Message hidden for you");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const purgeForEveryone = async () => {
    try {
      await deleteForEveryone({ messageId: m._id });
      toast.success("Deleted for everyone");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  };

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

  if (removed) return null;

  return (
    <div
      className={cn(
        "group max-w-[88%] flex flex-col",
        mine ? "self-end items-end" : "self-start items-start",
      )}
    >
      <div className="flex items-center gap-1.5 px-1">
        {showSender && (
          <span
            className={cn(
              "font-mono text-[10px]",
              mine ? "text-primary" : "text-muted-foreground",
            )}
          >
            {m.fromTag}
          </span>
        )}
        <span className="text-[10px] text-muted-foreground/60">{time}</span>
        {mine && (
          <DropdownMenu>
            <DropdownMenuTrigger
              asChild
              aria-label="Message actions"
              className="opacity-60 transition-opacity hover:opacity-100 focus:outline-none"
            >
              <button
                type="button"
                aria-label="Message actions"
                className="rounded p-0.5 text-muted-foreground outline-none hover:text-primary"
              >
                <EllipsisVertical className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={mine ? "end" : "start"}>
              <DropdownMenuItem onClick={() => void hideForMe()}>
                Delete for me
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => void purgeForEveryone()}
              >
                Delete for everyone
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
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
