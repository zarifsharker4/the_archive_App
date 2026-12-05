import { MetricChip, TagAvatar } from "@/components/archive/bits";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { api } from "@/convex/_generated/api";
import { getVaultFileByPostId } from "@/lib/vault";
import {
  downloadFromStorage,
  downloadFromVault,
  downloadRelayed,
  downloadStored,
} from "@/lib/drops";
import { KIND_META, formatBytes, kindOf, timeAgo } from "@/lib/format";
import { GRID_DOWNLOAD_PRICE, chargeGridDownload } from "@/lib/economy";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { useAction, useQuery } from "convex/react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { Download, Hash, LayoutGrid, List, Loader2, Lock, ShieldCheck } from "lucide-react";
import { useState } from "react";

export type Post = Doc<"posts"> & { mine: boolean };

type FileDownloadAction = (args: { storageId: Id<"_storage"> }) => Promise<unknown>;

/**
 * Resolve and save the bytes of one drop, from any device.
 *
 * Order mirrors `DropDialog.download` — the authenticated owner path first,
 * then the universal cross-device paths — but without the ownership dead-end:
 * other people's drops visible in the global grid are still fetched, through
 * the public Convex Storage URL, instead of erroring out on the strict
 * owner-only action.
 */
async function quickDownload(
  post: Post,
  downloadFile: FileDownloadAction,
  registryUrl?: string | null,
): Promise<void> {
  if (post.storageId) {
    // Signed-in registry mint first (`files:getUrl` via `useQuery` — carries
    // the caller's Convex Auth session, which the headerless fetches below
    // cannot): one URL covers both rows and grandfathered uploads, from any
    // device or tab.
    if (registryUrl) {
      await downloadFromStorage(registryUrl, post.fileName);
      return;
    }
    if (post.mine) {
      // Owner-owned drop on this account: the authenticated download action
      // mints the storage URL after its ownership check.
      try {
        const url = (await downloadFile({
          storageId: post.storageId,
        })) as string | null;
        if (url) {
          await downloadFromStorage(url, post.fileName);
          return;
        }
      } catch {
        /* legacy upload or registry gap — fall through to the local vault */
      }
      const local = await getVaultFileByPostId(post._id);
      if (local) {
        await downloadFromVault(post._id);
        return;
      }
    }
    // Any signed-in viewer of this grid may fetch the bytes: the backend
    // mints a live storage URL (`files:getUrl` → `posts:publicDropUrl`) —
    // the old client-built `/api/storage/<id>` path answers 400 today.
    if (await downloadStored(post.storageId, {
      postId: post._id,
      fileName: post.fileName,
    })) {
      return;
    }
    // Mint/network failed: the inline relay payload is the last resort.
    toast.error("Download failed", {
      description: "Could not reach the stored file from this device.",
    });
    return;
  }
  if (post.mine) {
    const local = await getVaultFileByPostId(post._id);
    if (local) {
      await downloadFromVault(post._id);
      return;
    }
  }
  await downloadRelayed(
    {
      fileName: post.fileName,
      payload: post.payload,
      pinHash: post.pinHash,
      onDeviceOnly: post.onDeviceOnly,
    },
    post.fileName,
  );
}

/**
 * The explicit Download action shown next to every drop in The Grid.
 *
 * PIN-locked drops do not download here: the reveal needs the PIN first, so
 * the button hands off to the parent (`onLocked`) — which opens the drop
 * dialog straight onto the PIN gate — instead of silently failing.
 */
