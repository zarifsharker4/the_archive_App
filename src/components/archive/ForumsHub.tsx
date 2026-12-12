import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  AlertCircle,
  ArrowLeft,
  Code2,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  Paperclip,
  Send,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { TagAvatar } from "@/components/archive/bits";
import { base64ToBytes, bufToBase64, bytesToBlob } from "@/lib/codec";
import { saveBlob } from "@/lib/zip";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { isThursday } from "@/lib/thursday";
import { CATEGORIES } from "@/lib/forum-categories";
import type { ForumCategory } from "@/lib/forum-categories";

type ThreadSummary = {
  _id: Id<"forumThreads">;
  ownerTag: string;
  categorySlug: string;
  title: string;
  body: string;
  attachmentFileName?: string | null;
  attachmentMime?: string | null;
  locked: boolean;
  replyCount: number;
  createdAt: number;
};

type ThreadDetailShape = {
  _id: Id<"forumThreads">;
  ownerTag: string;
  categorySlug: string;
  title: string;
  body: string;
  payload: string | null;
  attachmentFileName: string | null;
  attachmentMime: string | null;
  locked: boolean;
  createdAt: number;
  replies: Array<{
    _id: Id<"forumReplies">;
    ownerTag: string;
    body: string;
    parentId: Id<"forumReplies"> | null;
    createdAt: number;
  }>;
};

// ── Rich text helpers ────────────────────────────────────────────────────────

