import { Check, Palette, Type } from "lucide-react";
import { useEffect, useState } from "react";
import {
  applyTheme,
  readStoredTheme,
  THEMES,
  type ThemeName,
} from "@/lib/themes";
import {
  applyTypePreset,
  readStoredType,
  TYPE_PRESETS,
  type TypePreset,
} from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * Themes (Specification Sections 1 & 2).
 *
 * A top-level tab, deliberately outside Settings: five theme preview cards with
 * live swatches, plus the "Font Size & Scaling" controller bar. Selecting
 * either injects the change instantly — no reload, no save button.
 */
export function ThemesTab() {
  const [current, setCurrent] = useState<ThemeName>(() => readStoredTheme());
  const [preset, setPreset] = useState<TypePreset>(() => readStoredType());

  useEffect(() => {
    const sync = () => {
      setCurrent(readStoredTheme());
      setPreset(readStoredType());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const pickTheme = (id: ThemeName) => {
    applyTheme(id);
    setCurrent(id);
  };

  const pickType = (id: TypePreset) => {
    applyTypePreset(id);
    setPreset(id);
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-3 pb-10 pt-4">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Palette className="size-5 text-primary" />
          Themes
        </h1>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {THEMES.length} themes · applied instantly · saved to this device
        </p>
      </header>

      {/* ── Theme gallery ────────────────────────────────────────────── */}
      <section
        aria-label="Theme selection"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      >
        {THEMES.map((theme) => {
          const active = theme.id === current;
          return (
            <button
              key={theme.id}
              type="button"
              onClick={() => pickTheme(theme.id)}
              aria-pressed={active}
              className={cn(
                "group overflow-hidden rounded-2xl border text-left transition-all",
                active
                  ? "border-primary/70 shadow-[0_0_0_1px_var(--primary)]"
                  : "border-border hover:border-primary/40",
              )}
            >
              {/* Miniature preview: real surface, real accent, real type face */}
              <span
                className="block h-24 w-full border-b border-black/10 p-3"
                style={{
                  background: theme.swatch[0],
                  color: theme.swatch[1],
                  fontFamily: theme.mono
                    ? "var(--font-mono)"
                    : "var(--font-sans)",
                }}
              >
                <span className="mb-1.5 block text-[10px] uppercase tracking-widest opacity-70">
                  {theme.swatch[1]}
                </span>
                <span className="block text-sm font-bold leading-tight">
                  Aa The Archive
                </span>
                <span className="mt-1 block text-[10px] leading-tight opacity-80">
                  drop · tag · own
                </span>
                <span className="mt-2 flex gap-1">
                  <span
                    className="inline-block h-3 w-8 rounded"
                    style={{ background: theme.swatch[1] }}
                  />
                  <span
                    className="inline-block h-3 w-8 rounded"
                    style={{ background: theme.swatch[2] }}
                  />
                </span>
              </span>

              <span className="flex items-center gap-3 p-3">
                <span className="flex shrink-0 items-center gap-1">
                  {theme.swatch.map((c) => (
                    <span
                      key={c}
                      className="size-4 rounded-full border border-border"
                      style={{ background: c }}
                    />
                  ))}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">
                    {theme.label}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {theme.tagline}
                  </span>
                </span>
                {active && (
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <Check className="size-3.5" />
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </section>

      {/* ── Font Size & Scaling controller ───────────────────────────── */}
      <section aria-label="Font size and scaling" className="glass rounded-2xl p-4 sm:p-5">
        <div className="mb-1 flex items-center gap-2">
          <Type className="size-4 text-primary" />
          <h2 className="text-base font-semibold">Font Size &amp; Scaling</h2>
        </div>
        <p className="mb-3 text-xs text-muted-foreground">
          Rescales every header, badge, button, input and card in the app.
          Line height loosens as text grows so nothing truncates.
        </p>

        <div
          role="radiogroup"
          aria-label="Font size preset"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {TYPE_PRESETS.map((t) => {
            const active = t.id === preset;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => pickType(t.id)}
                className={cn(
                  "rounded-xl border p-3 text-center transition-all",
                  active
                    ? "border-primary/70 bg-primary/10"
                    : "border-border bg-card/50 hover:border-primary/40",
                )}
              >
                {/* Rendered at the preset's true size so the choice is honest */}
                <span
                  className="block font-semibold leading-tight"
                  style={{
                    fontSize: `${t.rootPx * 0.72}px`,
                    fontWeight: t.weight,
                  }}
                >
                  {t.label}
                </span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  {t.hint}
                </span>
                <span className="mt-1 block font-mono text-[10px] text-muted-foreground/80">
                  {t.rootPx}px / {t.lineHeight}
                </span>
              </button>
            );
          })}
        </div>

        {/* Live specimen at the active size */}
        <div className="mt-4 rounded-xl border border-border bg-background/60 p-3">
          <p className="text-[11px] uppercase tracking-widest text-muted-foreground">
            Preview
          </p>
          <p className="mt-1 text-base font-bold">Global Grid · 42 live drops</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Compress, drop, tag and own your files. This paragraph renders at
            the currently selected scale so you can judge readability before
            leaving this tab.
          </p>
        </div>
      </section>
    </div>
  );
}