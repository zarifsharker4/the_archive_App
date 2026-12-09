import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAiStream } from "@/hooks/use-ai-stream";
import { useSecretChat } from "@/hooks/use-secret-chat";
import {
  clearThread,
  loadThread,
  saveThread,
  type StoredAiMessage,
} from "@/lib/ai-memory";
import { errorText } from "@/lib/convex-error";
import {
  buildSecretPrompt,
  cloneSystemPrompt,
  noteSecretChatMessage,
  REAL_FRIEND_SYSTEM,
  SECRET_CHAT_CHIP,
  SECRET_CHAT_NAME,
  secretThreadId,
  type SecretChatLockReason,
  type SecretChatMode,
  type SecretClone,
  type SecretCloneDraft,
} from "@/lib/secret-chat";
import { cn } from "@/lib/utils";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  HeartHandshake,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

/**
 * ECHO ROOM — visible, discoverable home of the private simulation chat.
 *
 * The room is one pane with three fixed parts, so a phone keyboard can never
 * shift the layout: header + honesty banner, the scrolling transcript, and the
 * composer. Clones live in a rail on desktop and a horizontal chip row on
 * phones, both driven by the same list.
 *
 * Honesty is structural, not a one-off notice:
 *   - the banner under the header never goes away,
 *   - every assistant bubble is signed with the clone's name and "clone",
 *   - the persona prompt forbids pretending to be the real person.
 *
 * Memory isolation is structural too: each conversation is mounted under a
 * `key={threadId}`, so switching clone or mode unmounts the previous transcript
 * (aborting any in-flight stream) and mounts exactly one IndexedDB thread.
 */

const OPENERS: Record<SecretChatMode, string[]> = {
  clone: [
    "Hey, it's been a while. How have you been?",
    "What are you up to today?",
    "Tell me something only you would say.",
  ],
  real: [
    "I need to talk something through.",
    "Tell me something good that happened today.",
    "Keep me company for a minute.",
  ],
};

/** How long a reply may take before the watchdog frees the composer. */
const REPLY_TIMEOUT_MS = 45_000;

const EMPTY_DRAFT: SecretCloneDraft = {
  name: "",
  tone: "",
  language: "",
  memories: "",
  topics: "",
  jokes: "",
};

