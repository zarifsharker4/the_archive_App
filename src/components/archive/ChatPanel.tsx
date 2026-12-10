import { TagAvatar } from "@/components/archive/bits";
import { FileOpenMenu } from "@/components/archive/FileOpenChoice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/convex/_generated/api";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { checkUnlocked, downloadRelayed, rememberUnlock } from "@/lib/drops";
import {
  canUseGhost,
  ghostAccountKey,
  normalizeGhostTag,
  useGhost,
} from "@/lib/ghost-mode";
import { bufToBase64 } from "@/lib/codec";
import { uploadToConvexStorage } from "@/lib/storage";
import { formatBytes, kindIconOf } from "@/lib/format";
import {
  formatChatTime,
  formatClock,
  formatDayLabel,
  sameDay,
} from "@/lib/chat-format";
import { convertDraft, looksLikeMorse } from "@/lib/morse";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowDown,
  ArrowLeft,
  Download,
  EllipsisVertical,
  Ghost,
  Gift,
  Loader2,
  Lock,
  LockOpen,
  MessageSquarePlus,
  MessagesSquare,
  Paperclip,
  Phone,
  Radio,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import {
  createElement,
  lazy,
  memo,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { useComposer } from "./composer-context";
import { EchoMirrorRows } from "./EchoRoom";
import { HellfireSettings } from "./HellfireSettings";
import { MorseTranslator } from "./MorseConverter";
import { GrammarFixerDialog } from "./GrammarFixer";
import { MysteryBoxPanel } from "./MysteryBox";
import { VoiceRecorder } from "./VoiceRecorder";
import { useCall } from "./CallPanel";
import { useSecretChat } from "@/hooks/use-secret-chat";
import {
  SECRET_CHAT_CHIP,
  SECRET_CHAT_KEYWORDS,
  SECRET_CHAT_NAME,
  SECRET_CHAT_TAGLINE,
} from "@/lib/secret-chat";

// Loaded on demand: the Echo Room's clone book, transcripts and editor never
// sit in the first paint of the conversation list.
const SecretChat = lazy(() => import("./SecretChat"));

type Message = Doc<"messages">;

/** Consecutive messages from one sender inside this window form a group. */
const GROUP_WINDOW_MS = 5 * 60 * 1000;

/**
 * A thread is either a Cerebro conversation (1:1, keyed by @tag) or a Hellfire
 * (group, keyed by its id — never by its name, which is a label and not a tag).
 */
export type ChatThread =
  | { kind: "dm"; tag: string }
  | { kind: "group"; groupId: Id<"dmGroups">; name: string }
  | { kind: "secret" };

/** A thread stored in Convex — everything except the private Echo Room. */
export type DirectChatThread = Exclude<ChatThread, { kind: "secret" }>;

function threadKeyOf(thread: ChatThread): string {
  if (thread.kind === "secret") return "secret";
  return thread.kind === "dm" ? `dm:${thread.tag}` : `group:${thread.groupId}`;
}

/**
 * The messaging surface.
 *
 * Layout is one component with two modes:
 *
 *   - `page` — a two-pane messenger on wide screens (conversation list on the
 *     left, the active thread on the right) that collapses to one pane on
 *     phones, where the thread slides in over the list with a back button.
 *   - `rail`  — the persistent desktop side panel, single pane at all times.
 *
 * Everything visual is token-driven (`bg-card`, `border-border`, `text-primary`),
 * so the dark/neon theme keeps working unchanged.
 */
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
  const [startMode, setStartMode] = useState<"dm" | "group">("dm");
  const isPage = variant === "page";

  const openThread = (thread: ChatThread) => {
    setActive(thread);
    setStartingNew(false);
  };

  const closeThread = () => {
    setActive(null);
    setStartingNew(false);
  };

  /**
   * Cerebro New Chat / New Hellfire.
   *
   * Both deliberately clear the active thread first, so a "new" start never
   * inherits the previous room's draft, scroll position or member list. The
   * mode decides whether the start panel opens on Cerebro DMs or Hellfire
   * groups.
   */
  const startNew = (mode: "dm" | "group") => {
    setActive(null);
    setStartMode(mode);
    setStartingNew(true);
  };

  const activeKey = active ? threadKeyOf(active) : null;

  return (
    <div
      className={cn(
        "flex h-full min-h-0 overflow-hidden",
        isPage && "rounded-2xl border border-border/70 bg-background/40",
      )}
    >
      {/* ── Conversation list ─────────────────────────────────────────── */}
      <aside
        className={cn(
          "flex h-full min-h-0 shrink-0 flex-col border-border/70 bg-sidebar/20",
          isPage ? "w-full border-r lg:w-72 xl:w-80" : "w-full",
          active && isPage && "hidden lg:flex",
          active && !isPage && "hidden",
        )}
      >
        <ThreadList
          activeKey={activeKey}
          startingNew={startingNew}
          startMode={startMode}
          onStartNew={startNew}
          onOpenSecret={() => openThread({ kind: "secret" })}
          onOpenDm={(tag) => openThread({ kind: "dm", tag })}
          onOpenGroup={(groupId, name) => openThread({ kind: "group", groupId, name })}
        />
      </aside>

      {/* ── Active thread ────────────────────────────────────────────── */}
      <section
        className={cn(
          "h-full min-h-0 min-w-0 flex-1 flex-col",
          active ? "flex" : isPage ? "hidden lg:flex" : "hidden",
        )}
      >
        {active ? (
          active.kind === "secret" ? (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                </div>
              }
            >
              <SecretChat onBack={closeThread} hideBackOnDesktop={isPage} />
            </Suspense>
          ) : (
            <ThreadView
              key={activeKey ?? "thread"}
              thread={active}
              onBack={closeThread}
              hideBackOnDesktop={isPage}
            />
          )
        ) : (
          <ThreadPlaceholder />
        )}
      </section>
    </div>
  );
}

