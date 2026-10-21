import '@vly-ai/integrations';
import { Toaster } from "@/components/ui/sonner";
import { RequireAuth } from "@/components/RequireAuth";
import { ThemeProvider } from "@/lib/theme-provider";
import { AccountProvider } from "@/lib/account-context";
import { AddAccountModal } from "@/components/archive/AddAccountModal";
import { PanicLockGate } from "@/components/archive/PanicLock";
import { WipedGuard } from "@/components/archive/WipedGuard";
import { GuestSessionGuard } from "@/components/archive/GuestSessionGuard";
import { VlyToolbar } from "../vly-toolbar-readonly.tsx";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { CONVEX_URL } from "@/lib/convex-url";
import { useConvexAuth, useQuery } from "convex/react";
import { ConvexReactClient } from "convex/react";
import { api } from "./convex/_generated/api";
import React, { StrictMode, useEffect, lazy, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import "./index.css";

import {
  buildSessionHandoffUrl,
  consumeSessionHandoffFromUrl,
  installSessionRelayListener,
} from "@/lib/cross-domain-session";
import { stageDocumentShareIntake, stagePwaIntake } from "@/lib/pwa-intake";
import { initPlatformSync } from "@/lib/platform";
import { installNativeShell } from "@/lib/native-app";
import { CapacitorUpdater } from "@capgo/capacitor-updater";

// ── Capgo Live Updates ───────────────────────────────────────────────────────
// Tell the native updater that this bundle booted successfully. Every launch
// must run this FIRST: `autoUpdate: "onLaunch"` swaps in a downloaded OTA
// bundle, and if `notifyAppReady()` does not arrive within `appReadyTimeout`
// (10s) the plugin rolls back to the last bundle that confirmed — a stuck or
// broken update can therefore never brick the app. On web and desktop this is
// a no-op; the catch keeps a bridge hiccup from blocking startup.
void CapacitorUpdater.notifyAppReady().catch(() => {
  /* never let update bookkeeping delay the app itself */
});

// Adaptive layout engine (detection half): stamps data-platform / data-mode /
// data-shell / data-pointer onto <html> before React renders its first frame,
// so the first paint is already the right layout — no mobile flash on a desktop
// window and no desktop chrome on a phone. Keeps them current afterwards.
initPlatformSync();

// Capacitor glue: Android's hardware/gesture back button (close overlay → step
// back → exit), registered once and a no-op in a browser tab or Electron.
installNativeShell();

// Lazy load route components for better code splitting
const Landing = lazy(() => import("./pages/Landing.tsx"));
const AuthPage = lazy(() => import("./pages/Auth.tsx"));
const AppDashboard = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.AppDashboard })));
const FeedPage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.FeedPage })));
const MessagesPage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.MessagesPage })));
const ProfilePage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.ProfilePage })));
const ReservePage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.ReservePage })));
const GhostInboxPage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.GhostInboxPage })));
const PdfToolPage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.PdfToolPage })));
const CerebroStudio = lazy(() => import("./components/archive/CerebroStudio.tsx").then((m) => ({ default: m.CerebroStudio })));
const RadarDrop = lazy(() => import("./components/archive/RadarDrop.tsx").then((m) => ({ default: m.RadarDrop })));
const StegoShield = lazy(() => import("./components/archive/StegoShield.tsx").then((m) => ({ default: m.StegoShield })));
const GhostDropPage = lazy(() => import("./pages/GhostDropPage.tsx"));
const CommunityPage = lazy(() =>
  import("./pages/CommunityPage.tsx").then((m) => ({ default: m.CommunityPage })),
);
const SettingsPage = lazy(() =>
  import("./components/archive/SettingsHub.tsx").then((m) => ({
    default: m.SettingsHub,
  })),
);
const ThemesPage = lazy(() =>
  import("./components/archive/ThemesTab.tsx").then((m) => ({
    default: m.ThemesTab,
  })),
);
const MasterDashboardPage = lazy(() =>
  import("./components/archive/MasterDashboard.tsx").then((m) => ({
    default: m.MasterDashboard,
  })),
);
const ForumsHubPage = lazy(() =>
  import("./components/archive/ForumsHub.tsx").then((m) => ({
    default: m.ForumsHub,
  })),
);
const AIHubPage = lazy(() =>
  import("./components/archive/AIHub.tsx").then((m) => ({ default: m.AIHub })),
);
const DropDetailPage = lazy(() =>
  import("./pages/DropDetailPage.tsx").then((m) => ({ default: m.DropDetailPage })),
);
const UnlockPage = lazy(() =>
  import("./pages/UnlockPage.tsx").then((m) => ({ default: m.UnlockPage })),
);
const PublicTagPage = lazy(
  () => import("./pages/PublicTagPage.tsx").then((m) => ({ default: m.default })),
);
const GridModulePage = lazy(() =>
  import("./components/archive/GridModules.tsx").then((m) => ({
    default: m.GridModulePage,
  })),
);
const UserDirectoryPage = lazy(() =>
  import("./pages/UserDirectoryPage.tsx").then((m) => ({ default: m.UserDirectoryPage })),
);
// PWA entry points handed to us by the OS (manifest share_target and
// protocol_handlers). Both are public routes: each one stages its payload and
// forwards into the app, so a signed-out share survives the auth detour.
const ShareTargetPage = lazy(() => import("./pages/ShareTargetPage.tsx"));
const PwaOpenPage = lazy(() => import("./pages/PwaOpenPage.tsx"));