export default function SecretChat({
  onBack,
  hideBackOnDesktop = false,
}: {
  onBack: () => void;
  hideBackOnDesktop?: boolean;
}) {
  const {
    state,
    access,
    isLoading,
    activeClone,
    createClone,
    editClone,
    removeClone,
    selectClone,
    selectMode,
  } = useSecretChat();
  const reduced = useReducedMotion();

  const mode = state.mode;
  const activeCloneId = activeClone?.id ?? null;
  const threadId = secretThreadId(mode, activeCloneId);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SecretClone | null>(null);
  const [draft, setDraft] = useState<SecretCloneDraft>(EMPTY_DRAFT);
  const [deleteTarget, setDeleteTarget] = useState<SecretClone | null>(null);

  // A clone is always selected in clone mode, so the rail never opens blank
  // once the member owns at least one clone.
  useEffect(() => {
    if (mode !== "clone" || activeCloneId) return;
    const first = state.clones[0];
    if (first) selectClone(first.id);
  }, [activeCloneId, mode, selectClone, state.clones]);

  const openCreate = () => {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setEditorOpen(true);
  };

  const openEdit = (clone: SecretClone) => {
    setEditing(clone);
    setDraft({
      name: clone.name,
      tone: clone.tone,
      language: clone.language,
      memories: clone.memories,
      topics: clone.topics,
      jokes: clone.jokes,
    });
    setEditorOpen(true);
  };

  const saveClone = () => {
    const name = draft.name.trim();
    if (!name) {
      toast.error("Give the clone a name");
      return;
    }
    if (editing) {
      const updated = editClone(editing.id, draft);
      if (!updated) {
        toast.error("Could not save this clone");
        return;
      }
      toast.success("Clone updated", { description: updated.name });
    } else {
      const created = createClone(draft);
      if (!created) {
        toast.error("Could not create this clone");
        return;
      }
      toast.success("Clone created", {
        description: `${created.name} is ready in the Echo Room`,
      });
    }
    setEditorOpen(false);
  };

  const confirmDelete = async () => {
    const target = deleteTarget;
    if (!target) return;
    await clearThread(secretThreadId("clone", target.id));
    removeClone(target.id);
    setDeleteTarget(null);
    toast.success("Clone deleted", {
      description: `${target.name} and its memory are gone`,
    });
  };

  const lockCopy = useMemo(() => lockStateCopy(access.reason), [access.reason]);

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
      </div>
    );
  }

  if (!access.allowed) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <RoomHeader
          onBack={onBack}
          hideBackOnDesktop={hideBackOnDesktop}
          subtitle="Members only"
        />
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card/40 p-6 text-center">
            <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl border border-border bg-background/60 text-muted-foreground">
              <Lock className="size-5" />
            </span>
            <h3 className="text-sm font-semibold">{lockCopy.title}</h3>
            <p className="mx-auto mt-1.5 max-w-xs text-xs leading-5 text-muted-foreground">
              {lockCopy.body}
            </p>
            <button
              type="button"
              onClick={onBack}
              className="mt-4 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
            >
              Back to conversations
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background/30">
      <RoomHeader
        onBack={onBack}
        hideBackOnDesktop={hideBackOnDesktop}
        subtitle={
          mode === "clone"
            ? activeClone
              ? `Simulated clone · ${activeClone.name}`
              : "Simulated clone"
            : "Real-friend companion"
        }
        actions={
          <div className="flex shrink-0 items-center gap-1">
            {/* Below the sidebar breakpoint the rail's Edit/Delete buttons are
                hidden, so the header carries them instead. */}
            {activeClone && (
              <div className="flex items-center gap-1 @[30rem]:hidden">
                <Button
                  size="icon"
                  variant="outline"
                  className="size-8"
                  onClick={() => openEdit(activeClone)}
                  aria-label={`Edit ${activeClone.name}`}
                  title={`Edit ${activeClone.name}`}
                >
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="outline"
                  className="size-8 text-destructive hover:text-destructive"
                  onClick={() => setDeleteTarget(activeClone)}
                  aria-label={`Delete ${activeClone.name}`}
                  title={`Delete ${activeClone.name}`}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-8 shrink-0 gap-1.5 px-2.5 text-[11px]"
              onClick={openCreate}
              aria-label="New clone"
            >
              <Plus className="size-3.5" />
              <span className="hidden @[22rem]:inline">New clone</span>
            </Button>
          </div>
        }
      />

      <ModeSwitch mode={mode} reduced={!!reduced} onChange={selectMode} />

      {/* Permanent honesty label — visible in every mode, never a nag. */}
      <div className="flex items-start gap-2 border-b border-border/60 bg-muted/20 px-3 py-1.5 text-[11px] leading-4 text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary/80" />
        <p className="min-w-0">
          {mode === "clone" && activeClone ? (
            <>
              <span className="font-semibold text-foreground/80">Simulation.</span>{" "}
              {activeClone.name} is an AI clone you built from your notes — not the
              real person, and unable to call, meet or act outside this chat.
            </>
          ) : mode === "real" ? (
            <>
              <span className="font-semibold text-foreground/80">Real friend.</span>{" "}
              An honest AI companion: no borrowed identity, no real-world promises.
            </>
          ) : (
            <>
              <span className="font-semibold text-foreground/80">Simulation.</span>{" "}
              Every clone here is an AI character built from your notes, never the
              real person.
            </>
          )}
        </p>
      </div>

      {/* Container, not viewport: the Echo Room also lives in the narrow chat
          rail, where a 360px-wide column must never try to fit a clone sidebar. */}
      <div className="@container flex min-h-0 flex-1">
        <CloneRail
          clones={state.clones}
          activeId={activeCloneId}
          onSelect={selectClone}
          onCreate={openCreate}
          onEdit={openEdit}
          onDelete={setDeleteTarget}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Phone clone switcher: same list, horizontal, above the transcript. */}
          <CloneChips
            clones={state.clones}
            activeId={activeCloneId}
            onSelect={selectClone}
            onCreate={openCreate}
          />

          <SecretConversation
            key={threadId}
            mode={mode}
            clone={activeClone}
            reduced={!!reduced}
            onCreateClone={openCreate}
          />
        </div>
      </div>

      <CloneEditorDialog
        open={editorOpen}
        editing={editing}
        draft={draft}
        onDraftChange={setDraft}
        onClose={() => setEditorOpen(false)}
        onSave={saveClone}
      />

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the clone and its whole conversation from this device.
              It cannot be undone, and the real person is never affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep clone</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => void confirmDelete()}
            >
              Delete clone
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ── One conversation (remounted per clone / mode) ───────────────────────────

