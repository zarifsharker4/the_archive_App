import { Link } from "react-router";
import { AppLogo } from "@/components/AppLogo";
import { cn } from "@/lib/utils";

/**
 * The header's left cluster, in the exact order the remodel asks for:
 *
 *   logo  |  stacked brand ("the" over "Archive")  |
 *
 * The dividers are `self-stretch` so they always span the header's full height
 * at every breakpoint, and the whole cluster can shrink (`min-w-0`) so a phone
 * never gets a horizontal scrollbar from it.
 */
export function HeaderBrand({
  className,
  logoClassName,
  compact,
}: {
  className?: string;
  logoClassName?: string;
  /** Hide the stacked wordmark under `sm` to keep a phone header uncluttered. */
  compact?: boolean;
}) {
  return (
    <div className={cn("flex min-w-0 items-stretch gap-2", className)}>
      <Link
        to="/dashboard"
        aria-label="The Archive — dashboard"
        className="flex shrink-0 items-center"
      >
        <AppLogo className={cn("size-6 rounded-md", logoClassName)} />
      </Link>

      <span
        aria-hidden
        className="w-px shrink-0 self-stretch bg-border"
      />

      <Link
        to="/dashboard"
        aria-label="The Archive"
        className={cn(
          "flex min-w-0 flex-col justify-center leading-none",
          compact && "hidden sm:flex",
        )}
      >
        <span className="text-[9px] font-semibold uppercase tracking-[0.28em] text-muted-foreground">
          the
        </span>
        <span className="mt-0.5 truncate text-lg font-black tracking-tight">
          Archive
        </span>
      </Link>

      <span
        aria-hidden
        className="w-px shrink-0 self-stretch bg-border"
      />
    </div>
  );
}
