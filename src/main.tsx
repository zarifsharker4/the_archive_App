import '@vly-ai/integrations';
import { Toaster } from "@/components/ui/sonner";
import { RequireAuth } from "@/components/RequireAuth";
import { ThemeProvider } from "@/lib/theme-provider";
import { AccountProvider } from "@/lib/account-context";
import { RealmProvider } from "@/components/realm/RealmProvider";
import { AddAccountModal } from "@/components/archive/AddAccountModal";
import { useAuth } from "@/hooks/use-auth";
import { isOwnerTag } from "@/lib/owner";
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
import { RefreshCw } from "lucide-react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import "./index.css";

import {
  buildSessionHandoffUrl,
  consumeSessionHandoffFromUrl,
  installSessionRelayListener,
} from "@/lib/cross-domain-session";
import { stageDocumentShareIntake, stagePwaIntake } from "@/lib/pwa-intake";
import {
  consumeSingleSessionCleared,
  installSingleSessionOnLoad,
  installSingleSessionUnloadCleanup,
} from "@/lib/single-session";
import { initPlatformSync } from "@/lib/platform";
import { initFirebaseAnalytics } from "@/lib/firebase";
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

// Firebase Analytics — feature-checked and failure-tolerant, so a WebView
// without the required APIs simply skips it. Authentication itself is
// initialised by `src/lib/firebase.ts` when its module first loads.
void initFirebaseAnalytics();

// Capacitor glue: Android's hardware/gesture back button (close overlay → step
// back → exit), registered once and a no-op in a browser tab or Electron.
installNativeShell();

// Lazy load route components for better code splitting
const Landing = lazy(() => import("./pages/Landing.tsx"));
const AuthPage = lazy(() => import("./pages/Auth.tsx"));
const MagicLinkPage = lazy(() => import("./pages/MagicLink.tsx"));
const AppDashboard = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.AppDashboard })));
const GridPage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.GridPage })));
const FeedPage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.FeedPage })));
// BEYOND THE GATE — public manifesto view. Its "Golden Brown" bed stops and
// rewinds on unmount, so leaving the page never leaks audio elsewhere.
const BeyondTheGatePage = lazy(() =>
  import("./components/archive/BeyondTheGate").then((m) => ({ default: m.BeyondTheGatePage })),
);
const MessagesPage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.MessagesPage })));
const ProfilePage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.ProfilePage })));
const ReservePage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.ReservePage })));
const GhostInboxPage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.GhostInboxPage })));
const ArchiveStudioPage = lazy(() => import("./pages/ArchivePages.tsx").then((m) => ({ default: m.ArchiveStudioPage })));
const CerebroStudio = lazy(() => import("./components/archive/CerebroStudio.tsx").then((m) => ({ default: m.CerebroStudio })));
// Notebook — the free, everyone notebook on The Grid. It supersedes the
// hidden Pro-only Voice Notebook (whose source and saved transcripts remain
// intact; `/dashboard/tools/voice` redirects here).
const Notebook = lazy(() =>
  import("./components/archive/Notebook.tsx").then((m) => ({
    default: m.Notebook,
  })),
);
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
// Vecna console — the Dungeon Master's Discord + media surface in The Grid.
// The component and every backend function behind it re-check the owner tag.
const VecnaConsolePage = lazy(() =>
  import("./components/archive/VecnaConsole").then((m) => ({
    default: m.VecnaConsole,
  })),
);

/**
 * Trash & Quarantine / Master Controls — Dungeon Master only.
 *
 * The tile is already hidden from every other account, and the backend queries
 * behind this page return empty lists for non-owners, but typing the URL used to
 * render an empty admin surface in a regular or Co-Owner account. Those accounts
 * are now sent straight back to The Grid.
 */
