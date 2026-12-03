import {
  Check,
  Loader2,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { themeMeta } from "@/lib/themes";
import { UI_SECTIONS, UIS, uiById, type UiId } from "@/lib/uis";
import { isUiEdited, resetUi, setActiveUi } from "@/lib/ui-state";
import { useUiMusic, useUiState } from "./UiExperience";

/**
 * The 10-UI gallery and the per-UI music manager.
 *
 * `UiSwitcher` lives in Settings (Interfaces); `UiMusicManager` lives in Master
 * Controls. Both are pure surfaces over `src/lib/ui-state.ts` — no backend, so
 * a switch is instant and survives a reload.
 */

/** Small badge showing whether a UI is on its dedicated default or edited. */
function EditedBadge({ edited }: { edited: boolean }) {
  return (
    <span
      className={cn(
        "rounded-full border px-1.5 py-px font-mono text-[9px] font-semibold uppercase tracking-wider",
        edited
          ? "border-amber-500/40 bg-amber-500/10 text-amber-500"
          : "border-border bg-muted/50 text-muted-foreground",
      )}
    >
      {edited ? "Edited" : "Default"}
    </span>
  );
}

export function UiSwitcher() {
  const state = useUiState();
  const active = uiById(state.activeUi);

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Music2 className="size-4 text-primary" />
            Interfaces — 10 UIs in 5 sections
          </h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Each UI carries its own dedicated default theme and background
            music. Switching is free for every tier and instant; a theme you
            pick in Settings becomes this UI's override and can be reset here.
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[10px] text-primary">
          Active · {active.name.split("—")[0].trim()}
        </span>
      </div>

      <div className="mt-4 space-y-4">
        {UI_SECTIONS.map((section) => (
          <div key={section.id}>
            <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground/70">
              {section.label}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {section.mood}
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {UIS.filter((ui) => ui.section === section.id).map((ui) => {
                const isActive = state.activeUi === ui.id;
                const edited = isUiEdited(ui.id);
                const theme = themeMeta(
                  state.prefs[ui.id]?.theme ?? ui.defaultTheme,
                );
                return (
                  <div
                    key={ui.id}
                    className={cn(
                      "rounded-xl border p-3 transition-colors",
                      isActive
                        ? "border-primary/60 bg-primary/5"
                        : "border-border bg-card/40",
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        aria-hidden
                        className="mt-0.5 flex size-9 shrink-0 overflow-hidden rounded-lg border border-border"
                      >
                        {ui.swatch.map((color) => (
                          <span
                            key={color}
                            className="h-full flex-1"
                            style={{ background: color }}
                          />
                        ))}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 text-[13px] font-semibold leading-tight">
                          <span className="truncate">{ui.name}</span>
                          {isActive && (
                            <Check className="size-3.5 shrink-0 text-primary" />
                          )}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                          {ui.aesthetic}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                          <span>theme · {theme.label}</span>
                          <EditedBadge edited={edited} />
                        </p>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isActive}
                        onClick={() => {
                          setActiveUi(ui.id);
                          toast.success(`${ui.name.split("—")[0].trim()} applied`);
                        }}
                        className="cursor-pointer rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/20 disabled:cursor-default disabled:opacity-50"
                      >
                        {isActive ? "Active" : "Use this UI"}
                      </button>
                      <button
                        type="button"
                        disabled={!edited}
                        onClick={() => {
                          resetUi(ui.id);
                          toast.success("Reset to default theme and music");
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:cursor-default disabled:opacity-40"
                      >
                        <RotateCcw className="size-3" /> Reset to default
                      </button>
                    </div>

                    <UiMusicControls uiId={ui.id} compact />
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * The contextual Reset in Settings.
 *
 * Visible whenever the active UI differs from its dedicated defaults (theme
 * override or uploaded track), and it restores that UI — not every UI.
 */
export function ResetActiveUiCard() {
  const state = useUiState();
  const ui = uiById(state.activeUi);
  const edited = isUiEdited(ui.id);
  const pref = state.prefs[ui.id];

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <RotateCcw className="size-4 text-primary" />
        Reset this UI to its default
      </h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        You are in <span className="font-semibold text-foreground">{ui.name}</span>.
        Its dedicated default is{" "}
        <span className="font-semibold text-foreground">
          {themeMeta(ui.defaultTheme).label}
        </span>{" "}
        with the {ui.defaultTrack} bed. Reset restores both and removes any
        normal Settings theme override for this UI — the rest of the app is
        untouched.
      </p>
      {pref?.theme && (
        <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-mono text-[10px] text-amber-500">
          override · {themeMeta(pref.theme).label}
          {pref.music?.custom ? ` · custom track "${pref.music.name}"` : ""}
        </p>
      )}
      <button
        type="button"
        disabled={!edited}
        onClick={() => {
          resetUi(ui.id);
          toast.success(`${ui.name.split("—")[0].trim()} reset to default`);
        }}
        className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-40"
      >
        <RotateCcw className="size-3.5" />
        {edited ? "Reset to Default" : "Already at default"}
      </button>
    </section>
  );
}

/** Per-UI music: play/pause, volume, loop, upload/replace, clear, revert. */
export function UiMusicControls({
  uiId,
  compact,
}: {
  uiId: UiId;
  compact?: boolean;
}) {
  const ui = uiById(uiId);
  const music = useUiMusic(uiId);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div
      className={cn(
        "mt-2 rounded-lg border border-border/70 bg-background/40 px-2 py-1.5",
        !compact && "mt-3 px-3 py-2",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={music.toggle}
          aria-label={music.playing ? "Pause background music" : "Play background music"}
          className="grid size-7 cursor-pointer place-items-center rounded-md border border-primary/40 bg-primary/10 text-primary transition-colors hover:bg-primary/20"
        >
          {music.playing ? (
            <Pause className="size-3.5" />
          ) : (
            <Play className="size-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={music.toggleMuted}
          aria-label={music.setting.muted ? "Unmute this UI's music" : "Mute this UI's music"}
          className="grid size-7 cursor-pointer place-items-center rounded-md border border-border text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          {music.setting.muted ? (
            <VolumeX className="size-3.5" />
          ) : (
            <Volume2 className="size-3.5" />
          )}
        </button>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(music.setting.volume * 100)}
          onChange={(event) => music.setVolume(Number(event.target.value) / 100)}
          aria-label="Background music volume"
          className="h-1 min-w-16 flex-1 cursor-pointer accent-[var(--primary)]"
        />
        <span className="w-8 shrink-0 text-right font-mono text-[9px] text-muted-foreground">
          {Math.round(music.setting.volume * 100)}%
        </span>
        <button
          type="button"
          onClick={music.toggleLoop}
          aria-pressed={music.setting.loop}
          className={cn(
            "cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase transition-colors",
            music.setting.loop
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border text-muted-foreground",
          )}
        >
          loop
        </button>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex cursor-pointer items-center gap-1 rounded border border-border px-1.5 py-0.5 font-mono text-[9px] uppercase text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          {busy ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <Upload className="size-3" />
          )}
          {music.hasCustom ? "replace" : "upload"}
        </button>
        {(music.hasCustom || music.setting.muted) && (
          <button
            type="button"
            onClick={() => {
              void music.clearTrack();
              toast.success("Track cleared — back to the default assignment");
            }}
            className="cursor-pointer rounded border border-border px-1.5 py-0.5 font-mono text-[9px] uppercase text-muted-foreground transition-colors hover:border-rose-500/50 hover:text-rose-400"
          >
            clear
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBusy(true);
            try {
              await music.upload(file);
              toast.success(`Music uploaded for ${ui.name.split("—")[0].trim()}`);
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>

      <p className="mt-1 flex flex-wrap items-center gap-1 truncate font-mono text-[9px] text-muted-foreground">
        <Music2 className="size-2.5 shrink-0" />
        <span className="truncate">
          {music.setting.name}
          {music.setting.custom ? " · custom" : " · default"}
        </span>
        {music.blocked && (
          <span className="shrink-0 text-amber-500">tap anywhere to start</span>
        )}
        {music.error && (
          <span className="shrink-0 text-rose-400">{music.error}</span>
        )}
      </p>
    </div>
  );
}

/**
 * Master Controls' per-UI background-music manager: all ten assignments in one
 * place, each independently replaceable and revertible.
 */
export function UiMusicManager() {
  const state = useUiState();
  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Music2 className="size-4 text-primary" />
        Per-UI background music
      </h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Upload or replace the background track for any individual UI. The file
        is stored on this device (IndexedDB), plays only while that UI is
        active, and obeys the loop, volume and mute controls below. Clearing a
        track returns that UI to its shipped default assignment.
      </p>

      <div className="mt-3 space-y-2">
        {UIS.map((ui) => {
          const isActive = state.activeUi === ui.id;
          return (
            <div
              key={ui.id}
              className={cn(
                "rounded-xl border px-3 py-2",
                isActive ? "border-primary/50 bg-primary/5" : "border-border bg-card/30",
              )}
            >
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-[12px] font-semibold">
                  {ui.name}
                </p>
                {isActive ? (
                  <span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-1.5 py-px font-mono text-[9px] uppercase text-primary">
                    active
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveUi(ui.id);
                      toast.success(`${ui.name.split("—")[0].trim()} applied`);
                    }}
                    className="shrink-0 cursor-pointer rounded border border-border px-1.5 py-0.5 font-mono text-[9px] uppercase text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
                  >
                    use
                  </button>
                )}
              </div>
              <UiMusicControls uiId={ui.id} compact />
            </div>
          );
        })}
      </div>
    </section>
  );
}
