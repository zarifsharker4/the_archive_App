import { Check, Ghost, Lock, Music4, Palette, RotateCcw, Sun, Type } from "lucide-react";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";
import { motion } from "framer-motion";
import { useTheme } from "@/lib/theme-provider";
import { THEMES, type ThemeGroup, type ThemeName } from "@/lib/themes";
import { getFxEngine } from "@/lib/audio-fx";
import {
  isUpsideDown,
  setUpsideDown,
  subscribeUpsideDown,
} from "@/lib/realm";
import { MUSIC_TRACKS } from "@/lib/music-vault";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { MusicTab } from "./MusicTab";

const FILTERS: { id: ThemeGroup | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
  { id: "terminal", label: "Terminal" },
];

/**
 * Themes, Music, UI & Scaling Presets (Specification Sections 1 & 2).
 *
 * One top-level module with two primary tabs:
 *
 *   Themes — all 21 theme preview cards with live swatches, plus the
 *            "Font Size & Scaling" controller bar.
 *   Music  — the 25-track cloud audio vault with per-track offline download
 *            and background playback (see `MusicTab`).
 *
 * Every theme is free and unlocked for every tier. There is intentionally no
 * lock state, no `isPro` branch and no upsell in this file — the only thing
 * that varies per card is which palette it paints. Selecting a theme or a type
 * preset injects the change instantly: no reload, no save button.
 *
 * The active tab is mirrored in `?tab=music`, so a PWA shortcut or a desktop
 * menu command can deep-link straight into the vault.
 */
export function ThemesTab() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "music" ? "music" : "themes";

  const selectTab = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === "music") next.set("tab", "music");
    else {
      next.delete("tab");
      next.delete("track");
    }
    setParams(next, { replace: true });
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-3 pb-10 pt-4">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Palette className="size-5 text-primary" />
          Themes, Music, UI &amp; Scaling Presets
        </h1>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {THEMES.length} themes · applied instantly · {MUSIC_TRACKS.length}{" "}
          cloud tracks · download once, play offline anywhere
        </p>
      </header>

      <Tabs value={tab} onValueChange={selectTab} className="gap-5">
        <TabsList
          aria-label="Themes, music, UI and scaling presets"
          className="grid h-12 w-full max-w-md grid-cols-2 rounded-2xl p-1"
        >
          <TabsTrigger value="themes" className="gap-2 text-sm">
            <Palette className="size-4" />
            Themes
          </TabsTrigger>
          <TabsTrigger value="music" className="gap-2 text-sm">
            <Music4 className="size-4" />
            Music
          </TabsTrigger>
        </TabsList>

        <TabsContent value="themes" className="space-y-6">
          <InterfaceProjection />
          <ThemeGallery />
        </TabsContent>

        {/* Kept mounted: switching to Themes must not abort an in-flight
            download or stop the background player. */}
        <TabsContent value="music" forceMount>
          <MusicTab initialTrackId={params.get("track")} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/**
 * Dual-UI System selector (Settings → Themes, Music, UI & Scaling Presets).
 *
 * Offers the two interface projections: the default "Right Side Up" UI and the
 * experimental "Upside Down" alternative. Choosing a projection switches
 * instantly, with no reload: in the Upside Down, the standard background music
 * yields to an eerie ambient bed, drifting spores and a crimson-vignette dim
 * cover the screen, and the screen stays completely clean while the mode is
 * active. This selector is the only way back out. A fresh entry always lands Right Side Up —
 * the choice never outlives the session.
 */
function InterfaceProjection() {
  const upsideDown = useSyncExternalStore(
    subscribeUpsideDown,
    isUpsideDown,
    () => false,
  );

  const pick = (next: boolean) => {
    if (next === upsideDown) return;
    setUpsideDown(next);
    getFxEngine().play(next ? "danger" : "switch");
    toast.success(
      next
        ? "Entered the Upside Down — leave again from this selector."
        : "Back on the Right Side Up.",
    );
  };

  return (
    <section
      aria-label="Interface projection"
      className="glass rounded-2xl p-4 sm:p-5"
    >
      <div className="mb-1 flex items-center gap-2">
        <Ghost className="size-4 text-[var(--neon-2)]" />
        <h2 className="text-base font-semibold">Dual-UI System</h2>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        Two projections of the same app. The Upside Down replaces the background
        music with eerie ambience — radio static, whispers, vinyl crackle — dims
        the screen under crimson shadows, drifts spores that flee your touch,
        and leaves the screen completely clean while it is active. It never carries
        over to the next session.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <ProjectionCard
          active={!upsideDown}
          onClick={() => pick(false)}
          icon={Sun}
          title="Right Side Up"
          blurb="The default retro-terminal UI. Standard themes and background music."
          accent="cyan"
        />
        <ProjectionCard
          active={upsideDown}
          onClick={() => pick(true)}
          icon={Ghost}
          title="Upside Down"
          blurb="Experimental: eerie ambience, spores, crimson vignette, glitchy shifts."
          accent="crimson"
        />
      </div>

      <motion.p
        key={upsideDown ? "ud" : "rsu"}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="mt-3 rounded-xl border border-border bg-background/60 px-3 py-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
      >
        Active projection: {upsideDown ? "Upside Down" : "Right Side Up"}
      </motion.p>
    </section>
  );
}