// ── Conversation list ───────────────────────────────────────────────────────

function ThreadList({
  activeKey,
  startingNew,
  startMode,
  onStartNew,
  onOpenSecret,
  onOpenDm,
  onOpenGroup,
}: {
  activeKey: string | null;
  startingNew: boolean;
  startMode: "dm" | "group";
  onStartNew: (mode: "dm" | "group") => void;
  onOpenSecret: () => void;
  onOpenDm: (tag: string) => void;
  onOpenGroup: (groupId: Id<"dmGroups">, name: string) => void;
}) {
  const conversations = useQuery(api.messages.listConversations);
  const groups = useQuery(api.messages.listGroups);
  const directory = useQuery(api.profile.listDirectory);
  const { user } = useAuth();
  const tier = useQuery(api.referrals.me);
  const secret = useSecretChat();
  const [query, setQuery] = useState("");

  // Real threads moved into the Pro / Ultra stealth partition are concealed
  // from Cerebro while ghost mode is closed. Only the @tag list is read here —
  // the messages themselves stay in Convex and are never copied. A lapsed tier
  // re-conceals them immediately, even if the stored flag still says open.
  const ghost = useGhost(ghostAccountKey(user));
  const stealthOpen = ghost.enabled && canUseGhost(tier);
  const stealthTags = new Set(ghost.hiddenThreads.map(normalizeGhostTag));
  const isConcealed = (tag: string | null | undefined) =>
    !stealthOpen && stealthTags.has(normalizeGhostTag(tag));

  const needle = query.trim().toLowerCase().replace(/^@/, "");
  const matches = (value: string | null | undefined) =>
    !needle || (value ?? "").toLowerCase().includes(needle);

  // Anyone on the grid whose @tag matches the search — the fastest path from
  // "I know their handle" to an open thread, even if you have never messaged
  // them before. Capped so a broad search cannot flood the list.
  const tagMatches = needle
    ? (directory ?? [])
        .filter(
          (u) =>
            !!u.tag &&
            !isConcealed(u.tag) &&
            u.tag.toLowerCase().replace(/^@/, "").includes(needle),
        )
        .slice(0, 6)
    : [];

  const main = (conversations ?? []).filter(
    (c) =>
      !c.filtered &&
      !isConcealed(c.otherTag) &&
      (matches(c.otherTag) || matches(c.lastText)),
  );
  const filteredRequests = (conversations ?? []).filter(
    (c) =>
      c.filtered &&
      !isConcealed(c.otherTag) &&
      (matches(c.otherTag) || matches(c.lastText)),
  );
  const visibleGroups = (groups ?? []).filter(
    (g) => matches(g.name) || matches(g.ownerTag),
  );

  const totalUnread = (conversations ?? []).reduce(
    (sum, c) => sum + (c.filtered || isConcealed(c.otherTag) ? 0 : c.unread),
    0,
  );
  const loading = conversations === undefined || groups === undefined;

  // The Echo Room is an ordinary, findable row: it obeys the same search box as
  // every other conversation, and its own description is searchable too.
  const showSecret =
    matches(SECRET_CHAT_NAME) ||
    matches(SECRET_CHAT_TAGLINE) ||
    matches(SECRET_CHAT_KEYWORDS);

  const empty =
    !loading &&
    !showSecret &&
    main.length === 0 &&
    filteredRequests.length === 0 &&
    visibleGroups.length === 0 &&
    tagMatches.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3.5 py-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-sm font-bold tracking-tight">
            Cerebro <span className="text-primary">Threads</span>
            {totalUnread > 0 && (
              <span className="rounded-full bg-primary px-1.5 font-mono text-[9px] font-bold text-primary-foreground">
                {totalUnread > 99 ? "99+" : totalUnread}
              </span>
            )}
          </h2>
          <p className="truncate font-mono text-[10px] text-muted-foreground">
            real-time · cloud storage
          </p>
        </div>
      </div>

      {/* Cerebro's primary actions, top to bottom: start a chat, start a
          Hellfire, hand off to the anonymous Nina Project, then open the
          project itself as the large primary action. The @tag search sits
          below this stack, because finding one person is the most common job
          once a conversation already exists. */}
      <div className="space-y-1.5 border-b border-border/60 px-2.5 py-2">
        <button
          type="button"
          onClick={() => onStartNew("dm")}
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-border px-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
          title="Start a fresh Cerebro chat with a clean composer"
        >
          <MessageSquarePlus className="size-4 shrink-0" /> New Chat
          <span className="ml-auto font-mono text-[9px] font-normal uppercase tracking-wider text-muted-foreground/70">
            1:1
          </span>
        </button>
        <button
          type="button"
          onClick={() => onStartNew("group")}
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-border px-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
          title="Create a new Hellfire group"
        >
          <Users className="size-4 shrink-0" /> New Hellfire
          <span className="ml-auto font-mono text-[9px] font-normal uppercase tracking-wider text-muted-foreground/70">
            group
          </span>
        </button>
        {/* New Anonymous Chat is the Nina Project: no account, no thread, no
            stored identity — the composer lives there rather than in Cerebro's
            threaded store. */}
        <Link
          to="/dashboard/nina"
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-border px-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
          title="New Anonymous Chat — opens the Nina Project"
        >
          <Ghost className="size-4 shrink-0" /> New Anonymous Chat
          <span className="ml-auto font-mono text-[9px] font-normal uppercase tracking-wider text-muted-foreground/70">
            Nina ↗
          </span>
        </Link>
        <Link
          to="/dashboard/nina"
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-bold text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
          title="Open the Nina Project"
        >
          <Ghost className="size-4 shrink-0" /> Open Nina Project
        </Link>
      </div>

      {startingNew ? (
        <StartChat
          key={`${startMode}-${startingNew}`}
          initialMode={startMode}
          onPick={onOpenDm}
          onOpenGroup={onOpenGroup}
          onOpenSecret={onOpenSecret}
          onCancel={() => onStartNew("dm")}
        />
      ) : (
        <>
          <div className="border-b border-border/60 px-2.5 py-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search @tag to start a chat…"
                aria-label="Search a @tag to start or open a chat"
                className="h-8 bg-muted/30 pl-8 pr-8 text-xs"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="archive-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="p-2">
              {loading ? (
                <RowSkeleton count={5} />
              ) : empty ? (
                <div className="px-3 py-10 text-center">
                  <MessagesSquare className="mx-auto mb-2 size-7 text-muted-foreground/50" />
                  <p className="text-xs font-medium">
                    {needle ? "No conversations match that search" : "No conversations yet"}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {needle ? (
                      "Try a different @tag or keyword."
                    ) : (
                      <>
                        Use <span className="font-semibold text-primary">New Chat</span>{" "}
                        above to start one.
                      </>
                    )}
                  </p>
                </div>
              ) : (
                <>
                  {showSecret && (
                    <>
                      <p className="px-2 pb-1 pt-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                        Private
                      </p>
                      <SecretRoomRow
                        active={activeKey === "secret"}
                        locked={!secret.access.allowed}
                        unread={secret.state.unread}
                        lastPreview={secret.state.lastPreview}
                        lastMine={secret.state.lastMine}
                        cloneCount={secret.state.clones.length}
                        onOpen={onOpenSecret}
                      />
                    </>
                  )}

                  {tagMatches.length > 0 && (
                    <>
                      <p className="px-2 pb-1 pt-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                        People · @tag
                      </p>
                      {tagMatches.map((u) => (
                        <button
                          key={u._id}
                          type="button"
                          onClick={() => onOpenDm(u.tag ?? "")}
                          className="group flex w-full items-center gap-3 rounded-xl border border-transparent px-2.5 py-2 text-left transition-colors hover:border-border hover:bg-muted/50"
                        >
                          <TagAvatar
                            tag={u.tag ?? ""}
                            image={u.image}
                            name={u.name}
                            className="size-9 text-[10px]"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-mono text-xs font-semibold">
                              {u.tag}
                            </span>
                            {u.name && (
                              <span className="block truncate text-[11px] text-muted-foreground">
                                {u.name}
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] font-semibold text-primary opacity-0 transition-opacity group-hover:opacity-100">
                            Message
                          </span>
                        </button>
                      ))}
                    </>
                  )}

                  {main.map((conversation) => (
                    <ThreadRow
                      key={conversation.otherId}
                      conversation={conversation}
                      active={activeKey === `dm:${conversation.otherTag}`}
                      onOpen={onOpenDm}
                    />
                  ))}

                  {/* Cloned Echo Room personas that have spoken. The sandbox
                      transcript stays inside the Echo Room; only these persona
                      messages are mirrored here. */}
                  <EchoMirrorRows query={query} />

                  {visibleGroups.length > 0 && (
                    <>
                      <p className="px-2 pb-1 pt-3 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                        Hellfire
                      </p>
                      {visibleGroups.map((group) => (
                        <GroupRow
                          key={group._id}
                          group={group}
                          active={activeKey === `group:${group._id}`}
                          onOpen={onOpenGroup}
                        />
                      ))}
                    </>
                  )}

                  {filteredRequests.length > 0 && (
                    <details className="mt-2 rounded-lg border border-border bg-muted/20">
                      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[11px] text-muted-foreground">
                        <ShieldAlert className="size-3.5 text-[var(--neon-2)]" />
                        Filtered requests ({filteredRequests.length})
                        <span className="ml-auto font-mono text-[10px]">
                          restricted
                        </span>
                      </summary>
                      <div className="p-1">
                        {filteredRequests.map((conversation) => (
                          <ThreadRow
                            key={conversation.otherId}
                            conversation={conversation}
                            active={activeKey === `dm:${conversation.otherTag}`}
                            onOpen={onOpenDm}
                          />
                        ))}
                      </div>
                    </details>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function RowSkeleton({ count }: { count: number }) {
  return (
    <div className="space-y-1.5" aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className="flex items-center gap-3 rounded-lg px-2 py-2.5"
        >
          <span className="size-10 shrink-0 animate-pulse rounded-full bg-muted/60" />
          <span className="min-w-0 flex-1 space-y-1.5">
            <span className="block h-2.5 w-1/2 animate-pulse rounded bg-muted/60" />
            <span className="block h-2 w-3/4 animate-pulse rounded bg-muted/40" />
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * The Echo Room's row in the ordinary conversation list.
 *
 * Deliberately the same shape as a Cerebro thread (avatar, name, preview,
 * unread badge) but with a `SIM` mark and its own one-line description, so it
 * can never be mistaken for a real conversation with a real person.
 */
function SecretRoomRow({
  active,
  locked,
  unread,
  lastPreview,
  lastMine,
  cloneCount,
  onOpen,
}: {
  active: boolean;
  locked: boolean;
  unread: number;
  lastPreview: string;
  lastMine: boolean;
  cloneCount: number;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? "true" : undefined}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl border px-2.5 py-2.5 text-left transition-colors",
        active
          ? "border-primary/40 bg-primary/10"
          : "border-border/70 bg-card/30 hover:border-primary/40 hover:bg-muted/40",
      )}
    >
      <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/12 text-primary">
        <Sparkles className="size-4" />
        <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 rounded-full border border-border bg-background px-1 font-mono text-[7px] uppercase leading-3 tracking-wide text-muted-foreground">
          {SECRET_CHAT_CHIP}
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span
            className={cn(
              "truncate text-xs font-bold",
              active ? "text-primary" : "text-foreground",
            )}
          >
            {SECRET_CHAT_NAME}
          </span>
          <span className="shrink-0 rounded-full border border-primary/30 px-1.5 font-mono text-[8px] uppercase tracking-wide text-primary/80">
            private
          </span>
          {unread > 0 && (
            <span className="ml-auto shrink-0 rounded-full bg-primary px-1.5 font-mono text-[9px] font-bold text-primary-foreground">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
          {SECRET_CHAT_TAGLINE}
        </span>
        <span className="mt-0.5 flex items-center gap-1 truncate text-[11px]">
          {locked ? (
            <span className="flex items-center gap-1 text-muted-foreground">
              <Lock className="size-3 shrink-0" /> Locked — sign in to open
            </span>
          ) : lastPreview ? (
            <span className="truncate text-muted-foreground">
              {lastMine && <span className="text-primary">You: </span>}
              {lastPreview}
            </span>
          ) : (
            <span className="truncate text-muted-foreground">
              {cloneCount > 0
                ? `No messages yet · ${cloneCount} clone${cloneCount === 1 ? "" : "s"} ready`
                : "No messages yet · create your first clone"}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

type Conversation = NonNullable<
  Awaited<ReturnType<typeof useQuery<typeof api.messages.listConversations>>>
>[number];

function ThreadRow({
  conversation: c,
  active,
  onOpen,
}: {
  conversation: Conversation;
  active: boolean;
  onOpen: (tag: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(c.otherTag)}
      aria-current={active ? "true" : undefined}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl border px-2.5 py-2.5 text-left transition-colors",
        active
          ? "border-primary/40 bg-primary/10"
          : "border-transparent hover:border-border hover:bg-muted/50",
      )}
    >
      <span className="relative shrink-0">
        <TagAvatar
          tag={c.otherTag}
          image={c.otherImage}
          name={c.otherName}
          className="size-10 text-[10px]"
        />
        {c.unread > 0 && !active && (
          <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-sidebar bg-[var(--neon-2)]" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span
            className={cn(
              "truncate font-mono text-xs",
              active ? "text-primary" : "text-foreground",
              c.unread > 0 ? "font-bold" : "font-semibold",
            )}
          >
            {c.otherTag}
          </span>
          <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
            {formatChatTime(c.lastAt)}
          </span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          {c.lastFileName && <Paperclip className="size-3 shrink-0 text-muted-foreground" />}
          <span
            className={cn(
              "truncate text-[11px]",
              c.unread > 0 && !active
                ? "font-medium text-foreground"
                : "text-muted-foreground",
            )}
          >
            {c.lastMine && <span className="text-primary">You: </span>}
            {c.lastFileName ?? c.lastText ?? "No messages yet"}
          </span>
          {c.unread > 0 && (
            <span className="ml-auto shrink-0 rounded-full bg-primary px-1.5 font-mono text-[9px] font-bold text-primary-foreground">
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
  active,
  onOpen,
}: {
  group: DmGroup;
  active: boolean;
  onOpen: (groupId: Id<"dmGroups">, name: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(group._id, group.name)}
      aria-current={active ? "true" : undefined}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl border px-2.5 py-2.5 text-left transition-colors",
        active
          ? "border-primary/40 bg-primary/10"
          : "border-transparent hover:border-border hover:bg-muted/50",
      )}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/12 text-primary">
        <Users className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span
            className={cn(
              "truncate text-xs font-bold",
              active ? "text-primary" : "text-foreground",
            )}
          >
            {group.name}
          </span>
          <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
            {formatChatTime(group.lastAt)}
          </span>
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
          Hellfire · owner {group.ownerTag}
        </span>
      </span>
    </button>
  );
}

function StartChat({
  initialMode = "dm",
  onPick,
  onOpenGroup,
  onOpenSecret,
  onCancel,
}: {
  initialMode?: "dm" | "group";
  onPick: (tag: string) => void;
  onOpenGroup: (groupId: Id<"dmGroups">, name: string) => void;
  onOpenSecret: () => void;
  onCancel?: () => void;
}) {
  const [mode, setMode] = useState<"dm" | "group">(initialMode);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="flex items-center gap-1.5 border-b border-border/60 px-3 py-1.5 text-left text-[11px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="size-3.5" /> Cancel
        </button>
      )}
      <div className="grid grid-cols-2 gap-1.5 border-b border-border/60 p-2.5">
        <Button
          size="sm"
          variant={mode === "dm" ? "default" : "outline"}
          className="h-8 text-xs"
          onClick={() => setMode("dm")}
        >
          Cerebro
        </Button>
        <Button
          size="sm"
          variant={mode === "group" ? "default" : "outline"}
          className="h-8 gap-1.5 text-xs"
          onClick={() => setMode("group")}
        >
          <Users className="size-3.5" /> Hellfire
        </Button>
      </div>
      {mode === "dm" ? (
        <PickDm onPick={onPick} onOpenSecret={onOpenSecret} />
      ) : (
        <CreateGroup onDone={onOpenGroup} />
      )}
    </div>
  );
}

function PickDm({
  onPick,
  onOpenSecret,
}: {
  onPick: (tag: string) => void;
  onOpenSecret: () => void;
}) {
  const users = useQuery(api.profile.listDirectory);
  const [q, setQ] = useState("");

  const results = useMemo(() => {
    const list = users ?? [];
    if (!q.trim()) return list.slice(0, 20);
    const needle = q.trim().toLowerCase().replace(/^@/, "");
    return list.filter((u) => u.tag.toLowerCase().includes(needle)).slice(0, 20);
  }, [users, q]);

  const [flashing, setFlashing] = useState(false);
  const secretTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!flashing) return;
    const id = window.setTimeout(() => setFlashing(false), 900);
    return () => window.clearTimeout(id);
  }, [flashing]);

  useEffect(
    () => () => {
      if (secretTimer.current !== null) window.clearTimeout(secretTimer.current);
    },
    [],
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <div className="relative mb-3">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (e.target.value === "011") {
              // The original hidden flicker stays exactly as it was; the room it
              // used to only hint at now actually opens.
              setFlashing(true);
              if (secretTimer.current !== null) {
                window.clearTimeout(secretTimer.current);
              }
              secretTimer.current = window.setTimeout(() => {
                secretTimer.current = null;
                onOpenSecret();
              }, 700);
            }
          }}
          placeholder="Find a @tag…"
          aria-label="Find a member by tag"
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
            <TagAvatar tag={u.tag} image={u.image} name={u.name} className="size-8 text-[9px]" />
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
      else toast.error(`Hellfires max out at ${MAX_GROUP_MEMBERS + 1} members`);
      return next;
    });
  };

  const create = async () => {
    const clean = name.trim();
    if (!clean) {
      toast.error("Give the Hellfire a name");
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
      toast.success("Hellfire created", { description: clean });
      onDone(groupId, clean);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not create the Hellfire",
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Hellfire name…"
        maxLength={60}
        aria-label="Hellfire name"
        className="mb-2 text-sm"
        autoFocus
      />
      <p className="mb-2 px-1 text-[11px] text-muted-foreground">
        Pick members ({picked.size} selected) — you&apos;ll own this Hellfire.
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
            aria-pressed={picked.has(u._id)}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors",
              picked.has(u._id) ? "bg-primary/10" : "hover:bg-muted/60",
            )}
          >
            <TagAvatar tag={u.tag} image={u.image} name={u.name} className="size-8 text-[9px]" />
            <span className="min-w-0 truncate font-mono text-xs font-semibold">
              {u.tag}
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
        Create Hellfire ({picked.size + 1})
      </Button>
    </div>
  );
}

// ── Thread placeholder (wide layout, nothing selected) ─────────────────────

function ThreadPlaceholder() {
  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center gap-2 p-8 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl border border-border bg-card/60 text-muted-foreground">
        <MessagesSquare className="size-6" />
      </span>
      <p className="text-sm font-semibold">Pick a conversation</p>
      <p className="max-w-xs text-xs leading-5 text-muted-foreground">
        Select a thread on the left, or start a new one. Messages sync through
        cloud storage, so a conversation follows you across devices.
      </p>
    </div>
  );
}

// ── Thread view ─────────────────────────────────────────────────────────────

function ThreadView({
  thread,
  onBack,
  hideBackOnDesktop,
}: {
  thread: DirectChatThread;
  onBack: () => void;
  hideBackOnDesktop: boolean;
}) {
  const { user } = useAuth();
  const { openComposer } = useComposer();
  const { startCall, inCall } = useCall();
  const sendMessage = useMutation(api.messages.sendMessage);
  const markThreadRead = useMutation(api.messages.markThreadRead);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  const isGroup = thread.kind === "group";
  const [hellfireOpen, setHellfireOpen] = useState(false);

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
  const [fixerOpen, setFixerOpen] = useState(false);
  const [boxOpen, setBoxOpen] = useState(false);
  const [showJump, setShowJump] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const markedCount = useRef(-1);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const myId = user?._id;
  const roomName = isGroup ? thread.name : thread.tag;

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  };

  // Mark the thread read once per new batch of messages, not on every render.
  useEffect(() => {
    if (messages === undefined) return;
    if (thread.kind === "group") return; // groups have no per-tag read marker yet
    if (markedCount.current === messages.length) return;
    markedCount.current = messages.length;
    // Failure here is not actionable for the user (the thread still renders).
    void markThreadRead({ otherTag: thread.tag }).catch(() => undefined);
  }, [messages, thread, markThreadRead]);

  // Follow the conversation only when the reader is already at the bottom, so
  // scrolling back through history is never yanked away by an incoming message.
  useEffect(() => {
    if (messages === undefined) return;
    if (!stickToBottom.current) return;
    const frame = requestAnimationFrame(() => scrollToBottom("auto"));
    return () => cancelAnimationFrame(frame);
  }, [messages]);

  // Auto-grow the composer up to a comfortable ceiling.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [text]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottom.current = distance < 120;
    setShowJump(distance > 240);
  };

  const send = async (override?: string) => {
    const body = (override ?? text).trim();
    if (!body || sending) return;
    setSending(true);
    try {
      if (thread.kind === "group") {
        await sendMessage({ groupId: thread.groupId, body });
      } else {
        await sendMessage({ toTag: thread.tag, body });
      }
      setText("");
      stickToBottom.current = true;
      requestAnimationFrame(() => scrollToBottom("smooth"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Send failed");
    } finally {
      setSending(false);
    }
  };

  /**
   * Send a recorded voice note.
   *
   * Same delivery guarantee as a dropped file: the audio goes to universal
   * Convex Storage, and only a genuinely small clip falls back to the inline
   * relay payload. The bytes are never left device-bound, so the other side can
   * always play the message.
   */
  const sendVoice = async (blob: Blob, durationMs: number) => {
    const bytes = await blob.arrayBuffer();
    const mime = blob.type || "audio/webm";
    const extension = mime.includes("mp4") ? "m4a" : "webm";
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const fileName = `voice-${stamp}.${extension}`;

    let storageId = await uploadToConvexStorage(blob, () => generateUploadUrl({}));
    if (!storageId) {
      storageId = await uploadToConvexStorage(blob, () => generateUploadUrl({}));
    }
    const relayable = bytes.byteLength <= 630_000;
    if (!storageId && !relayable) {
      throw new Error("Cloud upload failed — record a shorter message and try again");
    }

    const seconds = Math.max(1, Math.round(durationMs / 1000));
    const attachment = {
      fileName,
      mime,
      originalSize: bytes.byteLength,
      compressedSize: bytes.byteLength,
      storageId,
      payload: storageId || !relayable ? undefined : bufToBase64(bytes),
      onDeviceOnly: false,
    };
    if (thread.kind === "group") {
      await sendMessage({
        groupId: thread.groupId,
        body: `🎙 Voice message · ${seconds}s`,
        attachment,
      });
    } else {
      await sendMessage({
        toTag: thread.tag,
        body: `🎙 Voice message · ${seconds}s`,
        attachment,
      });
    }
    stickToBottom.current = true;
    requestAnimationFrame(() => scrollToBottom("smooth"));
  };

  /**
   * Quick Morse toggle inside the composer.
   *
   * One press flips the draft between English and Morse (the direction is
   * guessed from the text), so the translator is part of writing a message
   * rather than a modal detour. The dialog is still available for pasting
   * longer text and hearing the live output.
   */
  const quickMorse = () => {
    if (!text.trim()) {
      setMorseOpen(true);
      return;
    }
    const converted = convertDraft(text);
    setText(converted);
    toast.success(
      looksLikeMorse(text) ? "Decoded to English" : "Converted to Morse code",
    );
  };

  const subtitle = isGroup
    ? "Hellfire · group thread"
    : other?.bio
      ? other.bio.slice(0, 56)
      : "view profile";

  const ready = messages !== undefined;
  const list = messages ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {thread.kind === "group" && (
        <HellfireSettings
          groupId={thread.groupId}
          open={hellfireOpen}
          onClose={() => setHellfireOpen(false)}
          onLeft={onBack}
        />
      )}
      {/* ── Room header ─────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 border-b border-border/70 bg-background/60 px-2.5 py-2.5 backdrop-blur">
        <Button
          size="icon"
          variant="ghost"
          className={cn("size-8 shrink-0", hideBackOnDesktop && "lg:hidden")}
          onClick={onBack}
          aria-label="Back to conversations"
        >
          <ArrowLeft className="size-4" />
        </Button>

        {isGroup ? (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/12 text-primary">
              <Users className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-primary">{roomName}</p>
              <p className="truncate text-[10px] text-muted-foreground">{subtitle}</p>
            </div>
          </div>
        ) : (
          <Link
            to={`/dashboard/u/${encodeURIComponent(thread.tag)}`}
            className="flex min-w-0 items-center gap-2.5 rounded-lg px-0.5 py-0.5 transition-colors hover:bg-muted/40"
          >
            <TagAvatar
              tag={thread.tag}
              image={other?.image}
              name={other?.name}
              className="size-9 text-[10px]"
            />
            <div className="min-w-0">
              <p className="truncate font-mono text-sm font-semibold text-primary">
                {thread.tag}
              </p>
              <p className="truncate text-[10px] text-muted-foreground">{subtitle}</p>
            </div>
          </Link>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {thread.kind === "group" && (
            <Button
              size="icon"
              variant="outline"
              className="size-8"
              onClick={() => setHellfireOpen(true)}
              aria-label="Hellfire members and roles"
              title="Hellfire members and roles"
            >
              <Users className="size-4" />
            </Button>
          )}
          {!isGroup && (
            <Button
              size="icon"
              variant="outline"
              className="size-8 border-primary/40 text-primary hover:bg-primary/10"
              onClick={() => startCall(thread.tag)}
              disabled={inCall}
              aria-label={`Call ${thread.tag}`}
              title={`Voice call ${thread.tag}`}
            >
              <Phone className="size-4" />
            </Button>
          )}
          <Button
            size="icon"
            variant="outline"
            className="size-8 border-primary/40 text-primary hover:bg-primary/10"
            onClick={() => setMorseOpen(true)}
            aria-label="Open the Morse code translator"
            title="Morse code translator"
          >
            <Radio className="size-4" />
          </Button>
          <Button
            size="icon"
            variant="outline"
            className="size-8"
            onClick={() =>
              openComposer(
                thread.kind === "group"
                  ? { dmGroupId: thread.groupId }
                  : { dmTag: thread.tag },
              )
            }
            aria-label="Drop a file into this chat"
            title="Attach a drop"
          >
            <Paperclip className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* ── Feed ────────────────────────────────────────────────────── */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="archive-scroll h-full min-h-0 overflow-y-auto overscroll-contain scroll-smooth"
          aria-live="polite"
          aria-relevant="additions"
        >
          <div className="flex flex-col gap-1 px-3 py-3">
            {!ready ? (
              <MessageSkeleton />
            ) : list.length === 0 ? (
              <div className="py-12 text-center">
                <span className="mx-auto mb-2 flex size-12 items-center justify-center rounded-2xl border border-border bg-card/60 text-muted-foreground">
                  <MessagesSquare className="size-5" />
                </span>
                <p className="text-sm font-medium">
                  {isGroup ? `Say hi to the ${roomName} crew` : `Say hi to ${roomName}`}
                </p>
                <p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
                  Text, Morse or a file — PIN-locked drops are supported.
                </p>
              </div>
            ) : (
              list.map((message, index) => {
                const previous = index > 0 ? list[index - 1] : undefined;
                const next = index < list.length - 1 ? list[index + 1] : undefined;
                const newDay =
                  !previous || !sameDay(previous.createdAt, message.createdAt);
                const mine = myId !== undefined && message.fromId === myId;
                const grouped =
                  !newDay &&
                  !!previous &&
                  previous.fromId === message.fromId &&
                  message.createdAt - previous.createdAt < GROUP_WINDOW_MS;
                const lastInGroup =
                  newDay ||
                  !next ||
                  next.fromId !== message.fromId ||
                  next.createdAt - message.createdAt >= GROUP_WINDOW_MS;

                return (
                  <div key={message._id} className="contents">
                    {newDay && (
                      <div className="sticky top-1 z-[1] my-2 flex justify-center">
                        <span className="rounded-full border border-border/70 bg-background/90 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground backdrop-blur">
                          {formatDayLabel(message.createdAt)}
                        </span>
                      </div>
                    )}
                    <Bubble
                      message={message}
                      mine={mine}
                      showAuthor={isGroup && !mine && !grouped}
                      grouped={grouped}
                      tail={lastInGroup}
                    />
                  </div>
                );
              })
            )}
            <div className="h-1" />
          </div>
        </div>

        {showJump && (
          <button
            type="button"
            onClick={() => {
              stickToBottom.current = true;
              scrollToBottom("smooth");
            }}
            className="absolute bottom-3 right-3 z-[2] flex items-center gap-1.5 rounded-full border border-primary/40 bg-background/95 px-3 py-1.5 font-mono text-[10px] font-semibold text-primary shadow-lg backdrop-blur transition-colors hover:bg-primary/10"
            aria-label="Jump to the latest message"
          >
            <ArrowDown className="size-3.5" /> Latest
          </button>
        )}
      </div>

      {/* Cerebro Mystery Box — a 100-coin 50/50 gift, 1:1 threads only. */}
      {boxOpen && !isGroup && (
        <MysteryBoxPanel toTag={thread.tag} onClose={() => setBoxOpen(false)} />
      )}

      {/* ── Composer ────────────────────────────────────────────────── */}
      <div className="shrink-0 border-t border-border/70 bg-background/70 p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        <div className="relative w-full">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey) return;
              if (event.nativeEvent.isComposing) return;
              event.preventDefault();
              void send();
            }}
            placeholder={`Message ${roomName}`}
            aria-label={`Message ${roomName}`}
            rows={1}
            maxLength={4000}
            className="block max-h-36 w-full resize-none rounded-xl border border-border bg-muted/30 px-3 py-2.5 pr-14 text-sm leading-5 outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-primary/60 focus:bg-background"
          />
          {text.length > 3500 && (
            <span className="pointer-events-none absolute bottom-1 right-2 font-mono text-[9px] text-muted-foreground">
              {text.length}/4000
            </span>
          )}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <p className="min-w-0 flex-1 font-mono text-[9px] text-muted-foreground">
            Enter sends · Shift+Enter adds a line · hold the mic to send a voice note
          </p>
          <VoiceRecorder
            disabled={sending}
            onSend={async (blob, durationMs) => {
              await sendVoice(blob, durationMs);
            }}
          />
          <Button
            size="icon"
            variant="outline"
            className="size-9 shrink-0"
            onClick={() =>
              openComposer(
                thread.kind === "group"
                  ? { dmGroupId: thread.groupId }
                  : { dmTag: thread.tag },
              )
            }
            aria-label="Attach a file or image"
            title="Attach a file or image"
          >
            <Paperclip className="size-4" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="outline"
                className="size-9 shrink-0"
                aria-label="More composer actions"
                title="More actions"
              >
                <EllipsisVertical className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                onClick={quickMorse}
                className="gap-2"
              >
                <Radio className="size-4" />
                Morse convert
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setFixerOpen(true)}
                disabled={!text.trim()}
                className="gap-2"
              >
                <Sparkles className="size-4" />
                Fix grammar & tone
              </DropdownMenuItem>
              {!isGroup && (
                <DropdownMenuItem
                  onClick={() => setBoxOpen((open) => !open)}
                  className="gap-2"
                >
                  <Gift className="size-4" />
                  Mystery Box · 100 coins
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() =>
                  openComposer(
                    thread.kind === "group"
                      ? { dmGroupId: thread.groupId }
                      : { dmTag: thread.tag },
                  )
                }
                className="gap-2"
              >
                <Paperclip className="size-4" />
                Attach a drop
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            size="icon"
            className="size-9 shrink-0"
            disabled={!text.trim() || sending}
            onClick={() => void send()}
            aria-label="Send message"
          >
            {sending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Send className="size-4" />
            )}
          </Button>
        </div>
      </div>

      {/* Only rendered when opened — the translator is never part of the feed. */}
      <MorseTranslator
        // Remounted per open so it always starts from the live draft.
        key={morseOpen ? "morse-open" : "morse-closed"}
        open={morseOpen}
        onOpenChange={setMorseOpen}
        initialText={text}
        onInsert={(value) => setText(value)}
      />

      <GrammarFixerDialog
        open={fixerOpen}
        onOpenChange={setFixerOpen}
        draft={text}
        context={`${isGroup ? "Hellfire group thread" : "Cerebro message"} to ${roomName}`}
        onApply={(value) => setText(value)}
        onSend={(value) => void send(value)}
      />
    </div>
  );
}

