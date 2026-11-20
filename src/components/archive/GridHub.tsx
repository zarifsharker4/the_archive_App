import { Link } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { isOwnerEmail, isOwnerTag } from "@/lib/owner";
import { isModuleHidden } from "@/lib/module-visibility";
import { cn } from "@/lib/utils";
import {
  BarChart3,
  Briefcase,
  ChevronRight,
  Crown,
  Disc,
  Droplets,
  Fingerprint,
  Flame,
  Ghost,
  HardDrive,
  KeyRound,
  Lock,
  MessagesSquare,
  MessageSquare,
  Mic,
  Pentagon,
  Radar,
  Radio,
  Settings,
  Sparkles,
  Users,
  Wand2,
} from "lucide-react";

/**
 * The Grid — every module, one console.
 *
 * This hub is for product modules only. Themes, Music, UI and Scaling Presets
 * are intentionally NOT a tile here: each one has its own dedicated button in
 * Settings, and keeping a combined tile made The Grid cluttered and duplicated
 * that navigation.
 *
 * Every tile points at a route that actually exists: page routes render full
 * pages, and the tool modules resolve through the single
 * `/dashboard/modules/:module` console. Nothing here can fall through to the
 * 404 sector page.
 */
interface Tile {
  label: string;
  tag: string;
  to: string;
  accent: "cyan" | "pink" | "emerald" | "amber" | "neutral";
  icon: typeof Droplets;
  /** Rendered as a small badge — administrative tiles mark themselves. */
  subtitle?: string;
  /** Checked against the hidden-module registry (src/lib/module-visibility). */
  moduleKey?: string;
}

const TILES: Tile[] = [
  { label: "The Feed", tag: "drop", to: "/dashboard", accent: "cyan", icon: Droplets },
  { label: "Cerebro", tag: "dms", to: "/dashboard/messages", accent: "cyan", icon: MessagesSquare, subtitle: "Direct messages" },
  { label: "Henderson AI", tag: "henderson", to: "/dashboard/ai", accent: "cyan", icon: Pentagon },
  // Premium-only builder. The tile is visible so Pro members can find it; the
  // route itself is gated in the page and again server-side by /ai/stream.
  { label: "Harrington AI", tag: "harrington", to: "/dashboard/tools/harrington", accent: "amber", icon: Sparkles, subtitle: "Premium" },
  // Cerebro Studio absorbed the old VFX Studio module: the full CapCut-class
  // editing suite now runs from one console, and every Pro feature on it is
  // unlocked for free.
  { label: "Cerebro Studio", tag: "studio", to: "/dashboard/tools/cerebro", accent: "pink", icon: Disc, subtitle: "All Pro · Free", moduleKey: "cerebro" },
  { label: "Voice Notebook", tag: "voice", to: "/dashboard/tools/voice", accent: "amber", icon: Mic, subtitle: "Premium", moduleKey: "voice" },
  { label: "Vault Drop", tag: "vault", to: "/dashboard/reserve", accent: "emerald", icon: Briefcase },
  { label: "Audio Command", tag: "audio", to: "/dashboard/modules/audio", accent: "pink", icon: Radio, moduleKey: "audio" },
  { label: "System Logs", tag: "logs", to: "/dashboard/modules/logs", accent: "amber", icon: HardDrive },
  { label: "Security PIN Hub", tag: "pin", to: "/dashboard/modules/pin", accent: "emerald", icon: Lock },
  { label: "User Directory", tag: "users", to: "/dashboard/users", accent: "neutral", icon: Users, moduleKey: "users" },
  { label: "API Integrations", tag: "api", to: "/dashboard/modules/api", accent: "cyan", icon: KeyRound },
  { label: "Nina Project", tag: "nina", to: "/dashboard/nina", accent: "cyan", icon: Ghost },
  { label: "Forums", tag: "forums", to: "/dashboard/forums", accent: "cyan", icon: MessageSquare },
  { label: "Community", tag: "community", to: "/dashboard/community", accent: "cyan", icon: Users, moduleKey: "community" },
  { label: "Settings & Master Controls", tag: "settings", to: "/dashboard/settings", accent: "emerald", icon: Settings },
  // Dedicated administrative tile. /dashboard/settings is per-user only; every
  // master-privilege surface (Hellfire, Lighthouse, Tag Pins, bulk Pro codes,
  // system API keys) lives behind this route and is owner-gated server-side.
  { label: "Master Controls", tag: "master", to: "/dashboard/master", accent: "pink", icon: Crown, subtitle: "Exclusive for Dungeon Master" },
  { label: "Archive Studio", tag: "studio", to: "/dashboard/tools/studio", accent: "amber", icon: Wand2 },
  { label: "Radar Drop", tag: "radar", to: "/dashboard/tools/radar", accent: "emerald", icon: Radar, moduleKey: "radar" },
  { label: "Stego Shield", tag: "shield", to: "/dashboard/tools/shield", accent: "amber", icon: Fingerprint },
  // The two administrative tiles are pinned to the very bottom of The Grid and
  // rendered for the Dungeon Master only — never for members or Co-Owners.
  { label: "Analytics & Performance", tag: "stats", to: "/dashboard/modules/analytics", accent: "amber", icon: BarChart3, subtitle: "Exclusive for Dungeon Master" },
  { label: "Trash & Quarantine", tag: "trash", to: "/dashboard/master", accent: "pink", icon: Flame, subtitle: "Exclusive for Dungeon Master" },
];

