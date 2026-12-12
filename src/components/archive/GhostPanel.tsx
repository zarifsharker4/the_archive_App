import { useQuery } from "convex/react";
import {
  ArrowLeft,
  ChevronRight,
  Ghost,
  Loader2,
  Lock,
  Search,
  Send,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  addGhostClone,
  addGhostMessage,
  canUseGhost,
  clearGhostThread,
  ghostAccountKey,
  normalizeGhostTag,
  removeGhostClone,
  setGhostEnabled,
  setThreadHidden,
  useGhost,
  type GhostClone,
  type GhostState,
  type GhostTierUser,
} from "@/lib/ghost-mode";
import { TagAvatar } from "./bits";
import { EchoRoomPanel } from "./EchoRoom";

/**
 * GHOST MODE — the secret-aware entry inside Settings.
 *
 * The visible row is an ordinary Nina Project shortcut. The small ghost glyph
 * tucked beneath it is the actual trigger: it opens the stealth partition and
 * is rendered *only* for Pro, Ultra (Co-Owner) and Dungeon Master accounts, so
 * a Standard account never sees the control at all.
 *
 * Inside the partition:
 *   - real Cerebro threads can be moved into stealth (their @tag is filtered
 *     out of the normal list while ghost mode is closed),
 *   - public profiles can be cloned into decoy friend threads (display name,
 *     avatar and @tag only — never a real conversation),
 *   - simulated messages can be sent as the owner or as the cloned persona.
 *
 * Cloned threads never touch Convex: they live in `@/lib/ghost-mode`.
 */

type DirectoryRow = {
  _id: string;
  tag: string;
  name: string;
  displayName: string;
  image?: string;
};

type ConversationRow = {
  otherId?: string;
  otherTag: string;
  otherImage?: string | null;
  lastText?: string | null;
  lastFileName?: string | null;
};

