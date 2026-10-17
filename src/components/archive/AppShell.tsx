import { ComposerProvider, useComposer } from "@/components/archive/composer-context";
import { OnboardingTag } from "@/components/archive/OnboardingTag";
import { RoleBadge } from "@/components/archive/bits";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useOfflineQueueRuntime } from "@/hooks/use-offline-queue";
import { isOwnerTag } from "@/lib/owner";
import { cn } from "@/lib/utils";
import { useQuery } from "convex/react";
import {
  Bot,
  CloudOff,
  FileOutput,
  Fingerprint,
  Ghost,
  Grid3X3,
  MessageSquare,
  Palette,
  Plus,
  Radar,
  RefreshCw,
  Settings,
  ShieldCheck,
  Shield,
  Sparkles,
  User,
  Users,
} from "lucide-react";

import { useEffect, useSyncExternalStore } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { ChatPanel } from "./ChatPanel";
import { LoginPinGate } from "./LoginPinGate";
import { PanicLockButton } from "./PanicLock";
import { AmbientMuteButton } from "./AudioControls";
import {
  GhostDashboard,
  ghostModeOn,
  subscribeGhostMode,
} from "./NotesEngine";
import { getAmbientEngine } from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";

// The primary layout section is "The Grid" (formerly "The Feed").
const NAV = [
  { to: "/dashboard", label: "The Grid", icon: Grid3X3, end: true },
  { to: "/dashboard/messages", label: "DMs", icon: MessageSquare, end: true },
  { to: "/dashboard/ai", label: "AI Studio", icon: Bot, end: true },
  { to: "/dashboard/nina", label: "Nina Project", icon: Ghost, end: true },
  { to: "/dashboard/forums", label: "Forums", icon: Shield, end: true },
  { to: "/dashboard/community", label: "Community", icon: Users, end: true },
  { to: "/dashboard/reserve", label: "Reserve", icon: ShieldCheck, end: true },
  { to: "/dashboard/tools/cerebro", label: "Cerebro", icon: Sparkles, end: true },
  { to: "/dashboard/tools/pdf", label: "Studio", icon: FileOutput, end: true },
  { to: "/dashboard/tools/radar", label: "Radar", icon: Radar, end: true },
  { to: "/dashboard/tools/shield", label: "Shield", icon: Fingerprint, end: true },
  { to: "/dashboard/themes", label: "Themes", icon: Palette, end: true },
  { to: "/dashboard/settings", label: "Settings", icon: Settings, end: true },
] as const;

/**
 * The persistent mobile bottom bar — four primary destinations, in thumb
 * order: DMs · Create · The Grid · Settings.
 *
 * It replaced a ten-chip strip whose labels could not fit a phone's width, so
 * every label was clipped and the row bled past its container. Four targets at
 * a readable size is what a reachable bottom bar actually holds; the remaining
 * destinations (AI Studio, Themes, Forums, Community, Reserve, Cerebro, Studio,
 * Radar, Shield, Nina) stay reachable from the desktop rail and the module
 * console, and "Create" is not a route at all — it opens the composer, exactly
 * like the desktop rail's "New Drop".
 *
 * One class string for every tap target guarantees the same overflow
 * constraints on all four: `min-w-0` so a flex/grid child may shrink, and a
 * `truncate` label so nothing can push the bar wider than the device.
 */
/* `min-h-12` (48px) keeps every tab a comfortable touch target even at the
 * smallest type preset, where the 10px label would otherwise shrink the row
 * below the 44px minimum. */
const MOBILE_TAB_CLASS =
  "relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-center text-[10px] leading-tight transition-colors";

/** Section 9.2: the decoy dashboard replaces the real app in Ghost Mode. */
function useGhostMode(): boolean {
  return useSyncExternalStore(subscribeGhostMode, ghostModeOn, () => false);
}

