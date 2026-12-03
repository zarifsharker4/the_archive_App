import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Loader2, Mic, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * WhatsApp-style voice note recorder for the Cerebro composer.
 *
 * Flow: tap the mic → permission → recording pill with a live timer → stop
 * sends, X discards. The recorded blob is handed to `onSend`, which uploads it
 * and posts it as an audio attachment on the thread; while that upload runs the
 * pill shows a spinner and the controls are locked so a double tap cannot post
 * the same note twice.
 *
 * Browsers without `MediaRecorder` (or without a microphone) fail with a clear
 * toast instead of leaving the UI stuck in a recording state.
 */
export function VoiceRecorder({
  disabled,
  onSend,
  className,
}: {
  disabled?: boolean;
  onSend: (blob: Blob, durationMs: number) => Promise<void>;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "recording" | "sending">("idle");
  const [seconds, setSeconds] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const discardRef = useRef(false);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const stopTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const reset = () => {
    stopTimer();
    stopTracks();
    recorderRef.current = null;
    chunksRef.current = [];
    setSeconds(0);
    setState("idle");
  };

  // Leaving the thread mid-recording must not keep the microphone hot.
  useEffect(() => {
    return () => {
      discardRef.current = true;
      try {
        recorderRef.current?.stop();
      } catch {
        /* already stopped */
      }
      stopTimer();
      stopTracks();
    };
  }, []);

  async function finish(mime: string) {
    stopTimer();
    stopTracks();
    const durationMs = startedRef.current ? Date.now() - startedRef.current : 0;
    const blob = new Blob(chunksRef.current, { type: mime });
    chunksRef.current = [];

    if (discardRef.current) {
      discardRef.current = false;
      reset();
      return;
    }
    if (blob.size < 512) {
      reset();
      toast.error("Nothing was recorded", { description: "Hold on a little longer and try again." });
      return;
    }

    setState("sending");
    try {
      await onSend(blob, durationMs);
      reset();
    } catch (err) {
      reset();
      toast.error("Voice message failed", {
        description:
          err instanceof Error && err.message ? err.message : "Try again in a moment.",
      });
    }
  }

  async function start() {
    if (disabled || state !== "idle") return;
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast.error("Voice messages aren't supported here", {
        description: "This browser has no microphone recorder. Type your message instead.",
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(
        stream,
        preferred ? { mimeType: preferred } : undefined,
      );
      chunksRef.current = [];
      discardRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        void finish(recorder.mimeType || preferred || "audio/webm");
      };
      recorder.start();
      recorderRef.current = recorder;
      startedRef.current = Date.now();
      setSeconds(0);
      setState("recording");
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedRef.current) / 1000);
        setSeconds(elapsed);
        // A runaway recording helps nobody; cap it at two minutes.
        if (elapsed >= 120) recorder.stop();
      }, 250);
    } catch {
      reset();
      toast.error("Microphone unavailable", {
        description: "Allow microphone access for this site to record a voice message.",
      });
    }
  }

  const stopAndSend = () => {
    try {
      recorderRef.current?.stop();
    } catch {
      reset();
    }
  };

  const cancel = () => {
    discardRef.current = true;
    try {
      recorderRef.current?.stop();
    } catch {
      reset();
    }
  };

  if (state === "idle") {
    return (
      <Button
        size="icon"
        variant="outline"
        className={cn("size-9 shrink-0", className)}
        disabled={disabled}
        onClick={() => void start()}
        aria-label="Record a voice message"
        title="Record a voice message"
      >
        <Mic className="size-4" />
      </Button>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-1 rounded-full border border-destructive/50 bg-destructive/10 px-1.5 py-1">
      <span className="ml-1 size-2 animate-pulse rounded-full bg-destructive" />
      <span className="font-mono text-[11px] tabular-nums text-destructive">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
      <Button
        size="icon"
        variant="ghost"
        className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
        onClick={cancel}
        disabled={state === "sending"}
        aria-label="Discard voice message"
        title="Discard"
      >
        <X className="size-3.5" />
      </Button>
      <Button
        size="icon"
        className="size-7 shrink-0"
        onClick={stopAndSend}
        disabled={state === "sending"}
        aria-label="Send voice message"
        title="Send voice message"
      >
        {state === "sending" ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Send className="size-3.5" />
        )}
      </Button>
    </div>
  );
}
