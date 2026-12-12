import { getMusicPlayer, type MusicPlayerState } from "@/lib/music-player";
import { useSyncExternalStore } from "react";

/**
 * Live background-music state, shared by the Music tab and the global dock.
 *
 * The track position is deliberately a second store: a per-second timeupdate
 * must re-render the seek bar, not the entire 25-card gallery.
 */
export function useMusicPlayer(): MusicPlayerState {
  const player = getMusicPlayer();
  return useSyncExternalStore(
    player.subscribe,
    player.getSnapshot,
    player.getServerSnapshot,
  );
}

/** Elapsed whole seconds of the active track. */
export function useMusicProgress(): number {
  const player = getMusicPlayer();
  return useSyncExternalStore(
    player.subscribeProgress,
    player.getProgressSnapshot,
    player.getServerProgressSnapshot,
  );
}