function MasterOnly({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  if (isLoading) {
    return (
      <div className="flex min-h-[40dvh] items-center justify-center text-muted-foreground">
        <RefreshCw className="size-5 animate-spin" />
      </div>
    );
  }
  if (!isOwnerTag(user?.tag)) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}
const ForumsHubPage = lazy(() =>
  import("./components/archive/ForumsHub.tsx").then((m) => ({
    default: m.ForumsHub,
  })),
);
const AIHubPage = lazy(() =>
  import("./components/archive/AIHub.tsx").then((m) => ({ default: m.AIHub })),
);
// Workspace — the fifth bottom-nav tab. Gathers the studios, Z Code and the
// Notebook that were previously scattered across the rail and The Grid.
const WorkspaceHubPage = lazy(() =>
  import("./components/archive/WorkspaceHub.tsx").then((m) => ({
    default: m.WorkspaceHub,
  })),
);
// The Workspace Vault — PIN + WebAuthn fingerprint/face unlock.
const LearnHubPage = lazy(() =>
  import("./components/archive/LearnHub.tsx").then((m) => ({ default: m.LearnHub })),
);

const VaultPage = lazy(() =>
  import("./components/archive/VaultPage.tsx").then((m) => ({ default: m.VaultPage })),
);
// Upside Mirror — the shadow profile paired with the standard one.
const UpsideMirrorPage = lazy(() =>
  import("./components/archive/UpsideMirror").then((m) => ({ default: m.UpsideMirror })),
);
// Dedicated Dungeon Master sign-in (/dungeonmaster): Secret Daily PIN plus the
// four-factor backdoor, both validated server-side before a session exists.
const DungeonMasterPage = lazy(() =>
  import("./pages/DungeonMaster.tsx").then((m) => ({ default: m.DungeonMasterPage })),
);
// Archive Coins hub — reached from its dedicated button in The Grid.
const CoinsHubPage = lazy(() =>
  import("./components/archive/CoinsPanel.tsx").then((m) => ({
    default: m.CoinsPanel,
  })),
);
// ── Hawkins cluster ────────────────────────────────────────────────────────
// The book library, the encrypted dead-drop vault, the codename room and the
// four Hawkins-side instruments. Each page owns its own data: books in Convex,
// the vault and the security log on this device.
const HawkinsArchivePage = lazy(() =>
  import("./components/archive/HawkinsArchive.tsx").then((m) => ({
    default: m.HawkinsArchive,
  })),
);
const RiftVaultPage = lazy(() =>
  import("./components/archive/RiftVault.tsx").then((m) => ({
    default: m.RiftVault,
  })),
);
// Cerebro Transmitter replaced Hawkins Signal / Mind Flayer Signal. The route
// path stays `/dashboard/signal` so old bookmarks and the Grid tile agree.
const CerebroTransmitterPage = lazy(() =>
  import("./components/archive/CerebroTransmitter.tsx").then((m) => ({
    default: m.CerebroTransmitter,
  })),
);
const VecnaClockPage = lazy(() =>
  import("./components/archive/VecnasClock.tsx").then((m) => ({
    default: m.VecnasClock,
  })),
);
const BreachAlertsPage = lazy(() =>
  import("./components/archive/BreachAlerts.tsx").then((m) => ({
    default: m.BreachAlerts,
  })),
);
const ArchiveChroniclesPage = lazy(() =>
  import("./components/archive/ArchiveChronicles.tsx").then((m) => ({
    default: m.ArchiveChronicles,
  })),
);
// The free all-documents reader: books from Hawkins Archive, a dropped file or
// a shared link all open here for reading, editing and signing on-device.
const DocumentReaderPage = lazy(() =>
  import("./components/archive/DocumentReader.tsx").then((m) => ({
    default: m.DocumentReader,
  })),
);

// Zcode terminal — the Pro/Ultra coding bay. The page carries the plan gate.
const ZcodeTerminalPage = lazy(() =>
  import("./components/archive/ZcodeTerminal.tsx").then((m) => ({
    default: m.ZcodeTerminal,
  })),
);
// Link-only invitation landing (`/invite/<token>`; `/?invite=<token>` is
// forwarded here by `InviteQueryBridge`). No PIN is ever involved.
const InviteRedeemPage = lazy(() =>
  import("./components/archive/InviteRedeem.tsx").then((m) => ({
    default: m.InviteRedeemPage,
  })),
);
const InviteQueryBridge = lazy(() =>
  import("./components/archive/InviteRedeem.tsx").then((m) => ({
    default: m.InviteQueryBridge,
  })),
);
// Harrington AI — the premium multimodal builder. The component itself is the
// Pro gate (it renders the upgrade surface for a free/non-Pro session), and
// `/ai/stream` refuses the provider server-side.
const HarringtonAIPage = lazy(() =>
  import("./components/archive/HarringtonAI.tsx").then((m) => ({
    default: m.HarringtonAI,
  })),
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
// Dedicated upside-down 404: any unknown public URL lands on the minimal error
// page instead of a silent redirect.
const NotFoundPage = lazy(() => import("./pages/NotFound.tsx"));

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
  // A deploy that swaps the worker must also swap the running page: without
  // this, an already-open tab keeps executing the previous JS bundle (and its
  // audio wiring) until the user navigates or reloads by hand. The reload only
  // fires for an update over an existing controller, never on first install.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadingForUpdate = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloadingForUpdate) return;
    reloadingForUpdate = true;
    window.location.reload();
  });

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

