import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { Suspense, useEffect } from "react";
import { useQuery } from "convex/react";
import { ConvexReactClient } from "convex/react";
import { api } from "./convex/_generated/api";
import { StrictMode } from "react";
import * as React from "react";
import { createRoot } from "react-dom/client";

import "./index.css";
import "../vly-toolbar-readonly.tsx";
import { Toaster } from "@/components/ui/sonner";
import { RequireAuth } from "@/components/RequireAuth";
import { ThemeProvider } from "@/lib/theme-provider";
import { AccountProvider } from "@/lib/account-context";
import { AccountProvider as ArchiveAccountProvider } from "@/AccountContext";
import { AddAccountModal } from "@/components/archive/AddAccountModal";
import { PanicLockGate } from "@/components/archive/PanicLock";
import { TalismanKnockLockGate } from "@/components/archive/TalismanKnockLock";
import { WipedGuard } from "@/components/archive/WipedGuard";
import { VlyToolbar } from "../vly-toolbar-readonly.tsx";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { CONVEX_URL } from "@/lib/convex-url";

import Landing from "./pages/Landing";
import AuthPage from "./pages/Auth";
import { AppDashboard } from "./pages/ArchivePages";
import { FeedPage } from "./pages/ArchivePages";
import { ProfilePage } from "./pages/ArchivePages";
import { ReservePage } from "./pages/ArchivePages";
import { GhostInboxPage } from "./pages/ArchivePages";
import { PdfToolPage } from "./pages/ArchivePages";
import GhostDropPage from "./pages/GhostDropPage";
import { CommunityPage } from "./pages/CommunityPage";
import { SettingsHub } from "./components/archive/SettingsHub";
import { CerebroStudio } from "./components/archive/CerebroStudio";
import { RadarDrop } from "./components/archive/RadarDrop";
import { StegoShield } from "./components/archive/StegoShield";
import { ThemesTab } from "./components/archive/ThemesTab";
import { MasterDashboard } from "./components/archive/MasterDashboard";
import { ForumsHub } from "./components/archive/ForumsHub";
import { AIHub } from "./components/archive/AIHub";
import { GridModulePage } from "./components/archive/GridModules";
import { UserDirectoryPage } from "./pages/UserDirectoryPage";

import { DropDetailPage } from "./pages/DropDetailPage";
import { UnlockPage } from "./pages/UnlockPage";
import NotFound from "./pages/NotFound";
import { DirectMessages } from "./DirectMessages";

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

/** Auto-session persistence: a returning signed-in user never sees the Launch
 *  screen again — they are routed straight into the Archive dashboard.
 *  `undefined` while the session check is in flight, `null` when signed out. */
function AutoHome() {
  const user = useQuery(api.users.currentUser);
  if (user === undefined) return <RouteLoading />;
  if (user) return <Navigate to="/dashboard" replace />;
  return <Landing />;
}

// Fallback-aware: a deploy without VITE_CONVEX_URL still boots and connects.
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RootErrorBoundary>
      <ToolbarErrorBoundary>
        <VlyToolbar />
      </ToolbarErrorBoundary>
      <ConvexAuthProvider client={convex}>
        <ThemeProvider>
          <AccountProvider>
            <ArchiveAccountProvider>
              <BrowserRouter>
                <RouteSyncer />
                {/* Section 4: while locked this covers and disables the whole app. */}
                <PanicLockGate />
                {/* Section 1d: force-logout + local purge if this account was wiped. */}
                <WipedGuard />
                {/* Section 5: talisman pattern-knock gate before the router. */}
                <TalismanKnockLockGate />
                <Suspense fallback={<RouteLoading />}>
                  <Routes>
                    <Route path="/" element={<AutoHome />} />
                    <Route path="/ghost/:tag" element={<GhostDropPage />} />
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
                      element={
                        <RequireAuth redirectImmediately>
                          <AuthPage redirectAfterAuth="/dashboard" />
                        </RequireAuth>
                      }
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
                      <Route
                        path="messages"
                        element={
                          <Suspense fallback={<RouteLoading />}>
                            <DirectMessages />
                          </Suspense>
                        }
                      />
                      <Route
                        path="messages/:tag"
                        element={
                          <Suspense fallback={<RouteLoading />}>
                            <DirectMessages />
                          </Suspense>
                        }
                      />
                      <Route path="reserve" element={<ReservePage />} />
                      <Route path="ghost" element={<GhostInboxPage />} />
                      <Route path="users" element={<UserDirectoryPage />} />
                      <Route
                        path="modules/:module"
                        element={
                          <Suspense fallback={<RouteLoading />}>
                            <GridModulePage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="ai"
                        element={
                          <Suspense fallback={<RouteLoading />}>
                            <AIHub />
                          </Suspense>
                        }
                      />
                      <Route path="tools/pdf" element={<PdfToolPage />} />
                      <Route
                        path="tools/cerebro"
                        element={
                          <Suspense fallback={<RouteLoading />}>
                            <CerebroStudio />
                          </Suspense>
                        }
                      />
                      <Route
                        path="tools/radar"
                        element={
                          <Suspense fallback={<RouteLoading />}>
                            <RadarDrop />
                          </Suspense>
                        }
                      />
                      <Route
                        path="tools/shield"
                        element={
                          <Suspense fallback={<RouteLoading />}>
                            <StegoShield />
                          </Suspense>
                        }
                      />
                      <Route path="community" element={<CommunityPage />} />
                      <Route path="forums" element={<ForumsHub />} />
                      <Route path="themes" element={<ThemesTab />} />
                      <Route path="master" element={<MasterDashboard />} />
                      <Route path="settings" element={<SettingsHub />} />
                      <Route path="drop/:postId" element={<DropDetailPage />} />
                      <Route path="u/:tag" element={<ProfilePage />} />
                      {/* Unknown dashboard URL → back to The Grid, never a 404.
                          A signed-in user who lands on a stale/bookmarked path
                          keeps their session and sees the console. */}
                      <Route path="*" element={<Navigate to="/dashboard" replace />} />
                    </Route>
                    <Route
                      path="*"
                      element={
                        <Suspense fallback={<RouteLoading />}>
                          <NotFound />
                        </Suspense>
                      }
                    />
                  </Routes>
                </Suspense>
              </BrowserRouter>
              <AddAccountModal />
              <Toaster />
            </ArchiveAccountProvider>
          </AccountProvider>
        </ThemeProvider>
      </ConvexAuthProvider>
    </RootErrorBoundary>
  </StrictMode>,
);

// Bridge: `import "@/App"` from a framework that wants a configureClient/browser
// entrypoint. Keep this file the single render root.
export {};
