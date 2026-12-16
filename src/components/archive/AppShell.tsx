import { ComposerProvider, useComposer } from "@/components/archive/composer-context";
import { OnboardingTag } from "@/components/archive/OnboardingTag";
import { RoleBadge } from "@/components/archive/bits";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useOfflineQueueRuntime } from "@/hooks/use-offline-queue";
import { isOwnerTag } from "@/lib/owner";
import { AI_HUB_NAV_HIDDEN, isModuleHidden } from "@/lib/module-visibility";
import { cn } from "@/lib/utils";
import { useQuery } from "convex/react";
import {
  BarChart3,
  Bot,
  CloudOff,
  Droplets,
  Fingerprint,
  Flame,
  FolderLock,
  Ghost,
  Grid3X3,
  HardDrive,
  KeyRound,
  Lock,
  Menu,
  MessageSquare,
  NotebookPen,
  Palette,
  PanelLeft,
  Plus,
  Radar,
  RefreshCw,
  Settings,
  ShieldCheck,
  Shield,
  Sparkles,
  User,
  Users,
  Wand2,
} from "lucide-react";

import { DesktopMenubar } from "@/components/archive/DesktopMenubar";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { FloatingAdBanner } from "@/components/archive/AdSlots";
import { ChatPanel } from "./ChatPanel";
import { AmbientMuteButton } from "./AudioControls";
import { getFxEngine } from "@/lib/audio-fx";
import { useCloudMusicLibrary } from "@/hooks/use-cloud-music";
import { AccountsHub } from "./AccountsHub";
import { MusicDock } from "./MusicDock";
import { AppLogo } from "@/components/AppLogo";
import { HeaderBrand } from "./HeaderBrand";
import { NotificationsBell } from "./NotificationsBell";
import { AppUpdateNotice } from "./AppUpdateNotice";
import { DownloadFooter } from "./DownloadFooter";
import { RouteTransition } from "./RouteTransition";
import { CallProvider } from "./CallPanel";
import { ZGuideCard } from "./ZGuide";

// The primary layout section is "The Grid" (formerly "The Feed").
// Modules listed in `src/lib/module-visibility.ts` are filtered out of every
// navigation surface here. Their routes and components stay mounted; only the
// visible entry points disappear.
const NAV = (
  [
    { to: "/dashboard", label: "The Grid", icon: Grid3X3, end: true, moduleKey: "grid" },
    // The Feed is its own view (posts, notes and uploads), so it gets a primary
    // entry in the rail and the mobile drawer instead of being buried in a tile.
    { to: "/dashboard/feed", label: "Feed", icon: Droplets, end: true, moduleKey: "feed" },
    // Distinct from Cerebro Studio below: two rail entries both titled
    // "Cerebro" made the navigation ambiguous.
    { to: "/dashboard/messages", label: "Messages", icon: MessageSquare, end: true, moduleKey: "dms" },
    { to: "/dashboard/ai", label: "AI Studio", icon: Bot, end: true, moduleKey: "ai" },
    { to: "/dashboard/nina", label: "Nina Project", icon: Ghost, end: true, moduleKey: "nina" },
    { to: "/dashboard/forums", label: "Forums", icon: Shield, end: true, moduleKey: "forums" },
    { to: "/dashboard/community", label: "Community", icon: Users, end: true, moduleKey: "community" },
    { to: "/dashboard/reserve", label: "Reserve", icon: ShieldCheck, end: true, moduleKey: "reserve" },
    { to: "/dashboard/tools/cerebro", label: "Cerebro", icon: Sparkles, end: true, moduleKey: "cerebro" },
    { to: "/dashboard/tools/studio", label: "Archive Studio", icon: Wand2, end: true, moduleKey: "studio" },
    { to: "/dashboard/tools/radar", label: "Radar", icon: Radar, end: true, moduleKey: "radar" },
    { to: "/dashboard/tools/shield", label: "Shield", icon: Fingerprint, end: true, moduleKey: "shield" },
    // Workspace — the making tools — and the Vault directly below it.
    { to: "/dashboard/workspace", label: "Workspace", icon: Wand2, end: true, moduleKey: "workspace" },
    { to: "/dashboard/vault", label: "Vault", icon: FolderLock, end: true, moduleKey: "vault" },
    {
      to: "/dashboard/themes",
      label: "Themes, Music, UI & Scaling Presets",
      icon: Palette,
      end: true,
      moduleKey: "themes",
    },
    { to: "/dashboard/settings", label: "Settings", icon: Settings, end: true, moduleKey: "settings" },
  ] as const
).filter(
  ({ moduleKey }) =>
    !isModuleHidden(moduleKey) &&
    !(moduleKey === "ai" && AI_HUB_NAV_HIDDEN),
);

