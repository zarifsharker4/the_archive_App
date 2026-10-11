import { MetricChip, TagAvatar } from "@/components/archive/bits";
import { Doc } from "@/convex/_generated/dataModel";
import { KIND_META, formatBytes, kindOf, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { Hash, LayoutGrid, List, Lock, ShieldCheck } from "lucide-react";

export type Post = Doc<"posts"> & { mine: boolean };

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
}: {
  post: Post;
  activeTags?: string[];
  onTagClick?: (tag: string) => void;
}) {
  const kind = kindOf(post.mime, post.fileName);
  const meta = KIND_META[kind];
  const Icon = meta.icon;

  return (
    <div className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-card transition-all duration-200 group-hover:border-primary/40">
      {post.thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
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
          <p className="line-clamp-2 break-all text-center font-mono text-[10px] text-muted-foreground">
            {post.fileName}
          </p>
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
    <button
      type="button"
      onClick={() => onSelect(post)}
      className="glass glass-hover flex w-full items-center gap-3 rounded-xl p-3 text-left"
    >
      {post.thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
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
        <span className="block truncate font-mono text-xs font-medium">
          {post.fileName}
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
    </button>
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

export function DropGrid({
  posts,
  onSelect,
  className,
  view = "grid",
  activeTags = [],
  onTagClick,
}: {
  posts: Post[];
  onSelect: (post: Post) => void;
  className?: string;
  /** "grid" (default) or the clean "list" layout. */
  view?: ArchiveView;
  /** Tags currently filtered on, highlighted inside each card. */
  activeTags?: string[];
  /** One-tap filter handler, wired to the pills on each card. */
  onTagClick?: (tag: string) => void;
}) {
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
        <motion.button
          key={post._id}
          type="button"
          onClick={() => onSelect(post)}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: Math.min(i * 0.02, 0.3), duration: 0.25 }}
          whileTap={{ scale: 0.97 }}
          className="cursor-pointer text-left focus-visible:rounded-xl"
          aria-label={`Open drop ${post.fileName}`}
        >
          <Tile post={post} activeTags={activeTags} onTagClick={onTagClick} />
        </motion.button>
      ))}
    </div>
  );
}

/** Compact list tile for profiles/reserve where context differs. */
export function DropRow({ post, onSelect }: { post: Post; onSelect: (post: Post) => void }) {
  return <DropListRow post={post} onSelect={onSelect} />;
}