function SecretConversation({
  mode,
  clone,
  reduced,
  onCreateClone,
}: {
  mode: SecretChatMode;
  clone: SecretClone | null;
  reduced: boolean;
  onCreateClone: () => void;
}) {
  const threadId = secretThreadId(mode, clone?.id ?? null);
  const ready = mode === "real" || !!clone;
  const { markRead } = useSecretChat();
  const stream = useAiStream();

  const [messages, setMessages] = useState<StoredAiMessage[]>([]);
  const [restored, setRestored] = useState(false);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);
  const aliveRef = useRef(true);
  const timedOutRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void loadThread(threadId).then((stored) => {
      if (!alive) return;
      setMessages(stored);
      setRestored(true);
    });
    return () => {
      alive = false;
    };
  }, [ready, threadId]);

  useEffect(() => {
    if (!restored) return;
    void saveThread(threadId, messages);
  }, [messages, restored, threadId]);

  useEffect(() => {
    markRead();
  }, [markRead]);

  // Follow the newest message only when the reader is already at the bottom.
  useEffect(() => {
    if (!stickToBottom.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const frame = requestAnimationFrame(() =>
      el.scrollTo({ top: el.scrollHeight, behavior: "auto" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [messages, stream.text, pending]);

  // Auto-grow the composer up to a fixed ceiling; the box never jumps size.
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [input]);

  const busy = pending || stream.streaming;

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const send = async (raw?: string) => {
    const text = (raw ?? input).trim();
    if (!text || busy || !ready) return;
    if (mode === "clone" && !clone) {
      toast.error("Create a clone first");
      return;
    }

    const userMessage: StoredAiMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text,
      at: Date.now(),
    };
    const history = messages;
    setMessages((current) => [...current, userMessage]);
    setInput("");
    setError(null);
    setPending(true);
    stickToBottom.current = true;
    noteSecretChatMessage({ role: "user", text, read: true });
    stream.reset();

    // A provider that never answers must not lock the composer forever: after
    // the watchdog the request is aborted and the member can simply retry.
    const watchdog = window.setTimeout(() => {
      timedOutRef.current = true;
      stream.stop();
      if (!aliveRef.current) return;
      setError("The Echo Room took too long to answer. Please try again.");
      setPending(false);
    }, REPLY_TIMEOUT_MS);

    const system =
      mode === "clone" && clone
        ? cloneSystemPrompt(clone)
        : REAL_FRIEND_SYSTEM;

    try {
      const reply = (
        await stream.run({
          provider: "archive",
          prompt: buildSecretPrompt(history, text),
          system,
        })
      ).trim();

      if (!aliveRef.current || timedOutRef.current) return;
      if (!reply) throw new Error("The Echo Room returned an empty reply.");

      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: reply,
          at: Date.now(),
        },
      ]);
      noteSecretChatMessage({
        role: "assistant",
        text: reply,
        read: document.visibilityState === "visible",
      });
    } catch (err) {
      if (!aliveRef.current || timedOutRef.current) return;
      setError(errorText(err) ?? "Could not reach the Echo Room just now.");
    } finally {
      window.clearTimeout(watchdog);
      timedOutRef.current = false;
      if (aliveRef.current) setPending(false);
    }
  };

  const author = mode === "clone" ? `${clone?.name ?? "Clone"} · clone` : "Real friend";
  const noClone = mode === "clone" && !clone;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="archive-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3"
        aria-live="polite"
        aria-relevant="additions"
        role="log"
        aria-label={`${SECRET_CHAT_NAME} conversation`}
      >
        <motion.div
          key={threadId}
          initial={reduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduced ? 0 : 0.18 }}
          className="flex flex-col gap-2.5"
        >
            {noClone ? (
              <EmptyClones onCreate={onCreateClone} />
            ) : !restored ? (
              <div className="flex justify-center py-10 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
              </div>
            ) : messages.length === 0 && !busy ? (
              <RoomOpeners
                mode={mode}
                cloneName={clone?.name}
                onPick={(text) => void send(text)}
              />
            ) : (
              messages.map((message) => (
                <MessageBubble
                  key={message.id}
                  role={message.role}
                  text={message.text}
                  author={author}
                />
              ))
            )}

          {busy && (
            <MessageBubble
              role="assistant"
              text={stream.text}
              pending={!stream.text}
              streaming
              author={author}
            />
          )}
        </motion.div>
      </div>

      {error && (
        <div
          role="alert"
          className="mx-3 mb-1 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive"
        >
          {error}
        </div>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        className="border-t border-border/70 bg-background/60 px-2.5 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur"
      >
        <div className="flex items-end gap-2">
          <Textarea
            ref={composerRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            rows={1}
            maxLength={4000}
            disabled={busy || noClone}
            placeholder={
              noClone
                ? "Create a clone to start talking…"
                : mode === "clone"
                  ? `Message ${clone?.name ?? "your clone"}…`
                  : "Message your real friend…"
            }
            aria-label={
              mode === "clone"
                ? `Message the simulated clone ${clone?.name ?? ""}`.trim()
                : "Message the real-friend companion"
            }
            className="max-h-[120px] min-h-9 flex-1 resize-none bg-background text-sm leading-5"
          />
          <Button
            type="submit"
            size="icon"
            className="size-9 shrink-0"
            disabled={busy || noClone || !input.trim()}
            aria-label="Send message"
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Send className="size-4" />
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}

// ── Header ──────────────────────────────────────────────────────────────────

function RoomHeader({
  onBack,
  hideBackOnDesktop,
  subtitle,
  actions,
}: {
  onBack: () => void;
  hideBackOnDesktop: boolean;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
          <div className="@container flex items-center gap-2 border-b border-border/70 bg-background/70 px-2.5 py-2.5 backdrop-blur">
      <Button
        size="icon"
        variant="ghost"
        className={cn("size-8 shrink-0", hideBackOnDesktop && "lg:hidden")}
        onClick={onBack}
        aria-label="Back to conversations"
      >
        <ArrowLeft className="size-4" />
      </Button>
      <span className="relative flex size-9 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/12 text-primary">
        <Sparkles className="size-4" />
        <span className="absolute -bottom-1 rounded-full border border-border bg-background px-1 font-mono text-[7px] uppercase leading-3 tracking-wide text-muted-foreground">
          sim
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-sm font-bold text-primary">
          {SECRET_CHAT_NAME}
          <span className="hidden shrink-0 rounded-full border border-border px-1.5 py-px font-mono text-[9px] font-medium uppercase tracking-wide text-muted-foreground @[24rem]:inline">
            {SECRET_CHAT_CHIP}
          </span>
        </p>
        <p className="truncate text-[10px] text-muted-foreground">{subtitle}</p>
      </div>
      {actions}
    </div>
  );
}

// ── Mode switch ─────────────────────────────────────────────────────────────

function ModeSwitch({
  mode,
  reduced,
  onChange,
}: {
  mode: SecretChatMode;
  reduced: boolean;
  onChange: (mode: SecretChatMode) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Conversation mode"
      className="grid grid-cols-2 gap-1 border-b border-border/60 bg-background/40 p-1.5"
    >
      {(
        [
          { id: "clone", label: "Clone", icon: Sparkles },
          { id: "real", label: "Real friend", icon: HeartHandshake },
        ] as const
      ).map((option) => {
        const selected = mode === option.id;
        const Icon = option.icon;
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(option.id)}
            className={cn(
              "relative flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors",
              selected
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {selected && (
              <motion.span
                layoutId="secret-mode-pill"
                className="absolute inset-0 rounded-lg border border-primary/35 bg-primary/12"
                transition={{ duration: reduced ? 0 : 0.18 }}
              />
            )}
            <Icon className="relative size-3.5" />
            <span className="relative">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ── Clone rail (desktop) ────────────────────────────────────────────────────

function CloneRail({
  clones,
  activeId,
  onSelect,
  onCreate,
  onEdit,
  onDelete,
}: {
  clones: SecretClone[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onEdit: (clone: SecretClone) => void;
  onDelete: (clone: SecretClone) => void;
}) {
  return (
    <aside className="hidden w-52 shrink-0 flex-col border-r border-border/60 bg-sidebar/20 @[30rem]:flex">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
        <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          Clones
        </p>
        <span className="font-mono text-[10px] text-muted-foreground">
          {clones.length}
        </span>
      </div>
      <div className="archive-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
        {clones.length === 0 ? (
          <p className="px-2 py-4 text-center text-[11px] leading-4 text-muted-foreground">
            No clones yet. Create one from the notes you already carry.
          </p>
        ) : (
          clones.map((clone) => (
            <button
              key={clone.id}
              type="button"
              onClick={() => onSelect(clone.id)}
              aria-current={activeId === clone.id ? "true" : undefined}
              className={cn(
                "group flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors",
                activeId === clone.id
                  ? "border-primary/40 bg-primary/10"
                  : "border-transparent hover:border-border hover:bg-muted/50",
              )}
            >
              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-background/60 text-muted-foreground">
                <UserRound className="size-3" />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    "block truncate text-xs font-semibold",
                    activeId === clone.id ? "text-primary" : "text-foreground",
                  )}
                >
                  {clone.name}
                </span>
                <span className="block truncate text-[10px] text-muted-foreground">
                  {clone.tone || "simulated clone"}
                </span>
              </span>
            </button>
          ))
        )}
      </div>
      <div className="space-y-1 border-t border-border/60 p-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-8 w-full justify-start gap-1.5 text-[11px]"
          onClick={onCreate}
        >
          <Plus className="size-3.5" /> New clone
        </Button>
        {activeId && (
          <div className="grid grid-cols-2 gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1 text-[10px]"
              onClick={() => {
                const clone = clones.find((item) => item.id === activeId);
                if (clone) onEdit(clone);
              }}
            >
              <Pencil className="size-3" /> Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1 text-[10px] text-destructive hover:text-destructive"
              onClick={() => {
                const clone = clones.find((item) => item.id === activeId);
                if (clone) onDelete(clone);
              }}
            >
              <Trash2 className="size-3" /> Delete
            </Button>
          </div>
        )}
      </div>
    </aside>
  );
}

// ── Clone chips (phones) ────────────────────────────────────────────────────

function CloneChips({
  clones,
  activeId,
  onSelect,
  onCreate,
}: {
  clones: SecretClone[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Clones"
      className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/60 px-2 py-1.5 @[30rem]:hidden"
    >
      {clones.map((clone) => (
        <button
          key={clone.id}
          type="button"
          role="tab"
          aria-selected={activeId === clone.id}
          onClick={() => onSelect(clone.id)}
          className={cn(
            "flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
            activeId === clone.id
              ? "border-primary/40 bg-primary/12 text-primary"
              : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          <UserRound className="size-3" />
          <span className="max-w-[9rem] truncate">{clone.name}</span>
        </button>
      ))}
      <button
        type="button"
        onClick={onCreate}
        className="flex shrink-0 items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-1 text-[11px] font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
      >
        <Plus className="size-3" /> New clone
      </button>
    </div>
  );
}

// ── Transcript ──────────────────────────────────────────────────────────────

function MessageBubble({
  role,
  text,
  author,
  pending = false,
  streaming = false,
}: {
  role: "user" | "assistant";
  text: string;
  author: string;
  pending?: boolean;
  streaming?: boolean;
}) {
  const mine = role === "user";
  return (
    <div className={cn("flex flex-col gap-0.5", mine ? "items-end" : "items-start")}>
      <span className="px-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
        {mine ? "You" : author}
      </span>
      <div
        className={cn(
          "max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-sm",
          mine
            ? "rounded-br-sm bg-primary text-primary-foreground"
            : "rounded-bl-sm bg-muted text-foreground",
        )}
      >
        {pending ? (
          <span className="flex items-center gap-2 text-muted-foreground">
            <span className="size-1.5 animate-pulse rounded-full bg-primary" />
            typing…
          </span>
        ) : (
          <>
            {text}
            {streaming && <span className="ml-0.5 text-primary">▍</span>}
          </>
        )}
      </div>
    </div>
  );
}

function RoomOpeners({
  mode,
  cloneName,
  onPick,
}: {
  mode: SecretChatMode;
  cloneName?: string;
  onPick: (text: string) => void;
}) {
  return (
    <div className="py-10 text-center">
      <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl border border-border bg-card/60 text-primary">
        {mode === "clone" ? (
          <Sparkles className="size-5" />
        ) : (
          <HeartHandshake className="size-5" />
        )}
      </span>
      <p className="text-sm font-semibold">
        {mode === "clone"
          ? `Say something to ${cloneName ?? "your clone"}`
          : "Your real friend is here"}
      </p>
      <p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
        {mode === "clone"
          ? "It answers in character from the notes you gave it, and stays a simulation."
          : "No character to play, no identity borrowed — just an honest conversation."}
      </p>
      <div className="mx-auto mt-4 flex max-w-sm flex-col gap-1.5">
        {OPENERS[mode].map((opener) => (
          <button
            key={opener}
            type="button"
            onClick={() => onPick(opener)}
            className="rounded-lg border border-border px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
          >
            {opener}
          </button>
        ))}
      </div>
    </div>
  );
}

function EmptyClones({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="py-12 text-center">
      <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl border border-border bg-card/60 text-primary">
        <Sparkles className="size-5" />
      </span>
      <p className="text-sm font-semibold">Create your first clone</p>
      <p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
        Give it a name and as much context as you like — how they talk, shared
        memories, inside jokes. It keeps its own memory, separate from every other
        clone.
      </p>
      <Button className="mt-4 h-8 gap-1.5 text-xs" onClick={onCreate}>
        <Plus className="size-3.5" /> Create your first clone
      </Button>
    </div>
  );
}

// ── Clone editor ────────────────────────────────────────────────────────────

function CloneEditorDialog({
  open,
  editing,
  draft,
  onDraftChange,
  onClose,
  onSave,
}: {
  open: boolean;
  editing: SecretClone | null;
  draft: SecretCloneDraft;
  onDraftChange: (draft: SecretCloneDraft) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const set =
    (field: keyof SecretCloneDraft) => (value: string) =>
      onDraftChange({ ...draft, [field]: value });

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.name}` : "New clone"}</DialogTitle>
          <DialogDescription>
            Only what you write here shapes the clone. Everything stays on this
            device, and the clone always presents itself as a simulation.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="secret-clone-name">Name</Label>
            <Input
              id="secret-clone-name"
              value={draft.name}
              onChange={(event) => set("name")(event.target.value)}
              placeholder="e.g. Rifat"
              maxLength={48}
              autoFocus
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="secret-clone-tone">How they talk</Label>
              <Input
                id="secret-clone-tone"
                value={draft.tone}
                onChange={(event) => set("tone")(event.target.value)}
                placeholder="Dry humour, short replies, lots of 'bro'"
                maxLength={400}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="secret-clone-language">Language</Label>
              <Input
                id="secret-clone-language"
                value={draft.language}
                onChange={(event) => set("language")(event.target.value)}
                placeholder="Bangla, English, mixed…"
                maxLength={48}
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="secret-clone-memories">Shared memories & context</Label>
            <Textarea
              id="secret-clone-memories"
              value={draft.memories}
              onChange={(event) => set("memories")(event.target.value)}
              placeholder="We met in school, survived the 2023 exam season together, they moved to Chattogram…"
              rows={4}
              maxLength={1600}
              className="resize-y text-sm"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="secret-clone-topics">Usual topics</Label>
            <Input
              id="secret-clone-topics"
              value={draft.topics}
              onChange={(event) => set("topics")(event.target.value)}
              placeholder="Cricket, coding deadlines, films"
              maxLength={400}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="secret-clone-jokes">Inside jokes</Label>
            <Input
              id="secret-clone-jokes"
              value={draft.jokes}
              onChange={(event) => set("jokes")(event.target.value)}
              placeholder="'Eleven o'clock chaos', the broken kettle story"
              maxLength={400}
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSave} disabled={!draft.name.trim()}>
            {editing ? "Save clone" : "Create clone"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Locked copy ─────────────────────────────────────────────────────────────

function lockStateCopy(reason: SecretChatLockReason): {
  title: string;
  body: string;
} {
  if (reason === "guest") {
    return {
      title: "Echo Room is locked",
      body: "Guest sessions are temporary, and a private simulation needs a real account to belong to. Create your own tag to open Echo Room — nothing else in the app is affected.",
    };
  }
  return {
    title: "Echo Room is locked",
    body: "This room only opens for a signed-in member, because each clone's memory belongs to one account. Sign in and it will be waiting here.",
  };
}
