import { isOwnerTag } from "@/lib/owner";
import { cn } from "@/lib/utils";
import { Crown, Shield, UserCog } from "lucide-react";
import type { LucideIcon } from "lucide-react";

// ── Account tier + badge ──────────────────────────────────────────────────

export type UiTier = "free" | "pro" | "co-owner" | "master";

export const TIER_LABEL: Record<UiTier, string> = {
  free: "Free",
  pro: "Pro",
  "co-owner": "Co-Owner",
  master: "Dungeon Master",
};

const TIER_ICON: Record<UiTier, LucideIcon | null> = {
  free: null,
  pro: Shield,
  "co-owner": UserCog,
  master: Crown,
};

/**
 * Resolve an account's tier client-side.
 *
 * Mirrors `tierOf` in `src/convex/referrals.ts`. This is presentation only —
 * every privilege is enforced server-side, so a client can be wrong here
 * without gaining anything; it just renders the wrong badge.
 */
export function uiTierOf(user: {
  tag?: string | null;
  isSecondaryOwner?: boolean | null;
  role?: string | null;
  proUnlocked?: boolean | null;
}): UiTier {
  // Master is keyed on the tag, exactly as the server does — and compared
  // case-insensitively through the shared helper, so a row stored as
  // `@zarif_sarker` still renders the Dungeon Master badge.
  if (isOwnerTag(user.tag)) return "master";
  if (user.isSecondaryOwner || user.role === "secondary_owner") return "co-owner";
  if (user.proUnlocked) return "pro";
  return "free";
}

/**
 * Distinct tier badge. Co-Owner gets its own glyph and tint so it is visually
 * separate from both Pro and Dungeon Master on profile cards and headers.
 */
export function RoleBadge({
  user,
  className,
}: {
  user: {
    tag?: string | null;
    isSecondaryOwner?: boolean | null;
    role?: string | null;
    proUnlocked?: boolean | null;
  } | null | undefined;
  className?: string;
}) {
  if (!user) return null;
  const tier = uiTierOf(user);
  const Icon = TIER_ICON[tier];
  const styles: Record<UiTier, string> = {
    free: "border-border bg-muted/60 text-muted-foreground",
    pro: "border-primary/45 bg-primary/10 text-primary",
    // Deliberately distinct from Pro (primary) and Master (--neon-2): the
    // Co-Owner chip leans on the emerald vault token so it reads as
    // "delegated authority", not "paid tier".
    "co-owner": "border-emerald-400/50 bg-emerald-400/12 text-emerald-300",
    master: "border-[var(--neon-2)]/55 bg-[var(--neon-2)]/12 text-[var(--neon-2)]",
  };
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider",
        styles[tier],
        className,
      )}
    >
      {Icon ? <Icon className="size-3" aria-hidden /> : null}
      {TIER_LABEL[tier]}
    </span>
  );
}

/** Monospace @tag avatar with a deterministic neon hue per tag. */
export function TagAvatar({
  tag,
  image,
  className,
  /** Display name — its first two letters outshine the @tag when present. */
  name,
}: {
  tag: string;
  image?: string | null;
  className?: string;
  name?: string | null;
}) {
  if (image) {
    return (
      <img
        src={image}
        alt={tag}
        className={cn("rounded-full object-cover", className)}
      />
    );
  }
  // Default avatar: the first two letters of the user's display name when we
  // have one, otherwise the first two characters of the @tag (minus the @).
  const nameInitials = (name ?? "").trim().replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2);
  const initials = (nameInitials.length > 0 ? nameInitials : tag.replace(/^@/, "").slice(0, 2)).toUpperCase();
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
      {initials}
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
