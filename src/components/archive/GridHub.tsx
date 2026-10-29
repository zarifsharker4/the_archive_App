import { Link } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { isOwnerTag } from "@/lib/owner";
import { cn } from "@/lib/utils";
import {
  BarChart3,
  Briefcase,
  Cog,
  Disc,
  Droplets,
  FileOutput,
  Fingerprint,
  Flame,
  Ghost,
  HardDrive,
  KeyRound,
  Lock,
  MessagesSquare,
  MessageSquare,
  Palette,
  Pentagon,
  Radar,
  Radio,
  Settings,
  Users,
} from "lucide-react";

/**
 * The Grid — twenty-two modules, one console.
 *
 * Every tile points at a route that actually exists: page routes render full
 * pages, and the tool modules resolve through the single
 * `/dashboard/modules/:module` console. Nothing here can fall through to the
 * 404 sector page.
 */
const TILES = [
  { label: "The Feed", tag: "drop", to: "/dashboard", accent: "cyan", icon: Droplets },
  { label: "DMs", tag: "dms", to: "/dashboard/messages", accent: "cyan", icon: MessagesSquare },
  { label: "Henderson AI", tag: "henderson", to: "/dashboard/ai", accent: "cyan", icon: Pentagon },
  { label: "Cerebro Studio", tag: "studio", to: "/dashboard/tools/cerebro", accent: "neutral", icon: Cog },
  { label: "VFX Studio", tag: "vfx", to: "/dashboard/modules/vfx", accent: "pink", icon: Disc },
  { label: "Vault Drop", tag: "vault", to: "/dashboard/reserve", accent: "emerald", icon: Briefcase },
  { label: "Audio Command", tag: "audio", to: "/dashboard/modules/audio", accent: "pink", icon: Radio },
  { label: "System Logs", tag: "logs", to: "/dashboard/modules/logs", accent: "amber", icon: HardDrive },
  { label: "Security PIN Hub", tag: "pin", to: "/dashboard/modules/pin", accent: "emerald", icon: Lock },
  { label: "User Directory", tag: "users", to: "/dashboard/users", accent: "neutral", icon: Users },
  { label: "Analytics & Performance", tag: "stats", to: "/dashboard/modules/analytics", accent: "amber", icon: BarChart3 },
  { label: "API Integrations", tag: "api", to: "/dashboard/modules/api", accent: "cyan", icon: KeyRound },
  { label: "Trash & Quarantine", tag: "trash", to: "/dashboard/master", accent: "pink", icon: Flame },
  { label: "Nina Project", tag: "nina", to: "/dashboard/nina", accent: "cyan", icon: Ghost },
  { label: "Forums", tag: "forums", to: "/dashboard/forums", accent: "cyan", icon: MessageSquare },
  { label: "Community", tag: "community", to: "/dashboard/community", accent: "cyan", icon: Users },
  { label: "Settings & Master Controls", tag: "settings", to: "/dashboard/settings", accent: "emerald", icon: Settings },
  { label: "Theme & Background Music", tag: "themes", to: "/dashboard/themes", accent: "pink", icon: Palette },
  { label: "PDF Studio", tag: "pdf", to: "/dashboard/tools/pdf", accent: "amber", icon: FileOutput },
  { label: "Radar Drop", tag: "radar", to: "/dashboard/tools/radar", accent: "emerald", icon: Radar },
  { label: "Stego Shield", tag: "shield", to: "/dashboard/tools/shield", accent: "amber", icon: Fingerprint },
] as const;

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
  // Trash & Quarantine is an administrative bin (quarantined accounts' drops
  // are recovered from it), so the tile is rendered for the Master Owner only.
  // Regular members and Co-Owners never see the entry point at all; the backend
  // query behind it is gated the same way.
  const isMaster = isOwnerTag(user?.tag);
  const tiles = TILES.filter((tile) => tile.tag !== "trash" || isMaster);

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

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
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
            </>
          );

          if (asButton) {
            return (
              <button
                key={tile.tag}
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
            <Link key={tile.tag} to={tile.to} className={classes}>
              {inner}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
