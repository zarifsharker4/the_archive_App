import { Navigate } from "react-router";

/**
 * The `share_target.action` landing page.
 *
 * Chrome sends a share here as a GET with `title`, `text` and `url` query
 * parameters, which a static build can receive without a server. The payload is
 * staged at boot (see `stageShareTarget` in `src/main.tsx`) before React mounts,
 * so the composer opens with it on whichever screen the user lands on — the
 * dashboard, or /auth first when they are signed out.
 *
 * `replace` keeps the OS-populated URL out of history: Back must not re-share.
 */
export default function ShareTargetPage() {
  return <Navigate to="/dashboard" replace />;
}
