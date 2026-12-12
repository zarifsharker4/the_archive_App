import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Link } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { isOwnerEmail, isOwnerTag } from "@/lib/owner";
import { isModuleHidden } from "@/lib/module-visibility";
import { cn } from "@/lib/utils";
import {
  BookOpen,
  ChevronRight,
  Dices,
  Coins,
  Crown,
  Droplets,
  Fingerprint,
  Flame,
  HardDrive,
  Lock,
  RadioTower,
  ScrollText,
  ShieldAlert,
  MessageSquare,
  NotebookPen,
  Radar,
  Sparkles,
  Terminal,
  Users,
  Wand2,
} from "lucide-react";

/**
 * The Grid — every module, one console.
 *
 * This hub is for product modules only. Settings, Vault, NINA, the PIN hub and
 * the API key manager are deliberately absent: each one already has its own
 * permanent entry point (the shell header, the navigation rail, the landing
 * page), and repeating them here made The Grid a duplicate map instead of a
 * launcher.
 *
 * AI is one tile. Henderson AI, Archive AI, Harrington AI and Cerebro used to
 * be separate squares; they now resolve through the single "AI Hub" tile, and
 * every underlying route (/dashboard/ai, /dashboard/tools/harrington,
 * /dashboard/tools/cerebro, /dashboard/messages) stays mounted and is linked
 * from the AI Hub itself.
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
  /** Rendered as small supporting text under the label. */
  subtitle?: string;
  /** Checked against the hidden-module registry (src/lib/module-visibility). */
  moduleKey?: string;
  /** Dungeon Master only: hidden from every other account's Grid. */
  exclusive?: boolean;
}

