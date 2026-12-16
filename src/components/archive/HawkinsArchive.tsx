import { useMutation, useQuery } from "convex/react";
import {
  BookOpen,
  Check,
  Download,
  FileText,
  Loader2,
  Lock,
  Trash2,
  Upload,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useCoins } from "@/hooks/use-coins";
import { logBreach } from "@/lib/breach-log";
import { stageReaderDocument } from "@/lib/doc-reader";
import { unwrapLegacyFile } from "@/lib/archive-unwrap";
import {
  READING_PASS_PRICE,
  readingPassActive,
  unlockReadingPass,
} from "@/lib/economy";
import { uploadToConvexStorage } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { useNavigate } from "react-router";

/**
 * HAWKINS ARCHIVE — the shared book library.
 *
 * Anyone can publish a PDF, EPUB, TXT or Markdown book; every account can read
 * the catalogue. Opening a book costs the 5-coin daily pass (once per local
 * day, unlimited reading across every book), charged through the existing
 * device-local economy so the tier rules and ledger behave exactly like the
 * Learn pass.
 */
const ACCEPT = ".pdf,.epub,.txt,.md,application/pdf,application/epub+zip,text/plain,text/markdown";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function HawkinsArchive() {
  const { tag, balance } = useCoins();
  const books = useQuery(api.books.list);
  const generateUploadUrl = useMutation(api.books.uploadUrl);
  const publish = useMutation(api.books.publish);
  const removeBook = useMutation(api.books.remove);

  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [passTick, setPassTick] = useState(0);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const account = tag ?? "guest";
  const passActive = useMemo(
    () => readingPassActive(tag) || passTick > 0,
    // `passTick` is the explicit refresh after a purchase.
    [tag, passTick],
  );

  const buyPass = () => {
    const result = unlockReadingPass(tag);
    if (!result.ok) {
      logBreach(account, {
        kind: "coins",
        severity: "low",
        message: "Hawkins Archive reading pass refused — not enough coins",
      });
      toast.error("Not enough Archive Coins", { description: result.reason });
      return;
    }
    setPassTick((value) => value + 1);
    toast.success(
      result.already
        ? "Today's reading pass is already active"
        : `Reading pass active · ${READING_PASS_PRICE} coins spent`,
      { description: "Unlimited reading in Hawkins Archive until tomorrow." },
    );
  };

  /**
   * Open a book in the built-in reader.
   *
   * The pass gate is unchanged (5 coins/day). The file is fetched once and
   * handed to the reader in memory, so reading, editing and signing all happen
   * on-device, free, with no external viewer and no second download. If the
   * fetch is blocked by storage CORS, the original file opens in the browser's
   * own reader rather than leaving the reader empty.
   */
  const readBook = async (book: {
    id: string;
    title: string;
    fileName: string;
    mime: string;
    url: string | null;
  }) => {
    if (!book.url) {
      toast.error("That book's file is unavailable right now.");
      return;
    }
    if (!passActive) {
      toast.info("Today's reading pass is required", {
        description: `${book.title} opens once the ${READING_PASS_PRICE}-coin pass is active.`,
      });
      return;
    }
    if (openingId) return;
    setOpeningId(book.id);
    try {
      const response = await fetch(book.url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const rawBytes = await response.arrayBuffer();
      const unwrapped = await unwrapLegacyFile(
        book.fileName || `${book.title}.pdf`,
        book.mime || response.headers.get("content-type") || "",
        rawBytes,
      );
      stageReaderDocument({
        name: unwrapped.name,
        mime: unwrapped.mime,
        bytes: unwrapped.bytes,
        source: "Hawkins Archive",
      });
      navigate("/dashboard/reader");
    } catch {
      toast.info("Opening in your browser's reader", {
        description: "The in-app reader could not fetch the file directly.",
      });
      window.open(book.url, "_blank", "noopener,noreferrer");
    } finally {
      setOpeningId(null);
    }
  };

  const submit = async () => {
    if (publishing) return;
    if (!file) {
      toast.error("Choose a book file first.");
      return;
    }
    if (!title.trim()) {
      toast.error("Give the book a title.");
      return;
    }
    setPublishing(true);
    try {
      const storageId = await uploadToConvexStorage(file, generateUploadUrl, file.type);
      if (!storageId) {
        logBreach(account, {
          kind: "upload",
          severity: "medium",
          message: "Hawkins Archive upload failed before publish",
        });
        toast.error("The upload failed — try again.");
        return;
      }
      await publish({
        storageId: storageId as Id<"_storage">,
        title: title.trim(),
        author: author.trim(),
        description: description.trim() || undefined,
        fileName: file.name,
      });
      toast.success("Book published to Hawkins Archive", {
        description: `${title.trim()} is now readable by everyone with today's pass.`,
      });
      setTitle("");
      setAuthor("");
      setDescription("");
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "That book could not be published.";
      logBreach(account, {
        kind: "upload",
        severity: "medium",
        message: "Hawkins Archive upload refused",
      });
      toast.error("Book refused", { description: message });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-3 pb-10 pt-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
            Hawkins · library
          </p>
          <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
            <BookOpen className="size-5 text-primary" aria-hidden />
            Hawkins Archive
          </h1>
          <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
            Every published book, readable by everyone. One 5-coin pass covers
            unlimited reading for the rest of today.
          </p>
        </div>
        <span className="rounded-full border border-border bg-card/60 px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          {balance === Number.POSITIVE_INFINITY ? "∞ coins" : `${balance} coins`}
        </span>
      </header>

      {/* ── Daily pass ─────────────────────────────────────────────────── */}
      <section
        aria-label="Daily reading pass"
        className={cn(
          "rounded-2xl border p-4",
          passActive
            ? "border-emerald-500/40 bg-emerald-500/5"
            : "border-[#ff3b47]/40 bg-[#120709]",
        )}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-xl border",
              passActive
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                : "border-[#ff3b47]/40 bg-[#ff3b47]/10 text-[#ff6b74]",
            )}
          >
            {passActive ? <Check className="size-5" /> : <Lock className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">
              {passActive
                ? "Today's reading pass is active"
                : `Today's pass · ${READING_PASS_PRICE} coins`}
            </p>
            <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
              {passActive
                ? "Unlimited reading across every book until midnight. It resets tomorrow; books and uploads are unaffected."
                : balance < READING_PASS_PRICE
                  ? `You need ${READING_PASS_PRICE - balance} more coins. The pass unlocks every book for today and never auto-renews.`
                  : `One purchase unlocks every book for today. The pass never auto-renews.`}
            </p>
          </div>
          {!passActive && (
            <button
              type="button"
              onClick={buyPass}
              disabled={balance < READING_PASS_PRICE}
              className="cursor-pointer rounded-lg border border-[#ff3b47]/60 bg-[#ff3b47]/10 px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff5560] transition-colors hover:bg-[#ff3b47]/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Unlock · {READING_PASS_PRICE} coins
            </button>
          )}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        {/* ── Catalogue ──────────────────────────────────────────────── */}
        <section aria-label="Books" className="space-y-2.5">
          <h2 className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
            catalogue · {books?.length ?? 0}
          </h2>

          {books === undefined ? (
            <p className="flex items-center gap-2 rounded-xl border border-dashed border-border px-3 py-6 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Reading the
              shelves…
            </p>
          ) : books.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3 py-8 text-center text-xs leading-5 text-muted-foreground">
              No books yet. Upload the first one — it is published for everyone
              the moment it lands.
            </p>
          ) : (
            <ul className="space-y-2">
              {books.map((book) => (
                <li
                  key={book.id}
                  className="rounded-2xl border border-border bg-card/50 p-3.5 transition-colors hover:border-primary/40"
                >
                  <div className="flex items-start gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-primary/40 bg-primary/10 text-primary">
                      <FileText className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{book.title}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {book.author} · {formatBytes(book.bytes)} ·{" "}
                        {new Date(book.createdAt).toLocaleDateString()}
                      </p>
                      {book.description && (
                        <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-muted-foreground">
                          {book.description}
                        </p>
                      )}
                      <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground/70">
                        uploaded by {book.uploadedByTag}
                      </p>
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void readBook(book)}
                      className={cn(
                        "inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] transition-colors",
                        passActive
                          ? "border-primary/60 bg-primary/10 text-primary hover:bg-primary/20"
                          : "border-[#ff3b47]/50 bg-[#ff3b47]/5 text-[#ff6b74] hover:bg-[#ff3b47]/15",
                      )}
                    >
                      {openingId === book.id ? (
                        <Loader2 className="size-3 animate-spin" aria-hidden />
                      ) : passActive ? (
                        <BookOpen className="size-3" aria-hidden />
                      ) : (
                        <Lock className="size-3" aria-hidden />
                      )}
                      {openingId === book.id
                        ? "Opening…"
                        : passActive
                          ? "Read in app"
                          : "Pass required"}
                    </button>
                    {book.url && (
                      <a
                        href={book.url}
                        download={book.fileName}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Download ${book.title}`}
                        className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
                      >
                        <Download className="size-3" aria-hidden /> Download
                      </a>
                    )}
                    {book.canRemove && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await removeBook({ id: book.id });
                            toast.success("Book removed");
                          } catch (error) {
                            toast.error(
                              error instanceof Error
                                ? error.message
                                : "That book could not be removed.",
                            );
                          }
                        }}
                        aria-label={`Remove ${book.title}`}
                        className="cursor-pointer rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ── Publish ────────────────────────────────────────────────── */}
        <section
          aria-label="Publish a book"
          className="space-y-2.5 rounded-2xl border border-border bg-card/40 p-4"
        >
          <h2 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
            <Upload className="size-3" aria-hidden /> publish a book
          </h2>
          <p className="text-[11px] leading-5 text-muted-foreground">
            PDF, EPUB, TXT or Markdown · up to 50 MB. Published books are
            readable by every account with today's pass.
          </p>

          <label className="block space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              title
            </span>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value.slice(0, 120))}
              placeholder="The book's title"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              author
            </span>
            <input
              value={author}
              onChange={(event) => setAuthor(event.target.value.slice(0, 80))}
              placeholder="Who wrote it"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              note
            </span>
            <textarea
              value={description}
              onChange={(event) =>
                setDescription(event.target.value.slice(0, 400))
              }
              rows={2}
              placeholder="Optional one-line description"
              className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              file
            </span>
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPT}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              className="w-full cursor-pointer rounded-lg border border-border bg-background px-2.5 py-2 text-[11px] text-muted-foreground file:mr-2 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary/15 file:px-2 file:py-1 file:font-mono file:text-[10px] file:uppercase file:tracking-widest file:text-primary"
            />
          </label>
          {file && (
            <p className="truncate font-mono text-[10px] text-muted-foreground">
              {file.name} · {formatBytes(file.size)}
            </p>
          )}

          <button
            type="button"
            disabled={publishing}
            onClick={() => void submit()}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {publishing ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <Upload className="size-3.5" aria-hidden />
            )}
            {publishing ? "Publishing…" : "Publish to everyone"}
          </button>
        </section>
      </div>
    </div>
  );
}
