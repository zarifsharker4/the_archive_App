import {
  Check,
  ChevronRight,
  Ghost,
  Lock,
  Music4,
  Palette,
  RotateCcw,
  Sun,
  Type,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { motion } from "framer-motion";
import { useTheme } from "@/lib/theme-provider";
import { type ThemeGroup, type ThemeName } from "@/lib/themes";
import { useThemeGallery } from "@/hooks/use-theme-overrides";
import { getFxEngine } from "@/lib/audio-fx";
import {
  isRealmAmbienceEnabled,
  isUpsideDown,
  setRealmAmbienceEnabled,
  setUpsideDown,
  subscribeRealmAmbience,
  subscribeUpsideDown,
} from "@/lib/realm";
import { MUSIC_TRACKS } from "@/lib/music-vault";
import { EXPERIENCES, EXPERIENCE_SECTIONS } from "@/lib/experiences";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { MusicTab } from "./MusicTab";
import { ExperienceGallery } from "./ExperienceGallery";

const FILTERS: { id: ThemeGroup | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
  { id: "terminal", label: "Terminal" },
];

/**
 * Themes, Music, UI & Scaling Presets.
 *
 * Four dedicated sections, each addressable on its own:
 *
 *   1. Themes            — the gallery with live swatches
 *   2. Music             — the cloud audio vault with background playback
 *   3. UI                — the dual-UI projection selector
 *   4. Scaling Presets   — the global font-size controller
 *
 * `?section=themes|music|ui|scaling` (the Settings hub's four buttons) renders
 * exactly one section, standalone, with a way straight back to Settings — no
 * nesting, no combined menu. Opening the page without that parameter keeps the
 * full stack so the module stays browsable in one scroll, and `?tab=music`
 * (PWA shortcut / desktop menubar) still lands on Music.
 *
 * Every theme is free and unlocked for every tier; the only thing Master
 * Controls can change about a theme is its display name (see
 * `convex/themeOverrides.ts`).
 */
const SECTION_IDS = ["themes", "music", "ui", "scaling"] as const;
type SectionId = (typeof SECTION_IDS)[number];

function readSection(raw: string | null): SectionId | null {
  return (SECTION_IDS as readonly string[]).includes(raw ?? "")
    ? (raw as SectionId)
    : null;
}

interface SectionDef {
  id: SectionId;
  index: string;
  icon: typeof Palette;
  title: string;
  blurb: string;
  node: ReactNode;
}

export function ThemesTab() {
  const [params] = useSearchParams();
  const location = useLocation();
  const themes = useThemeGallery();

  // One standalone section, or the full stack when nothing is addressed.
  const active =
    readSection(params.get("section")) ??
    (params.get("tab") === "music" ? "music" : null);

  const sections: SectionDef[] = [
    {
      id: "themes",
      index: "1",
      icon: Palette,
      title: "Themes",
      blurb:
        "Every palette, applied the instant you pick one. Master-renamed themes show their custom names here.",
      node: <ThemeGallery />,
    },
    {
      id: "music",
      index: "2",
      icon: Music4,
      title: "Music",
      blurb:
        "The cloud audio vault. Playback continues in the header bubble while you move through the app.",
      node: <MusicTab initialTrackId={params.get("track")} />,
    },
    {
      id: "ui",
      index: "3",
      icon: Ghost,
      title: "UI",
      blurb:
        "Ten specialised UIs in five sections, each with its own dedicated default theme — plus the Right Side Up / Upside Down projection switch.",
      node: (
        <div className="space-y-5">
          <ExperienceGallery />
          <InterfaceProjection />
        </div>
      ),
    },
    {
      id: "scaling",
      index: "4",
      icon: Type,
      title: "Scaling Presets",
      blurb: "Rescale every header, badge, button, input and card app-wide.",
      node: <TypographyController />,
    },
  ];

  const current = active ? sections.find((s) => s.id === active) : undefined;

  // Stacked mode only: `#section-…` deep links scroll to their section.
  const anchor = current ? "" : location.hash.replace(/^#/, "");
  useEffect(() => {
    if (!anchor) return;
    const target = document.getElementById(anchor);
    if (!target) return;
    const timer = window.setTimeout(
      () => target.scrollIntoView({ behavior: "smooth", block: "start" }),
      60,
    );
    return () => window.clearTimeout(timer);
  }, [anchor]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-3 pb-10 pt-4">
      <header>
        {current ? (
          <>
            <Link
              to="/dashboard/settings"
              className="mb-2 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-primary"
            >
              ← Settings
            </Link>
            <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
              <current.icon className="size-5 text-primary" />
              {current.title}
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {current.blurb}
            </p>
          </>
        ) : (
          <>
            <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
              <Palette className="size-5 text-primary" />
              Themes, Music, UI &amp; Scaling Presets
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {themes.length} themes · {EXPERIENCES.length} UIs in {EXPERIENCE_SECTIONS.length}{" "}
              sections · {MUSIC_TRACKS.length} cloud tracks · play offline anywhere
            </p>
          </>
        )}
      </header>

      {current ? (
        <section
          id={`section-${current.id}`}
          aria-label={current.title}
          className="space-y-4"
        >
          {current.node}
        </section>
      ) : (
        <div className="space-y-6">
          {sections.map((section) => (
            <section
              key={section.id}
              id={`section-${section.id}`}
              aria-label={section.title}
              className="scroll-mt-20 space-y-4"
            >
              <SectionHeading
                index={section.index}
                icon={section.icon}
                title={section.title}
                blurb={section.blurb}
              />
              {section.node}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** Numbered section header used by all four stacked sections. */
function SectionHeading({
  index,
  icon: Icon,
  title,
  blurb,
}: {
  index: string;
  icon: typeof Palette;
  title: string;
  blurb: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 font-mono text-xs font-bold text-primary">
        {index}
      </span>
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <Icon className="size-4 text-primary" aria-hidden />
          {title}
        </h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
          {blurb}
        </p>
      </div>
      <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground/40" aria-hidden />
    </div>
  );
}

/**
 * Dual-UI System selector.
 *
 * Offers the two interface projections: the default "Right Side Up" UI and the
 * experimental "Upside Down" alternative. Choosing a projection switches
 * instantly, with no reload: in the Upside Down, drifting spores and a
 * crimson-vignette dim cover the screen, and the screen stays completely clean
 * while the mode is active. This selector is the only way back out. A fresh
 * entry always lands Right Side Up — the choice never outlives the session.
 *
 * The eerie background bed (radio static, whispers, vinyl crackle) has its own
 * switch directly below the two projection cards. It is offable independently
 * of the visuals, so the user can keep their own music playing while the
 * Upside Down styling stays on.
 */
function InterfaceProjection() {
  const upsideDown = useSyncExternalStore(
    subscribeUpsideDown,
    isUpsideDown,
    () => false,
  );
  const ambienceOn = useSyncExternalStore(
    subscribeRealmAmbience,
    isRealmAmbienceEnabled,
    () => true,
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

  const toggleAmbience = () => {
    const next = !ambienceOn;
    setRealmAmbienceEnabled(next);
    getFxEngine().play("switch");
    toast.success(
      next
        ? "Upside Down ambience on — the eerie bed plays with the visuals."
        : "Upside Down ambience off — your own audio keeps playing.",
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
        Two projections of the same app. The Upside Down adds drifting spores, a
        crimson vignette and an optional eerie ambience bed (radio static,
        whispers, vinyl crackle) that can be switched off below. The screen stays
        completely clean while it is active, and the projection never carries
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

      {/* Dedicated, independent audio switch. Turning it off silences the
          default radio-static bed completely and hands the speakers back to
          the user's own music — the visuals never change. */}
      <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-border bg-background/60 p-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            {ambienceOn ? (
              <Volume2 className="size-3.5 text-[var(--neon-2)]" aria-hidden />
            ) : (
              <VolumeX className="size-3.5 text-muted-foreground" aria-hidden />
            )}
            Upside Down ambience
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
            {ambienceOn
              ? "The eerie default bed plays while this UI is active. Switch it off to play your own music instead."
              : "Off — the eerie bed is silenced and your own audio keeps playing under the visuals."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={ambienceOn}
          aria-label="Upside Down background ambience"
          onClick={toggleAmbience}
          className={cn(
            "relative h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors",
            ambienceOn
              ? "border-[var(--neon-2)]/60 bg-[var(--neon-2)]/25"
              : "border-border bg-muted/40",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 size-4 rounded-full transition-all",
              ambienceOn
                ? "left-[calc(100%-1.1rem)] bg-[var(--neon-2)]"
                : "left-0.5 bg-muted-foreground/70",
            )}
          />
        </button>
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
        "flex cursor-pointer items-start gap-3 rounded-2xl border p-4 text-left transition-all",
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
 * The theme gallery. Labels and taglines come from `useThemeGallery()`, so a
 * Master rename is reflected here (and in the picker) without a rebuild.
 */
function ThemeGallery() {
  const { theme: current, setTheme, resetTheme, defaultTheme } = useTheme();
  const themes = useThemeGallery();
  const [filter, setFilter] = useState<ThemeGroup | "all">("all");

  const visible = useMemo(
    () =>
      filter === "all" ? themes : themes.filter((t) => t.group === filter),
    [filter, themes],
  );

  return (
    <div className="space-y-4">
      {/* ── Filter + reset ────────────────────────────────────────────────── */}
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
                "cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                filter === f.id
                  ? "border-primary/70 bg-primary/15 text-foreground"
                  : "border-border text-muted-foreground hover:border-primary/40",
              )}
            >
              {f.label}
              <span className="ml-1.5 opacity-60">
                {f.id === "all"
                  ? themes.length
                  : themes.filter((t) => t.group === f.id).length}
              </span>
            </button>
          ))}
        </div>

        {current !== defaultTheme && (
          <button
            type="button"
            onClick={resetTheme}
            className="ml-auto flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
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
                "group cursor-pointer overflow-hidden rounded-2xl border text-left transition-all",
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
        the same {themes.length} themes.
      </p>
    </div>
  );
}

/** Global font-size presets (section 4 of the module). */
function TypographyController() {
  const {
    typePresets: TYPE_PRESETS,
    typePreset: preset,
    setTypePreset: pickType,
  } = useTheme();

  return (
    <section aria-label="Font size and scaling" className="glass rounded-2xl p-4 sm:p-5">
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
                "cursor-pointer rounded-xl border p-3 text-center transition-all",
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
  );
}
