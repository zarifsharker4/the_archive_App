import { resolveProtocolTarget } from "@/lib/pwa-intake";
import { useMemo } from "react";
import { Link, Navigate, useLocation } from "react-router";

/**
 * The `protocol_handlers` landing page for `web+archive://` links.
 *
 * A protocol URL arrives as `/open?target=<encoded link>`. The target is
 * resolved to a normal in-app route and redirected to, so
 * `web+archive://drop/<id>` behaves exactly like opening
 * `/dashboard/drop/<id>` directly — including the auth redirect.
 *
 * Unknown or foreign targets are not silently dropped: the user gets a short
 * explanation and a way back into the app.
 */
export default function PwaOpenPage() {
  const location = useLocation();
  const { raw, destination } = useMemo(() => {
    const target = new URLSearchParams(location.search).get("target");
    return { raw: (target ?? "").trim(), destination: resolveProtocolTarget(target) };
  }, [location.search]);

  // Nothing to resolve (someone opened /open directly) or a link we understand:
  // hand over to the router, which owns history and the auth guard.
  if (!raw || destination !== "/") {
    return <Navigate to={destination} replace />;
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6 text-foreground">
      <div className="max-w-sm text-center">
        <p className="text-sm font-semibold tracking-tight">
          That link isn&apos;t an Archive link
        </p>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          The Archive understands{" "}
          <span className="font-mono text-primary">
            web+archive://drop/&lt;id&gt;
          </span>
          ,{" "}
          <span className="font-mono text-primary">
            web+archive://u/&lt;tag&gt;
          </span>{" "}
          and{" "}
          <span className="font-mono text-primary">
            web+archive://tag/&lt;tag&gt;
          </span>
          .
        </p>
        <Link
          to="/"
          className="mt-4 inline-block rounded-lg border border-border bg-primary/10 px-4 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
        >
          Back to The Archive
        </Link>
      </div>
    </main>
  );
}
