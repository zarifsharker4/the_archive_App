import { Navigate, useLocation } from "react-router";
import { useAuth } from "@/hooks/use-auth";

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="text-muted-foreground text-sm">Verifying session…</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    // Preserve the exact requested path (plus any query/hash) so a signed-out
    // visitor lands back where they were headed after signing in. Rendered as
    // a `<Navigate>` element: navigating imperatively from inside render is a
    // state update during render, which React 19 flags and can discard.
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return (
      <Navigate to={`/auth?returnTo=${encodeURIComponent(returnTo)}`} replace />
    );
  }

  return <>{children}</>;
}

export default function RequireAuthDefault({ children }: { children: React.ReactNode }) {
  return <RequireAuth>{children}</RequireAuth>;
}