function QuickDownloadButton({
  post,
  onLocked,
  size = "sm",
  className,
}: {
  post: Post;
  /** Called instead of downloading when the drop is PIN-locked. */
  onLocked: (post: Post) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  const downloadFile = useAction(api.files.download);
  const { user } = useAuth();
  // Authenticated registry mint: carries the Convex Auth session, so even
  // uploads older than the `files` table mint a URL for any signed-in
  // member from any device (see `quickDownload`).
  const registryUrl = useQuery(
    api.files.getUrl,
    post.storageId ? { storageId: post.storageId } : "skip",
  );
  const [busy, setBusy] = useState(false);

  const run = async (event: { stopPropagation(): void }) => {
    event.stopPropagation();
    if (busy) return;
    if (post.pinHash) {
      onLocked(post);
      return;
    }
    // Same 25-coin Grid download fee as the drop dialog, from the same store.
    const charge = chargeGridDownload(user?.tag, post.fileName);
    if (!charge.ok) {
      toast.error(
        `Downloading from The Grid costs ${GRID_DOWNLOAD_PRICE} Archive Coins`,
        { description: `${charge.reason}. Your balance is ${charge.balance}.` },
      );
      return;
    }
    setBusy(true);
    try {
      await quickDownload(post, downloadFile, registryUrl);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      disabled={busy}
      aria-label={`Download ${post.fileName}${post.pinHash ? " (PIN required)" : ""}`}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border border-border bg-muted/60 font-mono transition-colors hover:border-primary/60 hover:text-primary disabled:opacity-60",
        size === "sm" ? "px-2 py-1 text-[10px]" : "px-2.5 py-1.5 text-xs",
        className,
      )}
      // The row / tile parent also handles clicks (open drop); a download tap
      // must not open it too.
      onClick={(e) => void run(e)}
    >
      {busy ? (
        <Loader2 className="size-3 animate-spin" />
      ) : (
        <Download className={size === "sm" ? "size-3" : "size-3.5"} />
      )}
      {post.pinHash ? "PIN" : "Download"}
    </button>
  );
}

/** The two archive layouts the user can switch between. */
export type ArchiveView = "grid" | "list";

/** The tags attached to a drop, always an array for uniform rendering. */
export function tagsOf(post: Post): string[] {
  return post.tags ?? [];
}

/**
 * One-tap tag filter pills.
 *
 * Used both to render a drop's own tags (clickable) and as the filter bar in
 * the archive header. `activeTags` highlights the currently selected pills so
 * the same component drives selection state.
 */
export function TagChips({
  tags,
  activeTags = [],
  onTagClick,
  className,
  max,
}: {
  tags: string[];
  activeTags?: string[];
  onTagClick?: (tag: string) => void;
  className?: string;
  max?: number;
}) {
  if (tags.length === 0) return null;
  const shown = max ? tags.slice(0, max) : tags;
  const overflow = max ? tags.length - shown.length : 0;
  return (
    <span className={cn("flex flex-wrap items-center gap-1", className)}>
      {shown.map((tag) => {
        const active = activeTags.includes(tag);
        const chip = (
          <span
            className={cn(
              "inline-flex items-center gap-0.5 rounded-full border px-1.5 py-px font-mono text-[10px] transition-colors",
              active
                ? "border-primary bg-primary/15 text-primary"
                : "border-border bg-muted/50 text-muted-foreground hover:border-primary/50 hover:text-primary",
            )}
          >
            <Hash className="size-2.5" />
            {tag}
          </span>
        );
        return onTagClick ? (
          <button
            key={tag}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTagClick(tag);
            }}
            aria-pressed={active}
            className="focus-visible:outline-none"
          >
            {chip}
          </button>
        ) : (
          <span key={tag}>{chip}</span>
        );
      })}
      {overflow > 0 && (
        <span className="font-mono text-[10px] text-muted-foreground">
          +{overflow}
        </span>
      )}
    </span>
  );
}

