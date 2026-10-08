import { Music4, Radio, Volume2, VolumeX, Zap } from "lucide-react";
import { useState } from "react";
import { resolveLocalTrack, isValidTrackUrl, readTrack, type AmbientEngine } from "@/lib/audio";
import { getAmbientEngine } from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";
import { useAmbientAudio } from "@/hooks/use-ambient";
import { cn } from "@/lib/utils";

/** Small inline helper that turns an empty/local input into the current local
 * track the player is actually using, so the "currently playing" line mirrors
 * the engine's real source after restore from storage.
 */
function displayedTrack(track: string): string {
  if (!track) return "built-in ambient drone";
  if (track === "/audio/ambient-drone.mp3" || track === "/audio/stranger-kids.mp3") {
    return track === "/audio/stranger-kids.mp3" ? "Stranger Kids theme (local)" : "Stranger Things ambient (local)";
  }
  return track;
}

/** Background Audio settings (Section 2).
 *
 * Custom track link + a global mute control. The ambient source is a Web Audio
 * synthesized drone by default; pasting a URL switches it to that stream, which
 * loops for as long as the tab is open. Local bundled tracks live in
 * `public/audio/` — they start without any external request or CORS.
 */
export function AudioSettings() {
  const engine = getAmbientEngine();
  const currentTrack = engine.currentTrack;
  const displayed = currentTrack || "built-in ambient drone";
  const [track, setTrack] = useState(() => displayed);
  const [draft, setDraft] = useState(() => displayed);
  const { muted } = useAmbientAudio();
  const [fxOn, setFxOn] = useState(() => getFxEngine().isEnabled);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const saveTrack = () => {
    // Try the local quick-picks first; those are shipped inside the app and
    // need no network or CORS. Online URLs are accepted second.
    const local = resolveLocalTrack(draft);
    if (local !== undefined) {
      engine.setTrack(local);
      setTrack(local);
      setDraft(local);
      setSaved(true);
      getFxEngine().play("switch");
      window.setTimeout(() => setSaved(false), 2500);
      return;
    }
    const result = isValidTrackUrl(draft);
    if (!result.ok) {
      setError(result.error);
      setSaved(false);
      return;
    }
    engine.setTrack(result.url);
    setTrack(result.url);
    setDraft(result.url);
    setSaved(true);
    getFxEngine().play("switch");
    window.setTimeout(() => setSaved(false), 2500);
  };

  const clearTrack = () => {
    engine.setTrack("");
    setTrack("built-in ambient drone");
    setDraft("");
    setSaved(false);
  };

  const toggleMute = () => {
    engine.unlock();
    engine.toggleMute();
  };

  const toggleFx = () => {
    const fx = getFxEngine();
    fx.setEnabled(!fx.isEnabled);
    setFxOn(fx.isEnabled);
    if (fx.isEnabled) fx.play("switch");
  };

  return (
    <section className="glass rounded-2xl p-4 sm:p-5" aria-label="Background audio">
      <div className="mb-1 flex items-center gap-2">
        <Music4 className="size-4 text-primary" />
        <h2 className="text-base font-semibold">Background Audio</h2>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        A continuous ambient loop plays while the app is open. Leave the link
        blank for the built-in synthesized drone, or paste a radio/audio URL. Local
        tracks in /audio/ start without any external request.
      </p>

      <label className="mb-1.5 block text-xs font-medium" htmlFor="archive-track">
        Custom track link
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="archive-track"
          type="text"
          inputMode="url"
          placeholder="https://… or /audio/ambient-drone.mp3"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") saveTrack();
          }}
          className="flex-1 rounded-lg border border-border bg-input px-3 py-2 text-sm outline-none transition-colors focus:border-primary/60"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={saveTrack}
            className="flex items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-xs font-medium transition-colors hover:bg-primary/20"
          >
            <Radio className="size-3.5" aria-hidden />
            Apply
          </button>
          {draft && (
            <button
              type="button"
              onClick={clearTrack}
              className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      {saved && !error && (
        <p className="mt-2 text-xs text-primary">Track saved. It loops from now on.</p>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground/80">
        Currently playing:{" "}
        <span className="font-mono">{displayed}</span>
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <ToggleRow
          icon={muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
          label="Ambient audio"
          hint={muted ? "Muted" : "Playing"}
          on={!muted}
          onClick={toggleMute}
        />
        <ToggleRow
          icon={<Zap className="size-3.5" />}
          label="Button FX"
          hint={fxOn ? "Click + haptic" : "Off"}
          on={fxOn}
          onClick={toggleFx}
        />
      </div>
    </section>
  );
}

function ToggleRow({
  icon,
  label,
  hint,
  on,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "flex flex-1 items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors",
        on ? "border-primary/50 bg-primary/10" : "border-border bg-card/50",
      )}
    >
      <span className={on ? "text-primary" : "text-muted-foreground"}>{icon}</span>
      <span className="flex-1 font-medium">{label}</span>
      <span className="text-muted-foreground">{hint}</span>
    </button>
  );
}

export type { AmbientEngine };