function ProjectionCard({
  active,
  onClick,
  icon: Icon,
  title,
  blurb,
  accent,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Ghost;
  title: string;
  blurb: string;
  accent: "cyan" | "crimson";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex items-start gap-3 rounded-2xl border p-4 text-left transition-all",
        active
          ? "border-primary/70 bg-primary/10"
          : "border-border bg-card/50 hover:border-primary/40",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border",
          accent === "cyan"
            ? "border-primary/40 bg-primary/10 text-primary"
            : "border-rose-500/50 bg-rose-500/10 text-rose-400",
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{blurb}</span>
      </span>
      {active && (
        <span className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="size-3.5" />
        </span>
      )}
    </button>
  );
}

/**
 * The theme gallery + typography controller.
 *
 * Split from the tab shell so switching tabs never remounts the active theme
 * (the provider owns it) and the gallery keeps its filter selection as long as
 * the module stays open.
 */
function ThemeGallery() {
  const {
    theme: current,
    setTheme,
    resetTheme,
    defaultTheme,
    typePresets: TYPE_PRESETS,
    typePreset: preset,
    setTypePreset: pickType,
  } = useTheme();
  const [filter, setFilter] = useState<ThemeGroup | "all">("all");

  const visible = useMemo(
    () =>
      filter === "all" ? THEMES : THEMES.filter((t) => t.group === filter),
    [filter],
  );

  return (
    <>
      {/* ── Filter + reset ────────────────────────────────────────────────── */}
      {/* Horizontally scrollable on narrow screens (smooth sideways momentum
          alongside the vertical card flow); it wraps on wide screens. */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="tablist"
          aria-label="Filter themes"
          className="-mx-1 flex max-w-full gap-1.5 overflow-x-auto px-1 pb-1 sm:overflow-visible"
        >
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                filter === f.id
                  ? "border-primary/70 bg-primary/15 text-foreground"
                  : "border-border text-muted-foreground hover:border-primary/40",
              )}
            >
              {f.label}
              <span className="ml-1.5 opacity-60">
                {f.id === "all"
                  ? THEMES.length
                  : THEMES.filter((t) => t.group === f.id).length}
              </span>
            </button>
          ))}
        </div>

        {current !== defaultTheme && (
          <button
            type="button"
            onClick={resetTheme}
            className="ml-auto flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
          >
            <RotateCcw className="size-3.5" />
            Reset to The OG
          </button>
        )}
      </div>

      {/* ── Theme gallery ──────────────────────────────────────────────── */}
      <section
        aria-label="Theme selection"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        {visible.map((theme) => {
          const active = theme.id === current;
          return (
            <button
              key={theme.id}
              type="button"
              onClick={() => {
                setTheme(theme.id as ThemeName);
                // Section 4: a distinct shimmer on theme swap, separate from
                // the generic press blip.
                getFxEngine().play("theme");
              }}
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
                  <span className="block text-sm font-semibold leading-tight">
                    {theme.label}
                  </span>
                  <span className="block text-xs leading-snug text-muted-foreground">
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

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Lock className="size-3.5" />
        No theme is gated behind Pro or Owner — Free, Pro and Owner accounts get
        the same {THEMES.length} themes.
      </p>

      {/* ── Font Size & Scaling controller ─────────────────────────────── */}
      <section
        aria-label="Font size and scaling"
        className="glass rounded-2xl p-4 sm:p-5"
      >
        <div className="mb-1 flex items-center gap-2">
          <Type className="size-4 text-primary" />
          <h2 className="text-base font-semibold">Font Size &amp; Scaling</h2>
        </div>
        <p className="mb-3 text-xs text-muted-foreground">
          Rescales every header, badge, button, input and card in the app. Line
          height loosens as text grows so nothing truncates.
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
          <p className="mt-1 text-base font-bold">
            Global Grid · 42 live drops
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Compress, drop, tag and own your files. This paragraph renders at
            the currently selected scale so you can judge readability before
            leaving this tab.
          </p>
        </div>
      </section>
    </>
  );
}
