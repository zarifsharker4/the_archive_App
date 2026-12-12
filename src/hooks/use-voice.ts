import { useAction, useQuery } from "convex/react";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { api } from "@/convex/_generated/api";
import {
  browserSpeechSupported,
  getVoiceEngineSnapshot,
  getVoiceReasonSnapshot,
  isSpeaking,
  playBase64Audio,
  setVoiceStatus,
  speakWithBrowser,
  stopVoice,
  subscribeVoiceEngine,
  type VoiceEngine,
} from "@/lib/voice-playback";
import type { VoiceAssistant } from "@/lib/voice-meta";

/**
 * `useVoice` — one assistant line, ElevenLabs first, browser voice second.
 *
 * The Convex action returns base64 MP3 or a plain failure reason. A failure is
 * not surfaced as an error toast: voice is a convenience layer, so the hook
 * quietly speaks with `speechSynthesis` instead and reports which engine was
 * used (`engine`), which the Learn UI shows as a small badge.
 */
export type { VoiceEngine };

export interface SpeakOptions {
  /** Skip the enabled check (used by an explicit "Speak" button). */
  force?: boolean;
  /** Called when the line finishes, is cancelled, or falls back. */
  onDone?: () => void;
}

export function useVoice() {
  const remote = useAction(api.voiceControls.speak);
  const settings = useQuery(api.voiceControls.publicSettings);
  const [speaking, setSpeaking] = useState(false);
  const engine = useSyncExternalStore(
    subscribeVoiceEngine,
    getVoiceEngineSnapshot,
    getVoiceEngineSnapshot,
  );
  const lastReason = useSyncExternalStore(
    subscribeVoiceEngine,
    getVoiceReasonSnapshot,
    getVoiceReasonSnapshot,
  );
  const busyRef = useRef(false);

  const enabledFor = useCallback(
    (assistant: VoiceAssistant): boolean => {
      if (!settings) return true;
      return settings.assistants[assistant]?.enabled !== false;
    },
    [settings],
  );

  const speak = useCallback(
    async (assistant: VoiceAssistant, text: string, options?: SpeakOptions): Promise<VoiceEngine> => {
      const clean = (text ?? "").replace(/\s+/g, " ").trim();
      if (!clean) return "none";
      if (!options?.force && !enabledFor(assistant)) return "none";
      stopVoice();
      busyRef.current = true;
      setSpeaking(true);
      try {
        const result = await remote({ assistant, text: clean });
        if (result.ok) {
          try {
            await playBase64Audio(result.audio, result.mime);
            setVoiceStatus("elevenlabs");
            return "elevenlabs";
          } catch (playError) {
            // Decode/autoplay refused — the device voice still works.
            setVoiceStatus(
              "browser",
              playError instanceof Error ? playError.message : "playback-blocked",
            );
          }
        } else {
          setVoiceStatus("browser", result.reason ?? null);
        }
        if (!browserSpeechSupported()) {
          setVoiceStatus("none", lastReason);
          return "none";
        }
        await speakWithBrowser(clean);
        setVoiceStatus("browser", lastReason);
        return "browser";
      } catch (error) {
        const reason = error instanceof Error ? error.message : "voice-unavailable";
        setVoiceStatus("browser", reason);
        if (!browserSpeechSupported()) {
          setVoiceStatus("none", reason);
          return "none";
        }
        await speakWithBrowser(clean);
        setVoiceStatus("browser", reason);
        return "browser";
      } finally {
        busyRef.current = false;
        setSpeaking(false);
        options?.onDone?.();
      }
    },
    [enabledFor, remote],
  );

  const stop = useCallback(() => {
    stopVoice();
    busyRef.current = false;
    setSpeaking(false);
  }, []);

  return {
    speak,
    stop,
    speaking,
    engine,
    lastReason,
    enabledFor,
    settings,
    /** True while a line is audible (action in flight or audio playing). */
    active: speaking || isSpeaking(),
  };
}