/**
 * Installed native shells never show cross-host handoff banners.
 * The APK / IPA / Electron WebView boots from packaged assets with no Vercel
 * host in play, so the "Continue signed in on thearchiveapp.vercel.app" toast
 * would be pure noise there — and the handoff fragment channel has no native
 * equivalent to switch to. The platform flag is read lazily so tests that
 * stub `window` keep working.
 */
function isInstalledNativeShell(): boolean {
  try {
    return (
      window.Capacitor?.isNativePlatform?.() === true ||
      (window as Window & { archiveDesktop?: { kind?: string } }).archiveDesktop
        ?.kind === "electron"
    );
  } catch {
    return false;
  }
}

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

/**
 * A deploy can remove a Convex function while a tab still runs the previous
 * bundle. Convex then answers `Could not find public function for '…'`, or the
 * browser fails to import a hashed chunk that no longer exists, and React
 * throws while rendering.
 *
 * Reloading into the same cache cannot fix that, so a stale-build error is
 * treated as an update signal: drop the service worker and its caches once,
 * then load the current build. A second failure in the same session stops the
 * automatic retry and offers the manual button instead, so a real crash can
 * never turn into a reload loop.
 */
const BUILD_RECOVERY_KEY = "archive.build.recovery";

const STALE_BUILD_HINTS = [
  "Could not find public function",
  "Could not find the public function",
  "Failed to fetch dynamically imported module",
  "error loading dynamically imported module",
  "Importing a module script failed",
  "ChunkLoadError",
];

function isStaleBuildError(message: string): boolean {
  return STALE_BUILD_HINTS.some((hint) => message.includes(hint));
}

async function recoverFromStaleBuild(): Promise<void> {
  try {
    const registrations = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    await Promise.all(registrations.map((registration) => registration.unregister()));
  } catch {
    /* no worker support: the reload below still gets the new build */
  }
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key.startsWith("the-archive-")).map((key) => caches.delete(key)),
      );
    }
  } catch {
    /* private mode or no CacheStorage */
  }
  const url = new URL(window.location.href);
  // A one-off query keeps any shared proxy from replaying the old document.
  url.searchParams.set("build", Date.now().toString(36));
  window.location.replace(url.toString());
}

