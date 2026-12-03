import { useCallback, useEffect, useRef, useState } from "react";
import { applyTheme, isValidTheme } from "@/lib/themes";
import { uiById, type UiId } from "@/lib/uis";
import {
  clampVolume,
  deleteUiMusicFile,
  effectiveTheme,
  loadUiMusicFile,
  readUiState,
  resetUi,
  saveUiMusicFile,
  setActiveUi,
  setUiMusicSetting,
  setUiThemeOverride,
  subscribeUiState,
  type UiMusicSetting,
  type UiState,
} from "@/lib/ui-state";

/**
 * The UI-experience runtime.
 *
 * One hook owns both halves of "which UI am I in?":
 *
 *   1. **Theme** — applies the active UI's effective palette (its dedicated
 *      default, or the member's override) and records a theme picked in
 *      Settings as an override for that UI. Reset deletes the override, so the
 *      dedicated default comes straight back.
 *   2. **Music** — plays that UI's assigned background track. Autoplay is
 *      blocked by browsers until a gesture, so playback is attempted on load
 *      and retried on the first pointer/key interaction. Every failure is
 *      swallowed: a missing file or a blocked play never breaks the app.
 */

export function useUiState(): UiState {
  const [state, setState] = useState<UiState>(() => readUiState());
  useEffect(() => {
    const sync = () => setState(readUiState());
    const unsubscribe = subscribeUiState(sync);
    window.addEventListener("storage", sync);
    return () => {
      unsubscribe();
      window.removeEventListener("storage", sync);
    };
  }, []);
  return state;
}

/**
 * True while this module is applying a theme itself — the global
 * `archive-theme-change` listener must ignore its own writes or every switch
 * would be recorded as a member override.
 */
let applyingInternally = false;

function applyInternal(theme: Parameters<typeof applyTheme>[0]) {
  applyingInternally = true;
  try {
    applyTheme(theme);
  } finally {
    // The event is dispatched synchronously by applyTheme.
    applyingInternally = false;
  }
}

export interface UiMusicController {
  setting: UiMusicSetting;
  playing: boolean;
  blocked: boolean;
  error: string | null;
  hasCustom: boolean;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  setVolume: (volume: number) => void;
  toggleLoop: () => void;
  toggleMuted: () => void;
  upload: (file: File) => Promise<void>;
  clearTrack: () => Promise<void>;
  revertToDefault: () => Promise<void>;
}

/**
 * Playback for one UI's assigned track. `uiId` is usually the active UI; the
 * Master Controls panel mounts one instance per UI so a track can be auditioned
 * without switching the whole interface.
 */
