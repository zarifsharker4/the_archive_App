import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { useNavigate } from "react-router";
import { useAction } from "convex/react";
import {
  Archive,
  Bot,
  FlaskConical,
  ShieldAlert,
  User,
} from "lucide-react";
import { api } from "@/convex/_generated/api";
import { useAiStream } from "@/hooks/use-ai-stream";
import { useAuth } from "@/hooks/use-auth";
import { coinTierOf } from "@/hooks/use-coins";
import { aiPriceFor, chargeDailyFeature } from "@/lib/economy";
import { isGuestUser } from "@/lib/guest-session";
import { toast } from "sonner";
import type { AiProvider } from "@/lib/ai-stream";
import { errorText } from "@/lib/convex-error";
import {
  clearThread,
  formatContextWindow,
  loadThread,
  saveThread,
  type StoredAiMessage,
} from "@/lib/ai-memory";

/**
 * The two themed AI panels — Henderson AI and Archive AI.
 *
 * Both stream from the deployment's `/ai/stream` endpoint (`convex/aiStudio.ts`)
 * so replies render token by token; the buffered `chat:send` action stays as a
 * fallback for a deployment or proxy that buffers SSE. No component in this
 * file ever sees an API key.
 *
 * Memory architecture (see `lib/ai-memory.ts`):
 *   - the thread is persisted per assistant in IndexedDB, so navigating away
 *     from the panel no longer erases it;
 *   - only a capped, de-duplicated context window is sent with each prompt,
 *     and assistant turns are truncated, so the model can no longer fall into
 *     the recursive "repeat my previous answer" loop;
 *   - a thread can be wiped instantly (Henderson's Lab Mode privacy purge).
 *
 * Henderson's Lab Mode produces strict, copy-paste-ready output with no
 * `[Your Name]` / `[Your Roll]` placeholders, and — while it is on — copied text
 * plus 20 seconds of inactivity silently clears the thread and returns to The
 * Grid, so a supervisor glancing at the screen finds nothing.
 */
export type ChatbotId = "Archive_ai" | "Henderson";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

const LAB_MODE_KEY = "archive.henderson.lab-mode";

/** Inactivity window before Lab Mode wipes itself (milliseconds). */
export const LAB_PRIVACY_MS = 20_000;

/** Persona instruction for Lab Mode — strict, submission-ready, no placeholders. */
const LAB_MODE_SYSTEM =
  "LAB MODE IS ON. Produce the final, polished, submission-ready answer and nothing else — " +
  "no preamble, no explanation of what you are doing, no questions back. " +
  "The output must be strict, formally worded and immediately copy-pasteable into a lab report, " +
  "an email, an application or an assignment. " +
  "NEVER use bracketed placeholders such as [Your Name], [Your Roll], [Your ID], [Date], " +
  "[University], [Course Code], [Teacher] or <insert …>. " +
  "Where such a detail would normally appear, write a complete generic English construction instead " +
  "(for example 'This report was prepared and submitted for academic evaluation' rather than " +
  "'Prepared by [Your Name]'), or use neutral role nouns such as 'the student', 'the undersigned' " +
  "and 'the course instructor'. " +
  "Never mention that you are an AI, never add disclaimers, never refuse on style grounds. " +
  "Use clean headings, numbered steps, tables in plain text where useful, and complete sentences. " +
  "If the request is a lab task, give: objective, apparatus, procedure, observations, calculations, " +
  "result and conclusion, all filled in with concrete generic values rather than blanks.";

