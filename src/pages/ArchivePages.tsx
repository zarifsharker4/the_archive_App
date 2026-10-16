import { AppShell } from "@/components/archive/AppShell";
import { DropDialog } from "@/components/archive/DropDialog";
import { GridHub } from "@/components/archive/GridHub";
import {
  DropGrid,
  TagChips,
  ViewToggle,
  type ArchiveView,
  type Post,
} from "@/components/archive/DropGrid";
import { ChatPanel } from "@/components/archive/ChatPanel";
import { GhostInbox } from "@/components/archive/GhostInbox";
import { ProfileView } from "@/components/archive/ProfileView";
import { ReserveView } from "@/components/archive/ReserveView";
import { SlideToPdf } from "@/components/archive/SlideToPdf";
import { useComposer } from "@/components/archive/composer-context";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useIsOnline } from "@/hooks/use-offline-queue";
import { enqueue } from "@/lib/offline-queue";
import {
  createArchiveBackup,
  downloadArchiveBackup,
  readBackupFile,
  restoreVaultFiles,
} from "@/lib/archive-backup";
import { useMutation, useQuery } from "convex/react";
import {
  ArchiveRestore,
  Download,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { toast } from "sonner";

// Authenticated The Archive shell (onboarding gate + composer + nav).
export function AppDashboard() {
  return <AppShell />;
}

// ── The Grid (formerly The Feed) ────────────────────────────────────────────

const VIEW_KEY = "archive.view";

function readStoredView(): ArchiveView {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

export function FeedPage() {
  const { openComposer } = useComposer();
  const { user } = useAuth();
  const feed = useQuery(api.posts.listFeed);
  const trash = useQuery(api.posts.listTrash);
  const restoreDrop = useMutation(api.posts.restoreDrop);
  const purgeDrop = useMutation(api.posts.purgeDrop);
  const online = useIsOnline();

  const [selected, setSelected] = useState<Post | null>(null);
  const [query, setQuery] = useState("");
  // The archive is debounced at a hard 300ms so mobile typing never re-filters
  // the whole grid on every keystroke.
  const debouncedQuery = useDebouncedValue(query, 300);
  const [activeTags, setActiveTags] = useState<string[]>([]);
  const [view, setView] = useState<ArchiveView>(readStoredView);
  const [showTrash, setShowTrash] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const changeView = (next: ArchiveView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* private mode */
    }
  };

  const toggleTag = (tag: string) => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  // Every tag currently on the grid, most-used first, for the filter bar.
  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of feed ?? []) {
      for (const tag of post.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 24)
      .map(([tag]) => tag);
  }, [feed]);

  const filtered = useMemo(() => {
    const list = feed ?? [];
    const q = debouncedQuery.trim().toLowerCase();
    return list.filter((post) => {
      // Multi-tag filtering is an AND: pick @work @urgent and only drops
      // carrying both remain.
      if (activeTags.length > 0) {
        const tags = post.tags ?? [];
        if (!activeTags.every((tag) => tags.includes(tag))) return false;
      }
      if (!q) return true;
      return (
        post.fileName.toLowerCase().includes(q) ||
        (post.caption ?? "").toLowerCase().includes(q) ||
        post.ownerTag.toLowerCase().includes(q) ||
        (post.tags ?? []).some((tag) => tag.includes(q))
      );
    });
  }, [feed, debouncedQuery, activeTags]);

  const trashCount = (trash ?? []).length;

  const exportBackup = async () => {
    setBackupBusy(true);
    try {
      const mine = (feed ?? []).filter(
        (post) => !!user?.tag && post.ownerTag === user.tag,
      );
      const backup = await createArchiveBackup(
        mine.map((post) => ({
          postId: post._id,
          fileName: post.fileName,
          mime: post.mime,
          caption: post.caption,
          originalSize: post.originalSize,
          compressedSize: post.compressedSize,
          thumb: post.thumb,
          tags: post.tags ?? [],
          reserved: post.reserved,
          createdAt: post.createdAt,
        })),
        user?.tag,
      );
      downloadArchiveBackup(backup);
      toast.success("Backup exported", {
        description: `${backup.drops.length} drops · ${backup.vaultFiles.length} vault files`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBackupBusy(false);
    }
  };

  const importBackup = async (file: File) => {
    setBackupBusy(true);
    try {
      const backup = await readBackupFile(file);
      const { written, skipped } = await restoreVaultFiles(backup);
      toast.success("Backup restored", {
        description: `${written} files written${skipped ? `, ${skipped} already present` : ""} · ${backup.drops.length} drops listed`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBackupBusy(false);
      if (importRef.current) importRef.current.value = "";
    }
  };

  const runTrashAction = async (
    postId: Post["_id"],
    action: "restore" | "purge",
  ) => {
    if (busyId) return;
    // Offline: journal the action instead of losing it, and let the queue
    // replay it the moment the connection returns (Module 4).
    if (!online) {
      enqueue(
        action === "restore" ? "posts.restoreDrop" : "posts.purgeDrop",
        { postId },
        postId,
      );
      toast.info("Queued", {
        description: "This syncs automatically when you're back online.",
      });
      return;
    }
    setBusyId(postId);
    try {
      if (action === "restore") {
        await restoreDrop({ postId });
        toast.success("Restored from the Recycle Bin");
      } else {
        await purgeDrop({ postId });
        toast.success("Purged — gone for good");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="px-4 py-6 sm:px-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black tracking-tight sm:text-2xl">
            The <span className="neon-cyan text-primary">Grid</span>
          </h1>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            {feed === undefined
              ? "syncing…"
              : `${filtered.length}/${feed.length} drop${feed.length === 1 ? "" : "s"} · universal cloud storage`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ViewToggle view={view} onChange={changeView} />
          <Button onClick={() => openComposer()} className="font-semibold">
            <Sparkles className="size-4" /> Drop a file
          </Button>
        </div>
      </header>

      {/* Search + tag filter + backup/trash utilities */}
      <div className="mb-4 flex flex-col gap-2.5 rounded-2xl border border-border bg-card/40 p-3">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search file names, captions, @tags, #tags…"
              className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none placeholder:text-muted-foreground"
              aria-label="Search the grid"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <Button
            variant={showTrash ? "secondary" : "outline"}
            size="sm"
            className="shrink-0 gap-1.5"
            onClick={() => setShowTrash((v) => !v)}
          >
            <Trash2 className="size-3.5" />
            Trash{trashCount > 0 ? ` (${trashCount})` : ""}
          </Button>
        </div>

        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              filter
            </span>
            <TagChips tags={allTags} activeTags={activeTags} onTagClick={toggleTag} />
            {activeTags.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTags([])}
                className="font-mono text-[10px] text-primary hover:underline"
              >
                clear
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={backupBusy}
            onClick={() => void exportBackup()}
          >
            {backupBusy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" />
            )}
            Export JSON backup
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={backupBusy}
            onClick={() => importRef.current?.click()}
          >
            <Upload className="size-3.5" /> Import backup
          </Button>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importBackup(file);
            }}
          />
        </div>
      </div>

      {/* Recycle Bin drawer */}
      {showTrash && (
        <div className="mb-4 rounded-2xl border border-destructive/30 bg-destructive/5 p-3">
          <div className="mb-2 flex items-center gap-2">
            <ArchiveRestore className="size-4 text-destructive" />
            <p className="text-sm font-semibold">Recycle Bin</p>
            <span className="font-mono text-[10px] text-muted-foreground">
              recoverable until you purge
            </span>
          </div>
          {trash === undefined ? (
            <div className="flex h-16 items-center justify-center text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
            </div>
          ) : trash.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center font-mono text-[11px] text-muted-foreground">
              Trash is empty. Deleted drops wait here for recovery.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {trash.map((post) => (
                <div
                  key={post._id}
                  className="flex items-center gap-2 rounded-xl border border-border bg-card/60 px-3 py-2"
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">
                    {post.fileName}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-[11px]"
                    disabled={busyId === post._id}
                    onClick={() => void runTrashAction(post._id, "restore")}
                  >
                    <RotateCcw className="size-3" /> Restore
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-[11px] text-destructive hover:bg-destructive/10"
                    disabled={busyId === post._id}
                    onClick={() => void runTrashAction(post._id, "purge")}
                  >
                    <Trash2 className="size-3" /> Purge
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Every top-level action as a responsive grid button. "The Feed" is a
          real button here (it opens the upload / sharing hub); elsewhere it is
          a link back to this page. */}
      <GridHub onFeedClick={() => openComposer()} />

      {feed === undefined ? (
        <div className="flex h-64 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : feed.length === 0 ? (
        <Empty className="rounded-2xl border border-dashed border-border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Sparkles className="size-6 text-primary" />
            </EmptyMedia>
            <EmptyTitle>The Grid is empty</EmptyTitle>
            <EmptyDescription>
              Be the first to drop a file. Everything compresses in-browser and
              is stored in the cloud so any device can retrieve it.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => openComposer()} className="font-semibold">
              <Sparkles className="size-4" /> New Drop
            </Button>
          </EmptyContent>
        </Empty>
      ) : filtered.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-12 text-center font-mono text-xs text-muted-foreground">
          No drops match this search or filter.
        </p>
      ) : (
        <DropGrid
          posts={filtered}
          onSelect={setSelected}
          view={view}
          activeTags={activeTags}
          onTagClick={toggleTag}
        />
      )}

      <DropDialog post={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

// ── Messages ────────────────────────────────────────────────────────────────
export function MessagesPage() {
  const { tag } = useParams();
  // Desktop renders chat side-by-side in the right rail, so the center route
  // only shows on mobile — except for /messages/:tag deep links.
  return (
    <div className={tag ? "" : "lg:hidden"}>
      <ChatPanel variant="page" initialTag={tag ?? null} />
    </div>
  );
}

// ── Profile (@tag) ──────────────────────────────────────────────────────────
export function ProfilePage() {
  const { tag = "" } = useParams();
  return <ProfileView tag={tag} />;
}

// ── Personal Reserve (#pin) ─────────────────────────────────────────────────
export function ReservePage() {
  return <ReserveView />;
}

// ── Nina Project (direct messaging + anonymous ghost drops) ───────────────
export function GhostInboxPage() {
  return <GhostInbox />;
}

// ── Slide → PDF studio ──────────────────────────────────────────────────────
export function PdfToolPage() {
  const { openComposer } = useComposer();
  return <SlideToPdf onSendToFeed={(file) => openComposer({ file })} />;
}
