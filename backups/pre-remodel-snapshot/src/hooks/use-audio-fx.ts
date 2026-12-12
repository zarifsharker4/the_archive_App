import { getFxEngine } from "@/lib/audio-fx";
import { useSyncExternalStore } from "react";

/**
 * Live sound-effects state, pushed from the FX singleton.
 *
 * Mirrors `useAmbientAudio`: the header control and the settings panel both show
 * this, and neither has to poll the engine to stay in sync.
 */
export function useAudioFx(): { enabled: boolean } {
  const engine = getFxEngine();
  const snapshot = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
    () => "1",
  );
  return { enabled: snapshot === "1" };
}
