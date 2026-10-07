import { Link } from "react-router";
import { cn } from "@/lib/utils";
import {
  Droplets,
  Pentagon,
  Scan,
  Cog,
  Disc,
  Briefcase,
  BarChart3,
  HardDrive,
  Flame,
  Shield,
  Users,
} from "lucide-react";

const TILES = [
  { label: "The Feed", tag: "drop", to: "/dashboard/feed", accent: "cyan", icon: Droplets },
  { label: "Henderson AI", tag: "henderson", to: "/dashboard/cas", accent: "cyan", icon: Pentagon },
  { label: "008 AI", tag: "008", to: "/dashboard/cas?bot=008", accent: "pink", icon: Pentagon },
  { label: "Archive AI", tag: "archive", to: "/dashboard/cas?bot=archive", accent: "cyan", icon: Scan },
  { label: "Cerebro Studio", tag: "studio", to: "/dashboard/studio", accent: "neutral", icon: Cog },
  { label: "VFX Studio", tag: "vfx", to: "/dashboard/vfx", accent: "pink", icon: Disc },
  { label: "Vault Drop", tag: "vault", to: "/dashboard/upsidedown", accent: "emerald", icon: Briefcase },
  { label: "Audio Command", tag: "audio", to: "/dashboard", accent: "pink", icon: BarChart3 },
  { label: "System Logs", tag: "logs", to: "/dashboard", accent: "amber", icon: HardDrive },
  { label: "Security PIN Hub", tag: "pin", to: "/dashboard", accent: "emerald", icon: Shield },
  { label: "User Directory", tag: "users", to: "/dashboard/users", accent: "neutral", icon: Users },
  { label: "Analytics & Performance", tag: "stats", to: "/dashboard", accent: "amber", icon: BarChart3 },
  { label: "API Integrations", tag: "api", to: "/dashboard", accent: "cyan", icon: HardDrive },
  { label: "Trash & Quarantine", tag: "trash", to: "/dashboard", accent: "pink", icon: Flame },
  { label: "Settings & Master Controls", tag: "settings", to: "/dashboard/settings", accent: "emerald", icon: Cog },
] as const;

export function GridHub() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-20 pt-6">
      <header className="mb-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">The Grid</h1>
        <p className="mt-2 font-mono text-sm text-muted-foreground">
          Fifteen modules. One console. Pick any tile to unlock it.
        </p>
      </header>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {TILES.map((tile, i) => {
          const Icon = tile.icon;
          return (
            <Link
              key={tile.tag}
              to={tile.to}
              className={cn(
                "group relative flex flex-col items-center gap-2 rounded-2xl border p-4 transition-all hover:border-primary/60",
                tile.accent === "cyan" && "border-primary/20 hover:bg-primary/5",
                tile.accent === "pink" && "border-[var(--neon-2)]/20 hover:bg-[var(--neon-2)]/5",
                tile.accent === "emerald" && "border-emerald-500/20 hover:bg-emerald-500/5",
                tile.accent === "amber" && "border-amber-500/20 hover:bg-amber-500/5",
                tile.accent === "neutral" && "border-border hover:bg-muted/40",
              )}
              style={{ animationDelay: `${i * 40}ms` }}
            >
              <span
                className={cn(
                  "flex size-10 items-center justify-center rounded-xl border",
                  tile.accent === "cyan" && "border-primary/40 bg-primary/10 text-primary",
                  tile.accent === "pink" && "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]",
                  tile.accent === "emerald" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
                  tile.accent === "amber" && "border-amber-500/40 bg-amber-500/10 text-amber-400",
                  tile.accent === "neutral" && "border-border/60 bg-muted/40 text-muted-foreground",
                )}
              >
                <Icon className="size-4" />
              </span>
              <span className="text-sm font-semibold text-foreground">{tile.label}</span>
              <span className="font-mono text-[10px] text-muted-foreground">{tile.tag}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
