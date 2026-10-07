import { useComposer } from "@/components/archive/composer-context";
import { cn } from "@/lib/utils";
import {
  Activity,
  Archive,
  Bot,
  Clapperboard,
  Crown,
  ImageIcon,
  KeyRound,
  LockKeyhole,
  Plug,
  ScrollText,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router";

/**
 * The Grid — the master's full control surface.
 *
 * Fifteen round tiles, in the order the Master Control spec names them. The
 * Feed is the primary tile: it opens the file upload / sharing hub (which is
 * also where a drop is tagged, PIN-locked or sent to a DM).
 *
 * Server-side privileges are unchanged by this list: every owner-only surface
 * (trash, quarantine, logs, wipe, referrals, vault keys, feed governance)
 * still re-checks `isOwner` on Convex, so a tile can never leak master powers.
 */
interface GridTile {
  key: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  to?: string;
  accent?: "cyan" | "pink";
}

/** The Feed is rendered separately: a button, not a route. */
const TILES: GridTile[] = [
  {
    key: "henderson",
    label: "Henderson AI",
    hint: "General reasoning",
    icon: Bot,
    to: "/dashboard/ai",
    accent: "cyan",
  },
  {
    key: "008",
    label: "008 AI",
    hint: "Image generation",
    icon: ImageIcon,
    to: "/dashboard/ai",
    accent: "pink",
  },
  {
    key: "archive-ai",
    label: "Archive AI",
    hint: "Platform support",
    icon: Archive,
    to: "/dashboard/ai",
    accent: "cyan",
  },
  {
    key: "cerebro",
    label: "Cerebro Studio",
    hint: "Edits & cuts",
    icon: Sparkles,
    to: "/dashboard/tools/cerebro",
  },
  {
    key: "vfx",
    label: "VFX Studio",
    hint: "Upside-Down pack",
    icon: Clapperboard,
    to: "/dashboard/tools/cerebro",
    accent: "pink",
  },
  {
    key: "vault-drop",
    label: "Vault Drop",
    hint: "PIN-locked space",
    icon: LockKeyhole,
    to: "/dashboard/reserve",
  },
  {
    key: "audio",
    label: "Audio Command",
    hint: "Ambience & FX",
    icon: Volume2,
    to: "/dashboard/settings",
  },
  {
    key: "logs",
    label: "System Logs",
    hint: "Audit trail",
    icon: ScrollText,
    to: "/dashboard/master",
  },
  {
    key: "pin-hub",
    label: "Security PIN Hub",
    hint: "Master keys",
    icon: KeyRound,
    to: "/dashboard/settings",
    accent: "pink",
  },
  {
    key: "directory",
    label: "User Directory",
    hint: "Every account",
    icon: Users,
    to: "/dashboard/community",
  },
  {
    key: "analytics",
    label: "Analytics & Performance",
    hint: "Usage & counts",
    icon: Activity,
    to: "/dashboard/master",
    accent: "cyan",
  },
  {
    key: "api",
    label: "API Integrations",
    hint: "Keys & services",
    icon: Plug,
    to: "/dashboard/settings",
  },
  {
    key: "trash",
    label: "Trash & Quarantine",
    hint: "Restore or purge",
    icon: Trash2,
    to: "/dashboard/master",
    accent: "pink",
  },
  {
    key: "settings",
    label: "Settings & Master Controls",
    hint: "Roles, theme, env",
    icon: Crown,
    to: "/dashboard/settings",
  },
];

export function GridHub({ profileTo }: { profileTo?: string }) {
  const { openComposer } = useComposer();
  void profileTo;

  return (
    <section aria-label="The Grid actions" className="mb-6">
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
          Modules
        </h2>
        <span className="font-mono text-[10px] text-muted-foreground/70">15 tiles</span>
      </div>

      <div className="grid grid-cols-3 justify-items-center gap-3 sm:grid-cols-4 lg:grid-cols-5">
        {/* The Feed — opens the upload / sharing hub. */}
        <button
          type="button"
          onClick={() => openComposer()}
          aria-label="The Feed — open the upload hub"
          className="glow-cyan group flex aspect-square w-full max-w-[132px] flex-col items-center justify-center gap-1 rounded-full border border-primary/60 bg-primary/10 p-2 text-center transition-all hover:-translate-y-0.5 hover:border-primary hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
        >
          <span className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform group-hover:scale-105">
            <Upload className="size-5" strokeWidth={2.4} />
          </span>
          <span className="text-[11px] font-black leading-tight tracking-tight">
            The Feed
          </span>
          <span className="font-mono text-[9px] uppercase tracking-wider text-primary/80">
            drop a file
          </span>
        </button>

        {TILES.map(({ key, label, hint, icon: Icon, to, accent }) => (
          <Link
            key={key}
            to={to ?? "/dashboard"}
            title={hint}
            className={cn(
              "group flex aspect-square w-full max-w-[132px] flex-col items-center justify-center gap-1 rounded-full border p-2 text-center transition-all hover:-translate-y-0.5",
              accent === "pink"
                ? "border-[var(--neon-2)]/30 bg-card/50 hover:border-[var(--neon-2)]/70 hover:bg-[var(--neon-2)]/10"
                : accent === "cyan"
                  ? "border-primary/35 bg-card/50 hover:border-primary/70 hover:bg-primary/5"
                  : "border-border bg-card/50 hover:border-primary/50 hover:bg-primary/5",
            )}
          >
            <span
              className={cn(
                "flex size-9 items-center justify-center rounded-full border transition-colors",
                accent === "pink"
                  ? "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]"
                  : accent === "cyan"
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-muted/40 text-muted-foreground group-hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
            </span>
            <span className="text-[10px] font-semibold leading-tight">{label}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
