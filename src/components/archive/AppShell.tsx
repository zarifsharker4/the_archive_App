import { ComposerProvider, useComposer } from "@/components/archive/composer-context";
import { OnboardingTag } from "@/components/archive/OnboardingTag";
import { RoleBadge } from "@/components/archive/bits";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { useQuery } from "convex/react";import {
  Bot,
  FileOutput,
  Fingerprint,
  Ghost,
  Grid3X3,
  MessageSquare,
  Palette,
  Plus,
  Radar,
  Settings,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  Shield,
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
  { to: "/dashboard/ai", label: "AI Modules", icon: Bot, end: true },
  { to: "/dashboard/nina", label: "The Nina Project", icon: Ghost, end: true },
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

/** Secondary mobile destinations (header icons cover Ghost + Settings). */
const MOBILE_CHIPS = [
  { to: "/dashboard/ai", label: "AI Modules" },
  { to: "/dashboard/themes", label: "Themes" },
  { to: "/dashboard/forums", label: "Forums" },
  { to: "/dashboard/community", label: "Community" },
  { to: "/dashboard/reserve", label: "Reserve" },
  { to: "/dashboard/tools/cerebro", label: "Cerebro" },
  { to: "/dashboard/tools/pdf", label: "Studio" },
  { to: "/dashboard/tools/radar", label: "Radar" },
  { to: "/dashboard/tools/shield", label: "Shield" },
  { to: "/dashboard/nina", label: "The Nina Project" },
] as const;

/**
 * Section 9.2: the decoy dashboard replaces the real app in Ghost Mode.
 * Subscribed rather than read-once, so toggling the decoy swaps the shell in
 * place — the old implementation called `window.location.reload()`.
 */
function useGhostMode(): boolean {
  return useSyncExternalStore(subscribeGhostMode, ghostModeOn, () => false);
}

function Shell() {
  const { user } = useAuth();
  const { openComposer } = useComposer();
  const location = useLocation();
  // Unconditional hook: the decoy shell is chosen below, never mid-render.
  const ghostMode = useGhostMode();

  const conversations = useQuery(api.messages.listConversations);
  const unread = (conversations ?? []).reduce((s, c) => s + c.unread, 0);
  const ghostUnread = useQuery(api.ghost.unreadCount);

  // PWA shortcut: /dashboard?compose=1 opens the drop composer immediately.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("compose") === "1") {
      openComposer();
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [openComposer]);

  const profileTo = user?.tag ? `/dashboard/u/${encodeURIComponent(user.tag)}` : "/dashboard";
  const isMessages = location.pathname.startsWith("/dashboard/messages");
  const chatMatch = location.pathname.match(/^\/dashboard\/messages\/(.+)$/);
  const chatTag = chatMatch ? decodeURIComponent(chatMatch[1]) : null;
  const isChatDeepLink = chatMatch !== null;
  const mobilePrimary = NAV.find(
    (n) =>
      n.end && n.to === (location.pathname === "/dashboard" ? "/dashboard" : location.pathname),
  );

  // Audio: start the ambient engine on the first real gesture (browsers block
  // audio before one) and wire the global interactive-FX listener. Both are
  // no-ops when muted/disabled, and both clean up on unmount.
  useEffect(() => {
    const engine = getAmbientEngine();
    engine.bindAutoUnlock();
    const unbindFx = getFxEngine().bindGlobal();
    return () => unbindFx();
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
              The <span className="neon-cyan text-primary">Archive</span>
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
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border/70 bg-background/85 px-4 py-3 backdrop-blur-xl">
          <Link to="/dashboard" className="flex items-center gap-2">
            <img
              src="/the-archive-badge.svg"
              alt=""
              aria-hidden
              className="size-8 rounded-lg"
            />
            <span className="text-base font-black tracking-tight">
              The <span className="text-primary">Archive</span>
            </span>
          </Link>
          <div className="flex items-center gap-1">
            <AmbientMuteButton />
            <PanicLockButton />
            <Button
              variant="ghost"
              size="icon"
              asChild
              className="relative"
              aria-label="The Nina Project"
            >
              <Link to="/dashboard/nina">
                <Ghost className="size-5" />
                {ghostUnread ? (
                  <span className="absolute right-1 top-1 size-2 rounded-full bg-[var(--neon-2)]" />
                ) : null}
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              asChild
              aria-label="Settings"
            >
              <Link to="/dashboard/settings">
                <Settings className="size-5" />
              </Link>
            </Button>
          </div>
        </header>

        {/* Secondary destinations: horizontally scrollable, touch-first */}
        <div className="sticky top-[57px] z-20 overflow-x-auto border-b border-border/60 bg-background/80 px-4 py-2 backdrop-blur-xl lg:hidden [@media(max-height:560px)]:hidden">
          <div className="flex w-max gap-2">
            {MOBILE_CHIPS.map((chip) => {
              const active = location.pathname.startsWith(chip.to);
              return (
                <Link
                  key={chip.to}
                  to={chip.to}
                  className={cn(
                    "whitespace-nowrap rounded-full border px-3 py-1.5 font-mono text-[11px] transition-colors",
                    active
                      ? "border-primary/60 bg-primary/10 text-primary"
                      : "border-border text-muted-foreground",
                  )}
                >
                  {chip.label}
                </Link>
              );
            })}
          </div>
        </div>

        <main className="flex-1 pb-28">
          <Outlet />
        </main>

        {/* Bottom navigation: Home · FAB · DMs · Profile */}
        <nav
          className="fixed inset-x-0 bottom-0 z-40 flex items-end justify-around border-t border-border/70 bg-background/90 pb-[max(env(safe-area-inset-bottom),0.6rem)] pt-2 backdrop-blur-xl"
          aria-label="Primary"
        >
          <BottomItem
            to="/dashboard"
            label="The Grid"
            icon={<Grid3X3 className="size-5" />}
            active={location.pathname === "/dashboard" || mobilePrimary?.label === "The Grid"}
          />
          <div className="flex w-16 justify-center">
            <button
              type="button"
              onClick={() => openComposer()}
              aria-label="New drop"
              className="glow-cyan -mt-7 flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg transition-transform active:scale-95"
            >
              <Plus className="size-7" strokeWidth={2.5} />
            </button>
          </div>
          <BottomItem
            to="/dashboard/messages"
            label="DMs"
            icon={<MessageSquare className="size-5" />}
            active={isMessages}
            badge={unread}
          />
          <BottomItem
            to={profileTo}
            label="Profile"
            icon={<User className="size-5" />}
            active={location.pathname.startsWith("/dashboard/u/")}
          />
        </nav>
      </div>
    </div>
  );
}

function BottomItem({
  to,
  label,
  icon,
  active,
  badge,
}: {
  to: string;
  label: string;
  icon: React.ReactNode;
  active: boolean;
  badge?: number;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "relative flex min-w-16 flex-col items-center gap-1 rounded-lg px-2 py-1.5 text-[10px] font-medium transition-colors",
        active ? "text-primary" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {icon}
      {label}
      {badge ? (
        <span className="absolute right-1.5 top-0 rounded-full bg-[var(--neon-2)] px-1 font-mono text-[9px] font-bold text-background">
          {badge > 9 ? "9+" : badge}
        </span>
      ) : null}
    </Link>
  );
}

/** Authenticated product shell. Gates on @tag onboarding, wires the composer. */
export function AppShell() {
  const { user } = useAuth();

  if (user && !user.tag) {
    return <OnboardingTag />;
  }

  return (
    <ComposerProvider>
      {/* Dual auth: no account enters the app until it has a 4-digit login PIN. */}
      <LoginPinGate />
      <Shell />
    </ComposerProvider>
  );
}