const ACCENTS = {
  cyan: "border-primary/20 hover:bg-primary/5",
  pink: "border-[var(--neon-2)]/20 hover:bg-[var(--neon-2)]/5",
  emerald: "border-emerald-500/20 hover:bg-emerald-500/5",
  amber: "border-amber-500/20 hover:bg-amber-500/5",
  neutral: "border-border hover:bg-muted/40",
} as const;

const ICON_ACCENTS = {
  cyan: "border-primary/40 bg-primary/10 text-primary",
  pink: "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]",
  emerald: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  neutral: "border-border/60 bg-muted/40 text-muted-foreground",
} as const;

interface GridHubProps {
  /**
   * Wired up on The Grid page itself, where navigating to `/dashboard` would
   * be a no-op (the tile's own route). With this handler the square "The Feed"
   * tile becomes a real button that opens the upload / sharing hub instead of
   * silently doing nothing under the user's cursor.
   */
  onFeedClick?: () => void;
}

export function GridHub({ onFeedClick }: GridHubProps = {}) {
  const { user } = useAuth();
  // The two administrative tiles (Trash & Quarantine, Analytics & Performance)
  // are rendered for the Dungeon Master only. Regular members and Co-Owners
  // never see the entry points at all; every backend query and page behind
  // them is gated the same way, so hiding the tiles is presentation, not the
  // security boundary itself.
  const isMaster = isOwnerTag(user?.tag) || isOwnerEmail(user?.email);
  const tiles = TILES.filter(
    (tile) =>
      !isModuleHidden(tile.moduleKey) &&
      (isMaster ||
        (tile.tag !== "trash" && tile.tag !== "stats" && tile.tag !== "master")),
  );

  return (
    <div className="mx-auto w-full max-w-5xl px-0 pb-12 pt-2">
      <header className="mb-6 text-center">
        <h2 className="text-2xl font-black tracking-tight sm:text-3xl">
          The <span className="neon-cyan text-primary">Grid</span>
        </h2>
        <p className="mt-2 font-mono text-[11px] text-muted-foreground">
          Every module. One console. Pick any tile to open it.
        </p>
      </header>

      {/* Master Controls — the single, prominent owner entry point. It sits
          above the module grid (never buried among the tiles) and is rendered
          for the Dungeon Master account only; the route and every command behind
          it re-check the owner tag server-side. */}
      {isMaster && (
        <Link
          to="/dashboard/master"
          className="group mb-4 flex items-center gap-3 rounded-2xl border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 p-3 transition-colors hover:bg-[var(--neon-2)]/15 sm:p-4"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/15 text-[var(--neon-2)] sm:size-11">
            <Crown className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-black tracking-tight sm:text-base">
              Master Controls
            </span>
            <span className="block truncate text-[11px] leading-snug text-muted-foreground">
              Pro PINs · referral links · tags &amp; bans · Co-Owners · theme
              renamer
            </span>
          </span>
          <span className="hidden shrink-0 rounded-full border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-[var(--neon-2)] sm:inline">
            Master only
          </span>
          <ChevronRight className="size-4 shrink-0 text-[var(--neon-2)]" />
        </Link>
      )}

      {/* Capped at four columns: five tiles in one straight line read as a
          single cramped strip on desktop. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tiles.map((tile) => {
          const Icon = tile.icon;
          // "The Feed" tile on the live Grid page: a real event handler that
          // triggers state (the composer opens) rather than a link to the page
          // already on screen.
          const asButton = tile.tag === "drop" && !!onFeedClick;
          const classes = cn(
            "group relative flex w-full flex-col items-center gap-2 rounded-2xl border p-4 text-center transition-all hover:border-primary/60",
            "cursor-pointer",
            ACCENTS[tile.accent],
          );
          const inner = (
            <>
              <span
                className={cn(
                  "flex size-10 items-center justify-center rounded-xl border",
                  ICON_ACCENTS[tile.accent],
                )}
              >
                <Icon className="size-4" />
              </span>
              <span className="text-[13px] font-semibold leading-tight text-foreground">
                {tile.label}
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {tile.tag}
              </span>
              {"subtitle" in tile && tile.subtitle && (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-px font-mono text-[9px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  {tile.subtitle}
                </span>
              )}
            </>
          );

          if (asButton) {
            return (
              <button
                key={tile.to}
                type="button"
                onClick={onFeedClick}
                aria-label="Open the upload and sharing hub"
                className={classes}
              >
                {inner}
              </button>
            );
          }

          return (
            <Link key={tile.to} to={tile.to} className={classes}>
              {inner}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
