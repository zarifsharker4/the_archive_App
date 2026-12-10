import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One collapsible sector of Master Controls.
 *
 * Master Controls grew into a long single column of panels. Every control is
 * now grouped under a sector header: a tap opens or closes just that group, the
 * header always states what is inside, and the count badge says how many
 * panels it holds. All children stay mounted while a sector is open (and are
 * unmounted while it is closed), so a hidden sector costs nothing to render.
 */
export function MasterSector({
  id,
  title,
  hint,
  icon: Icon,
  count,
  defaultOpen = false,
  accent = "primary",
  children,
}: {
  /** Stable anchor used by the jump strip at the top of the page. */
  id: string;
  title: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  count?: number;
  defaultOpen?: boolean;
  accent?: "primary" | "pink" | "rose";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const tone =
    accent === "pink"
      ? "border-[var(--neon-2)]/40 text-[var(--neon-2)]"
      : accent === "rose"
        ? "border-rose-500/40 text-rose-300"
        : "border-primary/40 text-primary";

  return (
    <section
      id={id}
      className="glass overflow-hidden rounded-2xl"
      aria-labelledby={`${id}-header`}
    >
      <button
        type="button"
        id={`${id}-header`}
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/30 sm:px-5"
      >
        <span
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-xl border bg-card/60",
            tone,
          )}
        >
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold">{title}</span>
            {typeof count === "number" && count > 0 && (
              <span className="shrink-0 rounded-full border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                {count}
              </span>
            )}
          </span>
          <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
            {hint}
          </span>
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>

      {open && (
        <div
          id={`${id}-body`}
          className="archive-route-in space-y-4 border-t border-border/60 bg-background/20 px-3 pb-4 pt-4 sm:px-4"
        >
          {children}
        </div>
      )}
    </section>
  );
}