export function useUiMusic(uiId: UiId, enabled = true): UiMusicController {
  const definition = uiById(uiId);
  const state = useUiState();
  const saved = state.prefs[uiId]?.music;
  const [playing, setPlaying] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasCustom, setHasCustom] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const wantsPlayRef = useRef(false);

  const setting: UiMusicSetting = saved ?? {
    name: definition.defaultTrack,
    volume: definition.defaultVolume,
    loop: true,
    muted: false,
    custom: false,
    updatedAt: 0,
  };

  // Build the audio element, resolving a custom blob from IndexedDB.
  useEffect(() => {
    let alive = true;
    const audio = new Audio();
    audio.loop = setting.loop;
    audio.volume = clampVolume(setting.volume);
    audio.muted = setting.muted;
    audio.preload = "auto";
    audioRef.current = audio;

    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onError = () => {
      setPlaying(false);
      setError("That track could not be played. Try another file.");
    };
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("error", onError);

    void (async () => {
      let src = definition.defaultTrackUrl;
      if (setting.custom) {
        const blob = await loadUiMusicFile(uiId);
        if (blob) {
          const url = URL.createObjectURL(blob);
          objectUrlRef.current = url;
          src = url;
        }
      }
      if (!alive) return;
      setHasCustom(setting.custom);
      audio.src = src;
      if (wantsPlayRef.current && enabled) {
        void audio.play().catch(() => setBlocked(true));
      }
    })();

    return () => {
      alive = false;
      audio.pause();
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("error", onError);
      audio.src = "";
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      audioRef.current = null;
    };
    // Rebuild only when the source changes — not on every volume tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uiId, setting.custom, setting.updatedAt, definition.defaultTrackUrl, enabled]);

  // Keep the live element in step with saved settings.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = clampVolume(setting.volume);
    audio.muted = setting.muted;
    audio.loop = setting.loop;
  }, [setting.volume, setting.muted, setting.loop]);

  const patch = useCallback(
    (next: Partial<UiMusicSetting>) => {
      const current = readUiState().prefs[uiId]?.music ?? {
        name: definition.defaultTrack,
        volume: definition.defaultVolume,
        loop: true,
        muted: false,
        custom: false,
        updatedAt: Date.now(),
      };
      setUiMusicSetting(uiId, { ...current, ...next });
    },
    [uiId, definition.defaultTrack, definition.defaultVolume],
  );

  const play = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    wantsPlayRef.current = true;
    setError(null);
    void audio
      .play()
      .then(() => setBlocked(false))
      .catch(() => setBlocked(true));
  }, []);

  const pause = useCallback(() => {
    wantsPlayRef.current = false;
    audioRef.current?.pause();
  }, []);

  const toggle = useCallback(() => {
    if (audioRef.current?.paused) play();
    else pause();
  }, [play, pause]);

  // Autoplay policy: retry the pending track on the first real gesture.
  useEffect(() => {
    if (!blocked || !enabled) return;
    const retry = () => {
      if (wantsPlayRef.current) play();
    };
    window.addEventListener("pointerdown", retry, { once: true });
    window.addEventListener("keydown", retry, { once: true });
    return () => {
      window.removeEventListener("pointerdown", retry);
      window.removeEventListener("keydown", retry);
    };
  }, [blocked, enabled, play]);

  const upload = useCallback(
    async (file: File) => {
      setError(null);
      if (!file.type.startsWith("audio/")) {
        setError("Pick an audio file (mp3, m4a, ogg or wav).");
        return;
      }
      try {
        const next = await saveUiMusicFile(uiId, file);
        wantsPlayRef.current = true;
        setHasCustom(true);
        // The rebuild effect starts playback from the new source.
        window.setTimeout(() => play(), 60);
        void next;
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not save that audio file.",
        );
      }
    },
    [uiId, play],
  );

  const clearTrack = useCallback(async () => {
    await deleteUiMusicFile(uiId);
    setHasCustom(false);
    pause();
    setUiMusicSetting(uiId, undefined);
  }, [uiId, pause]);

  const revertToDefault = useCallback(async () => {
    await deleteUiMusicFile(uiId);
    setHasCustom(false);
    pause();
    setUiMusicSetting(uiId, undefined);
  }, [uiId, pause]);

  return {
    setting,
    playing,
    blocked,
    error,
    hasCustom,
    play,
    pause,
    toggle,
    setVolume: (volume) => patch({ volume: clampVolume(volume) }),
    toggleLoop: () => patch({ loop: !setting.loop }),
    toggleMuted: () => patch({ muted: !setting.muted }),
    upload,
    clearTrack,
    revertToDefault,
  };
}

/**
 * Mounted once by the shell. Applies the active UI's palette, records Settings
 * theme picks as per-UI overrides, and plays the active UI's track.
 */
export function useUiExperienceRuntime(): void {
  const state = useUiState();
  const uiId = state.activeUi;
  const definition = uiById(uiId);

  // Paint the active UI's effective theme whenever it (or its override) changes.
  useEffect(() => {
    const theme = effectiveTheme(uiId);
    if (document.documentElement.dataset.theme === theme) return;
    applyInternal(theme);
  }, [uiId, state.prefs]);

  // A theme picked in Settings becomes this UI's override; picking the UI's own
  // dedicated default clears it again.
  //
  // `applyTheme` is also called during ThemeProvider's render, so this listener
  // must ignore any notification whose painted theme already matches the
  // active UI's effective theme — otherwise writing an override would re-render
  // the provider, re-dispatch, and loop.
  useEffect(() => {
    const onThemeChange = () => {
      if (applyingInternally) return;
      const current = readUiState().activeUi;
      const applied = document.documentElement.dataset.theme ?? "";
      if (!isValidTheme(applied)) return;
      if (applied === effectiveTheme(current)) return;
      setUiThemeOverride(
        current,
        applied === uiById(current).defaultTheme ? undefined : applied,
      );
    };
    window.addEventListener("archive-theme-change", onThemeChange);
    return () =>
      window.removeEventListener("archive-theme-change", onThemeChange);
  }, []);

  // Background music for the active UI.
  const music = useUiMusic(uiId);
  const startedRef = useRef<string | null>(null);
  useEffect(() => {
    if (music.setting.muted) return;
    if (startedRef.current === uiId) return;
    startedRef.current = uiId;
    music.play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uiId, music.setting.muted]);

  void definition;
}