function MessageSkeleton() {
  return (
    <div className="space-y-3 py-4" aria-hidden="true">
      {[0, 1, 2, 3].map((index) => (
        <div
          key={index}
          className={cn("flex", index % 2 === 0 ? "justify-start" : "justify-end")}
        >
          <span
            className={cn(
              "h-9 animate-pulse rounded-2xl bg-muted/50",
              index % 2 === 0 ? "w-2/3" : "w-1/2",
            )}
          />
        </div>
      ))}
    </div>
  );
}

// ── Message bubble ─────────────────────────────────────────────────────────

const Bubble = memo(function Bubble({
  message: m,
  mine,
  showAuthor,
  grouped,
  tail,
}: {
  message: Message;
  mine: boolean;
  showAuthor: boolean;
  /** Part of a run of messages from the same sender within five minutes. */
  grouped: boolean;
  /** Last bubble in a run — the one that gets the tail radius. */
  tail: boolean;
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
  const time = formatClock(m.createdAt);
  // Full-size image / audio source. The storage URL is the canonical copy;
  // the inline payload is the small-clip fallback and the stored thumbnail is
  // the last resort while the URL resolves, so a bubble never renders empty.
  const storageUrl = useQuery(
    api.files.getUrl,
    a?.storageId ? { storageId: a.storageId } : "skip",
  );
  const isAudio = a?.mime.startsWith("audio/") === true;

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
        "group/bubble flex max-w-[88%] flex-col sm:max-w-[72%]",
        mine ? "self-end items-end" : "self-start items-start",
        grouped ? "mt-0" : "mt-2",
      )}
    >
      {(showAuthor || !grouped) && (
        <div
          className={cn(
            "flex items-center gap-1.5 px-1 pb-0.5",
            mine ? "flex-row-reverse" : "flex-row",
          )}
        >
          {showAuthor && (
            <span className="font-mono text-[10px] text-muted-foreground">
              {m.fromTag}
            </span>
          )}
          {!grouped && (
            <span className="font-mono text-[10px] text-muted-foreground/60">
              {time}
            </span>
          )}
          {mine && (
            <DropdownMenu>
              <DropdownMenuTrigger
                asChild
                aria-label="Message actions"
                className="opacity-0 transition-opacity focus:opacity-100 group-hover/bubble:opacity-100"
              >
                <button
                  type="button"
                  aria-label="Message actions"
                  className="rounded p-0.5 text-muted-foreground outline-none hover:text-primary"
                >
                  <EllipsisVertical className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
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
      )}

      {m.body && (
        <div
          className={cn(
            "whitespace-pre-wrap break-words rounded-2xl border px-3.5 py-2 text-sm leading-6 shadow-sm",
            mine
              ? "border-primary/30 bg-primary/15 text-foreground"
              : "border-border bg-card text-foreground",
            mine && tail && "rounded-br-md",
            !mine && tail && "rounded-bl-md",
            !tail && (mine ? "rounded-br-2xl" : "rounded-bl-2xl"),
          )}
        >
          {m.body}
          {grouped && (
            <span
              className={cn(
                "ml-1.5 inline-block translate-y-0.5 font-mono text-[9px] text-muted-foreground/60",
              )}
            >
              {time}
            </span>
          )}
        </div>
      )}

      {a && isAudio && (
        <div className="mt-1 w-64 rounded-2xl border border-border bg-card p-2 shadow-sm">
          <audio
            controls
            preload="metadata"
            className="h-9 w-full"
            src={
              storageUrl ??
              (a.payload ? `data:${a.mime};base64,${a.payload}` : undefined)
            }
          />
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
            voice message · {formatBytes(a.compressedSize)}
          </p>
        </div>
      )}

      {a && !isAudio && (
        <div className="mt-1 w-60 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="relative aspect-video bg-black/40">
            {a.thumb ? (
              <img
                src={storageUrl ?? a.thumb}
                alt={a.fileName}
                className="size-full object-cover"
              />
            ) : (
              <div className="flex size-full items-center justify-center">{iconEl}</div>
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
            {/* Two doors for a shared file: the built-in reader or the device. */}
            <FileOpenMenu
              file={{ name: a.fileName, mime: a.mime, url: storageUrl ?? null }}
              className="mt-2 w-full justify-center"
            />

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
});

