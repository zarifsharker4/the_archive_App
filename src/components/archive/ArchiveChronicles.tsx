import { ScrollText, Sparkles, Trash2 } from "lucide-react";
import { CHRONICLES, EASTER_EGGS } from "@/lib/chronicles";
import { cn } from "@/lib/utils";

/**
 * ARCHIVE CHRONICLES — version history, patch notes and removed sections.
 *
 * All copy lives in `@/lib/chronicles`; this page only renders it, so shipping
 * a new entry never touches a component.
 */
export function ArchiveChronicles() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-10 pt-4">
      <header>
        <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
          version history · patch notes
        </p>
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
          <ScrollText className="size-5 text-primary" aria-hidden />
          Archive Chronicles
        </h1>
        <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
          Every release that shaped The Archive, including the sections that were
          removed or replaced along the way.
        </p>
      </header>

      <ol className="relative space-y-3 border-l border-border pl-4">
        {CHRONICLES.map((entry) => (
          <li key={entry.version} className="relative">
            <span
              className={cn(
                "absolute -left-[21px] top-4 size-2.5 rounded-full border",
                entry.badge === "current"
                  ? "border-primary bg-primary"
                  : "border-border bg-background",
              )}
              aria-hidden
            />
            <article className="rounded-2xl border border-border bg-card/40 p-4">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="text-sm font-black tracking-tight">
                  {entry.title}
                </h2>
                <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                  {entry.version}
                </span>
                {entry.badge && (
                  <span className="rounded-full border border-primary/50 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-primary">
                    {entry.badge}
                  </span>
                )}
                <span className="ml-auto font-mono text-[10px] text-muted-foreground/70">
                  {entry.date}
                </span>
              </div>

              <p className="mt-1.5 text-[12px] leading-5 text-muted-foreground">
                {entry.summary}
              </p>

              <ul className="mt-2.5 space-y-1">
                {entry.changes.map((change) => (
                  <li
                    key={change}
                    className="flex gap-1.5 text-[12px] leading-5"
                  >
                    <span className="mt-2 size-1 shrink-0 rounded-full bg-primary/70" aria-hidden />
                    <span>{change}</span>
                  </li>
                ))}
              </ul>

              {entry.removed && entry.removed.length > 0 && (
                <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
                  <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-destructive/90">
                    <Trash2 className="size-3" aria-hidden /> removed / replaced
                  </p>
                  <ul className="mt-1 space-y-0.5">
                    {entry.removed.map((item) => (
                      <li key={item} className="text-[11px] leading-5 text-muted-foreground">
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          </li>
        ))}
      </ol>

      <details className="rounded-2xl border border-border bg-card/40 p-4">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
          <Sparkles className="size-3 text-primary" aria-hidden /> hints · nothing
          explained
        </summary>
        <ul className="mt-2.5 space-y-1.5">
          {EASTER_EGGS.map((hint) => (
            <li
              key={hint}
              className="rounded-lg border border-border/60 bg-background/40 px-2.5 py-1.5 text-[11px] leading-5 text-muted-foreground"
            >
              {hint}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