function Shell() {
  const { user } = useAuth();
  const { openComposer } = useComposer();
  const location = useLocation();
  const ghostMode = useGhostMode();

  // Module 4: replay the persisted offline mutation queue on reconnect, with
  // exponential backoff, and surface the pending count in the header.
  const { pending, online } = useOfflineQueueRuntime();

  const conversations = useQuery(api.messages.listConversations);
  const unread = (conversations ?? []).reduce((s, c) => s + c.unread, 0);

  // PWA shortcut: /dashboard?compose=1 opens the drop composer immediately.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("compose") === "1") {
      openComposer();
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [openComposer]);

  const profileTo = user?.tag ? `/dashboard/u/${encodeURIComponent(user.tag)}` : "/dashboard";
  const chatMatch = location.pathname.match(/^\/dashboard\/messages\/(.+)$/);
  const chatTag = chatMatch ? decodeURIComponent(chatMatch[1]) : null;
  const isChatDeepLink = chatMatch !== null;

  // Audio: start the ambient engine on the first real gesture (browsers block
  // audio before one) and wire the global interactive-FX listener. Both are
  // no-ops when muted/disabled, and both clean up on unmount.
  useEffect(() => {
    const engine = getAmbientEngine();
    engine.bindAutoUnlock();
    const unbindFx = getFxEngine().bindGlobal();
    return () => {
      unbindFx();
      getFxEngine().destroy();
      engine.destroy();
    };
  }, []);

  // Ghost Mode renders a convincing dummy dashboard instead of the real app.
  if (ghostMode) {
    return (
      <div className="min-h-dvh bg-background text-foreground">
        <GhostDashboard />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {/* ── Desktop: 3-column dashboard ─────────────────────────────────── */}
      <div className="mx-auto grid h-dvh max-w-[1500px] max-lg:hidden lg:grid-cols-[230px_minmax(0,1fr)_360px]">
        {/* Left rail */}
        <aside className="flex h-full flex-col border-r border-border/70 bg-sidebar/60 px-4 py-5">
          <Link to="/dashboard" className="mb-8 flex items-center gap-2.5 px-1">
            <img
              src="/the-archive-badge.svg"
              alt=""
              aria-hidden
              className="size-9 rounded-xl"
            />
            <span className="text-lg font-black tracking-tight">
              The Archive
            </span>
          </Link>

          <Button
            onClick={() => openComposer()}
            className="mb-6 w-full font-semibold"
          >
            <Plus className="size-4" /> New Drop
          </Button>

          <nav className="flex flex-1 flex-col gap-1" aria-label="Primary">
            {NAV.map(({ to, label, icon: Icon }) => {
              const active =
                to === "/dashboard" ? location.pathname === to : location.pathname.startsWith(to);
              return (
                <Link
                  key={to}
                  to={to}
                  className={cn(
                    "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                    active
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="size-4" />
                  {label}
                  {label === "DMs" && unread > 0 && (
                    <span className="ml-auto rounded-full bg-[var(--neon-2)] px-1.5 py-px font-mono text-[10px] font-bold text-background">
                      {unread > 9 ? "9+" : unread}
                    </span>
                  )}
                </Link>
              );
            })}
            <Link
              to={profileTo}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                location.pathname.startsWith("/dashboard/u/")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            ><User className="size-4" />
            Profile
          </Link>
          </nav>

          {user?.tag && (
            <div className="mt-4 rounded-xl border border-border bg-card/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate font-mono text-xs text-primary neon-cyan">{user.tag}</p>
                <RoleBadge user={user} />
              </div>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {user.email ?? "local session"}
              </p>
              <div className="mt-2 border-t border-border pt-2">
                <PanicLockButton className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:bg-muted hover:text-destructive" />
              </div>
            </div>
          )}
        </aside>

        {/* Center — routed content */}
        <main className="h-full overflow-y-auto">
          <Outlet />
        </main>

        {/* Right — chat drawer (side-by-side) */}
        <aside className="h-full border-l border-border/70 bg-sidebar/40">
          <ChatPanel key={isChatDeepLink ? chatTag : "rail"} variant="rail" initialTag={isChatDeepLink ? chatTag : null} />
        </aside>
      </div>

      {/* ── Mobile: touch-first with bottom nav + FAB ───────────────────── */}
      <div className="flex min-h-dvh flex-col lg:hidden">
        {/* Phones only: the wordmark is dropped below `sm` so the badge, the
            offline/mute/lock controls and the Nina shortcut always fit inside
            the header instead of overflowing it. */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-border/70 bg-background/85 px-3 py-3 backdrop-blur-xl sm:px-4">
          <Link
            to="/dashboard"
            aria-label="The Archive — home"
            className="flex min-w-0 items-center gap-2"
          >
            <img
              src="/the-archive-badge.svg"
              alt=""
              aria-hidden
              className="size-8 shrink-0 rounded-lg"
            />
            <span className="hidden truncate text-base font-black tracking-tight sm:inline">
              The Archive
            </span>
          </Link>
          <div className="flex shrink-0 items-center gap-0.5">
            <OfflineBadge pending={pending} online={online} />
            <AmbientMuteButton />
            <PanicLockButton />
            <Button
              variant="ghost"
              size="icon"
              asChild
              className="relative"
              aria-label="Nina Project"
            >
              <Link to="/dashboard/nina">
                <Ghost className="size-4" />
              </Link>
            </Button>
          </div>
        </header>

        {/* Mobile primary content area. The bottom padding clears the fixed
            bar below plus any home-indicator inset, so the last row of any
            page is never hidden behind the nav. */}
        <main className="flex-1 px-4 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))]">
          <Outlet />
        </main>

        {/* Mobile bottom nav — part of the shell on every dashboard screen, in
            every state (signed in, guest, deep link). */}
        <nav
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 items-stretch border-t border-border/70 bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
          aria-label="Mobile primary"
        >
          <Link
            to="/dashboard/messages"
            aria-label="DMs"
            aria-current={
              location.pathname.startsWith("/dashboard/messages")
                ? "page"
                : undefined
            }
            className={cn(
              MOBILE_TAB_CLASS,
              location.pathname.startsWith("/dashboard/messages")
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <MessageSquare className="size-5 shrink-0" aria-hidden />
            <span className="w-full truncate">DMs</span>
            {unread > 0 && (
              <span className="absolute top-0.5 right-1.5 rounded-full bg-[var(--neon-2)] px-1.5 py-px font-mono text-[9px] font-bold text-background">
                {unread > 9 ? "9+" : unread}
              </span>
            )}
          </Link>

          <button
            type="button"
            onClick={() => openComposer()}
            aria-label="Create a new drop"
            className={cn(
              MOBILE_TAB_CLASS,
              "text-muted-foreground hover:text-primary",
            )}
          >
            <Plus className="size-5 shrink-0" aria-hidden />
            <span className="w-full truncate">Create</span>
          </button>

          <Link
            to="/dashboard"
            aria-label="The Grid"
            aria-current={location.pathname === "/dashboard" ? "page" : undefined}
            className={cn(
              MOBILE_TAB_CLASS,
              location.pathname === "/dashboard"
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Grid3X3 className="size-5 shrink-0" aria-hidden />
            <span className="w-full truncate">The Grid</span>
          </Link>

          <Link
            to="/dashboard/settings"
            aria-label="Settings"
            aria-current={
              location.pathname.startsWith("/dashboard/settings")
                ? "page"
                : undefined
            }
            className={cn(
              MOBILE_TAB_CLASS,
              location.pathname.startsWith("/dashboard/settings")
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Settings className="size-5 shrink-0" aria-hidden />
            <span className="w-full truncate">Settings</span>
          </Link>
        </nav>
      </div>
    </div>
  );
}

/**
 * Offline / pending-sync indicator.
 *
 * Shows the live count of mutations waiting in the LocalStorage queue (Module
 * 4) and whether the device is currently offline, so a user knows their action
 * was captured even though the network dropped.
 */
function OfflineBadge({ pending, online }: { pending: number; online: boolean }) {
  if (online && pending === 0) return null;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] whitespace-nowrap",
        online
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]",
      )}
      title={
        online
          ? `${pending} change${pending === 1 ? "" : "s"} syncing`
          : "Offline — changes are queued and will sync automatically"
      }
    >
      {online ? <RefreshCw className="size-3" /> : <CloudOff className="size-3" />}
      {online ? `${pending} queued` : "offline"}
    </span>
  );
}

/**
 * The authenticated shell, behind the entrance lock.
 *
 * The onboarding gate is not an overlay on top of the dashboard any more: it
 * REPLACES it. Until the server has committed an @tag for this session the
 * shell — its layout, its nav, its sidebars and every query those components
 * subscribe to — is never mounted, so no part of the dashboard can render or
 * leak early. `OnboardingTag` returns `null` while the profile is still
 * loading, and `RequireAuth` owns the loading state above this component.
 */
export function AppShell() {
  const { user } = useAuth();

  // The Master Owner is never sent to the "claim a @tag" gate. `ensureMasterOwner`
  // commits the owner handle server-side, but there is a brief window right
  // after sign-in where the promoted tag has not reached this component yet —
  // the owner must fall through to the dashboard, not be blocked by a tag
  // prompt they can never satisfy.
  const isMasterSession =
    !!user && (user.role === "master_owner" || isOwnerTag(user.tag));
  if (!user?.tag && !isMasterSession) return <OnboardingTag />;

  return (
    <ComposerProvider>
      <LoginPinGate />
      <Shell />
    </ComposerProvider>
  );
}
