import { useNavigate, useSearchParams } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { Suspense, useState } from "react";

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  if (isLoading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="text-muted-foreground text-sm">Verifying session…</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    const returnTo = searchParams.get("returnTo") ?? "/";
    navigate(`/auth?returnTo=${encodeURIComponent(returnTo)}`, { replace: true });
    return null;
  }

  return <>{children}</>;
}

export default function RequireAuthWrapper({ children }: { children: React.ReactNode }) {
  return <RequireAuth>{children}</RequireAuth>;
}