function Tile({
  post,
  activeTags,
  onTagClick,
  onLocked,
}: {
  post: Post;
  activeTags?: string[];
  onTagClick?: (tag: string) => void;
  onLocked: (post: Post) => void;
}) {
  const kind = kindOf(post.mime, post.fileName);
  const meta = KIND_META[kind];
  const Icon = meta.icon;

  return (
    <div className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-card transition-all duration-200 group-hover:border-primary/40">
      {post.thumb ? (
        <img
          src={post.thumb}
          alt={post.fileName}
          loading="lazy"
          className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
        />
      ) : (
        <div
          className="flex size-full flex-col items-center justify-center gap-2 p-3"
          style={{
            background: `radial-gradient(120% 120% at 20% 0%, ${meta.from}26 0%, #0B0E14 55%, ${meta.to}22 100%)`,
          }}
        >
          <Icon className="size-8 opacity-90" style={{ color: meta.from }} />
          {post.text ? (
            <p className="line-clamp-6 whitespace-pre-wrap break-words text-center text-[11px] leading-4 text-foreground/90">
              {post.text}
            </p>
          ) : (
            <p className="line-clamp-2 break-all text-center font-mono text-[10px] text-muted-foreground">
              {post.fileName}
            </p>
          )}
        </div>
      )}

      {/* hover / status overlays */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex translate-y-1 items-center justify-between opacity-0 transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100">
        <span className="flex items-center gap-1.5 truncate">
          <TagAvatar tag={post.ownerTag} className="size-5 text-[8px]" />
          <span className="truncate font-mono text-[10px] text-primary">
            {post.ownerTag}
          </span>
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {formatBytes(post.compressedSize)}
        </span>
      </div>

      {/* Tag pills on hover (grid cards are square, so tags can't sit below) */}
      {tagsOf(post).length > 0 && (
        <div className="absolute inset-x-2 top-2 flex flex-wrap gap-1 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <TagChips
            tags={tagsOf(post)}
            activeTags={activeTags}
            onTagClick={onTagClick}
            max={3}
            className="pointer-events-auto"
          />
        </div>
      )}

      <div className="absolute right-1.5 top-1.5 flex gap-1">
        {post.pinHash && (
          <span className="glow-pink rounded-full bg-black/70 p-1.5 text-[var(--neon-2)]">
            <Lock className="size-3" />
          </span>
        )}
        {post.reserved && (
          <span className="glow-cyan rounded-full bg-black/70 p-1.5 text-primary">
            <ShieldCheck className="size-3" />
          </span>
        )}
      </div>

      {/* Explicit download action on every tile — the tile wrapper below is a
          div with button semantics, so a nested button is valid here. */}
      <div className="absolute left-1.5 top-1.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
        <QuickDownloadButton post={post} onLocked={onLocked} className="bg-black/70 text-foreground" />
      </div>
    </div>
  );
}

/** Wide, information-dense row used by the "clean list" archive layout. */
export function DropListRow({
  post,
  onSelect,
  activeTags,
  onTagClick,
}: {
  post: Post;
  onSelect: (post: Post) => void;
  activeTags?: string[];
  onTagClick?: (tag: string) => void;
}) {
  const kind = kindOf(post.mime, post.fileName);
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  return (
    /* Div with button semantics — a plain <button> could not host the nested
       Download control (and a nested button inside a button is invalid HTML). */
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(post)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        onSelect(post);
      }}
      className="glass glass-hover flex w-full cursor-pointer items-center gap-3 rounded-xl p-3 text-left focus-visible:outline-none"
    >
      {post.thumb ? (
        <img
          src={post.thumb}
          alt=""
          loading="lazy"
          className="size-12 shrink-0 rounded-lg object-cover"
        />
      ) : (
        <span
          className="flex size-12 shrink-0 items-center justify-center rounded-lg"
          style={{ background: `${meta.from}1f` }}
        >
          <Icon className="size-5" style={{ color: meta.from }} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={cn("block font-mono text-xs font-medium", post.text ? "line-clamp-2 whitespace-pre-wrap" : "truncate")}>
          {post.text ?? post.fileName}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          <MetricChip>{formatBytes(post.compressedSize)}</MetricChip>
          <MetricChip>{timeAgo(post.createdAt)}</MetricChip>
          <MetricChip>{meta.label}</MetricChip>
          {post.pinHash && (
            <MetricChip icon={Lock} tone="pink">
              PIN
            </MetricChip>
          )}
          {post.reserved && (
            <MetricChip icon={ShieldCheck} tone="cyan">
              #pin
            </MetricChip>
          )}
          <span className="font-mono text-[10px] text-primary">
            {post.ownerTag}
          </span>
        </span>
        <TagChips
          tags={tagsOf(post)}
          activeTags={activeTags}
          onTagClick={onTagClick}
          className="mt-1.5"
        />
      </span>
      {/* The explicit Download control, right next to every drop row. */}
      <div className="shrink-0 self-center">
        <QuickDownloadButton post={post} onLocked={onSelect} size="sm" />
      </div>
    </div>
  );
}

/** Grid ⇄ list switch. Stateless; the parent owns the persisted preference. */
export function ViewToggle({
  view,
  onChange,
  className,
}: {
  view: ArchiveView;
  onChange: (view: ArchiveView) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Layout"
      className={cn(
        "inline-flex items-center rounded-lg border border-border bg-muted/40 p-0.5",
        className,
      )}
    >
      <button
        type="button"
        onClick={() => onChange("grid")}
        aria-pressed={view === "grid"}
        aria-label="Card grid"
        className={cn(
          "flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[10px] uppercase tracking-wide transition-colors",
          view === "grid"
            ? "bg-primary/15 text-primary"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <LayoutGrid className="size-3.5" />
        Grid
      </button>
      <button
        type="button"
        onClick={() => onChange("list")}
        aria-pressed={view === "list"}
        aria-label="Clean list"
        className={cn(
          "flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[10px] uppercase tracking-wide transition-colors",
          view === "list"
            ? "bg-primary/15 text-primary"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <List className="size-3.5" />
        List
      </button>
    </div>
  );
}

interface DropGridProps {
  posts: Post[];
  onSelect: (post: Post) => void;
  className?: string;
  /** "grid" (default) or the clean "list" layout. */
  view?: ArchiveView;
  /** Tags currently filtered on, highlighted inside each card. */
  activeTags?: string[];
  /** One-tap filter handler, wired to the pills on each card. */
  onTagClick?: (tag: string) => void;
}

export function DropGrid({
  posts,
  onSelect,
  className,
  view = "grid",
  activeTags = [],
  onTagClick,
}: DropGridProps) {
  // A PIN-locked drop cannot download from the rows: open the dialog, whose
  // PIN gate hands the user straight to “Unlock”, and the inline QuickDownload
  // button shows PIN rather than pretending a direct download possible.
  const openOnPin = onSelect;
  if (view === "list") {
    return (
      <div className={cn("flex flex-col gap-1.5", className)}>
        {posts.map((post, i) => (
          <motion.div
            key={post._id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(i * 0.015, 0.25), duration: 0.2 }}
          >
            <DropListRow
              post={post}
              onSelect={onSelect}
              activeTags={activeTags}
              onTagClick={onTagClick}
            />
          </motion.div>
        ))}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-1.5 sm:gap-2 lg:grid-cols-3",
        className,
      )}
    >
      {posts.map((post, i) => (
        <motion.div
          key={post._id}
          role="button"
          tabIndex={0}
          onClick={() => onSelect(post)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            onSelect(post);
          }}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: Math.min(i * 0.02, 0.3), duration: 0.25 }}
          whileTap={{ scale: 0.97 }}
          className="cursor-pointer rounded-xl text-left focus-visible:outline-none"
          aria-label={`Open drop ${post.fileName}`}
        >
          <Tile post={post} activeTags={activeTags} onTagClick={onTagClick} onLocked={openOnPin} />
        </motion.div>
      ))}
    </div>
  );
}

/** Compact list tile for profiles/reserve where context differs. */
export function DropRow({ post, onSelect }: { post: Post; onSelect: (post: Post) => void }) {
  return <DropListRow post={post} onSelect={onSelect} />;
}