const BOLD_RE = /\*\*(.+?)\*\*/g;
const ITALIC_RE = /\*(.+?)\*/g;
const CODE_RE = /`([^`]+)`/g;
const LINK_RE = /https?:\/\/[^\s)>\]]+/g;

function renderBody(text: string): React.ReactNode {
  if (!text) return null;
  const parts: React.ReactNode[] = [];
  let last = 0;
  const tokens: { index: number; length: number; type: "code" | "b" | "i" | "link"; text: string }[] = [];
  for (const match of text.matchAll(CODE_RE)) {
    tokens.push({ index: match.index!, length: match[0].length, type: "code", text: match[1] ?? match[0] });
  }
  for (const match of text.matchAll(BOLD_RE)) {
    tokens.push({ index: match.index!, length: match[0].length, type: "b", text: match[1] });
  }
  for (const match of text.matchAll(ITALIC_RE)) {
    tokens.push({ index: match.index!, length: match[0].length, type: "i", text: match[1] });
  }
  for (const match of text.matchAll(LINK_RE)) {
    tokens.push({ index: match.index!, length: match[0].length, type: "link", text: match[0] });
  }
  tokens.sort((a, b) => a.index - b.index);
  for (const t of tokens) {
    // Skip tokens fully consumed by an earlier one. Overlaps are common —
    // `**bold**` also matches the italic regex, and a link inside bold matches
    // both — and rendering them duplicated the text and rewound `last`.
    if (t.index < last) continue;
    if (t.index > last) parts.push(escapeHtml(text.slice(last, t.index)));
    if (t.type === "code") parts.push(<code>{escapeHtml(t.text)}</code>);
    else if (t.type === "b") parts.push(<b>{escapeHtml(t.text)}</b>);
    else if (t.type === "i") parts.push(<i>{escapeHtml(t.text)}</i>);
    else if (t.type === "link") parts.push(<a href={t.text} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 break-all">{t.text}</a>);
    last = t.index + t.length;
  }
  if (last < text.length) parts.push(escapeHtml(text.slice(last)));
  return parts;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
}

function codeCount(text: string): number {
  return [...text.matchAll(CODE_RE)].length;
}

function linkCount(text: string): number {
  return [...text.matchAll(LINK_RE)].length;
}

// ── Thread composer ──────────────────────────────────────────────────────────

function ThreadComposer({ category, onCreated }: { category: ForumCategory; onCreated: () => void }) {
  const create = useMutation(api.forums.createThread);
  const me = useQuery(api.profile.getMe);

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [attachName, setAttachName] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const canPost = me && me.tag && title.trim().length >= 3 && body.trim().length >= 3;

  async function submit() {
    if (!canPost) return;
    setBusy(true);
    try {
      let payload: string | undefined;
      if (file) {
        if (file.size > 10 * 1024 * 1024) {
          toast.error("Attachment must be under 10 MB");
          setBusy(false);
          return;
        }
        const buf = await file.arrayBuffer();
        const b64 = bufToBase64(buf);
        if (b64.length > 850_000) {
          toast.error("Attachment is too large to relay");
          setBusy(false);
          return;
        }
        payload = b64;
      }
      await create({
        categorySlug: category.slug,
        title: title.trim(),
        body: body.trim(),
        fileName: attachName || (file?.name ?? undefined),
        mime: file?.type || undefined,
        size: file?.size,
        payload,
      });
      toast.success("Thread posted");
      setTitle("");
      setBody("");
      setFile(null);
      setAttachName("");
      if (fileRef.current) fileRef.current.value = "";
      onCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post thread");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="glass rounded-2xl p-4">
      <header className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <MessageSquarePlus className="size-4 text-primary" />
          New thread in {category.name}
        </div>
        {category.kind === "hawkins" && (
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--neon)]/40 bg-[var(--neon)]/10 px-2 py-0.5 font-mono text-[10px] text-[var(--neon)]">
            <ShieldAlert className="size-3" />
            restricted sector
          </span>
        )}
      </header>

      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={`Title — ${category.name} thread`}
        aria-label="Thread title"
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
      />
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Post body — **bold**, *italic*, `inline code` and links are supported."
        aria-label="Thread body"
        rows={4}
        className="mt-2 w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
      />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0] ?? null;
            setFile(picked);
            setAttachName(picked?.name ?? "");
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
        >
          <Upload className="size-3.5" />
          {file ? `Attach ${file.name}` : "Attach file"}
        </button>
        {attachName && (
          <button
            type="button"
            onClick={() => {
              setAttachName("");
              setFile(null);
              if (fileRef.current) fileRef.current.value = "";
            }}
            className="font-mono text-[11px] text-muted-foreground hover:text-destructive"
          >
            remove
          </button>
        )}
        <button
          type="button"
          disabled={!canPost || busy}
          onClick={() => void submit()}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/15 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/25 disabled:opacity-50"
        >
          {busy ? (
            <span className="inline-flex items-center gap-1">
              <span className="animate-pulse size-2 rounded-full bg-primary" />
              posting
            </span>
          ) : (
            <>
              <Send className="size-3.5" />
              Post thread
            </>
          )}
        </button>
      </div>
      <p className="mt-2 font-mono text-[10px] text-muted-foreground">
        Supports **bold**, *italic*, `inline code`, and links. Files under ~600 KB are relayed so other devices can download them.
      </p>
    </section>
  );
}

// ── Thread list row ──────────────────────────────────────────────────────────

function ThreadRow({ thread, onOpen }: { thread: ThreadSummary; isOwner: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="glass flex w-full items-start gap-3 rounded-xl p-3 text-left transition-colors hover:border-[var(--neon)]/30"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <p className="truncate text-sm font-semibold">{thread.title}</p>
          {thread.locked && (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
              <Lock className="size-3" />
              locked
            </span>
          )}
        </div>
        {thread.body ? (
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
            {/* React escapes text nodes itself — running escapeHtml here showed
                literal `&amp;` / `&lt;` entities in the preview. */}
            {thread.body.slice(0, 160)}
            {thread.body.length > 160 ? "…" : ""}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
          <span>{thread.ownerTag}</span>
          <span>·</span>
          <span>{timeAgo(thread.createdAt)}</span>
          <span>·</span>
          <span>{thread.replyCount} repl{thread.replyCount === 1 ? "y" : "ies"}</span>
          {thread.attachmentFileName && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5">
              <Paperclip className="size-3" />
              {thread.attachmentFileName}
            </span>
          )}
          {codeCount(thread.body) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-primary">
              <Code2 className="size-3" />
              {codeCount(thread.body)} code
            </span>
          )}
          {linkCount(thread.body) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-primary">
              <Send className="size-3" />
              {linkCount(thread.body)} link{linkCount(thread.body) === 1 ? "" : "s"}
            </span>
          )}
        </div>
      </div>
      <TagAvatar tag={thread.ownerTag} className="size-9 shrink-0 text-[10px]" />
    </button>
  );
}

// ── Thread detail ────────────────────────────────────────────────────────────

function ThreadDetail({ threadId, category, isOwner, onBack }: { threadId: Id<"forumThreads">; category: ForumCategory; isOwner: boolean; onBack: () => void }) {
  const thread = useQuery(api.forums.getThread, { threadId }) as ThreadDetailShape | null | undefined;
  const createReply = useMutation(api.forums.createReply);
  const removeT = useMutation(api.forums.removeThread);
  const pin = useMutation(api.forums.pinThread);
  const removeR = useMutation(api.forums.removeReply);

  const [replyBody, setReplyBody] = useState("");
  const [busy, setBusy] = useState(false);

  const me = useQuery(api.profile.getMe);
  const canReply = me && me.tag && thread && !thread.locked && replyBody.trim().length >= 1;

  async function submitReply() {
    if (!canReply || !thread) return;
    setBusy(true);
    try {
      await createReply({ threadId, body: replyBody.trim() });
      setReplyBody("");
      toast.success("Reply added");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add reply");
    } finally {
      setBusy(false);
    }
  }

  function downloadAttachment() {
    if (!thread?.payload || !thread?.attachmentFileName) return;
    try {
      const bytes = base64ToBytes(thread.payload);
      saveBlob(bytesToBlob(bytes, thread.attachmentMime ?? "application/octet-stream"), thread.attachmentFileName);
      toast.success("Downloaded");
    } catch {
      toast.error("Could not decode attachment");
    }
  }

  if (!thread) {
    return (
      <div className="flex items-center justify-center py-16 text-center">
        <div className="text-center">
          <AlertCircle className="mx-auto mb-2 size-5 text-muted-foreground" />
          <p className="font-mono text-sm text-muted-foreground">Thread unavailable</p>
        </div>
      </div>
    );
  }

  const flatReplies = thread.replies;
  const repliesByParent = new Map<string | null, typeof flatReplies>();
  for (const r of flatReplies) {
    const key = r.parentId ?? "root";
    if (!repliesByParent.has(key)) repliesByParent.set(key, []);
    repliesByParent.get(key)!.push(r);
  }

  function RenderReplies(parentId: string | null) {
    const list = repliesByParent.get(parentId) ?? [];
    if (list.length === 0) return null;
    return (
      <ul className="space-y-2">
        {list.map((r: typeof flatReplies[number]) => (
          <li key={r._id} className="pl-4 border-l-2 border-border">
            <article className="glass flex gap-3 rounded-xl p-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="truncate text-sm">{renderBody(r.body)}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {r.ownerTag} · {timeAgo(r.createdAt)}
                  </span>
                </div>
                {r.parentId && (
                  <p className="mt-1 font-mono text-[10px] text-muted-foreground">replying to a parent reply</p>
                )}
              </div>
              <div className="flex shrink-0 flex-col gap-1.5">
                {isOwner && (
                  <button
                    type="button"
                    onClick={() =>
                      void removeR({ replyId: r._id })
                        .then(() => toast.success("Reply removed"))
                        .catch((err) =>
                          toast.error(err instanceof Error ? err.message : "Could not remove reply"),
                        )
                    }
                    className="rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:text-destructive"
                    aria-label="Delete reply"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            </article>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-3 pb-8 pt-4">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" />
        Back to {category.name}
      </button>

      <article className="glass rounded-2xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <h2 className="truncate text-lg font-semibold">{renderBody(thread.title)}</h2>
              {thread.locked && (
                <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                  <Lock className="size-3" />
                  locked
                </span>
              )}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
              <span>{thread.ownerTag}</span>
              <span>·</span>
              <span>{timeAgo(thread.createdAt)}</span>
              <span>·</span>
              <span>{thread.replies.length} repl{thread.replies.length === 1 ? "y" : "ies"}</span>
            </p>
          </div>
          <div className="flex shrink-0 gap-1.5">
            {isOwner && (
              <button
                type="button"
                onClick={() =>
                  void pin({ threadId, locked: !thread.locked })
                    .then(() => {
                      toast.success(thread.locked ? "Thread unlocked" : "Thread locked");
                    })
                    .catch((err) =>
                      toast.error(err instanceof Error ? err.message : "Could not update lock"),
                    )
                }
                className={cn(
                  "rounded-lg border px-2.5 py-1.5 font-mono text-[11px] transition-colors",
                  thread.locked
                    ? "border-destructive/50 bg-destructive/10 text-destructive"
                    : "border-border text-muted-foreground hover:border-primary/60 hover:text-primary",
                )}
              >
                <Lock className="inline size-3 mr-1" />
                {thread.locked ? "Unlock" : "Lock"}
              </button>
            )}
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  if (!confirm("Delete this thread?")) return;
                  void removeT({ threadId })
                    .then(() => { toast.success("Thread deleted"); onBack(); })
                    .catch((err) =>
                      toast.error(err instanceof Error ? err.message : "Could not delete thread"),
                    );
                }}
                className="rounded-lg border border-border px-2.5 py-1.5 text-[11px] text-muted-foreground transition-colors hover:text-destructive"
              >
                Delete
              </button>
            )}
          </div>
        </div>

        {thread.body && (
          <div className="mt-3 rounded-lg bg-background/60 p-3 text-sm leading-relaxed text-foreground">
            {renderBody(thread.body)}
          </div>
        )}

        {thread.attachmentFileName && thread.payload && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
              <Paperclip className="size-3.5" />
              {thread.attachmentFileName}
            </span>
            <button
              type="button"
              onClick={downloadAttachment}
              className="inline-flex items-center gap-1.5 rounded-md border border-primary/50 bg-primary/10 px-2.5 py-1 font-mono text-[11px] text-primary transition-colors hover:bg-primary/20"
            >
              <Upload className="size-3" />
              Download
            </button>
          </div>
        )}

        {thread.attachmentFileName && !thread.payload && (
          <div className="mt-2 rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-[11px] text-muted-foreground">
            Attachment stored by the uploader — relays are disabled for this file.
          </div>
        )}
      </article>

      <section className="glass rounded-2xl p-4">
        <header className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <MessageSquare className="size-4 text-primary" />
          Reply
        </header>
        <textarea
          value={replyBody}
          onChange={(e) => setReplyBody(e.target.value)}
          placeholder="Add a reply…"
          rows={2}
          className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
        />
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            disabled={!canReply || busy}
            onClick={() => void submitReply()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/15 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/25 disabled:opacity-50"
          >
            {busy ? (
              <span className="inline-flex items-center gap-1">
                <span className="animate-pulse size-2 rounded-full bg-primary" />
                sending
              </span>
            ) : (
              <>
                <Send className="size-3.5" />
                Send reply
              </>
            )}
          </button>
          <span className="font-mono text-[10px] text-muted-foreground">
            Supports **bold**, *italic*, `code`, links.
          </span>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          {thread.replies.length} repl{thread.replies.length === 1 ? "y" : "ies"}
        </h3>
        {RenderReplies("root")}
        {thread.replies.length === 0 && (
          <p className="py-6 text-center font-mono text-xs text-muted-foreground">
            No replies yet. Be the first.
          </p>
        )}
      </section>
    </div>
  );
}

// ── Thursday exclusives banner ───────────────────────────────────────────────

function ThursdayBanner({ activated }: { activated: boolean }) {
  const unlock = useMutation(api.forums.unlockThursday);
  const state = useQuery(api.forums.listThursdaysState) as { date: string; unlocked: boolean; activatedAt: number | undefined } | undefined;

  const canActivate = isThursday() && state && !state.unlocked;

  return (
    <div className="rounded-xl border border-[var(--neon)]/30 bg-[var(--neon)]/5 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <Sparkles className="size-5 text-[var(--neon)]" />
        <div className="min-w-0">
          <p className="font-mono text-sm font-semibold text-[var(--neon)]">
            {isThursday() ? "Thursday limited edition is live" : "Thursdays only"}
          </p>
          <p className="text-xs text-muted-foreground">
            {isThursday()
              ? "Upside-Down overlays, cipher decryptor and P2P drop boosters are unlocked for today."
              : "The Hawkins / Upside-Down sector and Thursday exclusives open every Thursday."}
          </p>
        </div>
        {isThursday() && (
          <div className="flex gap-2">
            {activated ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--neon)]/20 px-2.5 py-1 font-mono text-[11px] text-[var(--neon)]">
                <ShieldAlert className="size-3" />
                active
              </span>
            ) : canActivate ? (
              <button
                type="button"
                onClick={() =>
                  void unlock().catch((err) =>
                    toast.error(err instanceof Error ? err.message : "Could not unlock Thursday"),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--neon)]/50 bg-[var(--neon)]/15 px-3 py-1.5 font-mono text-[11px] text-[var(--neon)] transition-colors hover:bg-[var(--neon)]/25"
              >
                <Sparkles className="size-3.5" />
                Unlock today
              </button>
            ) : null}
          </div>
        )}
      </div>
      {state && state.activatedAt && (
        <p className="mt-2 font-mono text-[10px] text-muted-foreground">
          activated {timeAgo(state.activatedAt)} · {state.date}
        </p>
      )}
    </div>
  );
}

// ── Hawkins sector banner ────────────────────────────────────────────────────

function HawkinsBanner({ open }: { open: boolean }) {
  const [glitch, setGlitch] = useState(0);
  useEffect(() => {
    if (!open) return;
    const t = window.setInterval(() => setGlitch((g) => g + 1), 900);
    return () => window.clearInterval(t);
  }, [open]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-[var(--neon)]/30 bg-[var(--neon)]/5 px-4 py-3">
      {open && (
        <div className="pointer-events-none absolute right-0 top-1/2 h-2/4 -translate-y-1/2 w-12 bg-gradient-to-l from-[var(--neon)]/10 to-transparent" />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <ShieldAlert className={cn("size-5 text-[var(--neon)]", glitch % 2 === 0 ? "opacity-40" : "opacity-100")} />
        <span className="font-mono text-sm font-semibold text-[var(--neon)]">Hawkins / Upside-Down</span>
        <span className="text-xs text-muted-foreground">— restricted sector</span>
        {open ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--neon)]/40 bg-[var(--neon)]/10 px-2 py-0.5 font-mono text-[10px] text-[var(--neon)]">
            <Sparkles className="size-3" />
            Thursday open
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
            <Lock className="size-3" />
            Thursdays only
          </span>
        )}
      </div>
    </div>
  );
}

// ── Category tabs ────────────────────────────────────────────────────────────

function CategoryTabs({ selected, onChange, showHawkins, counts }: { selected: string; onChange: (slug: string) => void; showHawkins: boolean; counts: Record<string, number> | null }) {
  const tabs = CATEGORIES.filter((c) => showHawkins || c.kind !== "hawkins");
  return (
    // Horizontal strip: every pill stays on one line at a fixed height, the
    // list scrolls cleanly, and edge fades hint there is more — no more
    // wrapping/overlapping text from cramped buttons.
    <div className="relative min-w-0">
      <div
        role="tablist"
        aria-label="Forum categories"
        className="flex min-w-0 gap-2 overflow-x-auto pb-1.5 pr-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((cat) => (
          <button
            key={cat.slug}
            role="tab"
            type="button"
            aria-selected={selected === cat.slug}
            onClick={() => onChange(cat.slug)}
            className={cn(
              "flex h-9 max-w-[15rem] shrink-0 items-center gap-1.5 rounded-full border px-4 text-[12px] font-medium capitalize transition-colors",
              selected === cat.slug
                ? "border-primary/60 bg-primary/10 text-primary"
                : "border-border bg-card/30 text-muted-foreground hover:border-primary/40 hover:text-foreground",
            )}
          >
            <span className="truncate whitespace-nowrap">{cat.name}</span>
            {typeof counts?.[cat.slug] === "number" && (
              <span
                className={cn(
                  "ml-0.5 inline-flex shrink-0 items-center rounded-full px-1.5 py-px font-mono text-[10px] leading-snug tabular-nums",
                  selected === cat.slug
                    ? "bg-primary/15 text-primary"
                    : "bg-muted text-muted-foreground",
                )}
                aria-label={`${counts?.[cat.slug]} ${counts?.[cat.slug] === 1 ? "thread" : "threads"}`}
              >
                {counts?.[cat.slug]}
              </span>
            )}
          </button>
        ))}
      </div>
      {/* Edge fades — a soft hint the strip continues, deliberately
          pointer-transparent so tabs stay clickable underneath. */}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-background to-transparent" />
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-background to-transparent" />
    </div>
  );
}

// ── Shell ────────────────────────────────────────────────────────────────────

export function ForumsHub() {
  const [categorySlug, setCategorySlug] = useState<string>(CATEGORIES[0].slug);
  const [detailId, setDetailId] = useState<Id<"forumThreads"> | null>(null);
  const me = useQuery(api.profile.getMe);

  const cat = CATEGORIES.find((c) => c.slug === categorySlug) ?? CATEGORIES[0];
  const showHawkins = me ? isThursday() : false;

  const listResult = useQuery(api.forums.listThreads, { categorySlug });
  const countsResult = useQuery(api.forums.categoryCounts) as Record<string, number> | undefined;
  const listData = listResult as { category: ForumCategory; threads: ThreadSummary[] } | undefined;
  const threads = listData?.threads ?? [];

  const stateResult = useQuery(api.forums.listThursdaysState);
  const thursdayState = stateResult as { date: string; unlocked: boolean; activatedAt: number | undefined } | undefined;

  const isOwner = (tag: string) => me?.tag === tag;

  if (!me) {
    return (
      <div className="mx-auto max-w-3xl space-y-5 px-3 pb-8 pt-4">
        <header className="text-center">
          <h1 className="text-2xl font-bold tracking-tight">Forums</h1>
          <p className="mt-1 font-mono text-xs text-muted-foreground">
            Sign in to browse, post and reply across all categories.
          </p>
        </header>
        <div className="glass rounded-2xl p-6 text-center">
          <ShieldAlert className="mx-auto mb-2 size-6 text-[var(--neon)]" />
          <p className="font-mono text-sm text-muted-foreground">You must be signed in to access the forums.</p>
        </div>
      </div>
    );
  }

  const isHawkins = cat.kind === "hawkins";

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-3 pb-8 pt-4">
      <header className="flex flex-wrap items-end justify-between gap-2 pb-1">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight">Forums</h1>
          <p className="font-mono text-xs text-muted-foreground">
            Multi-category community board — post, reply, share files and links.
          </p>
        </div>
        <span className="max-w-full shrink-0 truncate rounded-full border border-border bg-card/40 px-3 py-1 font-mono text-[10px] text-muted-foreground">
          {CATEGORIES.length} categories{countsResult ? ` · ${Object.values(countsResult).reduce((a, b) => a + b, 0)} threads` : ""}
        </span>
      </header>

      {isHawkins && !showHawkins && <HawkinsBanner open={false} />}
      {!isHawkins && showHawkins && <ThursdayBanner activated={!!thursdayState?.unlocked} />}

      <CategoryTabs selected={categorySlug} onChange={(slug) => { setCategorySlug(slug); setDetailId(null); }} showHawkins={showHawkins} counts={countsResult ?? null} />

      {(!isHawkins || showHawkins) && <ThreadComposer category={cat} onCreated={() => {}} />}

      <div className="space-y-2.5">
        {threads.length === 0 ? (
          <p className="py-12 text-center font-mono text-xs text-muted-foreground">
            {isHawkins && !showHawkins
              ? "This sector is closed until Thursday."
              : `No threads yet in ${cat.name}. Start the first one.`}
          </p>
        ) : (
          threads.map((thread: ThreadSummary) => (
            <ThreadRow
              key={thread._id}
              thread={thread}
              isOwner={isOwner(thread.ownerTag)}
              onOpen={() => setDetailId(thread._id)}
            />
          ))
        )}
      </div>

      {detailId && (
        <ThreadDetail
          threadId={detailId}
          category={cat}
          isOwner={isOwner(listData?.threads.find((t: ThreadSummary) => t._id === detailId)?.ownerTag ?? "")}
          onBack={() => setDetailId(null)}
        />
      )}
    </div>
  );
}
