import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router";
import { RequireAuth } from "@/components/RequireAuth";
import { ThemesTab } from "@/components/archive/ThemesTab";
import { MasterDashboard } from "@/components/archive/MasterDashboard";
import { Settings } from "@/Settings";
import AuthPage from "@/pages/Auth";
import Landing from "@/pages/Landing";
import GhostDropPage from "@/pages/GhostDropPage";
import { UnlockPage } from "@/pages/UnlockPage";
import { CommunityPage } from "@/pages/CommunityPage";
import { DropDetailPage } from "@/pages/DropDetailPage";
import NotFound from "@/pages/NotFound";
import {
  AppDashboard,
  FeedPage,
  MessagesPage,
  ProfilePage,
  ReservePage,
  GhostInboxPage,
  PdfToolPage,
} from "@/pages/ArchivePages";

/** AuthRouter — the explicit sign-in/sign-up and protected-route wiring.
 *
 *  - `/auth` always leads into `AuthPage`, which now owns an explicit
 *    "Sign In" / "Sign Up" mode toggle (see `AuthModal`).
 *  - A `returnTo` query param is preserved and returned to after sign-in,
 *    so `/dashboard`, `/settings`, or any page can bounce the visitor here
 *    and bring them straight back.
 *  - Protected routes are wrapped in `RequireAuth`; a signed-out visitor is
 *    sent to `/auth?returnTo=<path>` instead of being dropped on the
 *    landing page, keeping the intended destination intact.
 */
export function AuthRouter() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center">Loading...</div>}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/ghost/:tag" element={<RequireAuth><GhostDropPage /></RequireAuth>} />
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
          <Route index element={<Suspense fallback={<div className="flex-1">Loading...</div>}><FeedPage /></Suspense>} />
          <Route path="messages" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><MessagesPage /></Suspense>} />
          <Route path="messages/:tag" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><MessagesPage /></Suspense>} />
          <Route path="reserve" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><ReservePage /></Suspense>} />
          <Route path="ghost" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><GhostInboxPage /></Suspense>} />
          <Route path="tools/pdf" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><PdfToolPage /></Suspense>} />
          <Route path="community" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><CommunityPage /></Suspense>} />
          <Route path="themes" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><ThemesTab /></Suspense>} />
          <Route path="master" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><MasterDashboard /></Suspense>} />
          <Route path="settings" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><Settings /></Suspense>} />
          <Route path="drop/:postId" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><DropDetailPage /></Suspense>} />
          <Route path="u/:tag" element={<Suspense fallback={<div className="flex-1">Loading...</div>}><ProfilePage /></Suspense>} />
        </Route>
        <Route path="*" element={<Suspense fallback={<div className="min-h-screen flex items-center justify-center">Loading...</div>}><NotFound /></Suspense>} />
      </Routes>
    </Suspense>
  );
}


