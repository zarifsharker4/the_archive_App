import { Music4, Radio, Volume2, VolumeX, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import {
  getAmbientEngine,
  isValidTrackUrl,
  readTrack,
  type AmbientEngine,
} from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";
import { cn } from "@/lib/utils";

/**
 * Background Audio settings (Section 2).
 *
 * Custom track link + a global mute control. The ambient source is a Web Audio
 * drone by default; pasting a URL switches it to that stream, which loops for as
 * long as the tab is open.
 */
export function AudioSettings() {
  const engine = getAmbientEngine();
  const [track, setTrack] = useState(() => readTrack());
  const [draft, setDraft] = useState(() => readTrack());
  const [muted, setMuted] = useState(() => engine.isMuted);
  const [fxOn, setFxOn] = useState(() => getFxEngine().isEnabled);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Poll the engine so the toggle reflects an un/mute from the header icon.
  useEffect(() => {
    const id = window.setInterval(() => {
      setMuted((p) => (p === engine.isMuted ? p : engine.isMuted));
    }, 500);
    return () => window.clearInterval(id);
  }, [engine]);

  const saveTrack = () => {
    const result = isValidTrackUrl(draft);
    if (!result.ok) {
      setError(result.error);
      setSaved(false);
      return;
    }
    setError(null);
    engine.setTrack(result.url);
    setTrack(result.url);
    setDraft(result.url);
    setSaved(true);
    // Starting playback needs a gesture, and this click is one.
    engine.unlock();
    getFxEngine().play("switch");
    window.setTimeout(() => setSaved(false), 2500);
  };

  const clearTrack = () => {
    engine.setTrack("");
    setTrack("");
    setDraft("");
    setError(null);
    setSaved(false);
  };

  const toggleMute = () => {
    engine.unlock();
    setMuted(engine.toggleMute());
  };

  const toggleFx = () => {
    const fx = getFxEngine();
    fx.setEnabled(!fx.isEnabled);
    setFxOn(fx.isEnabled);
    // Play immediately so the user hears the effect they just enabled.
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
        blank for the built-in synthesized drone, or paste a radio/audio URL.
      </p>

      <label className="mb-1.5 block text-xs font-medium" htmlFor="archive-track">
        Custom track link
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="archive-track"
          type="url"
          inputMode="url"
          placeholder="https://… (audio or stream URL)"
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
          {track && (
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
        <span className="font-mono">{track || "built-in ambient drone"}</span>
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