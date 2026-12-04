/**
 * Voice playback — the browser half of the ElevenLabs integration.
 *
 * Two engines, one API:
 *   1. **ElevenLabs** (default): the signed-in app asks a Convex action for a
 *      short MP3 and plays it. The API key never leaves the server.
 *   2. **Browser speech** (`speechSynthesis`): the fallback whenever the action
 *      fails, is disabled, or the device is offline — so a quota error or a
 *      blocked network never leaves the learner without a voice.
 *
 * Only one line plays at a time: a new `speak` cancels whatever was playing,
 * which is what a conversation needs (no queue of stale coaching sentences
 * piling up behind the current answer).
 */

let currentAudio: HTMLAudioElement | null = null;
let currentUtterance: SpeechSynthesisUtterance | null = null;

/** Which engine produced the last spoken line. */
export type VoiceEngine = "elevenlabs" | "browser" | "none";

let engine: VoiceEngine = "none";
let engineReason: string | null = null;
const engineListeners = new Set<() => void>();

/**
 * Engine status is shared, not per-component.
 *
 * Learn mounts four conversations at once; a local `engine` per component made
 * the same page show "ElevenLabs" on one card and "device voice" on another
 * depending on which had spoken last. One store keeps every badge honest.
 */
export function subscribeVoiceEngine(fn: () => void): () => void {
  engineListeners.add(fn);
  return () => engineListeners.delete(fn);
}

export function getVoiceEngineSnapshot(): VoiceEngine {
  return engine;
}

export function getVoiceReasonSnapshot(): string | null {
  return engineReason;
}

export function setVoiceStatus(next: VoiceEngine, reason: string | null = null): void {
  if (next === engine && reason === engineReason) return;
  engine = next;
  engineReason = reason;
  for (const fn of engineListeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

export function stopVoice(): void {
  if (currentAudio) {
    try {
      currentAudio.pause();
    } catch {
      /* already stopped */
    }
    currentAudio.src = "";
    currentAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* unsupported */
    }
  }
  currentUtterance = null;
}

/** True when the device can speak with its own voice engine. */
export function browserSpeechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/**
 * Play one base64 MP3.
 *
 * Resolves when playback ends (or is interrupted) and rejects only when the
 * browser refuses to decode it, which is the caller's cue to use the fallback.
 */
export function playBase64Audio(base64: string, mime = "audio/mpeg"): Promise<void> {
  return new Promise((resolve, reject) => {
    stopVoice();
    const audio = new Audio(`data:${mime};base64,${base64}`);
    currentAudio = audio;
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (currentAudio === audio) currentAudio = null;
      if (error) reject(error);
      else resolve();
    };
    audio.onended = () => finish();
    audio.onerror = () => finish(new Error("The browser could not play the returned audio."));
    void audio.play().catch((error: unknown) => {
      finish(error instanceof Error ? error : new Error("Playback was blocked."));
    });
  });
}

/**
 * Speak with the device voice. Resolves on end so callers can chain lines; a
 * cancelled utterance resolves rather than rejects (cancellation is normal).
 */
export function speakWithBrowser(text: string, options?: { rate?: number; pitch?: number }): Promise<void> {
  if (!browserSpeechSupported()) return Promise.resolve();
  return new Promise((resolve) => {
    stopVoice();
    const utterance = new SpeechSynthesisUtterance(text.slice(0, 600));
    utterance.rate = options?.rate ?? 1;
    utterance.pitch = options?.pitch ?? 1;
    utterance.lang = "en-US";
    // Prefer an installed English voice so the accent is stable across devices.
    try {
      const voices = window.speechSynthesis.getVoices();
      const preferred =
        voices.find((voice) => /en[-_]US/i.test(voice.lang) && /female|samantha|zira|google/i.test(voice.name)) ??
        voices.find((voice) => /^en/i.test(voice.lang));
      if (preferred) utterance.voice = preferred;
    } catch {
      /* voice list unavailable — the default is fine */
    }
    utterance.onend = () => resolve();
    utterance.onerror = () => resolve();
    currentUtterance = utterance;
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      resolve();
    }
  });
}

/** Is anything currently audible? */
export function isSpeaking(): boolean {
  if (currentAudio && !currentAudio.paused) return true;
  if (currentUtterance && typeof window !== "undefined" && "speechSynthesis" in window) {
    return window.speechSynthesis.speaking;
  }
  return false;
}

/**
 * Morse read-out that the browser voice can pronounce.
 *
 * `.` and `-` are punctuation to a TTS engine and get skipped or read as
 * "dot dot". Spelling the lengths out keeps the rhythm audible.
 */
export function spokenMorse(pattern: string): string {
  return pattern
    .trim()
    .split("")
    .map((char) => (char === "." ? "dot" : char === "-" ? "dash" : char === "/" ? "slash" : " "))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A letter-name read-out for the ElevenLabs voice ("A" alone says "ay"). */
export function spokenLetter(letter: string): string {
  return `Letter ${letter.toUpperCase()}.`;
}