/**
 * Secondary destinations — the GridHub tiles and the module console.
 *
 * These all resolve to mounted routes (`/dashboard/users`,
 * `/dashboard/modules/:module`, `/dashboard/master`) but were previously only
 * reachable through the GridHub tile grid on The Grid page, so the hamburger
 * drawer shipped without them and phone users lost every one of these
 * sections the moment their viewport went small.
 */
const MODULE_NAV = (
  [
    { to: "/dashboard/users", label: "User Directory", icon: Users, ownerOnly: false, moduleKey: "users" },
    { to: "/dashboard/tools/notebook", label: "Notebook", icon: NotebookPen, ownerOnly: false, moduleKey: "notebook" },
    { to: "/dashboard/modules/logs", label: "System Logs", icon: HardDrive, ownerOnly: false, moduleKey: "logs" },
    { to: "/dashboard/modules/pin", label: "Security PIN Hub", icon: Lock, ownerOnly: false, moduleKey: "pin" },
    { to: "/dashboard/modules/analytics", label: "Analytics", icon: BarChart3, ownerOnly: false, moduleKey: "analytics" },
    { to: "/dashboard/modules/api", label: "API Integrations", icon: KeyRound, ownerOnly: false, moduleKey: "api" },
    { to: "/dashboard/master", label: "Master Controls", icon: Flame, ownerOnly: true, moduleKey: "master" },
  ] as const
).filter(({ moduleKey }) => !isModuleHidden(moduleKey));

/**
 * The persistent mobile bottom bar — five primary destinations, in thumb
 * order: Cerebro · Feed · Create · The Grid · Account.
 *
 * It replaced a ten-chip strip whose labels could not fit a phone's width, so
 * every label was clipped and the row bled past its container. Five compact
 * targets at a readable size is what a reachable bottom bar actually holds;
 * the remaining destinations (AI Studio, Themes, Music, UI & Scaling Presets,
 * Forums, Community, Reserve, Cerebro, Studio, Radar, Shield, Nina) stay
 * reachable from the desktop rail and the module console, and "Create" is not
 * a route at all — it opens the composer, exactly like the desktop rail's
 * "New Drop".
 *
 * One class string for every tap target guarantees the same overflow
 * constraints on all five: `min-w-0` so a flex/grid child may shrink, and a
 * `truncate` label so nothing can push the bar wider than the device.
 */
/* `min-h-12` (48px) keeps every tab a comfortable touch target even at the
 * smallest type preset, where the 10px label would otherwise shrink the row
 * below the 44px minimum. */
const MOBILE_TAB_CLASS =
  "relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-center text-[10px] leading-tight transition-colors";

/** Desktop workspace preferences — restored on the next launch. */
const DESKTOP_RAIL_KEY = "archive.desktop.rail";
const DESKTOP_CHAT_KEY = "archive.desktop.chat";

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : stored === "1";
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* private mode — the layout just resets next launch */
  }
}

