import { ComposerProvider, useComposer } from "@/components/archive/composer-context";
import { OnboardingTag } from "@/components/archive/OnboardingTag";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { runAutoPurge } from "@/lib/vault";
import { useQuery } from "convex/react";
import {
  FileOutput,
  Ghost,
  Grid3X3,
  MessageSquare,
  Plus,
  ShieldCheck,
  User,
} from "lucide-react";
import { useEffect } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router";
import { ChatPanel } from "./ChatPanel";

const NAV = [
  { to: "/dashboard", label: "Feed", icon: Grid3X3, end: true },
  { to: "/dashboard/messages", label: "DMs", icon: MessageSquare, end: true },
  { to: "/dashboard/ghost", label: "Ghost", icon: Ghost, end: true },
  { to: "/dashboard/reserve", label: "Reserve", icon: ShieldCheck, end: true },
  { to: "/dashboard/tools/pdf", label: "Studio", icon: FileOutput, end: true },
] as const;

/** One-time client-side auto-purge: non-reserved vault files expire after 30 days. */
let purgeRan = false;

function Shell() {
  const { user } = useAuth();
  const { openComposer } = useComposer();
  const location = useLocation();

  const conversations = useQuery(api.messages.listConversations);
  const unread = (conversations ?? []).reduce((s, c) => s + c.unread, 0);
  const ghostUnread = useQuery(api.ghost.unreadCount);

  useEffect(() => {
    if (!purgeRan) {
      purgeRan = true;
      void runAutoPurge().then((n) => {
        if (n > 0) {
          import("sonner").then(({ toast }) =>
            toast.info("Vault auto-purge", {
              description: `${n} non-reserved file${n > 1 ? "s" : ""} expired after 30 days.`,
            }),
          );
        }
      });
    }
  }, []);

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

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {/* ── Desktop: 3-column dashboard ─────────────────────────────────── */}
      <div className="mx-auto grid h-dvh max-w-[1500px] max-lg:hidden lg:grid-cols-[230px_minmax(0,1fr)_360px]">
        {/* Left rail */}
        <aside className="flex h-full flex-col border-r border-border/70 bg-sidebar/60 px-4 py-5">
          <Link to="/dashboard" className="mb-8 flex items-center gap-2.5 px-1">
            <span className="glow-cyan flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <svg viewBox="0 0 96.81 96.81" className="size-5" fill="none" aria-hidden>
                <path d="M48.4 20c9.5 11.2 16.4 20.6 16.4 29.1 0 9.7-7.3 17.3-16.4 17.3S32 58.8 32 49.1C32 40.6 38.9 31.2 48.4 20Z" stroke="currentColor" strokeWidth="6" strokeLinejoin="round" />
                <path d="M30 76.8h36.8" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
              </svg>
            </span>
            <span className="text-lg font-black tracking-tight">
              Tag<span className="neon-cyan text-primary">Drop</span>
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
                    <span className="ml-auto rounded-full bg-[#FF007A] px-1.5 py-px font-mono text-[10px] font-bold text-black">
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
            >
              <User className="size-4" />
              Profile
            </Link>
          </nav>

          {user?.tag && (
            <div className="mt-4 rounded-xl border border-border bg-card/60 p-3">
              <p className="font-mono text-xs text-primary neon-cyan">{user.tag}</p>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {user.email ?? "local session"}
              </p>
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
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <svg viewBox="0 0 96.81 96.81" className="size-4.5" fill="none" aria-hidden>
                <path d="M48.4 20c9.5 11.2 16.4 20.6 16.4 29.1 0 9.7-7.3 17.3-16.4 17.3S32 58.8 32 49.1C32 40.6 38.9 31.2 48.4 20Z" stroke="currentColor" strokeWidth="7" strokeLinejoin="round" />
                <path d="M30 76.8h36.8" stroke="currentColor" strokeWidth="7" strokeLinecap="round" />
              </svg>
            </span>
            <span className="text-base font-black tracking-tight">
              Tag<span className="text-primary">Drop</span>
            </span>
          </Link>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              asChild
              className="relative"
              aria-label="Ghost Inbox"
            >
              <Link to="/dashboard/ghost">
                <Ghost className="size-5" />
                {ghostUnread ? (
                  <span className="absolute right-1 top-1 size-2 rounded-full bg-[#FF007A]" />
                ) : null}
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              asChild
              aria-label="Personal Reserve"
            >
              <Link to="/dashboard/reserve">
                <ShieldCheck className="size-5" />
              </Link>
            </Button>
          </div>
        </header>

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
            label="Feed"
            icon={<Grid3X3 className="size-5" />}
            active={location.pathname === "/dashboard" || mobilePrimary?.label === "Feed"}
          />
          <div className="flex w-16 justify-center">
            <button
              type="button"
              onClick={() => openComposer()}
              aria-label="New drop"
              className="glow-cyan -mt-7 flex size-14 items-center justify-center rounded-2xl bg-primary text-black shadow-lg transition-transform active:scale-95"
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
        <span className="absolute right-1.5 top-0 rounded-full bg-[#FF007A] px-1 font-mono text-[9px] font-bold text-black">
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
      <Shell />
    </ComposerProvider>
  );
}