// PWA: register the offline-capable service worker.
//
// `updateViaCache: "none"` makes the browser revalidate sw.js itself, so a
// deploy is picked up on the next load instead of after the HTTP cache expires;
// the worker's own build-id cache names do the rest.
// Installed binaries (APK / IPA / desktop .exe) already ship every asset on
// disk, so they must not stack an HTTP cache on top of the package: a stale
// service worker would be the one way an updated installer could still render
// an old build. Only a network origin registers a worker.
const isNativeShell =
  window.Capacitor?.isNativePlatform?.() === true ||
  window.archiveDesktop?.kind === "electron";

if (!isNativeShell && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((registration) => {
        // A waiting worker means this build is newer: switch over now rather
        // than on some future cold start.
        registration.waiting?.postMessage({ type: "SKIP_WAITING" });
        registration.addEventListener("updatefound", () => {
          registration.installing?.addEventListener("statechange", (event) => {
            if ((event.target as ServiceWorker).state === "installed") {
              registration.waiting?.postMessage({ type: "SKIP_WAITING" });
            }
          });
        });
      })
      .catch(() => {
        /* offline support is best-effort */
      });
  });
}

// PWA share target: the OS posts to `/api/share` (files) or opens
// `/share?title=…&text=…&url=…` (a plain link). Staging the payload here —
// before React mounts — means it survives the mount order and the auth detour,
// and the composer picks it up wherever the user lands.
if (!stageDocumentShareIntake() && window.location.pathname === "/share") {
  const shared = new URLSearchParams(window.location.search);
  stagePwaIntake({
    source: "share",
    title: shared.get("title") ?? undefined,
    text: shared.get("text") ?? undefined,
    url: shared.get("url") ?? undefined,
  });
}

/** Guards the one-time reload after a relayed session is applied. */
const RELAY_RELOAD_KEY = "archive.session.relayed";

/** Remembers a dismissed cross-host session handoff banner. */
const HANDOFF_DISMISSED_KEY = "archive.session.handoff-dismissed";

// Simple loading fallback for route transitions
function RouteLoading() {
  return (
    <div className="min-h-dvh flex items-center justify-center">
      <div className="animate-pulse text-muted-foreground">Loading...</div>
    </div>
  );
}

/** Silent error boundary — if VlyToolbar crashes it renders nothing instead of
 *  crashing the whole app (e.g. hook errors in the browser runtime). */
class ToolbarErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: Error) {
    console.warn("[VlyToolbar] Caught error, toolbar disabled:", err.message);
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

/** Hard guard so runtime errors never leave the preview as a blank page. */
class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string; stack: string }
> {
  state = { hasError: false, message: "", stack: "" };
  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error.message || "Unknown runtime error",
      stack: error.stack || "",
    };
  }
  componentDidCatch(err: Error) {
    console.error("[Preview] Root crash:", err);
  }
  render() {
    if (this.state.hasError) {
      // A calm, on-theme recovery screen — never a raw red stack trace in the
      // user's face. The technical detail stays collapsed for debugging.
      return (
        <div className="min-h-dvh flex items-center justify-center bg-background text-foreground p-6">
          <div className="max-w-md text-center">
            <p className="text-sm font-semibold tracking-tight">
              The Archive hit a snag
            </p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Something interrupted that screen. Reloading usually clears it —
              your session and drops are untouched.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg border border-border bg-primary/10 px-4 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
            >
              Reload
            </button>
            {(this.state.message || this.state.stack) && (
              <details className="mt-4 text-left">
                <summary className="cursor-pointer text-[10px] uppercase tracking-[0.2em] text-muted-foreground/70">
                  Technical details
                </summary>
                <pre className="mt-2 max-h-40 overflow-auto rounded border border-border/60 p-2 text-[10px] leading-4 text-muted-foreground/80 whitespace-pre-wrap">
                  {this.state.message}
                  {this.state.stack ? `\n\n${this.state.stack}` : ""}
                </pre>
              </details>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Auto-session persistence: a returning signed-in user never sees the Launch
 * screen again — they are routed straight into the Archive dashboard.
 * `undefined` while the session check is in flight, `null` when signed out.
 */
function AutoHome() {
  const user = useQuery(api.users.currentUser);
  if (user === undefined) return <RouteLoading />;
  if (user) return <Navigate to="/dashboard" replace />;
  return <Landing />;
}

// Session migration, step 1 of 2.
//
// A session handed over from another Archive host arrives in the URL fragment.
// This runs at module scope — before Convex Auth initializes — so the migrated
// token is already in localStorage when the provider reads it, and the user
// lands signed in instead of being bounced to /auth.
//
// Convex is the single source of truth for identity and records, so nothing but
// the local token has to move between the deployment hosts.
try {
  consumeSessionHandoffFromUrl();
} catch {
  /* a malformed or absent fragment is simply ignored */
}

// Fallback-aware: a Vercel deploy without VITE_CONVEX_URL still boots instead
// of throwing on a `undefined` client URL (which blanks the whole preview).
const convex = new ConvexReactClient(CONVEX_URL);



function RouteSyncer() {
  const location = useLocation();
  useEffect(() => {
    window.parent.postMessage(
      { type: "iframe-route-change", path: location.pathname },
      "*",
    );
  }, [location.pathname]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.data?.type === "navigate") {
        if (event.data.direction === "back") window.history.back();
        if (event.data.direction === "forward") window.history.forward();
      }
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  return null;
}

/**
 * Signed-in users on a non-primary host get a one-click move to the primary
 * Archive host with their session attached (see `buildSessionHandoffUrl`).
 * Self-hides on the canonical host and whenever nobody is signed in, and it can
 * be dismissed for the rest of the browser session.
 */
function SessionHandoffBanner() {
  const { isAuthenticated } = useConvexAuth();
  const [dismissed, setDismissed] = useState(
    sessionStorage.getItem(HANDOFF_DISMISSED_KEY) === "1",
  );

  if (!isAuthenticated || dismissed) return null;
  const href = buildSessionHandoffUrl("/dashboard");
  if (!href) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-full border border-border bg-background/95 px-3 py-2 text-[11px] shadow-lg backdrop-blur">
      <a href={href} className="font-semibold text-primary hover:underline">
        Continue signed in on thearchiveapp.vercel.app →
      </a>
      <button
        type="button"
        aria-label="Dismiss"
        className="text-muted-foreground hover:text-foreground"
        onClick={() => {
          sessionStorage.setItem(HANDOFF_DISMISSED_KEY, "1");
          setDismissed(true);
        }}
      >
        ✕
      </button>
    </div>
  );
}

/**
 * Session migration, step 2 of 2.
 *
 * Accepts a session pushed by another Archive host over `postMessage`. Convex
 * Auth reads its tokens during initialization, so once a relayed session has
 * been written we reload exactly once to pick it up — preserving the account,
 * role and records instead of stranding the user on the signed-out screen.
 */
function CrossDomainSessionBootstrap() {
  useEffect(() => {
    const stop = installSessionRelayListener(() => {
      if (sessionStorage.getItem(RELAY_RELOAD_KEY)) return;
      sessionStorage.setItem(RELAY_RELOAD_KEY, "1");
      window.location.reload();
    });
    return stop;
  }, []);

  return null;
}


createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RootErrorBoundary>
      <ToolbarErrorBoundary>
        <VlyToolbar />
      </ToolbarErrorBoundary>
      <ConvexAuthProvider client={convex}>
        <ThemeProvider>
        <AccountProvider>
        <BrowserRouter>
          <RouteSyncer />
          <CrossDomainSessionBootstrap />
          <SessionHandoffBanner />
          {/* Section 4: while locked this covers and disables the whole app. */}
          <PanicLockGate />
          {/* Section 1d: force-logout + local purge if this account was wiped. */}
          <WipedGuard />
          {/* Guest sessions are session-bound: wipe on unload and on the next
              document load. */}
          <GuestSessionGuard />
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<AutoHome />} />
              <Route path="/ghost/:tag" element={<GhostDropPage />} />
              <Route path="/public/:tag" element={<PublicTagPage />} />
              <Route
                path="/unlock"
                element={
                  <RequireAuth>
                    <UnlockPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/auth"
                element={<AuthPage redirectAfterAuth="/dashboard" />}
              />
              {/* OS share sheet → composer (see share_target in the manifest). */}
              <Route path="/share" element={<ShareTargetPage />} />
              {/* web+archive:// deep links (see protocol_handlers). */}
              <Route path="/open" element={<PwaOpenPage />} />
              <Route
                path="/dashboard"
                element={
                  <RequireAuth>
                    <AppDashboard />
                  </RequireAuth>
                }
              >
                <Route index element={<FeedPage />} />
                <Route path="messages" element={<MessagesPage />} />
                <Route path="messages/:tag" element={<MessagesPage />} />
                <Route path="reserve" element={<ReservePage />} />
                {/* Nina Project — the module's permanent home. */}
                <Route path="nina" element={<GhostInboxPage />} />
                {/* Every Grid tile resolves to a mounted view. */}
                <Route path="modules/:module" element={<GridModulePage />} />
                <Route path="users" element={<UserDirectoryPage />} />
                {/* Legacy/deep-link aliases — a stale bookmark never 404s. */}
                <Route path="ghost" element={<Navigate to="/dashboard/nina" replace />} />
                <Route path="ghost-inbox" element={<Navigate to="/dashboard/nina" replace />} />
                <Route path="cerebro" element={<Navigate to="/dashboard/tools/cerebro" replace />} />
                <Route path="vfx" element={<Navigate to="/dashboard/modules/vfx" replace />} />
                <Route path="audio" element={<Navigate to="/dashboard/modules/audio" replace />} />
                <Route path="logs" element={<Navigate to="/dashboard/modules/logs" replace />} />
                <Route path="pin" element={<Navigate to="/dashboard/modules/pin" replace />} />
                <Route path="analytics" element={<Navigate to="/dashboard/modules/analytics" replace />} />
                <Route path="stats" element={<Navigate to="/dashboard/modules/analytics" replace />} />
                <Route path="api" element={<Navigate to="/dashboard/modules/api" replace />} />
                <Route path="trash" element={<Navigate to="/dashboard/master" replace />} />
                <Route path="tools/pdf" element={<PdfToolPage />} />
                <Route path="tools/cerebro" element={<CerebroStudio />} />
                <Route path="tools/radar" element={<RadarDrop />} />
                <Route path="tools/shield" element={<StegoShield />} />
                <Route path="community" element={<CommunityPage />} />
                <Route path="ai" element={<AIHubPage />} />
                <Route path="forums" element={<ForumsHubPage />} />
                <Route path="themes" element={<ThemesPage />} />
                <Route path="master" element={<MasterDashboardPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="drop/:postId" element={<DropDetailPage />} />
                <Route path="u/:tag" element={<ProfilePage />} />
                {/* Unknown dashboard URL → back to The Grid, never a 404. */}
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Route>
              {/* Unknown public URL → home. A signed-in user is sent on to the
                  dashboard by `AutoHome`, so this never strands anyone. */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
        <AddAccountModal />
        <Toaster />
        </AccountProvider>
        </ThemeProvider>
      </ConvexAuthProvider>
    </RootErrorBoundary>
  </StrictMode>,
);
