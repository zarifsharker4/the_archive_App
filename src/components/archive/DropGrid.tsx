import { MetricChip, TagAvatar } from "@/components/archive/bits";
import { Doc } from "@/convex/_generated/dataModel";
import { KIND_META, formatBytes, kindOf, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { HardDrive, Lock, ShieldCheck } from "lucide-react";
import { Link } from "react-router";

export type Post = Doc<"posts"> & { mine: boolean };

function Tile({ post }: { post: Post }) {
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

      <div className="absolute right-1.5 top-1.5 flex gap-1">
        {post.pinHash && (
          <span className="glow-pink rounded-full bg-black/70 p-1.5 text-[var(--neon-2)]">
            <Lock className="size-3" />
          </span>
        )}
        {post.onDeviceOnly && (
          <span className="rounded-full bg-black/70 p-1.5 text-muted-foreground">
            <HardDrive className="size-3" />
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

export function DropGrid({
  posts,
  onSelect,
  className,
}: {
  posts: Post[];
  onSelect: (post: Post) => void;
  className?: string;
}) {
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
          <Tile post={post} />
        </motion.button>
      ))}
    </div>
  );
}

/** Compact list tile for profiles/reserve where context differs. */
export function DropRow({ post, onSelect }: { post: Post; onSelect: (post: Post) => void }) {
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
        <img src={post.thumb} alt="" className="size-11 rounded-lg object-cover" />
      ) : (
        <span
          className="flex size-11 shrink-0 items-center justify-center rounded-lg"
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
          {post.pinHash && <MetricChip icon={Lock} tone="pink">PIN</MetricChip>}
          {post.reserved && <MetricChip icon={ShieldCheck} tone="cyan">#pin</MetricChip>}
        </span>
      </span>
    </button>
  );
}
