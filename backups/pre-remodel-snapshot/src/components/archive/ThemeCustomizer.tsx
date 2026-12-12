import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Palette, RotateCcw, Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { THEMES } from "@/lib/themes";

/**
 * Master Controls → Theme Customizer / Renamer.
 *
 * Renames any theme from the UI. The palette, CSS tokens and id are untouched —
 * only the display label and tagline are stored (as an override row in Convex),
 * and the gallery merges them over the shipped registry, so the new name is
 * live for every account immediately with no code change or rebuild.
 */
export function ThemeCustomizer() {
  const overrides = useQuery(api.themeOverrides.list);
  const rename = useMutation(api.themeOverrides.rename);
  const reset = useMutation(api.themeOverrides.reset);

  const [themeId, setThemeId] = useState<string>(THEMES[0].id);
  const [busy, setBusy] = useState(false);
  /**
   * Per-theme drafts, so switching the selected theme never needs a state
   * syncing effect (which cascades renders and is flagged by the hooks lint).
   * A theme with no draft falls back to its saved override, then to the
   * shipped registry text.
   */
  const [drafts, setDrafts] = useState<
    Record<string, { label: string; tagline: string }>
  >({});

  const meta = THEMES.find((theme) => theme.id === themeId) ?? THEMES[0];
  const override = overrides?.find((row) => row.themeId === themeId);
  const customisedIds = new Set((overrides ?? []).map((row) => row.themeId));

  const draft = drafts[themeId] ?? {
    label: override?.label ?? meta.label,
    tagline: override?.tagline ?? meta.tagline,
  };

  const edit = (patch: Partial<{ label: string; tagline: string }>) => {
    setDrafts((prev) => ({
      ...prev,
      [themeId]: { ...draft, ...patch },
    }));
  };

  const save = async () => {
    if (!draft.label.trim()) {
      toast.error("A theme needs a name");
      return;
    }
    setBusy(true);
    try {
      await rename({
        themeId,
        label: draft.label,
        tagline: draft.tagline,
      });
      toast.success(`${draft.label.trim()} is now live on every theme picker`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rename failed");
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    setBusy(true);
    try {
      await reset({ themeId });
      // Drop the draft so the fields fall back to the shipped name.
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[themeId];
        return next;
      });
      toast.success(`Restored the shipped name: ${meta.label}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Palette className="size-4 text-[var(--neon-2)]" />
        Theme Customizer / Renamer
        <span className="rounded-full bg-[var(--neon-2)]/15 px-2 py-0.5 font-mono text-[10px] uppercase text-[var(--neon-2)]">
          no code
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Rename any theme and its tagline. The change applies instantly across the
        gallery, the Settings hub and every picker — palettes and colours stay
        exactly as shipped.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <label className="block">
          <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            theme
          </span>
          <select
            value={themeId}
            onChange={(event) => setThemeId(event.target.value)}
            aria-label="Theme to rename"
            className="w-full cursor-pointer rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          >
            {THEMES.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {customisedIds.has(theme.id)
                  ? `${theme.label} (customised)`
                  : theme.label}
              </option>
            ))}
          </select>
          <span className="mt-1 block font-mono text-[10px] text-muted-foreground">
            id: {themeId}
            {override ? " · renamed" : " · shipped name"}
          </span>
        </label>

        <div className="space-y-2">
          <label className="block">
            <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              display name
            </span>
            <input
              value={draft.label}
              onChange={(event) =>
                edit({ label: event.target.value.slice(0, 64) })
              }
              placeholder={meta.label}
              aria-label="Theme display name"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              tagline
            </span>
            <input
              value={draft.tagline}
              onChange={(event) =>
                edit({ tagline: event.target.value.slice(0, 140) })
              }
              placeholder={meta.tagline}
              aria-label="Theme tagline"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </label>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || !draft.label.trim()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs font-semibold text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
        >
          <Save className="size-3.5" />
          {busy ? "Saving…" : "Save name"}
        </button>
        <button
          type="button"
          onClick={() => void restore()}
          disabled={busy || !override}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
        >
          <RotateCcw className="size-3.5" />
          Restore shipped name
        </button>
        <span className="font-mono text-[10px] text-muted-foreground">
          {customisedIds.size}/{THEMES.length} themes customised
        </span>
      </div>
    </section>
  );
}
