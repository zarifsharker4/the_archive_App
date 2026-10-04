import "@vly-ai/integrations";
import { Toaster } from "@/components/ui/sonner";
import { RequireAuth } from "@/components/RequireAuth";
import { ThemeProvider } from "@/lib/theme-provider";
import { AccountProvider } from "@/lib/account-context";
import { AccountProvider as ArchiveAccountProvider } from "@/AccountContext";
import { AddAccountModal } from "@/components/archive/AddAccountModal";
import { PanicLockGate } from "@/components/archive/PanicLock";
import { WipedGuard } from "@/components/archive/WipedGuard";
import { VlyToolbar } from "../vly-toolbar-readonly.tsx";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { useQuery } from "convex/react";
import { ConvexReactClient } from "convex/react";
import { api } from "./convex/_generated/api";
import { StrictMode, Suspense, useEffect } from "react";
import * as React from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { lazy } from "react";
import { createRoot } from "react-dom/client";

import "./index.css";

// Lazy load route components for better code splitting
const Landing = lazy(() => import("./pages/Landing.tsx"));
const AuthPage = lazy(() => import("./pages/Auth.tsx"));
const AppDashboard = lazy(() =>
  import("./pages/ArchivePages.tsx").then((m) => ({ default: (m.AppDashboard as React.ComponentType) })),
);
const FeedPage = lazy(() =>
  import("./pages/ArchivePages.tsx").then((m) => ({ default: (m.FeedPage as React.ComponentType) })),
);
const MessagesPage = lazy(() =>
  import("./pages/ArchivePages.tsx").then((m) => ({ default: (m.MessagesPage as React.ComponentType) })),
);
const ProfilePage = lazy(() =>
  import("./pages/ArchivePages.tsx").then((m) => ({ default: (m.ProfilePage as React.ComponentType) })),
);
const ReservePage = lazy(() =>
  import("./pages/ArchivePages.tsx").then((m) => ({ default: (m.ReservePage as React.ComponentType) })),
);
const GhostInboxPage = lazy(() =>
  import("./pages/ArchivePages.tsx").then((m) => ({ default: (m.GhostInboxPage as React.ComponentType) })),
);
const PdfToolPage = lazy(() =>
  import("./pages/ArchivePages.tsx").then((m) => ({ default: (m.PdfToolPage as React.ComponentType) })),
);
const GhostDropPage = lazy(() => import("./pages/GhostDropPage.tsx"));
const CommunityPage = lazy(() =>
  import("./pages/CommunityPage.tsx").then((m) => ({ default: (m.CommunityPage as React.ComponentType) })),
);
const SettingsPage = lazy(() =>
  import("./components/archive/SettingsHub.tsx").then((m) => ({ default: (m.SettingsHub as React.ComponentType) })),
);
const ThemesPage = lazy(() =>
  import("./components/archive/ThemesTab.tsx").then((m) => ({ default: (m.ThemesTab as React.ComponentType) })),
);
const MasterDashboardPage = lazy(() =>
  import("./components/archive/MasterDashboard.tsx").then((m) => ({ default: (m.MasterDashboard as React.ComponentType) })),
);
const DropDetailPage = lazy(() => import("./pages/DropDetailPage.tsx").then((m) => ({ default: (m.DropDetailPage as React.ComponentType) })));
const UnlockPage = lazy(() => import("./pages/UnlockPage.tsx").then((m) => ({ default: (m.UnlockPage as React.ComponentType) })));
const NotFound = lazy(() => import("./pages/NotFound.tsx").then((m) => ({ default: (m.default as React.ComponentType) })));
const AuthRouter = lazy(() => import("./AuthRouter.tsx").then((m) => ({ default: (m.AuthRouter as React.ComponentType) })));
const DirectMessages = lazy(() => import("./DirectMessages.tsx").then((m) => ({ default: (m.DirectMessages as React.ComponentType) })));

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

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string);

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
                      <Route path="tools/pdf" element={<PdfToolPage />} />
                      <Route path="community" element={<CommunityPage />} />
                      <Route path="themes" element={<ThemesPage />} />
                      <Route path="master" element={<MasterDashboardPage />} />
                      <Route path="settings" element={<SettingsPage />} />
                      <Route path="drop/:postId" element={<DropDetailPage />} />
                      <Route path="u/:tag" element={<ProfilePage />} />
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