export function GhostSettingsEntry({
  me,
}: {
  me: (GhostTierUser & { tag?: string | null }) | null | undefined;
}) {
  const account = ghostAccountKey(me);
  const ghost = useGhost(account);
  const [open, setOpen] = useState(false);
  // The small ghost icon opens the Echo Room sandbox; Ghost mode is one tap
  // further inside it, so the two rooms never share a screen by accident.
  const [echoOpen, setEchoOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  // A Cerebro mirror row links here with ?section=echo-room, which opens the
  // Echo Room straight away instead of the plain Settings list.
  useEffect(() => {
    if (location.search.includes("echo-room")) setEchoOpen(true);
  }, [location.search]);
  // A downgrade unmounts the whole entry (and this panel with it), so a free
  // account can never keep the stealth partition open. Cerebro additionally
  // re-checks the tier before revealing hidden threads.
  // Every account gets the Nina Project button and the small Echo Room icon.
  // The stealth Ghost mode behind it stays tier-gated.
  const allowed = canUseGhost(me);

  const enter = () => {
    setEchoOpen(true);
  };

  return (
    <section aria-label="Nina Project" className="space-y-1.5">
      {/* The large Nina Project button sits at the very top of Settings. */}
      <Link
        to="/dashboard/nina"
        className="glass flex cursor-pointer items-center gap-3 rounded-2xl border-primary/40 p-4 transition-colors hover:border-primary/60 hover:bg-primary/5 sm:p-5"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <Ghost className="size-6" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-black tracking-tight sm:text-lg">
            Nina Project
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            anonymous chat · ghost inbox · drops
          </span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-primary" />
      </Link>

      {/* Directly below it: the small ghost icon opens the Echo Room. */}
      <div className="flex items-center justify-end gap-2 px-1">
        <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/60">
          {ghost.enabled ? "echo room · partition open" : "echo room"}
        </span>
        <button
          type="button"
          onClick={enter}
          title="Echo Room"
          aria-label="Echo Room"
          aria-haspopup="dialog"
          className={cn(
            "grid size-8 cursor-pointer place-items-center rounded-lg border bg-card/40 transition-colors",
            ghost.enabled
              ? "border-[#ff3b47]/60 text-[#ff3b47]"
              : "border-border/70 text-muted-foreground/70 hover:border-primary/50 hover:text-primary",
          )}
        >
          <Ghost className="size-3.5" />
        </button>
      </div>

      <EchoRoomPanel
        open={echoOpen}
        onOpenChange={setEchoOpen}
        onOpenNina={() => {
          setEchoOpen(false);
          navigate("/dashboard/nina");
        }}
        onOpenGhostMode={
          allowed
            ? () => {
                setEchoOpen(false);
                setGhostEnabled(account, true);
                setOpen(true);
              }
            : undefined
        }
      />

      <GhostPanel
        account={account}
        ghost={ghost}
        open={open}
        onOpenChange={(next) => {
          // Closing the panel keeps the partition open, so the owner can walk
          // back to Cerebro and read the stealth threads. "Exit ghost mode"
          // is the explicit action that closes it again.
          setOpen(next);
        }}
      />
    </section>
  );
}

function GhostPanel({
  account,
  ghost,
  open,
  onOpenChange,
}: {
  account: string;
  ghost: GhostState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const conversations = useQuery(api.messages.listConversations);
  const directory = useQuery(api.profile.listDirectory);
  const navigate = useNavigate();

  const [friendQuery, setFriendQuery] = useState("");
  const [activeCloneId, setActiveCloneId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  // A removed clone simply resolves to null, which falls back to the list.
  const activeClone =
    ghost.clones.find((clone) => clone.id === activeCloneId) ?? null;

  const realThreads = useMemo(() => {
    const rows = ((conversations ?? []) as ConversationRow[]).filter(
      (row) => !!row.otherTag,
    );
    const known = new Set(rows.map((row) => normalizeGhostTag(row.otherTag)));
    const orphans = ghost.hiddenThreads
      .filter((tag) => !known.has(tag))
      .map<ConversationRow>((tag) => ({ otherTag: `@${tag}` }));
    return [...rows, ...orphans];
  }, [conversations, ghost.hiddenThreads]);

  const friendResults = useMemo(() => {
    const needle = friendQuery.trim().toLowerCase().replace(/^@/, "");
    const rows = ((directory ?? []) as DirectoryRow[]).filter((row) => !!row.tag);
    const matches = needle
      ? rows.filter((row) =>
          [row.tag, row.displayName, row.name].some((value) =>
            (value ?? "").toLowerCase().includes(needle),
          ),
        )
      : rows;
    return matches.slice(0, 24);
  }, [directory, friendQuery]);

  const clonedTags = useMemo(
    () => new Set(ghost.clones.map((clone) => normalizeGhostTag(clone.tag))),
    [ghost.clones],
  );

  const send = (from: "me" | "friend") => {
    if (!activeClone) return;
    const message = addGhostMessage(account, activeClone.id, from, draft);
    if (!message) return;
    setDraft("");
  };

  const openRealThread = (tag: string) => {
    onOpenChange(false);
    navigate(`/dashboard/messages/${tag.replace(/^@/, "")}`);
    toast.info("Thread opened from the stealth partition", {
      description: "It stays hidden from Cerebro while ghost mode is closed.",
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[88vh] w-[calc(100vw-1.25rem)] max-w-2xl gap-0 overflow-y-auto overscroll-contain border-[#3a0a12] bg-[#080406] p-0 text-[#f6e9ea] sm:max-w-2xl"
        aria-describedby="ghost-panel-description"
      >
        <DialogHeader className="gap-1 border-b border-[#3a0a12] bg-[#0d0507] px-4 py-3.5 text-left">
          <p className="font-mono text-[9px] uppercase tracking-[0.32em] text-[#ff5560]/80">
            Nina Project · stealth partition
          </p>
          <DialogTitle className="flex items-center gap-2 text-base font-black tracking-tight text-[#fdf2f3]">
            <Ghost className="size-4 text-[#ff3b47]" aria-hidden />
            Ghost mode
          </DialogTitle>
          <DialogDescription
            id="ghost-panel-description"
            className="text-[11px] leading-5 text-[#b99a9e]"
          >
            A separate space inside this same account. Hidden chats and cloned
            friends are concealed the moment this panel closes.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 px-4 py-4">
          {/* Partition state */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#3a0a12] bg-[#120709] px-3 py-2.5">
            <div className="min-w-0">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#ff7a84]">
                {ghost.enabled ? "partition open" : "partition closed"}
              </p>
              <p className="mt-0.5 text-[11px] text-[#b99a9e]">
                {ghost.enabled
                  ? "Stealth threads are visible in Cerebro right now."
                  : "Stealth threads are concealed from Cerebro."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (ghost.enabled) {
                  setGhostEnabled(account, false);
                  onOpenChange(false);
                  toast.success("Stealth partition closed");
                } else {
                  setGhostEnabled(account, true);
                  toast.success("Stealth partition opened");
                }
              }}
              className="cursor-pointer rounded-lg border border-[#ff3b47]/60 bg-[#ff3b47]/10 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[#ff5560] transition-colors hover:bg-[#ff3b47]/20"
            >
              {ghost.enabled ? "Exit ghost mode" : "Open partition"}
            </button>
          </div>

          {activeClone ? (
            <CloneThread
              account={account}
              clone={activeClone}
              ghost={ghost}
              draft={draft}
              onDraft={setDraft}
              onSend={send}
              onBack={() => {
                setActiveCloneId(null);
                setDraft("");
              }}
            />
          ) : (
            <>
              {/* Real threads: hidden / restored */}
              <section className="space-y-2" aria-label="Stealth chats">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[#ff7a84]">
                    <Lock className="size-3" aria-hidden /> Stealth chats
                  </h3>
                  <span className="font-mono text-[9px] uppercase tracking-widest text-[#8c6f73]">
                    real · never cloned
                  </span>
                </div>

                {conversations === undefined ? (
                  <p className="flex items-center gap-2 rounded-lg border border-dashed border-[#3a0a12] px-3 py-4 text-[11px] text-[#b99a9e]">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    Reading real threads…
                  </p>
                ) : realThreads.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[#3a0a12] px-3 py-4 text-[11px] text-[#b99a9e]">
                    No real Cerebro threads yet. Start one in Cerebro, then hide
                    it here.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {realThreads.map((row) => {
                      const tag = normalizeGhostTag(row.otherTag);
                      const hidden = ghost.hiddenThreads.includes(tag);
                      return (
                        <li
                          key={`real-${tag}`}
                          className={cn(
                            "flex items-center gap-2.5 rounded-xl border px-2.5 py-2",
                            hidden
                              ? "border-[#ff3b47]/45 bg-[#ff3b47]/5"
                              : "border-[#2a0810] bg-[#0d0507]",
                          )}
                        >
                          <TagAvatar
                            tag={row.otherTag}
                            image={row.otherImage}
                            className="size-8 text-[10px]"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-mono text-[12px] font-semibold text-[#f6e9ea]">
                              {row.otherTag}
                            </span>
                            <span className="block truncate text-[10px] text-[#8c6f73]">
                              {hidden
                                ? "hidden while ghost mode is closed"
                                : (row.lastText ?? "real Cerebro thread")}
                            </span>
                          </span>
                          {hidden && (
                            <button
                              type="button"
                              onClick={() => openRealThread(row.otherTag)}
                              className="shrink-0 cursor-pointer rounded-md border border-[#ff3b47]/50 px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-[#ff5560] transition-colors hover:bg-[#ff3b47]/15"
                            >
                              Open
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setThreadHidden(account, row.otherTag, !hidden)}
                            aria-pressed={hidden}
                            className={cn(
                              "shrink-0 cursor-pointer rounded-md border px-2 py-1 font-mono text-[9px] uppercase tracking-widest transition-colors",
                              hidden
                                ? "border-[#3a0a12] text-[#b99a9e] hover:text-[#f6e9ea]"
                                : "border-[#ff3b47]/50 text-[#ff5560] hover:bg-[#ff3b47]/15",
                            )}
                          >
                            {hidden ? "Unhide" : "Hide"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Cloned / decoy friends */}
              <section className="space-y-2" aria-label="Cloned friends">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[#ff7a84]">
                    <UserPlus className="size-3" aria-hidden /> Cloned friends
                  </h3>
                  <span className="font-mono text-[9px] uppercase tracking-widest text-[#8c6f73]">
                    {ghost.clones.length} decoy
                  </span>
                </div>

                {ghost.clones.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[#3a0a12] px-3 py-4 text-[11px] text-[#b99a9e]">
                    No cloned friends yet. Pick someone under Add friends — a
                    decoy thread opens with their public name and picture only.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {ghost.clones.map((clone) => (
                      <li
                        key={clone.id}
                        className="flex items-center gap-2.5 rounded-xl border border-[#2a0810] bg-[#0d0507] px-2.5 py-2"
                      >
                        <TagAvatar
                          tag={clone.tag}
                          image={clone.image}
                          name={clone.displayName}
                          className="size-9 text-[10px]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12px] font-semibold text-[#f6e9ea]">
                            {clone.displayName}
                          </span>
                          <span className="block truncate font-mono text-[10px] text-[#8c6f73]">
                            {clone.tag} · cloned
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveCloneId(clone.id)}
                          className="shrink-0 cursor-pointer rounded-md border border-[#ff3b47]/50 bg-[#ff3b47]/10 px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-[#ff5560] transition-colors hover:bg-[#ff3b47]/20"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            removeGhostClone(account, clone.id);
                            toast.success("Decoy thread removed");
                          }}
                          aria-label={`Remove cloned friend ${clone.displayName}`}
                          className="shrink-0 cursor-pointer rounded-md border border-[#3a0a12] p-1 text-[#8c6f73] transition-colors hover:text-[#ff5560]"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Add friends */}
              <section className="space-y-2" aria-label="Add friends">
                <h3 className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#ff7a84]">
                  Add friends
                </h3>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#8c6f73]"
                    aria-hidden
                  />
                  <input
                    value={friendQuery}
                    onChange={(event) => setFriendQuery(event.target.value)}
                    placeholder="Search a public profile to clone…"
                    aria-label="Search a public profile to clone"
                    className="w-full rounded-lg border border-[#3a0a12] bg-[#0d0507] py-2 pl-8 pr-3 font-mono text-[11px] text-[#f6e9ea] outline-none placeholder:text-[#8c6f73] focus:border-[#ff3b47]/70"
                  />
                </div>

                {directory === undefined ? (
                  <p className="flex items-center gap-2 px-1 py-2 text-[11px] text-[#b99a9e]">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    Reading the member directory…
                  </p>
                ) : friendResults.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[#3a0a12] px-3 py-4 text-[11px] text-[#b99a9e]">
                    {friendQuery.trim()
                      ? "No public profile matches that search."
                      : "No other members are published yet."}
                  </p>
                ) : (
                  <ul className="max-h-56 space-y-1 overflow-y-auto overscroll-contain pr-0.5">
                    {friendResults.map((row) => {
                      const already = clonedTags.has(normalizeGhostTag(row.tag));
                      return (
                        <li
                          key={row._id}
                          className="flex items-center gap-2.5 rounded-lg border border-[#2a0810] bg-[#0d0507] px-2.5 py-1.5"
                        >
                          <TagAvatar
                            tag={row.tag}
                            image={row.image}
                            name={row.displayName}
                            className="size-7 text-[9px]"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[11px] font-semibold text-[#f6e9ea]">
                              {row.displayName}
                            </span>
                            <span className="block truncate font-mono text-[9px] text-[#8c6f73]">
                              {row.tag}
                            </span>
                          </span>
                          <button
                            type="button"
                            disabled={already}
                            onClick={() => {
                              const id = addGhostClone(account, {
                                tag: row.tag,
                                displayName: row.displayName,
                                image: row.image,
                              });
                              if (!id) {
                                toast.error("That profile could not be cloned.");
                                return;
                              }
                              toast.success(`${row.displayName} cloned`, {
                                description:
                                  "A decoy thread was created. No real chat was opened.",
                              });
                              setActiveCloneId(id);
                            }}
                            className="shrink-0 cursor-pointer rounded-md border border-[#ff3b47]/50 px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-[#ff5560] transition-colors hover:bg-[#ff3b47]/15 disabled:cursor-not-allowed disabled:border-[#3a0a12] disabled:text-[#8c6f73]"
                          >
                            {already ? "Cloned" : "Clone"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <p className="rounded-lg border border-[#2a0810] bg-[#0d0507] px-3 py-2 text-[10px] leading-4 text-[#8c6f73]">
                Isolation: real Cerebro threads, stealth threads and cloned
                decoys never share a message store. Cloned threads are simulated
                locally on this device and are never sent to anyone.
              </p>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CloneThread({
  account,
  clone,
  ghost,
  draft,
  onDraft,
  onSend,
  onBack,
}: {
  account: string;
  clone: GhostClone;
  ghost: GhostState;
  draft: string;
  onDraft: (value: string) => void;
  onSend: (from: "me" | "friend") => void;
  onBack: () => void;
}) {
  const messages = ghost.threads[clone.id] ?? [];

  return (
    <section className="space-y-2.5" aria-label={`Cloned thread with ${clone.displayName}`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to cloned friends"
          className="grid size-8 cursor-pointer place-items-center rounded-lg border border-[#3a0a12] text-[#b99a9e] transition-colors hover:text-[#f6e9ea]"
        >
          <ArrowLeft className="size-3.5" />
        </button>
        <TagAvatar
          tag={clone.tag}
          image={clone.image}
          name={clone.displayName}
          className="size-9 text-[10px]"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-[#f6e9ea]">
            {clone.displayName}
          </p>
          <p className="truncate font-mono text-[10px] text-[#8c6f73]">
            {clone.tag} · decoy thread · simulated
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            clearGhostThread(account, clone.id);
            toast.success("Thread cleared");
          }}
          className="shrink-0 cursor-pointer rounded-md border border-[#3a0a12] px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-[#8c6f73] transition-colors hover:text-[#ff5560]"
        >
          Clear
        </button>
      </div>

      <div
        role="log"
        aria-label={`Simulated messages with ${clone.displayName}`}
        aria-live="polite"
        className="flex max-h-64 min-h-32 flex-col gap-1.5 overflow-y-auto overscroll-contain rounded-xl border border-[#2a0810] bg-[#050203] p-2.5"
      >
        {messages.length === 0 ? (
          <p className="my-auto text-center text-[11px] leading-5 text-[#8c6f73]">
            Empty thread. Write a message below, or use{" "}
            <span className="text-[#ff5560]">Ghost send</span> to stage a reply
            from {clone.displayName}.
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
              <p
                className={cn(
                  "mt-0.5 font-mono text-[8px] uppercase tracking-widest",
                  message.from === "me" ? "text-[#ff9aa1]/70" : "text-[#8c6f73]",
                )}
              >
                {message.from === "me" ? "you" : clone.displayName} ·{" "}
                {new Date(message.at).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </p>
            </div>
          ))
        )}
      </div>

      <div className="space-y-1.5">
        <input
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              onSend("me");
            }
          }}
          placeholder={`Message as yourself…`}
          aria-label="Simulated message text"
          className="w-full rounded-lg border border-[#3a0a12] bg-[#0d0507] px-3 py-2 text-[12px] text-[#f6e9ea] outline-none placeholder:text-[#8c6f73] focus:border-[#ff3b47]/70"
        />
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!draft.trim()}
            onClick={() => onSend("me")}
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#ff3b47]/60 bg-[#ff3b47]/15 px-2 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#ff5560] transition-colors hover:bg-[#ff3b47]/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="size-3" aria-hidden /> Send
          </button>
          <button
            type="button"
            disabled={!draft.trim()}
            onClick={() => onSend("friend")}
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#3a0a12] bg-[#120709] px-2 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#e9d6d8] transition-colors hover:border-[#ff3b47]/40 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Ghost className="size-3" aria-hidden /> Ghost send
          </button>
        </div>
        <p className="text-[10px] leading-4 text-[#8c6f73]">
          Both buttons write to this decoy thread only. Ghost send appears as{" "}
          {clone.displayName}, exactly like an incoming message.
        </p>
      </div>
    </section>
  );
}
