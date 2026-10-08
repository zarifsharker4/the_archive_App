import '@vly-ai/integrations';
import { Toaster } from "@/components/ui/sonner";
import { RequireAuth } from "@/components/RequireAuth";
import { ThemeProvider } from "@/lib/theme-provider";
import { AccountProvider } from "@/lib/account-context";
import { AddAccountModal } from "@/components/archive/AddAccountModal";
import { PanicLockGate } from "@/components/archive/PanicLock";
import { WipedGuard } from "@/components/archive/WipedGuard";
import { VlyToolbar } from "../vly-toolbar-readonly.tsx";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { CONVEX_URL } from "@/lib/convex-url";
import { useQuery } from "convex/react";
import { ConvexReactClient } from "convex/react";
import { api } from "./convex/_generated/api";
import React, { StrictMode, useEffect, lazy, Suspense, useRef } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import "./index.css";

import {
  applyBootstrapIfFresh,
  readBootstrapReceipt,
  installSessionRelayListener,
  type SessionBootstrapPayload,
} from "@/lib/cross-domain-session";
import { importSessionSnapshot } from "@/lib/accounts";
import type { PortableSessionSnapshot } from "@/lib/accounts";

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
  import("./pages/UserDirectoryPage.tsx").then((m) => ({
    default: m.UserDirectoryPage,
  })),
);


// PWA: register the offline-capable service worker (network-first).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* offline support is best-effort */
    });
  });
}

// Simple loading fallback for route transitions
function RouteLoading() {
  return (
    <div className="min-h-screen flex items-center justify-center">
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
      return (
        <div className="min-h-screen flex items-center justify-center bg-background text-foreground p-6">
          <div className="max-w-lg text-center">
            <p className="text-sm font-semibold">Preview runtime error</p>
            <p className="mt-2 text-xs text-muted-foreground break-words">
              {this.state.message}
            </p>
            {this.state.stack && (
              <pre className="mt-3 text-left text-[10px] leading-4 text-muted-foreground/80 max-h-40 overflow-auto rounded border border-border/60 p-2">
                {this.state.stack}
              </pre>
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
 * Cross-domain session bootstrap for the new deployment host.
 *
 * When the app first renders on the new host, this listener applies any
 * freshly relayed session that arrived from the legacy/current host, so the
 * user is signed in immediately instead of being sent back to /auth.
 */
function CrossDomainSessionBootstrap() {
  const applied = useRef(false);
  const didMount = useRef(false);

  useEffect(() => {
    if (didMount.current) return;
    didMount.current = true;

    // 1) If a bootstrap was already applied earlier in this load (for example
    //    by our own early-bootstrapper), re-import the snapshot now so the
    //    local account registry reflects the relayed role.
    const receipt = readBootstrapReceipt();
    if (receipt.identity && receipt.appliedAt != null) {
      const snapshot = {
        jwt: "",
        role: receipt.identity.role,
        lastUsedAt: receipt.identity.lastUsedAt,
      } as const;
      // The JWT itself was already written by applyBootstrapIfFresh when the
      // relay arrived; here we only restore the role metadata.
      importSessionSnapshot(snapshot, receipt.identity.id);
      applied.current = true;
    }

    // 2) Listen for future relayed bootstraps from the legacy/current host.
    const cleanup = installSessionRelayListener((identity) => {
      const snapshot = {
        jwt: "",
        role: identity.role,
        lastUsedAt: identity.lastUsedAt,
      } as const;
      importSessionSnapshot(snapshot, identity.id);
      applied.current = true;
    });

    // 3) Also accept any bootstrap that was sent before this hook mounted
    //    (e.g. a postMessage dispatched during the page load flash).
    //    We do this by re-checking the message bus for the known payload shape
    //    only once, immediately.
    function handleEarly(event: MessageEvent) {
      const data = event.data as unknown;
      if (!data || typeof data !== "object") return;
      const payload = data as SessionBootstrapPayload;
      if (payload.kind !== "archive-session-bootstrap") return;
      if (!["https://thearchiveapp.vercel.app", "http://localhost:3000"].includes(event.origin)) return;
      const result = applyBootstrapIfFresh(payload);
      if (result.applied && result.identity) {
        const snapshot = {
          jwt: payload.jwt,
          role: result.identity.role,
          lastUsedAt: result.identity.lastUsedAt,
        } as const;
        importSessionSnapshot(snapshot, result.identity.id);
        applied.current = true;
      }
    }

    window.addEventListener("message", handleEarly);
    return () => {
      window.removeEventListener("message", handleEarly);
      cleanup();
    };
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
          {/* Section 4: while locked this covers and disables the whole app. */}
          <PanicLockGate />
          {/* Section 1d: force-logout + local purge if this account was wiped. */}
          <WipedGuard />
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<AutoHome />} />
              <Route path="/ghost/:tag" element={<GhostDropPage />} />
              <Route path="/public/:tag" element={<PublicTagPage />} />
              <Route
                path="/unlock"
                element={
                  <RequireAuth
                    title="Sign in to redeem your Pro link"
                    description="Referral links can only be redeemed by a signed-in account."
                  >
                    <UnlockPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/auth"
                element={<AuthPage redirectAfterAuth="/dashboard" />}
              />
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
                {/* The Nina Project — the module's permanent home. */}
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
