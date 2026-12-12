import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import { cn } from "@/lib/utils";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Check,
  Eye,
  Loader2,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * VECNA — the Master Owner's assistant in the top header.
 *
 * Visibility is entirely server-driven: `vecna.getSettings` answers with
 * `enabled: false` for every non-owner and while "Turn On Vecna" is off, so the
 * widget leaves no gap and adds no clutter in a normal view.
 *
 * Two inputs are attached to the header control, exactly as specified:
 *
 *   • **T** opens the drawer in text mode and focuses the command box.
 *   • **Microphone** starts Web Speech capture immediately, shows a live
 *     transcript in the drawer, and falls back to text with a toast when the
 *     browser has no speech engine.
 *
 * Safety is visible in the UI as well as enforced server-side: every plan is a
 * list of allow-listed operations, each with its own OK / Cancel. There is no
 * "run all" control, because the specification requires a confirmation before
 * every single action.
 */

type SpeechResults = ArrayLike<{
  isFinal?: boolean;
  0: { transcript: string };
}>;

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: SpeechResults }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

interface PlanItem {
  id: string;
  action: string;
  label: string;
  target: string | null;
  impact: string;
  status?: "pending" | "done" | "cancelled" | "failed";
  result?: string | null;
}

interface Message {
  id: string;
  role: "owner" | "vecna";
  text: string;
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function VecnaWidget({ compact = false }: { compact?: boolean }) {
  const settings = useQuery(api.vecna.getSettings);
  const planAction = useAction(api.vecna.plan);
  const chatAction = useAction(api.vecna.chat);
  const executeAction = useAction(api.vecna.execute);
  const cancelPlan = useMutation(api.vecna.cancelPlan);
  const chatHistory = useQuery(api.vecna.chatHistory);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"text" | "voice">("text");
  const [draft, setDraft] = useState("");
  const [transcript, setTranscript] = useState("");
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [executing, setExecuting] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      role: "vecna",
      text: "Vecna online. Tell me what to do — an announcement, a Pro change, an API-key change, maintenance mode, an account lookup or a diagnostics report. I will show you exactly what I plan and wait for your OK.",
    },
  ]);
  const [plan, setPlan] = useState<{
    planId: string;
    summary: string;
    source: string;
    items: PlanItem[];
  } | null>(null);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages, plan, open]);

  useEffect(() => {
    if (!open) return;
    if (mode === "text") {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open, mode]);

  useEffect(
    () => () => {
      recognitionRef.current?.stop();
    },
    [],
  );

  // The console is the Dungeon Master's and Co-Owners' shared Vecna thread.
  const enabled = settings?.canUse === true && settings.enabled === true;
  if (!enabled) return null;

  const stopListening = () => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setListening(false);
  };

  const startListening = () => {
    const speech = window as SpeechWindow;
    const Recognition = speech.SpeechRecognition ?? speech.webkitSpeechRecognition;
    if (!Recognition) {
      toast.error(
        "This browser has no speech engine. Vecna's microphone needs Web Speech support — use the T button instead.",
      );
      setMode("text");
      return;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      /* a previous session may already be closed */
    }
    const recognition = new Recognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const pieces: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        const alternative = event.results[i]?.[0];
        if (alternative?.transcript) pieces.push(alternative.transcript);
      }
      setTranscript(pieces.join(" ").trim());
    };
    recognition.onerror = () => {
      setListening(false);
      toast.error("The microphone could not be used. Type the command instead.");
      setMode("text");
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    setMode("voice");
    try {
      recognition.start();
    } catch {
      setListening(false);
      toast.error("The microphone is busy. Try again in a moment.");
    }
  };

  const send = async () => {
    const text = (transcript || draft).trim();
    if (!text || busy) return;
    stopListening();
    setMessages((current) => [
      ...current,
      { id: newId("owner"), role: "owner", text },
    ]);
    setDraft("");
    setTranscript("");
    setBusy(true);
    try {
      const result = await planAction({ text });
      if (result.planId && result.items.length > 0) {
        setMessages((current) => [
          ...current,
          { id: newId("vecna"), role: "vecna", text: result.summary },
        ]);
        setPlan({
          planId: result.planId,
          summary: result.summary,
          source: result.source,
          items: result.items.map((item) => ({ ...item, status: "pending" })),
        });
      } else {
        // Nothing operational: answer conversationally, the same way the
        // Discord bridge does, and mirror the turn to the channel.
        setPlan(null);
        const answer = await chatAction({ text });
        setMessages((current) => [
          ...current,
          { id: newId("vecna"), role: "vecna", text: answer.reply },
        ]);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Vecna could not plan that.";
      setMessages((current) => [
        ...current,
        { id: newId("vecna"), role: "vecna", text: message },
      ]);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  const confirmItem = async (item: PlanItem) => {
    if (!plan || executing) return;
    setExecuting(item.id);
    try {
      const outcome = await executeAction({
        planId: plan.planId,
        itemId: item.id,
      });
      setMessages((current) => [
        ...current,
        {
          id: newId("vecna"),
          role: "vecna",
          text: outcome.ok ? `Done. ${outcome.result}` : outcome.result,
        },
      ]);
      setPlan((current) =>
        current
          ? {
              ...current,
              items: current.items.map((row) =>
                row.id === item.id
                  ? {
                      ...row,
                      status: outcome.ok ? "done" : "failed",
                      result: outcome.result,
                    }
                  : row,
              ),
            }
          : current,
      );
      if (outcome.ok) toast.success(outcome.result);
      else toast.message(outcome.result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "That action failed.";
      toast.error(message);
      setPlan((current) =>
        current
          ? {
              ...current,
              items: current.items.map((row) =>
                row.id === item.id
                  ? { ...row, status: "failed", result: message }
                  : row,
              ),
            }
          : current,
      );
    } finally {
      setExecuting(null);
    }
  };

  const cancelEverything = async () => {
    if (!plan) return;
    try {
      await cancelPlan({ planId: plan.planId });
      setPlan((current) =>
        current
          ? {
              ...current,
              items: current.items.map((row) =>
                row.status === "pending" ? { ...row, status: "cancelled" } : row,
              ),
            }
          : current,
      );
      setMessages((current) => [
        ...current,
        {
          id: newId("vecna"),
          role: "vecna",
          text: "Cancelled. Nothing was executed.",
        },
      ]);
      toast.message("Vecna plan cancelled. Nothing ran.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not cancel.");
    }
  };

  return (
    <>
      {/* ── Header control: T + microphone ─────────────────────────────── */}
      <div
        className={cn(
          "flex shrink-0 items-center gap-0.5 rounded-lg border border-border/70 bg-background/60 p-0.5",
          compact && "border-transparent bg-transparent p-0",
        )}
      >
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-primary"
          aria-label="Vecna — open text commands"
          title="Vecna · text (T)"
          onClick={() => {
            setMode("text");
            setOpen(true);
          }}
        >
          <Type className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={cn("size-7", listening ? "text-destructive" : "text-primary")}
          aria-label="Vecna — speak a command"
          aria-pressed={listening}
          title="Vecna · voice"
          onClick={() => {
            setOpen(true);
            if (listening) stopListening();
            else startListening();
          }}
        >
          {listening ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground"
          aria-label="Vecna — open assistant"
          title="Vecna"
          onClick={() => setOpen(true)}
        >
          <Eye className="size-3.5" />
        </Button>
      </div>

      {open && (
        <div className="fixed inset-0 z-[70]">
          <button
            type="button"
            aria-label="Close Vecna"
            className="absolute inset-0 cursor-default bg-black/65 backdrop-blur-[2px]"
            onClick={() => setOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Vecna assistant"
            className="absolute inset-x-1.5 bottom-1.5 flex max-h-[88dvh] min-h-0 flex-col overflow-hidden rounded-2xl border border-primary/35 bg-background sm:inset-x-auto sm:top-12 sm:right-3 sm:bottom-auto sm:w-[430px] sm:max-h-[80dvh]"
          >
            <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg border border-primary/40 bg-primary/10">
                <Eye className="size-4 text-primary" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold tracking-tight">Vecna</p>
                <p className="truncate font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground">
                  master owner assistant
                </p>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant={mode === "text" ? "secondary" : "ghost"}
                  size="icon"
                  className="size-7"
                  aria-label="Text mode"
                  aria-pressed={mode === "text"}
                  onClick={() => {
                    stopListening();
                    setMode("text");
                    window.setTimeout(() => inputRef.current?.focus(), 30);
                  }}
                >
                  <Type className="size-3.5" />
                </Button>
                <Button
                  variant={listening ? "secondary" : "ghost"}
                  size="icon"
                  className={cn("size-7", listening && "text-destructive")}
                  aria-label={listening ? "Stop listening" : "Voice mode"}
                  aria-pressed={listening}
                  onClick={() => (listening ? stopListening() : startListening())}
                >
                  {listening ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label="Close Vecna"
                  onClick={() => {
                    stopListening();
                    setOpen(false);
                  }}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            </header>

            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-3">
              <p className="flex items-start gap-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-2 text-[10px] leading-4 text-muted-foreground">
                <ShieldCheck className="mt-0.5 size-3 shrink-0 text-emerald-400" />
                Guardrail on: Vecna can only run allow-listed operational actions,
                never source code, and every action waits for your OK.
              </p>

              {chatHistory && chatHistory.length > 0 && (
                <div className="rounded-lg border border-border bg-muted/20 p-2">
                  <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                    shared thread · app + discord
                  </p>
                  <ul className="mt-1 space-y-1">
                    {chatHistory.slice(-6).map((row) => (
                      <li
                        key={row._id}
                        className="flex items-start gap-1.5 text-[10px] leading-4"
                      >
                        <span
                          className={cn(
                            "mt-px shrink-0 rounded-full border px-1 font-mono text-[8px] uppercase tracking-wider",
                            row.source === "discord"
                              ? "border-indigo-400/50 text-indigo-300"
                              : "border-border text-muted-foreground",
                          )}
                        >
                          {row.role === "owner" ? row.source : "vecna"}
                        </span>
                        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-muted-foreground">
                          {row.text.length > 160 ? `${row.text.slice(0, 160)}…` : row.text}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {messages.map((message) => (
                <div
                  key={message.id}
                  className={cn(
                    "max-w-[92%] rounded-xl px-2.5 py-2 text-xs leading-5",
                    message.role === "owner"
                      ? "ml-auto border border-primary/40 bg-primary/10 text-foreground"
                      : "border border-border bg-card text-foreground",
                  )}
                >
                  {message.text}
                </div>
              ))}

              {busy && (
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                  Vecna is thinking…
                </div>
              )}

              {plan && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-2.5">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-200">
                    <ShieldCheck className="size-3.5" />
                    Confirmation required
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                    I read your request as the following. Nothing has run yet.
                    Approve each step separately.
                  </p>
                  <ul className="mt-2 space-y-2">
                    {plan.items.map((item) => (
                      <li
                        key={item.id}
                        className="rounded-lg border border-border bg-background/80 p-2"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[9px] uppercase tracking-wider text-primary">
                            {item.label}
                          </span>
                          <span
                            className={cn(
                              "rounded-full border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-wider",
                              item.status === "done"
                                ? "border-emerald-400/40 text-emerald-300"
                                : item.status === "failed"
                                  ? "border-destructive/50 text-destructive"
                                  : item.status === "cancelled"
                                    ? "border-border text-muted-foreground"
                                    : "border-amber-400/40 text-amber-300",
                            )}
                          >
                            {item.status ?? "pending"}
                          </span>
                        </div>
                        <ul className="mt-1 space-y-0.5 text-[11px] leading-5 text-muted-foreground">
                          <li>· Target: {item.target ?? "system"}</li>
                          <li>· Impact: {item.impact}</li>
                          {item.result && (
                            <li className="text-foreground">· Result: {item.result}</li>
                          )}
                        </ul>
                        {(!item.status || item.status === "pending") && (
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <Button
                              size="sm"
                              className="h-7 cursor-pointer gap-1 px-2 text-[11px]"
                              disabled={executing !== null}
                              onClick={() => void confirmItem(item)}
                            >
                              {executing === item.id ? (
                                <Loader2 className="size-3 animate-spin" />
                              ) : (
                                <Check className="size-3" />
                              )}
                              OK
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 cursor-pointer gap-1 px-2 text-[11px]"
                              disabled={executing !== null}
                              onClick={() => void cancelEverything()}
                            >
                              <X className="size-3" />
                              Cancel
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                  {plan.items.some((item) => item.status === "pending") && (
                    <button
                      type="button"
                      className="mt-2 flex items-center gap-1 text-[10px] text-muted-foreground underline hover:text-destructive"
                      onClick={() => void cancelEverything()}
                    >
                      <Trash2 className="size-3" /> Cancel all remaining steps
                    </button>
                  )}
                  <p className="mt-1.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                    planned by {plan.source === "ai" ? "the shared AI pool" : "the local parser"} · every stage mirrored to Discord
                  </p>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            <div className="shrink-0 border-t border-border p-2.5">
              {listening && (
                <div className="mb-2 flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5">
                  <span className="relative flex size-2">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-75" />
                    <span className="relative inline-flex size-2 rounded-full bg-destructive" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-foreground">
                    {transcript || "Listening… speak your command"}
                  </span>
                </div>
              )}
              <div className="flex items-end gap-1.5">
                <Textarea
                  ref={inputRef}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  rows={2}
                  placeholder="Tell Vecna what to do…"
                  aria-label="Vecna command"
                  className="min-h-9 max-h-28 resize-none text-xs"
                  disabled={busy}
                />
                <Button
                  size="icon"
                  className="size-9 shrink-0"
                  aria-label="Send command to Vecna"
                  disabled={busy || (!draft.trim() && !transcript.trim())}
                  onClick={() => void send()}
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Send className="size-4" />
                  )}
                </Button>
              </div>
              <p className="mt-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                Enter sends · Shift+Enter adds a line
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
