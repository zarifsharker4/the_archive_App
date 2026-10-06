import { useComposer } from "@/components/archive/composer-context";
import { cn } from "@/lib/utils";
import {
  Bot,
  FileOutput,
  Fingerprint,
  Ghost,
  MessageSquare,
  Palette,
  Radar,
  Settings,
  Shield,
  ShieldCheck,
  Sparkles,
  Upload,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router";

/**
 * The Grid — every top-level action option as a clean, responsive grid button.
 *
 * The first cell is the prominent square "The Feed" button: it opens the
 * primary file upload / sharing hub (the drop composer), so uploading lives
 * inside The Grid instead of only in the top bar.
 */
interface GridTile {
  to: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  accent?: "cyan" | "pink";
}

const TILES: GridTile[] = [
  {
    to: "/dashboard/ai",
    label: "AI Modules",
    hint: "Henderson · 008 · Archive",
    icon: Bot,
    accent: "cyan",
  },
  {
    to: "/dashboard/tools/cerebro",
    label: "Cerebro Studio",
    hint: "VFX, chroma key, edits",
    icon: Sparkles,
    accent: "pink",
  },
  {
    to: "/dashboard/tools/pdf",
    label: "Studio",
    hint: "Slides → PDF",
    icon: FileOutput,
  },
  {
    to: "/dashboard/tools/radar",
    label: "Radar",
    hint: "Nearby drops",
    icon: Radar,
  },
  {
    to: "/dashboard/tools/shield",
    label: "Shield",
    hint: "Stego protection",
    icon: Fingerprint,
  },
  {
    to: "/dashboard/messages",
    label: "DMs",
    hint: "Direct messages",
    icon: MessageSquare,
    accent: "pink",
  },
  {
    to: "/dashboard/ghost",
    label: "Ghost",
    hint: "Anonymous inbox",
    icon: Ghost,
  },
  {
    to: "/dashboard/forums",
    label: "Forums",
    hint: "Threads & replies",
    icon: Shield,
  },
  {
    to: "/dashboard/community",
    label: "Community",
    hint: "The directory",
    icon: Users,
  },
  {
    to: "/dashboard/reserve",
    label: "Reserve",
    hint: "PIN-locked space",
    icon: ShieldCheck,
  },
  {
    to: "/dashboard/themes",
    label: "Themes",
    hint: "Skins & palettes",
    icon: Palette,
  },
  {
    to: "/dashboard/settings",
    label: "Settings",
    hint: "Account & vault",
    icon: Settings,
  },
];

const PROFILE_TILE: GridTile = {
  to: "/dashboard/settings",
  label: "Profile",
  hint: "Your @tag",
  icon: User,
};

export function GridHub({ profileTo }: { profileTo?: string }) {
  const { openComposer } = useComposer();
  const tiles: GridTile[] = profileTo
    ? [...TILES, { ...PROFILE_TILE, to: profileTo }]
    : [...TILES, PROFILE_TILE];

  return (
    <section aria-label="The Grid actions" className="mb-6">
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
          Modules
        </h2>
        <span className="font-mono text-[10px] text-muted-foreground/70">
          {tiles.length + 1} tiles
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
        {/* The Feed — square, prominent, opens the upload / sharing hub. */}
        <button
          type="button"
          onClick={() => openComposer()}
          aria-label="The Feed — open the upload hub"
          className="group relative flex aspect-square flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-primary/60 bg-primary/10 p-3 text-center transition-all hover:-translate-y-0.5 hover:border-primary hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
        >
          <span className="glow-cyan flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-transform group-hover:scale-105">
            <Upload className="size-6" strokeWidth={2.4} />
          </span>
          <span className="text-sm font-black tracking-tight">The Feed</span>
          <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-primary/80">
            Drop a file
          </span>
        </button>

        {tiles.map(({ to, label, hint, icon: Icon, accent }) => (
          <Link
            key={`${to}-${label}`}
            to={to}
            className={cn(
              "group flex aspect-square flex-col items-center justify-center gap-2 rounded-2xl border p-3 text-center transition-all hover:-translate-y-0.5",
              accent === "pink"
                ? "border-[var(--neon-2)]/30 bg-card/50 hover:border-[var(--neon-2)]/70 hover:bg-[var(--neon-2)]/10"
                : "border-border bg-card/50 hover:border-primary/50 hover:bg-primary/5",
            )}
          >
            <span
              className={cn(
                "flex size-10 items-center justify-center rounded-xl border transition-colors",
                accent === "pink"
                  ? "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]"
                  : accent === "cyan"
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-muted/40 text-muted-foreground group-hover:text-foreground",
              )}
            >
              <Icon className="size-5" />
            </span>
            <span className="text-[13px] font-semibold leading-4">{label}</span>
            <span className="line-clamp-2 text-[10px] leading-tight text-muted-foreground">
              {hint}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
