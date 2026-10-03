import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

/** Monospace @tag avatar with a deterministic neon hue per tag. */
export function TagAvatar({
  tag,
  image,
  className,
}: {
  tag: string;
  image?: string | null;
  className?: string;
}) {
  if (image) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={image}
        alt={tag}
        className={cn("rounded-full object-cover", className)}
      />
    );
  }
  const hue = [...tag].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span
      aria-label={tag}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full border font-mono font-semibold",
        className,
      )}
      style={{
        borderColor: `hsl(${hue} 90% 60% / 0.5)`,
        background: `hsl(${hue} 90% 55% / 0.12)`,
        color: `hsl(${hue} 95% 70%)`,
      }}
    >
      {tag.slice(1, 3).toUpperCase()}
    </span>
  );
}

export function MetricChip({
  icon: Icon,
  children,
  tone = "muted",
  className,
}: {
  icon?: LucideIcon;
  children: React.ReactNode;
  tone?: "muted" | "cyan" | "pink";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px]",
        tone === "muted" && "bg-muted text-muted-foreground",
        tone === "cyan" && "bg-primary/15 text-primary",
        tone === "pink" && "bg-[var(--neon-2)]/15 text-[var(--neon-2)]",
        className,
      )}
    >
      {Icon && <Icon className="size-3" />}
      {children}
    </span>
  );
}

const PRESET_GLYPH: Record<string, string> = {
  badge: "★",
  flame: "▲",
  crown: "♛",
  bolt: "⚡",
  skull: "☠",
  ghost: "◈",
  tape: "◉",
  pixel: "▚",
};

/**
 * Account-slot avatar (Specification Section 8): a custom image URL if the user
 * supplied one, a preset retro glyph if they picked a preset, and finally the
 * deterministic tag-hue initials from `TagAvatar`.
 */
export function SlotAvatar({
  tag,
  avatar,
  label,
  className,
}: {
  tag: string;
  avatar?: string;
  label?: string;
  className?: string;
}) {
  const isUrl = avatar && /^(https?:|data:image\/)/.test(avatar);
  const glyph = avatar && !isUrl ? PRESET_GLYPH[avatar] : undefined;

  if (isUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatar}
        alt={label ? `${label} — ${tag}` : tag}
        className={cn(
          "shrink-0 rounded-2xl border border-border object-cover",
          className,
        )}
      />
    );
  }

  if (glyph) {
    return (
      <span
        aria-label={label ? `${label} — ${tag}` : tag}
        className={cn(
          "flex shrink-0 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 font-semibold text-primary",
          className,
        )}
      >
        {glyph}
      </span>
    );
  }

  return <TagAvatar tag={tag} className={cn("rounded-2xl", className)} />;
}
