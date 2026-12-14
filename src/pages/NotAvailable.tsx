import { Button } from "@/components/ui/button";
import { Link } from "react-router";

/**
 * "Not available" — a plain page for a tool that is no longer offered.
 *
 * Some tools are kept in the code but switched off (Harrington AI today). A
 * bookmark or a typed address must not open them and must not dump a raw error:
 * it lands here, with one short sentence and one way back.
 */
export function NotAvailable() {
  return (
    <div className="flex min-h-[60dvh] items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card/60 p-6 text-center">
        <p className="text-base font-semibold">This tool is not available.</p>
        <p className="mt-2 text-sm leading-5 text-muted-foreground">
          It is switched off for everyone right now. Nothing is broken on your
          account.
        </p>
        <Button asChild className="mt-4 w-full justify-center">
          <Link to="/dashboard">Back to The Archive</Link>
        </Button>
      </div>
    </div>
  );
}

export default NotAvailable;