/** True exactly once per session: the caller may start the automatic reload. */
function claimBuildRecovery(): boolean {
  try {
    if (sessionStorage.getItem(BUILD_RECOVERY_KEY)) return false;
    sessionStorage.setItem(BUILD_RECOVERY_KEY, "1");
    return true;
  } catch {
    return true;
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
    // An old bundle calling a function this deployment no longer has heals
    // itself once; the screen below then offers the manual update.
    if (isStaleBuildError(err.message) && claimBuildRecovery()) {
      void recoverFromStaleBuild();
    }
  }
  render() {
    if (this.state.hasError) {
      const staleBuild = isStaleBuildError(this.state.message);
      // A calm, on-theme recovery screen — never a raw red stack trace in the
      // user's face. The technical detail stays collapsed for debugging.
      return (
        <div className="min-h-dvh flex items-center justify-center bg-background text-foreground p-6">
          <div className="max-w-md text-center">
            <p className="text-sm font-semibold tracking-tight">
              {staleBuild ? "A new version of The Archive is live" : "The Archive hit a snag"}
            </p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              {staleBuild
                ? "This tab is still running an older build, so one of its requests no longer matches the server. Updating loads the current build — your session and drops are untouched."
                : "Something interrupted that screen. Reloading usually clears it — your session and drops are untouched."}
            </p>
            <button
              type="button"
              onClick={() => {
                if (staleBuild) {
                  void recoverFromStaleBuild();
                  return;
                }
                window.location.reload();
              }}
              className="mt-4 rounded-lg border border-border bg-primary/10 px-4 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
            >
              {staleBuild ? "Update and reload" : "Reload"}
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
 * Per-route crash recovery for the tool screens (Cerebro Studio, Radar, Shield,
 * the Archive Studio…).
 *
 * The old single "reload" snag screen was exactly what soft-locked non-premium
 * users on Cerebro Studio / Voice Notebook: a renderer crash — or a lazy chunk
 * that failed to import during a live swap — caught the crash, the only offered
 * action reloaded the *same* URL, which re-imported the *same* broken chunk and
 * re-mounted the guardian: an infinite loop on the same screen.
 *
 * This boundary is keyed by pathname, so:
 *   - navigating anywhere (or tapping "Back to The Grid") remounts it fresh
 *     and re-imports the route chunk — a full, verified state reset;
 *   - "Try again" remounts the crashed subtree without a page reload, so the
 *     screen recovers instantly whenever the failure was transient;
 *   - a non-premium visitor whose wiring is broken is never stranded — they can
 *     always reach the Grid, where Cerebro's own entitlement gate offers the
 *     upgrade prompt instead.
 */
class ToolRouteErrorBoundary extends React.Component<
  { children: React.ReactNode; onExitToGrid?: () => void },
  { hasError: boolean; message: string; nonce: number }
> {
  state = { hasError: false, message: "", nonce: 0 };
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || "Unknown runtime error" };
  }
  componentDidCatch(err: Error) {
    console.error("[ToolRoute] Screen crash:", err);
    // Same stale-build rule as the root boundary: update instead of retrying a
    // chunk or a Convex function that this deployment no longer ships.
    if (isStaleBuildError(err.message) && claimBuildRecovery()) {
      void recoverFromStaleBuild();
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-4 py-16 text-center">
          <span className="flex size-14 items-center justify-center rounded-full border border-border bg-card">
            <RefreshCw className="size-6 text-muted-foreground" />
          </span>
          <h1 className="text-xl font-black tracking-tight">
            The Archive — screen interrupted
          </h1>
          <p className="max-w-sm text-sm leading-6 text-muted-foreground">
            That screen stopped mid-load. Its layout state was reset, and you can
            try it again — or step back to The Grid, where every module stays
            reachable.
          </p>
          <button
            type="button"
            className="glow-cyan mt-1 font-bold"
            onClick={() =>
              this.setState((prev) => ({
                hasError: false,
                message: "",
                nonce: prev.nonce + 1,
              }))
            }
          >
            <RefreshCw className="mr-2 inline size-3.5" /> Try again
          </button>
          <button
            type="button"
            className="mt-1 text-muted-foreground underline hover:text-foreground"
            onClick={() => this.props.onExitToGrid?.()}
          >
            Back to The Grid
          </button>
          {this.state.message && (
            <pre className="mt-2 max-h-32 max-w-full overflow-auto rounded border border-border/60 p-2 text-left text-[10px] leading-4 text-muted-foreground/80">
              {this.state.message}
            </pre>
          )}
        </div>
      );
    }
    // `nonce` remounts the subtree on retry, so any corrupted screen state is
    // rebuilt from scratch and the gate (Cerebro / Voice Notebook locks) can
    // re-evaluate with a clean, fully reactive render pass.
    return (
      <ToolRouteBoundaryKey nonce={this.state.nonce}>{this.props.children}</ToolRouteBoundaryKey>
    );
  }
}

function ToolRouteBoundaryKey({ nonce, children }: { nonce: number; children: React.ReactNode }) {
  return <div key={nonce}>{children}</div>;
}

/** Wraps one tool route with its own recovery shell (see the class above). */
function ToolRoute({ toolKey, children }: { toolKey: string; children: React.ReactNode }) {
  const navigate = useNavigate();
  return (
    <ToolRouteErrorBoundary key={toolKey} onExitToGrid={() => navigate("/dashboard", { replace: true })}>
      {children}
    </ToolRouteErrorBoundary>
  );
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

// Single Session Mode, step 1 of 2.
//
// Same timing rule as the handoff above: this runs before `ConvexAuthProvider`
// initialises, so a visitor who switched Single Session Mode on is signed out
// of the stored token *before* anything reads it. The flag is consumed by
// `SingleSessionExit` below, which sends them to the landing page.
installSingleSessionOnLoad();

// Single Session Mode, unload half: when the mode is on, the stored session is
// dropped the moment the document is closed or unloaded, so closing the website
// is what ends the session — not some later visit.
installSingleSessionUnloadCleanup();

/**
 * Single Session Mode, step 2 of 2.
 *
 * When the load-time sweep dropped a session, route to the landing page once.
 * Both the token removal and the route are needed: without the route the
 * visitor would sit on a stale dashboard URL until the auth guard reacted.
 */
function SingleSessionExit() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!consumeSingleSessionCleared()) return;
    navigate("/", { replace: true });
  }, [navigate]);
  return null;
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
  // Native APK/IPA/Electron shells: no cross-host handoff, so no banner — the
  // packaged app already boots signed in; a Vercel redirect row is noise and
  // once sent the user through a browser sign-in flow that the shell never
  // controls (the "Continue sign in on Vercel" popup).
  if (isInstalledNativeShell()) return null;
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
        <RealmProvider>
        <AccountProvider>
        <BrowserRouter>
          <RouteSyncer />
          <SingleSessionExit />
          <CrossDomainSessionBootstrap />
          <SessionHandoffBanner />
          {/* Section 1d: force-logout + local purge if this account was wiped. */}
          <WipedGuard />
          {/* Guest sessions are session-bound: wipe on unload and on the next
              document load. */}
          <GuestSessionGuard />
          {/* `?invite=<token>` → `/invite/<token>` so a shared link always
              lands on the claim screen. */}
          <Suspense fallback={null}>
            <InviteQueryBridge />
          </Suspense>
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<AutoHome />} />
              <Route path="/ghost/:tag" element={<GhostDropPage />} />
              <Route path="/public/:tag" element={<PublicTagPage />} />
              <Route
                path="/unlock"
                element={
                  // A PIN-unlock surface has nothing to show a session-less
                  // visitor, so it sends them back to the landing page instead
                  // of minting a Guest session — and never to `/auth`.
                  <RequireAuth guestAccess={false}>
                    <UnlockPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/auth"
                element={<AuthPage redirectAfterAuth="/dashboard" />}
              />
              {/* Dedicated Dungeon Master sign-in — public by design: the PIN
                  or the backdoor factors are checked server-side first. */}
              <Route path="/dungeonmaster" element={<DungeonMasterPage />} />
              {/* Passwordless magic link: <APP_URL>/auth/magic?token=<TOKEN>. */}
              <Route
                path="/auth/magic"
                element={<MagicLinkPage redirectAfterAuth="/dashboard" />}
              />
              {/* OS share sheet → composer (see share_target in the manifest). */}
              <Route path="/share" element={<ShareTargetPage />} />
              {/* web+archive:// deep links (see protocol_handlers). */}
              <Route path="/open" element={<PwaOpenPage />} />
              <Route path="/beyond-the-gate" element={<BeyondTheGatePage />} />
              {/* Link-only invitation — opening it applies Pro/Ultra at once. */}
              <Route path="/invite/:token" element={<InviteRedeemPage />} />
              <Route
                path="/dashboard"
                element={
                  <RequireAuth>
                    <AppDashboard />
                  </RequireAuth>
                }
              >
                <Route index element={<GridPage />} />
                {/* The Feed is its own view: posts, text notes and any file. */}
                <Route path="feed" element={<FeedPage />} />
                <Route path="messages" element={<MessagesPage />} />
                <Route path="messages/:tag" element={<MessagesPage />} />
                <Route path="reserve" element={<ReservePage />} />
                {/* Nina Project — the module's permanent home. */}
                <Route path="nina" element={<GhostInboxPage />} />
                {/* The retired Audio Command module has no surface anymore;
                    a stale bookmark lands back on The Grid cleanly. */}
                <Route
                  path="modules/audio"
                  element={<Navigate to="/dashboard" replace />}
                />
                {/* Every Grid tile resolves to a mounted view. */}
                <Route path="modules/:module" element={<GridModulePage />} />
                <Route path="users" element={<UserDirectoryPage />} />
                {/* Legacy/deep-link aliases — a stale bookmark never 404s. */}
                <Route path="ghost" element={<Navigate to="/dashboard/nina" replace />} />
                <Route path="ghost-inbox" element={<Navigate to="/dashboard/nina" replace />} />
                <Route path="cerebro" element={<Navigate to="/dashboard/tools/cerebro" replace />} />
                <Route path="vfx" element={<Navigate to="/dashboard/tools/cerebro" replace />} />
                <Route path="logs" element={<Navigate to="/dashboard/modules/logs" replace />} />
                <Route path="pin" element={<Navigate to="/dashboard/modules/pin" replace />} />
                <Route path="analytics" element={<Navigate to="/dashboard/modules/analytics" replace />} />
                <Route path="stats" element={<Navigate to="/dashboard/modules/analytics" replace />} />
                <Route path="api" element={<Navigate to="/dashboard/modules/api" replace />} />
                <Route path="trash" element={<Navigate to="/dashboard/master" replace />} />
                <Route path="tools/studio" element={<ToolRoute toolKey="studio"><ArchiveStudioPage /></ToolRoute>} />
                <Route path="tools/pdf" element={<Navigate to="/dashboard/tools/studio" replace />} />
                <Route path="tools/cerebro" element={<ToolRoute toolKey="cerebro"><CerebroStudio /></ToolRoute>} />
                {/* Notebook — free notes, voice dictation and AI cleanup. */}
                <Route path="tools/notebook" element={<ToolRoute toolKey="notebook"><Notebook /></ToolRoute>} />
                {/* The old Voice Notebook entry now lands on the Notebook;
                    its Pro component and every saved transcript stay intact. */}
                <Route path="tools/voice" element={<Navigate to="/dashboard/tools/notebook" replace />} />
                <Route path="tools/harrington" element={<ToolRoute toolKey="harrington"><HarringtonAIPage /></ToolRoute>} />
                <Route path="tools/zcode" element={<ZcodeTerminalPage />} />
                <Route path="tools/radar" element={<ToolRoute toolKey="radar"><RadarDrop /></ToolRoute>} />
                <Route path="tools/shield" element={<ToolRoute toolKey="shield"><StegoShield /></ToolRoute>} />
                <Route path="community" element={<CommunityPage />} />
                <Route path="ai" element={<AIHubPage />} />
                <Route path="workspace" element={<WorkspaceHubPage />} />
                {/* Learn — Morse and chess with a coach, 20 coins/day. */}
                <Route
                  path="learn"
                  element={
                    <ToolRoute toolKey="learn">
                      <LearnHubPage />
                    </ToolRoute>
                  }
                />
                {/* Vault — directly below the Workspace tools. */}
                <Route path="vault" element={<ToolRoute toolKey="vault"><VaultPage /></ToolRoute>} />
                <Route path="coins" element={<CoinsHubPage />} />
                <Route path="hawkins" element={<HawkinsArchivePage />} />
                {/* Upside Mirror — shadow profile paired with the standard one. */}
                <Route path="mirror" element={<UpsideMirrorPage />} />
                <Route path="reader" element={<DocumentReaderPage />} />
                <Route path="signal" element={<CerebroTransmitterPage />} />
                {/* Chronicles is the Master Owner's own log. Every other
                    account is sent back to The Grid instead of opening it. */}
                <Route
                  path="chronicles"
                  element={
                    <MasterOnly>
                      <ArchiveChroniclesPage />
                    </MasterOnly>
                  }
                />
                <Route path="tools/rift" element={<RiftVaultPage />} />
                {/* Activity Radar was removed for every account. A stale
                    bookmark lands back on The Grid instead of a 404. */}
                <Route path="tools/mindflayer" element={<Navigate to="/dashboard" replace />} />
                <Route path="tools/vecna-clock" element={<VecnaClockPage />} />
                <Route path="tools/breach" element={<BreachAlertsPage />} />
                <Route path="forums" element={<ForumsHubPage />} />
                <Route path="themes" element={<ThemesPage />} />
                <Route
                  path="master"
                  element={
                    <MasterOnly>
                      <MasterDashboardPage />
                    </MasterOnly>
                  }
                />
                {/* Vecna — exclusive Dungeon Master console. The page renders
                    its own sealed card for every other session, and the backend
                    rejects the calls regardless. */}
                <Route
                  path="vecna"
                  element={
                    <MasterOnly>
                      <VecnaConsolePage />
                    </MasterOnly>
                  }
                />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="drop/:postId" element={<DropDetailPage />} />
                <Route path="u/:tag" element={<ProfilePage />} />
                {/* Unknown dashboard URL → back to The Grid, never a 404. */}
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Route>
              {/* Unknown public URL → the minimalist upside-down 404. Its one
                  wide button routes signed-in users to the dashboard and
                  guests to the entry landing. */}
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
        <AddAccountModal />
        <Toaster />
        </AccountProvider>
        </RealmProvider>
        </ThemeProvider>
      </ConvexAuthProvider>
    </RootErrorBoundary>
  </StrictMode>,
);
