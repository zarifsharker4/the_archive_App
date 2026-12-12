import { Check, Palette, RotateCcw, Sparkles } from "lucide-react";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  EXPERIENCES,
  EXPERIENCE_SECTIONS,
  experiencesInSection,
  getActiveExperience,
  resetExperienceToDefault,
  setActiveExperience,
  subscribeExperience,
} from "@/lib/experiences";
import { setUpsideDown, isUpsideDown, subscribeUpsideDown } from "@/lib/realm";
import { themeMeta } from "@/lib/themes";
import { useTheme } from "@/lib/theme-provider";
import { getFxEngine } from "@/lib/audio-fx";
import { getExperienceAudio } from "@/lib/experience-audio";
import { cn } from "@/lib/utils";

/**
 * The ten specialised UIs, grouped into their five sections. Picking one
 * applies that UI's dedicated default theme immediately and remembers the
 * choice; Settings can restore it later with "Reset to Default".
 */
export function ExperienceGallery() {
  const { setTheme } = useTheme();
  const active = useSyncExternalStore(
    subscribeExperience,
    getActiveExperience,
    () => null,
  );
  const upsideDown = useSyncExternalStore(
    subscribeUpsideDown,
    isUpsideDown,
    () => false,
  );

  const pick = (id: string, name: string) => {
    if (!setActiveExperience(id)) return;
    // Keep the theme provider's React state in step with the DOM paint.
    const def = EXPERIENCES.find((experience) => experience.id === id);
    if (def) setTheme(def.theme);
    // The parallel-dimension UI keeps the visual projection in step.
    if (id === "upside-down-ui" && !upsideDown) setUpsideDown(true);
    if (id === "right-side-up" && upsideDown) setUpsideDown(false);
    getFxEngine().play("theme");
    toast.success(`${name} active`, {
      description: "Its dedicated default theme is applied. Reset it from Settings.",
    });
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-card/40 p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Sparkles className="size-3.5 text-primary" />
          {EXPERIENCES.length} UIs · 5 sections · every UI owns a default theme
        </p>
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
          Picking a UI applies its dedicated theme and background-music
          assignment. Switching to a normal theme in Settings keeps the UI — use
          Reset to Default there to come back to its original look.
        </p>
      </div>

      {EXPERIENCE_SECTIONS.map((section) => {
        const items = experiencesInSection(section.id);
        return (
          <section key={section.id} aria-label={section.label} className="space-y-2.5">
            <div className="flex flex-wrap items-baseline gap-2">
              <h3 className="text-sm font-bold tracking-tight">{section.label}</h3>
              <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                {items.length} uis
              </span>
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
              {section.blurb}
            </p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {items.map((ui) => {
                const isActive = active === ui.id;
                const meta = themeMeta(ui.theme);
                return (
                  <button
                    key={ui.id}
                    type="button"
                    onClick={() => pick(ui.id, ui.name)}
                    aria-pressed={isActive}
                    className={cn(
                      "group flex cursor-pointer flex-col gap-2 rounded-2xl border p-3.5 text-left transition-all",
                      isActive
                        ? "border-primary/70 bg-primary/10"
                        : "border-border bg-card/50 hover:border-primary/40",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="size-8 shrink-0 rounded-lg border border-black/10"
                        style={{
                          background: `linear-gradient(135deg, ${ui.swatch[0]}, ${ui.swatch[1]})`,
                        }}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold leading-tight">
                          {ui.name}
                        </span>
                        <span className="block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                          {meta.label}
                        </span>
                      </span>
                      {isActive && (
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                          <Check className="size-3" />
                        </span>
                      )}
                    </span>
                    <span className="block text-[11px] leading-snug text-muted-foreground">
                      {ui.mindset}
                    </span>
                    <span className="block text-[10px] leading-snug text-muted-foreground/80">
                      {ui.visual}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}

      {active && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-background/60 p-3">
          <Palette className="size-3.5 text-primary" />
          <p className="min-w-0 flex-1 text-[11px] text-muted-foreground">
            Active UI:{" "}
            <span className="font-semibold text-foreground">
              {EXPERIENCES.find((e) => e.id === active)?.name}
            </span>
          </p>
          <button
            type="button"
            onClick={() => {
              const def = resetExperienceToDefault(active);
              if (!def) return;
              setTheme(def.theme);
              void getExperienceAudio().revertToDefault(def.id);
              toast.success(`${def.name} reset to its default theme`);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            Reset to default
          </button>
        </div>
      )}
    </div>
  );
}
