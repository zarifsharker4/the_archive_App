import { useQuery } from "convex/react";
import {
  ArrowLeft,
  Ghost,
  Link2,
  Plus,
  Send,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  addEchoFriend,
  clearEchoThread,
  readEchoState,
  removeEchoFriend,
  removeEchoMirror,
  sendEchoMessage,
  subscribeEchoRoom,
  type EchoFriend,
  type EchoState,
} from "@/lib/echo-room";
import { cn } from "@/lib/utils";
import { TagAvatar } from "./bits";

/**
 * ECHO ROOM — a sandbox for real friends, and the cloned-persona mirror.
 *
 * The sandbox is sealed: its transcripts live in `@/lib/echo-room` and are
 * never written to Cerebro. The only crossing point is deliberate — a message
 * the member sends AS a cloned friend persona is also copied into the Cerebro
 * mirror list, so it appears under that friend's name in Cerebro while the
 * real conversation stays inside this room.
 */

function useEchoState(): EchoState {
  return useSyncExternalStore(subscribeEchoRoom, readEchoState, readEchoState);
}

export function EchoRoomPanel({
  open,
  onOpenChange,
  onOpenGhostMode,
  onOpenNina,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Hands over to the stealth Ghost mode partition (gated accounts omit it). */
  onOpenGhostMode?: () => void;
  onOpenNina: () => void;
}) {
  const state = useEchoState();
  const directory = useQuery(api.profile.listDirectory);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const [notes, setNotes] = useState("");
  const [clone, setClone] = useState(true);

  const active = state.friends.find((friend) => friend.id === activeId) ?? null;
  const messages = active ? (state.threads[active.id] ?? []) : [];

  const knownTags = useMemo(() => {
    const rows = (directory ?? []) as { tag?: string | null; displayName?: string }[];
    return rows.filter((row) => !!row.tag).slice(0, 8);
  }, [directory]);

  const send = (from: "me" | "friend") => {
    if (!active || !draft.trim()) return;
    const message = sendEchoMessage(active.id, from, draft);
    if (!message) return;
    setDraft("");
    if (from === "friend" && active.clone) {
      toast.success(`Sent as ${active.name} · mirrored into Cerebro`);
    }
  };

  const createFriend = () => {
    const friend = addEchoFriend({ name, tag, clone, notes });
    if (!friend) {
      toast.error("Give the friend a name first.");
      return;
    }
    setActiveId(friend.id);
    setAdding(false);
    setName("");
    setTag("");
    setNotes("");
    setClone(true);
    toast.success(
      friend.clone
        ? `${friend.name} added as a cloned persona`
        : `${friend.name} added as a real friend`,
      {
        description: friend.clone
          ? "Messages sent as this persona mirror into Cerebro."
          : "This thread stays inside the Echo Room sandbox.",
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-1.25rem)] max-w-2xl gap-0 overflow-y-auto overscroll-contain border-[#3a0a12] bg-[#080406] p-0 text-[#f6e9ea] sm:max-w-2xl">
        <DialogHeader className="gap-1 border-b border-[#3a0a12] bg-[#0d0507] px-4 py-3.5 text-left">
          <p className="font-mono text-[9px] uppercase tracking-[0.32em] text-[#ff5560]/80">
            sandbox · isolated from Cerebro
          </p>
          <DialogTitle className="flex items-center gap-2 text-base font-black tracking-tight text-[#fdf2f3]">
            <Ghost className="size-4 text-[#ff3b47]" aria-hidden />
            Echo Room
          </DialogTitle>
          <DialogDescription className="text-[11px] leading-5 text-[#b99a9e]">
            Chat with real friends in a sealed sandbox. A cloned friend persona
            can also mirror its messages into Cerebro — the real conversation
            never leaves this room.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 px-4 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenNina}
              className="cursor-pointer rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-primary transition-colors hover:bg-primary/20"
            >
              Nina Project
            </button>
            {onOpenGhostMode && (
              <button
                type="button"
                onClick={onOpenGhostMode}
                className="cursor-pointer rounded-lg border border-[#ff3b47]/50 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-[#ff5560] transition-colors hover:bg-[#ff3b47]/15"
              >
                Ghost mode
              </button>
            )}
            <span className="ml-auto font-mono text-[9px] uppercase tracking-widest text-[#8c6f73]">
              sandbox · {state.friends.length} friend
              {state.friends.length === 1 ? "" : "s"}
            </span>
          </div>

          {active ? (
            <section className="space-y-2.5" aria-label={`Sandbox thread with ${active.name}`}>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveId(null)}
                  aria-label="Back to friends"
                  className="grid size-8 cursor-pointer place-items-center rounded-lg border border-[#3a0a12] text-[#b99a9e] transition-colors hover:text-[#f6e9ea]"
                >
                  <ArrowLeft className="size-3.5" />
                </button>
                <TagAvatar
                  tag={active.tag || `@${active.name}`}
                  name={active.name}
                  className="size-9 text-[10px]"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-[#f6e9ea]">{active.name}</p>
                  <p className="truncate font-mono text-[10px] text-[#8c6f73]">
                    {active.tag || "no handle"} · {active.clone ? "cloned persona" : "real friend"} · sandbox
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    clearEchoThread(active.id);
                    toast.success("Sandbox thread cleared");
                  }}
                  className="shrink-0 cursor-pointer rounded-md border border-[#3a0a12] px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-[#8c6f73] transition-colors hover:text-[#ff5560]"
                >
                  Clear
                </button>
              </div>

              <div
                role="log"
                aria-live="polite"
                className="flex max-h-64 min-h-32 flex-col gap-1.5 overflow-y-auto overscroll-contain rounded-xl border border-[#2a0810] bg-[#050203] p-2.5"
              >
                {messages.length === 0 ? (
                  <p className="my-auto text-center text-[11px] leading-5 text-[#8c6f73]">
                    Empty sandbox. Write below as yourself, or use{" "}
                    <span className="text-[#ff5560]">Send as {active.name}</span>
                    {active.clone ? " to mirror the persona into Cerebro." : " to stage a reply."}
                  </p>
                ) : (
                  messages.map((message) => (
                    <div
                      key={message.id}
                      className={cn(
                        "max-w-[85%] rounded-xl px-2.5 py-1.5",
                        message.from === "me"
                          ? "ml-auto border border-[#ff3b47]/45 bg-[#ff3b47]/15 text-[#fdf2f3]"
                          : "mr-auto border border-[#2a0810] bg-[#120709] text-[#e9d6d8]",
                      )}
                    >
                      <p className="whitespace-pre-wrap break-words text-[12px] leading-5">
                        {message.text}
                      </p>
                      <p className="mt-0.5 font-mono text-[8px] uppercase tracking-widest text-[#8c6f73]">
                        {message.from === "me" ? "you" : active.name} ·{" "}
                        {new Date(message.at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                  ))
                )}
              </div>

              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    send("me");
                  }
                }}
                placeholder="Write in the sandbox…"
                aria-label="Echo Room message"
                className="w-full rounded-lg border border-[#3a0a12] bg-[#0d0507] px-3 py-2 text-[12px] text-[#f6e9ea] outline-none placeholder:text-[#8c6f73] focus:border-[#ff3b47]/70"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={!draft.trim()}
                  onClick={() => send("me")}
                  className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#ff3b47]/60 bg-[#ff3b47]/15 px-2 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#ff5560] transition-colors hover:bg-[#ff3b47]/25 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="size-3" aria-hidden /> Send as you
                </button>
                <button
                  type="button"
                  disabled={!draft.trim()}
                  onClick={() => send("friend")}
                  className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#3a0a12] bg-[#120709] px-2 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#e9d6d8] transition-colors hover:border-[#ff3b47]/40 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Ghost className="size-3" aria-hidden /> Send as {active.name}
                </button>
              </div>
              <p className="text-[10px] leading-4 text-[#8c6f73]">
                {active.clone
                  ? "The persona button also writes the message into Cerebro under this friend's name. Your own messages stay here."
                  : "This friend is not a clone, so nothing here can reach Cerebro."}
              </p>
            </section>
          ) : (
            <>
              <section className="space-y-2" aria-label="Sandbox friends">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[#ff7a84]">
                    <Users className="size-3" aria-hidden /> Friends
                  </h3>
                  <button
                    type="button"
                    onClick={() => setAdding((value) => !value)}
                    className="cursor-pointer rounded-md border border-[#ff3b47]/50 px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-[#ff5560] transition-colors hover:bg-[#ff3b47]/15"
                  >
                    {adding ? "Close" : "Add friend"}
                  </button>
                </div>

                {adding && (
                  <div className="space-y-2 rounded-xl border border-[#3a0a12] bg-[#0d0507] p-2.5">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        value={name}
                        onChange={(event) => setName(event.target.value.slice(0, 48))}
                        placeholder="Friend name"
                        aria-label="Friend name"
                        className="rounded-lg border border-[#3a0a12] bg-[#050203] px-2.5 py-1.5 text-[12px] outline-none focus:border-[#ff3b47]/70"
                      />
                      <input
                        value={tag}
                        onChange={(event) => setTag(event.target.value.slice(0, 48))}
                        placeholder="@tag or social handle (optional)"
                        aria-label="Friend tag"
                        className="rounded-lg border border-[#3a0a12] bg-[#050203] px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-[#ff3b47]/70"
                      />
                    </div>
                    <textarea
                      value={notes}
                      onChange={(event) => setNotes(event.target.value.slice(0, 800))}
                      rows={2}
                      placeholder="Persona notes: how they talk, shared jokes, usual topics"
                      aria-label="Persona notes"
                      className="w-full resize-none rounded-lg border border-[#3a0a12] bg-[#050203] px-2.5 py-1.5 text-[12px] outline-none focus:border-[#ff3b47]/70"
                    />
                    <label className="flex items-center gap-2 text-[11px] text-[#e9d6d8]">
                      <input
                        type="checkbox"
                        checked={clone}
                        onChange={(event) => setClone(event.target.checked)}
                        className="size-3.5 accent-[#ff3b47]"
                      />
                      Cloned friend — persona messages may appear in Cerebro
                    </label>
                    {knownTags.length > 0 && (
                      <p className="flex flex-wrap items-center gap-1.5 font-mono text-[9px] text-[#8c6f73]">
                        <Link2 className="size-3" aria-hidden /> members:
                        {knownTags.map((row) => (
                          <button
                            key={row.tag}
                            type="button"
                            onClick={() => {
                              setTag(row.tag ?? "");
                              if (!name) setName(row.displayName ?? (row.tag ?? "").replace(/^@/, ""));
                            }}
                            className="cursor-pointer rounded border border-[#3a0a12] px-1.5 py-0.5 text-[9px] text-[#b99a9e] hover:text-[#ff5560]"
                          >
                            {row.tag}
                          </button>
                        ))}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={createFriend}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#ff3b47]/60 bg-[#ff3b47]/15 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#ff5560] transition-colors hover:bg-[#ff3b47]/25"
                    >
                      <Plus className="size-3" aria-hidden /> Save friend
                    </button>
                  </div>
                )}

                {state.friends.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[#3a0a12] px-3 py-4 text-[11px] text-[#b99a9e]">
                    No friends in the sandbox yet. Add a real friend to chat
                    privately, or a cloned persona to mirror into Cerebro.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {state.friends.map((friend) => (
                      <li
                        key={friend.id}
                        className="flex items-center gap-2.5 rounded-xl border border-[#2a0810] bg-[#0d0507] px-2.5 py-2"
                      >
                        <TagAvatar
                          tag={friend.tag || `@${friend.name}`}
                          name={friend.name}
                          className="size-9 text-[10px]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12px] font-semibold text-[#f6e9ea]">
                            {friend.name}
                          </span>
                          <span className="block truncate font-mono text-[10px] text-[#8c6f73]">
                            {friend.clone ? "cloned persona · mirrors to Cerebro" : "real friend · sandbox only"}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveId(friend.id)}
                          className="shrink-0 cursor-pointer rounded-md border border-[#ff3b47]/50 bg-[#ff3b47]/10 px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-[#ff5560] transition-colors hover:bg-[#ff3b47]/20"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            removeEchoFriend(friend.id);
                            toast.success("Removed from the sandbox");
                          }}
                          aria-label={`Remove ${friend.name}`}
                          className="shrink-0 cursor-pointer rounded-md border border-[#3a0a12] p-1 text-[#8c6f73] transition-colors hover:text-[#ff5560]"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-2" aria-label="Cerebro mirror">
                <h3 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[#ff7a84]">
                  <UserPlus className="size-3" aria-hidden /> Cerebro mirror
                </h3>
                {state.mirrors.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[#3a0a12] px-3 py-3 text-[11px] text-[#b99a9e]">
                    Nothing mirrored yet. Open a cloned persona and send a message
                    with the persona button.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {state.mirrors.map((mirror) => (
                      <li
                        key={mirror.friendId}
                        className="flex items-center gap-2.5 rounded-xl border border-[#2a0810] bg-[#0d0507] px-2.5 py-2"
                      >
                        <TagAvatar
                          tag={mirror.tag || `@${mirror.name}`}
                          name={mirror.name}
                          className="size-8 text-[10px]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-[11px] font-semibold text-[#f6e9ea]">
                            {mirror.name}
                          </span>
                          <span className="block truncate text-[10px] text-[#8c6f73]">
                            {mirror.lastText}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => removeEchoMirror(mirror.friendId)}
                          aria-label={`Remove mirror for ${mirror.name}`}
                          className="shrink-0 cursor-pointer rounded-md border border-[#3a0a12] p-1 text-[#8c6f73] transition-colors hover:text-[#ff5560]"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-[10px] leading-4 text-[#8c6f73]">
                  The mirror is one-way: personas appear in Cerebro, while every
                  sandbox transcript stays in this room.
                </p>
              </section>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The Cerebro mirror rows.
 *
 * Rendered inside Cerebro's thread list: each cloned persona that has sent a
 * message from the Echo Room appears here with its newest text. Selecting a row
 * goes back to the Echo Room, where the sandbox transcript lives.
 */
export function EchoMirrorRows({ query }: { query: string }) {
  const state = useEchoState();
  const needle = query.trim().toLowerCase().replace(/^@/, "");
  const rows = state.mirrors.filter(
    (mirror) =>
      !needle ||
      mirror.name.toLowerCase().includes(needle) ||
      mirror.tag.toLowerCase().replace(/^@/, "").includes(needle) ||
      mirror.lastText.toLowerCase().includes(needle),
  );
  if (rows.length === 0) return null;

  return (
    <>
      <p className="px-2 pb-1 pt-3 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        Echo Room · mirrored
      </p>
      {rows.map((mirror) => (
        <Link
          key={mirror.friendId}
          to="/dashboard/settings?section=echo-room"
          className="group flex w-full items-center gap-3 rounded-xl border border-transparent px-2.5 py-2.5 text-left transition-colors hover:border-border hover:bg-muted/50"
          title="Opens the Echo Room, where this sandbox thread lives"
        >
          <TagAvatar
            tag={mirror.tag || `@${mirror.name}`}
            name={mirror.name}
            className="size-10 text-[10px]"
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <span className="truncate font-mono text-xs font-semibold">
                {mirror.name}
              </span>
              <span className="ml-auto shrink-0 rounded-full border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 px-1.5 font-mono text-[8px] uppercase tracking-widest text-[var(--neon-2)]">
                clone
              </span>
            </span>
            <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
              {mirror.lastText}
            </span>
          </span>
        </Link>
      ))}
    </>
  );
}
