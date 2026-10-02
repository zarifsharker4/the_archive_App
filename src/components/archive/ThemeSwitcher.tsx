import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import {
  applyTheme,
  readStoredTheme,
  THEMES,
  type ThemeName,
} from "@/lib/themes";
import { cn } from "@/lib/utils";

/** The 7-theme dynamic customization engine. */
export function ThemeSwitcher() {
  const [current, setCurrent] = useState<ThemeName>(() => readStoredTheme());

  useEffect(() => {
    const sync = () => setCurrent(readStoredTheme());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
      {THEMES.map((theme) => {
        const active = theme.id === current;
        return (
          <button
            key={theme.id}
            type="button"
            onClick={() => {
              applyTheme(theme.id);
              setCurrent(theme.id);
            }}
            aria-pressed={active}
            className={cn(
              "group relative flex items-center gap-3 rounded-xl border p-3 text-left transition-all",
              active
                ? "border-primary/70 bg-primary/10 glow-cyan"
                : "border-border bg-card/50 hover:border-primary/40 hover:bg-card",
            )}
          >
            <span
              aria-hidden
              className="relative size-11 shrink-0 overflow-hidden rounded-lg border border-border"
              style={{ background: theme.swatch[0] }}
            >
              <span
                className="absolute inset-x-0 bottom-0 h-1/2"
                style={{ background: theme.swatch[1] }}
              />
              <span
                className="absolute right-1.5 top-1.5 size-2.5 rounded-full"
                style={{ background: theme.swatch[1] }}
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">
                {theme.label}
              </span>
              <span className="block truncate font-mono text-[10px] text-muted-foreground">
                {theme.tagline}
              </span>
            </span>
            {active && (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Check className="size-3" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}