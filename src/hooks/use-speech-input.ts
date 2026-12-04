import { useCallback, useEffect, useRef, useState } from "react";

/**
 * `useSpeechInput` — microphone dictation for the Learn coaches.
 *
 * Uses the browser's Web Speech recognition (Chrome, Edge, Safari). No audio is
 * stored: one final transcript is handed to the caller, which sends it exactly
 * as if it had been typed. When the API is missing the hook reports
 * `supported: false` and the UI simply hides the mic button.
 */

interface RecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

interface RecognitionEventLike {
  resultIndex: number;
  results: { length: number; [index: number]: RecognitionResultLike };
}

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface SpeechInputOptions {
  lang?: string;
  /** Called once with the final transcript. */
  onResult: (text: string) => void;
}

export function useSpeechInput({ lang = "en-US", onResult }: SpeechInputOptions) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(false);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const resultRef = useRef(onResult);
  resultRef.current = onResult;

  useEffect(() => {
    setSupported(recognitionCtor() !== null);
    return () => {
      recognitionRef.current?.abort();
      recognitionRef.current = null;
    };
  }, []);

  const stop = useCallback(() => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setListening(false);
  }, []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setSupported(false);
      setError("This browser cannot listen — type your message instead.");
      return;
    }
    if (recognitionRef.current) {
      recognitionRef.current.abort();
      recognitionRef.current = null;
    }
    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => {
      setListening(true);
      setError(null);
    };
    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result?.isFinal) transcript += result[0]?.transcript ?? "";
      }
      const clean = transcript.trim();
      if (clean) resultRef.current(clean);
    };
    recognition.onerror = (event) => {
      const code = event.error ?? "";
      setError(
        code === "not-allowed" || code === "service-not-allowed"
          ? "Microphone access is blocked for this site."
          : code === "no-speech"
            ? "I did not catch that — try again."
            : "The microphone stopped unexpectedly.",
      );
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setListening(false);
      setError("The microphone is already in use.");
    }
  }, [lang]);

  return { supported, listening, error, start, stop, toggle: () => (listening ? stop() : start()) };
}