function Shell() {
  const { user } = useAuth();
  const { openComposer } = useComposer();
  const location = useLocation();

  // Desktop: both rails are collapsible (View menu, Ctrl+B / Ctrl+Shift+B) so
  // the workspace can be widened to a single reading column.
  const [railCollapsed, setRailCollapsed] = useState(() =>
    readFlag(DESKTOP_RAIL_KEY, false),
  );
  const [chatOpen, setChatOpen] = useState(() => readFlag(DESKTOP_CHAT_KEY, true));
  // Mobile: the collapsible sidebar, opened from the header and swipe-dismissed.
  const [navOpen, setNavOpen] = useState(false);
  // Mobile: the Account / Profile drawer, opened from the bottom bar's
  // Account tab (which replaced the old Settings tab).
  const [accountOpen, setAccountOpen] = useState(false);

  useEffect(() => writeFlag(DESKTOP_RAIL_KEY, railCollapsed), [railCollapsed]);
  useEffect(() => writeFlag(DESKTOP_CHAT_KEY, chatOpen), [chatOpen]);

  const toggleRail = () => setRailCollapsed((value) => !value);
  const toggleChat = () => setChatOpen((value) => !value);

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

  // Cloud music masters: subscribe once for the whole shell so the catalogue's
  // module-level URL registry is populated before the ambient bed starts. The
  // engine re-resolves its default source when the set of masters changes, so a
  // freshly uploaded track is what plays — not an unrelated default.
  useCloudMusicLibrary();

  // Audio: the ambient bed is strictly opt-in — it never starts from a stray
  // pointerdown on a normal page. Only an explicit audio control (the mute
  // button, the music settings) unlocks it, and the Upside Down owns its own
  // bed (see RealmProvider). The interactive-FX listener stays global.
  useEffect(() => {
    const unbindFx = getFxEngine().bindGlobal();
    // Unbind only. The FX and ambient engines are process-wide singletons and
    // their `destroy()` used to run here, on every unmount of the shell. That
    // teardown notifies the audio subscribers while React is unmounting the
    // same tree, which re-entered the render loop and threw "Maximum update
    // depth exceeded" (React error #185) right after the dashboard mounted.
    // A page teardown needs no engine reset: the document itself is going away.
    return () => unbindFx();
  }, []);

  // Ghost / Decoy Mode has been removed entirely — the Privacy Shield (Panic
  // Lock 2.0) now covers duress scenarios by replacing the screen with the
  // fake developer view from Settings, and no decoy dashboard survives.
  return (
    <CallProvider>
    <div className="min-h-dvh bg-background text-foreground">
      {/* Floating / overlay ad banner — zero permanent layout space, hidden
          entirely for Dungeon Master and Co-Owner accounts (server-exempt). */}
      <FloatingAdBanner />
      {/* ── Desktop: top menu bar + multi-column workspace ──────────────── */}
      <div className="flex h-dvh max-lg:hidden flex-col">
        <DesktopMenubar
          railCollapsed={railCollapsed}
          chatOpen={chatOpen}
          onToggleRail={toggleRail}
          onToggleChat={toggleChat}
          actions={
            <>
              {/* Cerebro (normal 1:1 chat / DMs) and the Nina Project sit in
                  the header's open middle slots; Hellfire stays the group
                  chat inside Cerebro. */}
              <Button
                variant="ghost"
                size="icon"
                asChild
                className="relative size-7 text-muted-foreground hover:text-primary"
                title="Cerebro — direct messages"
              >
                <Link to="/dashboard/messages" aria-label="Cerebro">
                  <MessageSquare className="size-4" />
                  {unread > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 grid min-w-3.5 place-items-center rounded-full bg-[var(--neon-2)] px-1 font-mono text-[8px] font-bold text-background">
                      {unread > 9 ? "9+" : unread}
                    </span>
                  )}
                </Link>
              </Button>
              {/* Nina Project: a short labelled button rather than a bare
                  icon, so the destination is obvious without opening it. */}
              <Button
                variant="ghost"
                size="sm"
                asChild
                className="h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:text-primary"
                title="Nina Project — anonymous chat"
              >
                <Link to="/dashboard/nina" aria-label="Nina Project">
                  <Ghost className="size-4" />
                  Nina
                </Link>
              </Button>
              {/* The background-music bubble is parked in the header itself,
                  so it is permanently visible on every screen without
                  covering the page. */}
              {/* Accounts — opens the full-screen switcher. */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setAccountOpen(true)}
                className="h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                aria-label="Accounts"
                aria-expanded={accountOpen}
                title="Accounts"
              >
                <Users className="size-3.5" aria-hidden /> Accounts
              </Button>
              <MusicDock />
              <OfflineBadge pending={pending} online={online} />
              <AmbientMuteButton />
            </>
          }
        />
        <div
          className={cn(
            "mx-auto grid min-h-0 w-full max-w-[var(--archive-workspace-max)] flex-1 lg:grid-cols-[230px_minmax(0,1fr)_360px]",
            !chatOpen && "lg:grid-cols-[230px_minmax(0,1fr)]",
            railCollapsed && "lg:grid-cols-[64px_minmax(0,1fr)_360px]",
            railCollapsed && !chatOpen && "lg:grid-cols-[64px_minmax(0,1fr)]",
          )}
        >
          {/* Left rail — collapsible (Ctrl+B, the View menu, or its own button) */}
          <aside className="flex h-full min-w-0 flex-col overflow-hidden border-r border-border/70 bg-sidebar/60 px-3 py-5">
            <div className="mb-6 flex items-center gap-1.5">
              <Link
                to="/dashboard"
                className="flex min-w-0 flex-1 items-center gap-2.5 px-1"
                aria-label="The Archive — dashboard"
              >
                <AppLogo className="size-9 shrink-0 rounded-xl" />
                {!railCollapsed && (
                  <span className="truncate text-lg font-black tracking-tight">
                    The Archive
                  </span>
                )}
              </Link>
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleRail}
                className="size-8 shrink-0 text-muted-foreground"
                aria-label={
                  railCollapsed ? "Expand navigation rail" : "Collapse navigation rail"
                }
                title={
                  railCollapsed
                    ? "Expand navigation (Ctrl+B)"
                    : "Collapse navigation (Ctrl+B)"
                }
              >
                <PanelLeft className="size-4" />
              </Button>
            </div>

            <Button
              onClick={() => openComposer()}
              className={cn("mb-6 w-full font-semibold", railCollapsed && "px-0")}
              aria-label="New Drop"
              title="New Drop (Ctrl+N)"
            >
              <Plus className="size-4" /> {!railCollapsed && "New Drop"}
            </Button>

          <nav className="flex flex-1 flex-col gap-1" aria-label="Primary">
            {NAV.map(({ to, label, icon: Icon }) => {
              const active =
                to === "/dashboard" ? location.pathname === to : location.pathname.startsWith(to);
              return (
                <Link
                  key={to}
                  to={to}
                  title={label}
                  className={cn(
                    "relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                    railCollapsed && "justify-center gap-0 px-0",
                    active
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  {!railCollapsed && (
                    <span className="min-w-0 truncate">{label}</span>
                  )}
                  {label === "Cerebro" && unread > 0 && (
                    <span
                      aria-hidden={railCollapsed}
                      className={cn(
                        railCollapsed
                          ? "absolute top-1.5 right-1.5 size-1.5 rounded-full bg-[var(--neon-2)]"
                          : "ml-auto rounded-full bg-[var(--neon-2)] px-1.5 py-px font-mono text-[10px] font-bold text-background",
                      )}
                    >
                      {!railCollapsed && (unread > 9 ? "9+" : unread)}
                    </span>
                  )}
                </Link>
              );
            })}
            <Link
              to={profileTo}
              title={railCollapsed ? "Profile" : undefined}
              className={cn(
                "relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                railCollapsed && "justify-center gap-0 px-0",
                location.pathname.startsWith("/dashboard/u/")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <User className="size-4 shrink-0" />
              {!railCollapsed && <span className="min-w-0 truncate">Profile</span>}
            </Link>
          </nav>

          {user?.tag && !railCollapsed && (
            <div className="mt-4 rounded-xl border border-border bg-card/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate font-mono text-xs text-primary neon-cyan">{user.tag}</p>
                <RoleBadge user={user} />
              </div>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {user.email ?? "local session"}
              </p>
              <div className="mt-2 border-t border-border pt-2">
                <span className="font-mono text-[10px] text-muted-foreground">
                  Privacy Shield lives in Settings
                </span>
              </div>
            </div>
          )}
        </aside>

        {/* Center — routed content. `overflow-anchor: none` keeps the browser's
            own scroll anchoring from fighting the route swap, and the
            contained overscroll stops the rail from handing a gesture to the
            page behind it. */}
        <main className="archive-scroll h-full overflow-y-auto" style={{ overflowAnchor: "none" }}>
          {/* Android only: tells the owner a newer APK is published. Renders
              nothing in a browser or desktop shell. */}
          <AppUpdateNotice />
          <RouteTransition>
            <Outlet />
          </RouteTransition>
          {/* Downloads — always the last block of the page, so any dashboard
              screen reaches it by scrolling down. */}
          <div className="border-t border-border/60">
            <DownloadFooter />
          </div>
        </main>

        {/* Right — chat rail; toggleable from the View menu or Ctrl+Shift+B */}
        {chatOpen && (
          <aside className="h-full min-w-0 border-l border-border/70 bg-sidebar/40">
            <ChatPanel
              key={isChatDeepLink ? chatTag : "rail"}
              variant="rail"
              initialTag={isChatDeepLink ? chatTag : null}
            />
          </aside>
        )}
        </div>
      </div>

      {/* ── Mobile: touch-first with bottom nav + FAB ───────────────────── */}
      <div className="flex min-h-dvh flex-col lg:hidden">
        {/* Phones only: the wordmark is dropped below `sm` so the badge, the
            offline/mute/lock controls and the Nina shortcut always fit inside
            the header instead of overflowing it. */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-border/70 bg-background/85 px-2 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] backdrop-blur-xl sm:px-3">
          {/* Left: menu · logo · the Archive. The brand is always visible (the
              wordmark is no longer dropped on small phones), so the header
              reads as one anchored identity instead of a row of stray icons. */}
          <div className="flex min-w-0 items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 text-muted-foreground"
              aria-label="Open navigation menu"
              aria-expanded={navOpen}
              aria-controls="archive-nav-drawer"
              onClick={() => setNavOpen(true)}
            >
              <Menu className="size-5" />
            </Button>
            <HeaderBrand logoClassName="size-7 rounded-lg" />
          </div>
          {/* Right, anchored: music · status · Notifications (never moved to
              the left) · the short Nina Project button · account. */}
          <div className="flex shrink-0 items-center gap-0.5">
            <MusicDock />
            <span className="hidden sm:inline-flex">
              <OfflineBadge pending={pending} online={online} />
              <AmbientMuteButton />
            </span>
            <NotificationsBell />
            <Button
              variant="ghost"
              size="sm"
              asChild
              className="h-8 gap-1 px-1.5 text-[11px] font-semibold text-muted-foreground hover:text-primary"
              title="Nina Project"
            >
              <Link to="/dashboard/nina" aria-label="Nina Project">
                <Ghost className="size-4" />
                Nina
              </Link>
            </Button>
            {/* Settings deliberately has no header icon: it is the last tab of
                the bottom bar, so the header stays uncluttered. */}
            {/* Account drawer: its bottom-bar tab was replaced by the six
                required tabs, so it lives here instead. */}
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label="Accounts"
              aria-expanded={accountOpen}
              onClick={() => setAccountOpen(true)}
            >
              <Users className="size-4" />
            </Button>
          </div>
        </header>


        {/* Mobile primary content area. The bottom padding clears the fixed
            bar below plus any home-indicator inset, so the last row of any
            page is never hidden behind the nav. */}
        <main className="flex-1 px-4 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))]">
          <AppUpdateNotice />
          <RouteTransition>
            <Outlet />
          </RouteTransition>
          {/* Phones: the same download block, at the very bottom. */}
          <div className="mt-6 border-t border-border/60">
            <DownloadFooter />
          </div>
        </main>

        {/* Mobile bottom nav — part of the shell on every dashboard screen, in
            every state (signed in, guest, deep link). */}
        <nav
          className={cn(
            "fixed inset-x-0 bottom-0 z-40 grid items-stretch border-t border-border/70 bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl",
            AI_HUB_NAV_HIDDEN ? "grid-cols-5" : "grid-cols-6",
          )}
          aria-label="Mobile primary"
        >
          {/* Tabs, left to right: The Feed · Cerebro · The Grid · (AI Hub when
              shown) · Workspace · Settings. Cerebro is the second target and
              keeps its full label, so the messaging section is unmistakable
              instead of hiding behind an icon or a different name. */}
          <Link
            to="/dashboard/feed"
            aria-label="The Feed"
            aria-current={
              location.pathname.startsWith("/dashboard/feed") ? "page" : undefined
            }
            className={cn(
              MOBILE_TAB_CLASS,
              location.pathname.startsWith("/dashboard/feed")
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Droplets className="size-5 shrink-0" aria-hidden />
            <span className="w-full truncate">The Feed</span>
          </Link>

          <Link
            to="/dashboard/messages"
            aria-label="Cerebro"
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
            <span className="relative">
              <MessageSquare className="size-5 shrink-0" aria-hidden />
              {unread > 0 && (
                <span className="absolute -top-1 -right-1.5 grid min-w-3.5 place-items-center rounded-full bg-[var(--neon-2)] px-1 font-mono text-[8px] font-bold text-background">
                  {unread > 9 ? "9+" : unread}
                </span>
              )}
            </span>
            <span className="w-full truncate">Cerebro</span>
          </Link>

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

          {!AI_HUB_NAV_HIDDEN && (
            <Link
              to="/dashboard/ai"
              aria-label="AI Hub"
              aria-current={
                location.pathname.startsWith("/dashboard/ai") ? "page" : undefined
              }
              className={cn(
                MOBILE_TAB_CLASS,
                location.pathname.startsWith("/dashboard/ai")
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Bot className="size-5 shrink-0" aria-hidden />
              <span className="w-full truncate">AI Hub</span>
            </Link>
          )}

          <Link
            to="/dashboard/workspace"
            aria-label="Workspace"
            aria-current={
              location.pathname.startsWith("/dashboard/workspace")
                ? "page"
                : undefined
            }
            className={cn(
              MOBILE_TAB_CLASS,
              location.pathname.startsWith("/dashboard/workspace")
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Wand2 className="size-5 shrink-0" aria-hidden />
            <span className="w-full truncate">Workspace</span>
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

        {/* Collapsible sidebar — swipe in from the left edge or tap the menu
            button. vaul handles the drag gesture and the swipe-to-dismiss, so
            the drawer behaves like a native navigation panel. */}
        <NavigationDrawer
          open={navOpen}
          onOpenChange={setNavOpen}
          unread={unread}
          profileTo={profileTo}
          activePath={location.pathname}
          isOwner={
            !!user && (user.role === "master_owner" || isOwnerTag(user.tag))
          }
        />

      </div>

      {/* Z — one first-visit tip per screen and account. Docked above the
          phone bottom bar, never over it and never over a load or sign-in. */}
      <ZGuideCard />

      {/* The full-screen Accounts view — one mount for both shells, since the
          desktop menubar and the mobile header share the same trigger. */}
      <AccountsHub open={accountOpen} onOpenChange={setAccountOpen} />

      {/* Background music is mounted inside both headers above (desktop
          menubar + mobile sticky header) rather than floating over the routed
          content, so the control survives every navigation and is always at
          the top of the screen. */}
    </div>
    </CallProvider>
  );
}

/**
 * The mobile sidebar: every destination the desktop rail has, behind a
 * thumb-reachable hamburger and a swipe gesture.
 *
 * It exists because the bottom bar can only carry five targets — AI Studio,
 * Forums, Community, Reserve, Cerebro, Studio, Radar, Shield, Themes and Nina
 * were otherwise reachable only on a wide screen.
 */
function NavigationDrawer({
  open,
  onOpenChange,
  unread,
  profileTo,
  activePath,
  isOwner,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  unread: number;
  profileTo: string;
  activePath: string;
  isOwner: boolean;
}) {
  const { openComposer } = useComposer();

  const itemClass = (active: boolean) =>
    cn(
      "flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium transition-colors",
      active
        ? "bg-primary/10 text-primary"
        : "text-muted-foreground hover:bg-muted hover:text-foreground",
    );

  return (
    <Drawer open={open} onOpenChange={onOpenChange} direction="left">
      <DrawerContent
        id="archive-nav-drawer"
        className="w-72 max-w-[82vw] border-r bg-sidebar text-sidebar-foreground"
      >
        <DrawerHeader className="border-b border-border/70">
          <DrawerTitle className="flex items-center gap-2">
            <AppLogo className="size-7 rounded-lg" />
            <span className="truncate text-base font-black tracking-tight">
              The Archive
            </span>
          </DrawerTitle>
          <DrawerDescription className="sr-only">
            Primary navigation
          </DrawerDescription>
        </DrawerHeader>

        <nav
          className="flex-1 overflow-y-auto px-3 py-3"
          aria-label="Primary (drawer)"
        >
          <Button
            onClick={() => {
              openComposer();
              onOpenChange(false);
            }}
            className="mb-3 w-full font-semibold"
          >
            <Plus className="size-4" /> New Drop
          </Button>

          <div className="flex flex-col gap-1">
            {NAV.map(({ to, label, icon: Icon }) => {
              const active =
                to === "/dashboard"
                  ? activePath === to
                  : activePath.startsWith(to);
              return (
                <Link
                  key={to}
                  to={to}
                  onClick={() => onOpenChange(false)}
                  className={itemClass(active)}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="min-w-0 truncate">{label}</span>
                  {label === "Cerebro" && unread > 0 && (
                    <span className="ml-auto rounded-full bg-[var(--neon-2)] px-1.5 py-px font-mono text-[10px] font-bold text-background">
                      {unread > 9 ? "9+" : unread}
                    </span>
                  )}
                </Link>
              );
            })}
            <Link
              to={profileTo}
              onClick={() => onOpenChange(false)}
              className={itemClass(activePath.startsWith("/dashboard/u/"))}
            >
              <User className="size-4 shrink-0" />
              <span className="min-w-0 truncate">Profile</span>
            </Link>
          </div>

          {/* Every remaining section: the GridHub modules and the directory,
              so the drawer is a complete map of the app. Master Controls is
              gated to the owner session. */}
          <p className="mt-4 mb-1 px-3 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground/70">
            Modules
          </p>
          <div className="flex flex-col gap-1">
            {MODULE_NAV.filter(({ ownerOnly }) => !ownerOnly || isOwner).map(
              ({ to, label, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  onClick={() => onOpenChange(false)}
                  className={cn(
                    "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                    activePath === to
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="min-w-0 truncate">{label}</span>
                </Link>
              ),
            )}
          </div>
        </nav>

        <DrawerFooter>
          <DrawerClose asChild>
            <Button variant="outline" className="w-full">
              Close
            </Button>
          </DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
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

  // Tags are optional now. The gate is still offered to anyone without one,
  // but "Skip for now" records the choice per account on this device so the
  // Archive opens without a handle. Guests are unaffected: their handle is
  // allocated by the server and the gate simply waits for it.
  const skipKey = user?._id ? `archive.tag.skip.${user._id}` : "";
  const [tagSkipped, setTagSkipped] = useState(() =>
    skipKey ? localStorage.getItem(skipKey) === "1" : false,
  );
  useEffect(() => {
    setTagSkipped(skipKey ? localStorage.getItem(skipKey) === "1" : false);
  }, [skipKey]);

  // The Dungeon Master is never sent to the "claim a @tag" gate. `ensureMasterOwner`
  // commits the owner handle server-side, but there is a brief window right
  // after sign-in where the promoted tag has not reached this component yet —
  // the owner must fall through to the dashboard, not be blocked by a tag
  // prompt they can never satisfy.
  const isMasterSession =
    !!user && (user.role === "master_owner" || isOwnerTag(user.tag));
  if (!user?.tag && !isMasterSession && !tagSkipped)
    return (
      <OnboardingTag
        onSkip={() => {
          try {
            if (skipKey) localStorage.setItem(skipKey, "1");
          } catch {
            /* private mode — the choice holds for this document only */
          }
          setTagSkipped(true);
        }}
      />
    );

  return (
    <ComposerProvider>
      <Shell />
    </ComposerProvider>
  );
}
