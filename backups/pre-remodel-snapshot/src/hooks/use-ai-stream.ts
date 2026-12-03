import { useAuthToken } from "@convex-dev/auth/react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  extractJson,
  streamAi,
  type AiAttachment,
  type AiProvider,
} from "@/lib/ai-stream";

/**
 * React binding for the AI Studio stream.
 *
 * Owns exactly one in-flight request at a time (a second `run` cancels the
 * first), keeps the accumulated text in state so a UI can render tokens as they
 * land, and never touches an API key — the deployment holds it and authorises
 * the request with this session's identity token.
 */
export interface RunAiArgs {
  provider: AiProvider;
  prompt: string;
  system?: string;
  /** Images (data URLs) or text files the model should read with the prompt. */
  attachments?: AiAttachment[];
  /** Called once the stream ends with the full text (never on abort). */
  onComplete?: (text: string) => void;
}

export function useAiStream() {
  const token = useAuthToken();
  const [text, setText] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  }, []);

  const reset = useCallback(() => {
    setText("");
    setError(null);
  }, []);

  const run = useCallback(
    async ({ provider, prompt, system, attachments, onComplete }: RunAiArgs) => {
      // A new request supersedes the previous one instead of racing it.
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setStreaming(true);
      setError(null);
      setText("");

      try {
        const full = await streamAi({
          provider,
          prompt,
          system,
          attachments,
          token,
          signal: controller.signal,
          onDelta: (_delta, sofar) => {
            if (mountedRef.current) setText(sofar);
          },
        });

        if (!mountedRef.current) return full;
        if (controller.signal.aborted) return full;

        setText(full);
        onComplete?.(full);
        return full;
      } catch (err) {
        if (controller.signal.aborted) return "";
        const message =
          err instanceof Error ? err.message : "The assistant failed to answer.";
        if (mountedRef.current) setError(message);
        throw err;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        if (mountedRef.current) setStreaming(false);
      }
    },
    [token],
  );

  return { text, streaming, error, run, stop, reset, extractJson };
}