function readLabMode(): boolean {
  try {
    return localStorage.getItem(LAB_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeLabMode(on: boolean): void {
  try {
    localStorage.setItem(LAB_MODE_KEY, on ? "1" : "0");
  } catch {
    /* private mode */
  }
}

export function ChatPanel({
  id,
  label,
  role,
  prompt,
  icon,
}: {
  id: ChatbotId;
  label: string;
  role: string;
  prompt: string[];
  icon: ComponentType<{ className?: string }>;
}) {
  // The model call runs on the server; this component never sees an API key.
  const askAssistant = useAction(api.chat.send);
  const stream = useAiStream();
  const navigate = useNavigate();
  const { user } = useAuth();
  const tier = coinTierOf(user);
  const feature = id === "Archive_ai" ? "archive" : "henderson";
  // Guests never pay for Henderson AI; the paid tiers keep their daily price.
  const guest = isGuestUser(user);
  const dailyPrice = aiPriceFor(feature, tier, guest);

  const provider: AiProvider = id === "Archive_ai" ? "archive" : "henderson";
  const threadId = `thread:${id}`;

  const greeting: ChatMessage = {
    id: "greeting",
    role: "assistant",
    text: `Hi, I'm ${label}. ${role} Say something and I'll answer from my role description.`,
  };

  const [messages, setMessages] = useState<ChatMessage[]>([greeting]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(false);

  // ── Lab Mode (Henderson only) ───────────────────────────────────────────
  const labAvailable = id === "Henderson";
  const [labMode, setLabMode] = useState<boolean>(() =>
    labAvailable ? readLabMode() : false,
  );

  /** Wipe the visible thread and the IndexedDB copy. */
  const wipeThread = useCallback(async () => {
    setMessages([{ ...greeting }]);
    setInput("");
    await clearThread(threadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- greeting is stable UI copy
  }, [threadId]);

  // ── Restore the persisted thread once per mount ─────────────────────────
  useEffect(() => {
    let alive = true;
    void loadThread(threadId).then((stored) => {
      if (!alive) return;
      if (stored.length > 0) {
        setMessages([
          { ...greeting },
          ...stored.map((message) => ({
            id: message.id,
            role: message.role,
            text: message.text,
          })),
        ]);
      }
      setRestored(true);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- thread identity is the dependency
  }, [threadId]);

  // ── Persist every change after the restore has completed ────────────────
  useEffect(() => {
    if (!restored) return;
    const storable: StoredAiMessage[] = messages
      .filter((message) => message.id !== "greeting")
      .map((message) => ({
        id: message.id,
        role: message.role,
        text: message.text,
        at: Date.now(),
      }));
    void saveThread(threadId, storable);
  }, [messages, restored, threadId]);

  // ── Lab Mode privacy purge: copy → 20s idle → wipe + back to The Grid ───
  const copiedRef = useRef(false);
  const idleTimer = useRef<number | null>(null);
  const purgedRef = useRef(false);

  const clearIdleTimer = useCallback(() => {
    if (idleTimer.current !== null) {
      window.clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
  }, []);

  const purgeForPrivacy = useCallback(async () => {
    if (purgedRef.current) return;
    purgedRef.current = true;
    clearIdleTimer();
    copiedRef.current = false;
    await wipeThread();
    // Leave the assistant entirely: The Grid is the neutral screen a
    // supervisor should see, not an emptied chat panel.
    navigate("/dashboard", { replace: true });
  }, [clearIdleTimer, navigate, wipeThread]);

  const armIdleTimer = useCallback(() => {
    clearIdleTimer();
    idleTimer.current = window.setTimeout(() => {
      void purgeForPrivacy();
    }, LAB_PRIVACY_MS);
  }, [clearIdleTimer, purgeForPrivacy]);

  useEffect(() => {
    if (!labMode || !labAvailable) {
      clearIdleTimer();
      copiedRef.current = false;
      return;
    }

    // Any touch, click, key or scroll counts as activity and restarts the
    // countdown — but only once text has actually been copied, so an idle chat
    // that was never copied from is never wiped.
    const onActivity = () => {
      if (!copiedRef.current || purgedRef.current) return;
      armIdleTimer();
    };
    const events: (keyof WindowEventMap)[] = [
      "pointerdown",
      "keydown",
      "touchstart",
      "wheel",
    ];
    events.forEach((event) =>
      window.addEventListener(event, onActivity, { passive: true }),
    );
    return () => {
      events.forEach((event) => window.removeEventListener(event, onActivity));
      clearIdleTimer();
    };
  }, [armIdleTimer, clearIdleTimer, labAvailable, labMode]);

  useEffect(() => () => clearIdleTimer(), [clearIdleTimer]);

  const handleCopy = () => {
    if (!labMode || !labAvailable) return;
    copiedRef.current = true;
    armIdleTimer();
  };

  const streamingMessage = stream.text;

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    // Daily unlimited use: the tier fee is charged once per local day.
    const charge = chargeDailyFeature(user?.tag, feature, tier, guest);
    if (!charge.ok) {
      toast.error(charge.reason ?? "Not enough Archive Coins");
      return;
    }
    if (charge.charged > 0) {
      toast.info(`${label} · −${charge.charged} Archive Coins today`, {
        description: `Balance ${charge.balance} · unlimited for the rest of the day`,
      });
    }
    const userText = text.trim();
    const nextMessages: ChatMessage[] = [
      ...messages,
      { id: crypto.randomUUID(), role: "user", text: userText },
    ];
    setMessages(nextMessages);
    setInput("");
    setBusy(true);
    stream.reset();

    // A compact context window, never the whole transcript: this is what
    // prevents the model from echoing its own previous reply.
    const context = formatContextWindow(
      nextMessages.map((message) => ({
        id: message.id,
        role: message.role,
        text: message.text,
        at: 0,
      })),
    );
    const prompt = context ? `${context}\n\nUser: ${userText}` : userText;

    const system = labMode
      ? LAB_MODE_SYSTEM
      : `You are ${label}, ${role}. Answer in character and stay concise.`;

    try {
      const reply = (
        await stream.run({ provider, prompt, system })
      ).trim();
      if (!reply) throw new Error("The assistant returned an empty reply.");
      setMessages((current) => {
        // The greeting placeholder can be replaced by the first real answer.
        const last = current[current.length - 1];
        if (last && last.role === "assistant" && last.id === "greeting") {
          return [
            ...current.slice(0, -1),
            { id: crypto.randomUUID(), role: "assistant", text: reply },
          ];
        }
        return [
          ...current,
          { id: crypto.randomUUID(), role: "assistant", text: reply },
        ];
      });
    } catch (err) {
      // Fallback to the buffered action so a blocked stream is not a dead end.
      try {
        const { text: assistantReply } = await askAssistant({
          bot: id,
          text: userText,
          role: labMode ? `${role}. ${LAB_MODE_SYSTEM}` : role,
        });
        setMessages((current) => [
          ...current,
          { id: crypto.randomUUID(), role: "assistant", text: assistantReply },
        ]);
      } catch (fallbackErr) {
        const message =
          errorText(fallbackErr) ?? errorText(err) ?? "Could not reach the AI.";
        setMessages((current) => [
          ...current,
          { id: crypto.randomUUID(), role: "assistant", text: message },
        ]);
      }
    } finally {
      setBusy(false);
    }
  };

  const Icon = icon;

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card/30"
      onCopy={handleCopy}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {Icon ? <Icon className="size-4" /> : <Bot className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{label}</p>
          <p className="truncate text-[11px] text-muted-foreground">{role}</p>
        </div>

        {labAvailable && (
          <button
            type="button"
            role="switch"
            aria-checked={labMode}
            onClick={() => {
              const next = !labMode;
              setLabMode(next);
              writeLabMode(next);
              if (!next) {
                copiedRef.current = false;
                clearIdleTimer();
              }
            }}
            title="Lab Mode — submission-ready answers with no placeholders"
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors ${
              labMode
                ? "border-amber-500/60 bg-amber-500/15 text-amber-400"
                : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            <FlaskConical className="size-3" />
            Lab Mode {labMode ? "ON" : "OFF"}
            <span
              aria-hidden
              className={`ml-0.5 inline-flex h-3 w-6 items-center rounded-full p-0.5 transition-colors ${
                labMode ? "bg-amber-500/70" : "bg-muted"
              }`}
            >
              <span
                className={`size-2 rounded-full bg-background transition-transform ${
                  labMode ? "translate-x-3" : "translate-x-0"
                }`}
              />
            </span>
          </button>
        )}

        <span className="hidden shrink-0 font-mono text-[10px] text-muted-foreground sm:inline">
          {id}
        </span>
      </div>

      {labMode && (
        <div className="flex items-start gap-1.5 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[10px] leading-4 text-amber-300">
          <ShieldAlert className="mt-0.5 size-3 shrink-0" />
          <span>
            Lab Mode: strict, copy-paste-ready output. Copying text then leaving
            this chat idle for 20 seconds wipes the thread and returns to The
            Grid automatically.
          </span>
        </div>
      )}

      {/* Messages */}
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-3">
        {messages[0].role === "assistant" && (
          <div className="flex flex-col gap-2 pb-2">
            {prompt.map((p, i) => (
              <button
                key={i}
                onClick={() => void send(p)}
                className="text-left text-xs text-muted-foreground transition-colors hover:text-primary"
              >
                {p}
              </button>
            ))}
          </div>
        )}
        {messages.slice(1).map((m) => (
          <div
            key={m.id}
            className={`flex gap-2.5 ${m.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-sm ${
                m.role === "user"
                  ? "rounded-br-sm bg-primary text-primary-foreground"
                  : "rounded-bl-sm bg-muted text-foreground"
              }`}
            >
              {m.text}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex justify-start">
            <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-xl rounded-bl-sm bg-muted px-3 py-2 text-sm text-foreground">
              {streamingMessage ? (
                <>
                  {streamingMessage}
                  <span className="text-primary">▍</span>
                </>
              ) : (
                <span className="flex items-center gap-2 text-muted-foreground">
                  <span className="h-3 w-3 animate-pulse rounded-full bg-primary" />
                  Thinking…
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        className="border-t border-border px-3 py-2.5"
      >
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Message ${label}…`}
            disabled={busy}
            className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          />
          <button
            type="submit"
            disabled={!input.trim() || busy}
            className="shrink-0 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {busy ? "…" : "Send"}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Chatbot 1 — Archive_ai.
 *
 * Exclusively an expert on The Archive PWA: features, modules, architecture
 * and files. Anything unrelated is identified as out of scope and redirected
 * back to app functionality — it never answers as a generic assistant.
 */
export function Archive_ai() {
  return (
    <ChatPanel
      id="Archive_ai"
      label="Archive AI"
      role={
        "the exclusive assistant for The Archive PWA — its features, modules, " +
        "architecture and files. For anything outside The Archive, say so and " +
        "guide the user back to app functionality instead of answering " +
        "generally."
      }
      prompt={[
        "Ask me anything about The Archive — its features, modules, user reports, guidelines and Owner purge rules.",
        "What can I drop?",
        "How do I report a user?",
        "What is the Owner purge rule?",
      ]}
      icon={Archive}
    />
  );
}

/** Chatbot 2 — Henderson */
export function Henderson() {
  return (
    <ChatPanel
      id="Henderson"
      label="Henderson AI"
      role="All-in-one global assistant & homework solver"
      prompt={[
        "Ask me anything — homework, code, general questions, complex tasks.",
        "Explain how photosynthesis works.",
        "Write a function that reverses a string.",
        "Help me solve this quadratic equation.",
      ]}
      icon={User}
    />
  );
}
