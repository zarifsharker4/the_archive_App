import { getAmbientEngine } from "@/lib/audio";
import { useSyncExternalStore } from "react";

/**
 * Live ambient-audio state, shared by every control that shows it.
 *
 * Previously the header button and the settings panel each ran their own
 * 500 ms `setInterval` poll against the engine singleton. Several timers
 * re-rendering while audio was being switched is exactly the kind of work that
 * made the header and bottom nav feel frozen. The engine now pushes a snapshot
 * instead, so controls update exactly when the audio state actually changes.
 */
export function useAmbientAudio(): { muted: boolean; running: boolean } {
  const engine = getAmbientEngine();
  const snapshot = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
    () => "00",
  );
  return { muted: snapshot[0] === "1", running: snapshot[1] === "1" };
}
