import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { getAmbientEngine } from "@/lib/audio";
import { getRealmAmbience } from "@/lib/realm-ambience";
import {
  isRealmAmbienceEnabled,
  isUpsideDown,
  subscribeRealmAmbience,
  subscribeUpsideDown,
} from "@/lib/realm";
import { SporeField } from "./SporeField";

// The floating draggable Upside-Down switch has been removed (Dual-UI cleanup):
// while the Upside Down is active the screen stays completely clean — no toggle
// hover anywhere on the interface. The only exit is the interface projection
// selector in Settings → UI (Settings → Themes, Music, UI & Scaling Presets),
// which is always reachable because the atmosphere layers are
// pointer-events-none. The dedicated ambience on/off switch lives beside those
// projection controls, not on the overlay.

/**
 * Mounts the Dual-UI System: children render unchanged — the default "Right
 * Side Up" UI — and only while the Upside Down projection is active does the
 * provider stamp `<html data-realm="upside-down">` (which powers the realm
 * styling in index.css), fade in the dimmer + crimson vignette + drifting
 * spores and swap the audio session:
 *
 *   • the standard background-music bed is suspended the same way the Music
 *     Vault player suspends it (`suspendForMusic`), so nothing standard plays;
 *   • the eerie Upside Down ambience starts entirely — unless the user turned
 *     that dedicated bed off in Settings → UI, in which case the visuals stay
 *     and their own audio keeps playing untouched;
 *   • on leaving, the ambience stops and nothing else starts: the standard
 *     bed is left silent unless the user explicitly turns it on.
 *
 * The old draggable floating switch was removed deliberately: it cluttered the
 * projection. Independent of how this file is imported, leaving the Upside Down
 * is done from the Settings module's Dual-UI System cards.
 *
 * The last effect guards against late resume attempts: if the vault player (or
 * anything else) restarts the standard bed while the Upside Down is active, it
 * is suspended again — the alternate mode never plays standard music.
 */
export function RealmProvider({ children }: { children: React.ReactNode }) {
  const active = useSyncExternalStore(
    subscribeUpsideDown,
    isUpsideDown,
    () => false,
  );

  // Mirror the projection onto <html> for the realm-scoped styling (glitch
  // shifts, dimmed chrome details). Removed the instant the mode leaves, so the
  // default UI renders with no extra attribute attached.
  useEffect(() => {
    const root = document.documentElement;
    if (active) root.dataset.realm = "upside-down";
    else delete root.dataset.realm;
    return () => {
      delete root.dataset.realm;
    };
  }, [active]);

  // The dedicated ambience bed can be switched off independently of the
  // visuals (Settings → UI → Upside Down ambience). Read through the same
  // external store so flipping it takes effect in the same tick.
  const ambienceOn = useSyncExternalStore(
    subscribeRealmAmbience,
    isRealmAmbienceEnabled,
    () => true,
  );

  // The audio session swap. Activation always originates from a user gesture
  // (the settings card in the projection selector), so the AudioContext is created
  // inside that gesture and autoplay policy never blocks it.
  //
  // The eerie bed is strictly realm-scoped. Outside the Upside Down it is torn
  // down and the standard background bed is NOT restarted — that resume was the
  // global leak: it un-suppressed the bed on every mount, so the next tap
  // anywhere started the drone on every page of the app.
  const wasActive = useRef(false);
  useEffect(() => {
    const ambience = getRealmAmbience();
    const bed = getAmbientEngine();
    if (active) {
      if (ambienceOn) {
        bed.suspendForMusic();
        ambience.start();
      } else {
        // The switch means silence now — no 1.4s tail.
        ambience.stop(true);
      }
    } else {
      ambience.stop();
      // Only a real transition out of the realm touches the standard bed; a
      // plain mount on a normal page must leave audio exactly as it was.
      if (wasActive.current) bed.suspendForMusic();
    }
    wasActive.current = active;
  }, [active, ambienceOn]);

  // Late standard-bed restarts (a vault track closing, a mute toggle) must not
  // resurrect normal background music inside the Upside Down. The snapshot
  // changes exactly once per start/stop, so this settles rather than loops.
  const bedSnapshot = useSyncExternalStore(
    getAmbientEngine().subscribe,
    getAmbientEngine().getSnapshot,
    () => "00",
  );
  const bedRunning = bedSnapshot[1] === "1";
  useEffect(() => {
    if (active && ambienceOn && bedRunning) {
      getAmbientEngine().suspendForMusic();
    }
  }, [active, ambienceOn, bedRunning]);

  return (
    <>
      {children}
      <AnimatePresence>
        {active && (
          <motion.div
            key="upside-down-layer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.8, ease: "easeInOut" }}
          >
            <AtmosphereLayers />
            <SporeField />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * Lighting: a subtle darkening wash plus a deep crimson vignette creeping in
 * from the edges. Everything is `pointer-events-none`, so the entire interface
 * beneath stays fully interactive — barely-readable would be a bug.
 */
function AtmosphereLayers() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[60]">
      {/* Slightly reduced screen lighting — moody, not black. A slow breathe
          keeps it alive without drawing attention to itself. */}
      <div className="realm-dim absolute inset-0" />
      {/* Deep crimson vignette shadows. */}
      <div className="realm-vignette absolute inset-0" />
      {/* One faint scanline shimmer during the swap-in, like a reality tear. */}
      <motion.div
        className="realm-tear absolute inset-0"
        initial={{ opacity: 0.55 }}
        animate={{ opacity: 0 }}
        transition={{ duration: 1.6, ease: "easeOut" }}
      />
    </div>
  );
}