const TILES: Tile[] = [
  // The dedicated Feed view: posts (text and every file type) live there, not
  // under the launcher, so raw files never pile up below The Grid again.
  { label: "Feed", tag: "feed", to: "/dashboard/feed", accent: "cyan", icon: Droplets, subtitle: "Posts · notes · any file type" },
  // ── Hawkins cluster ────────────────────────────────────────────────────
  // The library is first because it is the one shared surface: books are
  // published for everyone and read through the 5-coin daily pass.
  { label: "Hawkins Archive", tag: "hawkins", to: "/dashboard/hawkins", accent: "amber", icon: BookOpen, subtitle: "Books · publish & read · 5-coin daily pass" },
  { label: "Rift Vault", tag: "rift", to: "/dashboard/tools/rift", accent: "pink", icon: Lock, subtitle: "Encrypted dead drops · PIN & time lock" },
  // Cerebro Transmitter replaced Hawkins Signal / Mind Flayer Signal: one
  // named frequency, open to every signed-in account, radio text and Morse.
  { label: "Cerebro Transmitter", tag: "signal", to: "/dashboard/signal", accent: "emerald", icon: RadioTower, subtitle: "Freq 87.6 · global · text & Morse" },
  { label: "Breach Alerts", tag: "breach", to: "/dashboard/tools/breach", accent: "pink", icon: ShieldAlert, subtitle: "Demogorgon · security log" },
  // Hawkins Club is invite-only: the tile is rendered ONLY for the Master
  // Owner and members (see the `clubVisible` filter below). Everyone else has
  // no tile, no route listing and no member data.
  { label: "Hawkins Club", tag: "club", to: "/dashboard/club", accent: "pink", icon: Flame, subtitle: "Invite only · Hellfire in Cerebro" },
  // Master Owner only: filtered out of every other account's Grid below.
  { label: "Chronicles", tag: "chronicles", to: "/dashboard/chronicles", accent: "neutral", icon: ScrollText, subtitle: "Version history · patch notes · hints", exclusive: true },
  // The document reader is deliberately NOT a tile: it is the built-in engine
  // behind every file's "Archive Documents" action (`FileOpenMenu`), opened on
  // demand from the Feed, messages and Hawkins Archive. The route stays live.
  // One AI entry for every assistant. The AI Hub page links Harrington AI,
  // Cerebro Studio and Cerebro messages so no route is orphaned.
  { label: "AI Hub", tag: "ai", to: "/dashboard/ai", accent: "pink", icon: Sparkles, subtitle: "Henderson · Archive · Harrington · Cerebro" },
  // Zcode terminal — Pro/Ultra coding bay. Free accounts see the tile locked
  // and the page itself refuses to mount an editor for them (server-gated by
  // `monetization.planStatus`).
  { label: "Zcode terminal", tag: "zcode", to: "/dashboard/tools/zcode", accent: "emerald", icon: Terminal, subtitle: "Pro & Ultra · Harrington editor" },
  { label: "Forums", tag: "forums", to: "/dashboard/forums", accent: "cyan", icon: MessageSquare },
  // D&D — a faithful tabletop board game, free for everyone (no coins, no
  // unlock, no AI). Its public `/dnd` route serves the account-free invite.
  { label: "D&D Table", tag: "dnd", to: "/dashboard/dnd", accent: "amber", icon: Dices, subtitle: "Tabletop board game · free · no AI" },
  { label: "Archive Studio", tag: "studio", to: "/dashboard/tools/studio", accent: "amber", icon: Wand2 },
  { label: "System Logs", tag: "logs", to: "/dashboard/modules/logs", accent: "amber", icon: HardDrive },
  { label: "Stego Shield", tag: "shield", to: "/dashboard/tools/shield", accent: "amber", icon: Fingerprint },
  // Hidden by the module-visibility registry today. Kept in the list so
  // restoring a module is a one-line change there, not a rewrite here.
  { label: "Cerebro Studio", tag: "studio", to: "/dashboard/tools/cerebro", accent: "pink", icon: Sparkles, subtitle: "All Pro · Free", moduleKey: "cerebro" },
  // Notebook replaced the hidden Pro-only Voice Notebook: it is free for every
  // account, lives on the Grid, and carries its own voice dictation. The old
  // Voice Notebook source, route and data stay intact (see
  // `HIDDEN_MODULES`), so nothing that was saved there is lost.
  { label: "Notebook", tag: "notebook", to: "/dashboard/tools/notebook", accent: "amber", icon: NotebookPen, subtitle: "Notes · voice · AI cleanup · Free" },
  { label: "User Directory", tag: "users", to: "/dashboard/users", accent: "neutral", icon: Users, moduleKey: "users" },
  { label: "Community", tag: "community", to: "/dashboard/community", accent: "cyan", icon: Users, moduleKey: "community" },
  { label: "Radar Drop", tag: "radar", to: "/dashboard/tools/radar", accent: "emerald", icon: Radar, moduleKey: "radar" },
  // Archive Coins is an ordinary member surface with its own dedicated button.
  // Master-Owner-only controls (the Discord bridge, analytics and
  // trash/quarantine) no longer appear here at all — they live inside Master
  // Controls, which is where the owner's admin tools belong.
  { label: "Archive Coins", tag: "coins", to: "/dashboard/coins", accent: "amber", icon: Coins, subtitle: "Balance · Ad Tokens · streak· ledger" },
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

export function GridHub() {
  const { user } = useAuth();
  // Master Controls itself is an owner-only entry point. The admin surfaces it
  // now hosts (Discord bridge, analytics, trash/quarantine) are linked from
  // inside that page, and every query behind them re-checks the owner tag.
  const isMaster = isOwnerTag(user?.tag) || isOwnerEmail(user?.email);
  // Server-resolved plan: Free accounts never open Zcode terminal, while Pro,
  // Ultra, Dungeon Master and Co-Owner do. The tile still renders for everyone
  // so the product surface is discoverable.
  const planStatus = useQuery(api.monetization.planStatus);
  const club = useQuery(api.club.myStatus);
  const clubVisible = club?.master === true || club?.member === true;
  const tiles = TILES.filter(
    (tile) =>
      !isModuleHidden(tile.moduleKey) &&
      (!tile.exclusive || isMaster) &&
      (tile.tag !== "club" || clubVisible),
  );

  return (
    /* `@container`: the dashboard's rail + chat column leave a narrow content
       pane even on a wide viewport, so the tile grid must respond to the PANE,
       not the window. */
    <div className="@container mx-auto w-full max-w-5xl px-0 pb-4 pt-2">
      <header className="mb-6 text-center">
        <h2 className="text-2xl font-black tracking-tight sm:text-3xl">
          The <span className="neon-cyan text-primary">Grid</span>
        </h2>
        <p className="mt-2 font-mono text-[11px] text-muted-foreground">
          Every module. One console. Pick any tile to open it.
        </p>
      </header>

      {/* The Feed also lives at the top of The Grid, not only in the bottom tab.
          Any file type and plain text can be dropped there. */}
      <Link
        to="/dashboard/feed"
        className="archive-tap group mb-3 flex items-center gap-3 rounded-2xl border border-primary/40 bg-primary/5 p-3 hover:bg-primary/10 sm:p-3.5"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <Droplets className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-black tracking-tight">The Feed</span>
          <span className="block truncate text-[11px] text-muted-foreground">
            Drop text or any file type · posts, notes and uploads
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-primary" />
      </Link>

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
              Discord bridge · analytics · trash &amp; quarantine · Pro PINs ·
              Co-Owners · per-UI music
            </span>
          </span>
          <span className="hidden shrink-0 rounded-full border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-[var(--neon-2)] sm:inline">
            Master only
          </span>
          <ChevronRight className="size-4 shrink-0 text-[var(--neon-2)]" />
        </Link>
      )}

      {/* Icon first, label after: a compact left-aligned row reads faster than
          a tall square and fits the whole catalogue in fewer rows. */}
      <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-2 @4xl:grid-cols-3">
        {tiles.map((tile) => {
          const Icon = tile.icon;
          const locked = tile.tag === "zcode" && planStatus ? !planStatus.zcodeUnlocked : false;
          return (
            <Link
              key={`${tile.tag}-${tile.to}`}
              to={tile.to}
              className={cn(
                "archive-tap group flex items-center gap-3 rounded-2xl border p-3 hover:border-primary/60",
                ACCENTS[tile.accent],
              )}
            >
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-xl border",
                  ICON_ACCENTS[tile.accent],
                )}
              >
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold leading-tight text-foreground">
                  {tile.label}
                </span>
                <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground">
                  {locked ? "Pro & Ultra · locked on Free" : (tile.subtitle ?? tile.tag)}
                </span>
              </span>
              {locked ? (
                <Lock className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-primary" />
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
