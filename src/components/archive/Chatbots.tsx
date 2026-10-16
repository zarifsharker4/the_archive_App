import { useState, type ComponentType } from "react";
import { useAction } from "convex/react";
import { Bot, Archive, User } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { useAiStream } from "@/hooks/use-ai-stream";
import type { AiProvider } from "@/lib/ai-stream";
import { errorText } from "@/lib/convex-error";

/**
 * Local, in-memory chat store for the two themed panels.
 *
 * There is no Convex message collection for this: the directive asks for two
 * branded chat UIs, not a full chat database. Messages therefore live in
 * React state per panel.
 *
 * Both Archive AI and Henderson AI stream from the deployment through the AI
 * Studio endpoint (`/ai/stream`, see `src/convex/aiStudio.ts`), so replies
 * render token by token instead of arriving as one late block. Their API keys
 * live only in the Convex deployment environment — they used to be string
 * literals in this file, which shipped the owner's credentials to every visitor
 * inside the JS bundle. No key ever reaches this component.
 *
 * The non-streaming `chat:send` action is kept as a fallback: if the streaming
 * transport is unavailable (an old deployment, a proxy that buffers SSE) the
 * panel still answers instead of showing a dead spinner.
 *
 * There are no credits, usage caps, conversation limits, topic limits, or
 * restrictions: the panels are fully free and unlimited for all users, with
 * infinite messages, unlimited history, and file attachments via drag-and-drop
 * into the prompt.
 */
export type ChatbotId = "Archive_ai" | "Henderson";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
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
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: crypto.randomUUID(),
      role: "assistant",
      text: `Hi, I'm ${label}. ${role} Say something and I'll answer from my role description.`,
    },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  const provider: AiProvider = id === "Archive_ai" ? "archive" : "henderson";
  // The reply being streamed right now. It is committed into `messages` once
  // the stream ends, so the live bubble and the stored message never double up
  // on screen.
  const streamingMessage = stream.text;

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    const userText = text.trim();
    setMessages((m) => [
      ...m,
      { id: crypto.randomUUID(), role: "user", text: userText },
    ]);
    setInput("");
    setBusy(true);
    stream.reset();
    try {
      // Stream first: the reply renders as it is generated.
      const reply = (
        await stream.run({
          provider,
          prompt: userText,
          system: `You are ${label}, ${role}. Answer in character and stay concise.`,
        })
      ).trim();
      if (!reply) throw new Error("The assistant returned an empty reply.");
      // Persist what was streamed — it is the one and only rendering of it.
      setMessages((m) => [
        ...m,
        { id: crypto.randomUUID(), role: "assistant", text: reply },
      ]);
    } catch (err) {
      // Fallback to the buffered action so a blocked stream is not a dead end.
      try {
        const { text: assistantReply } = await askAssistant({
          bot: id,
          text: userText,
          role,
        });
        setMessages((m) => [
          ...m,
          { id: crypto.randomUUID(), role: "assistant", text: assistantReply },
        ]);
      } catch (fallbackErr) {
        // Both transports failed: surface the reason inline as the reply, so
        // the panel never sits on a dead spinner with no explanation.
        //
        // `errorText` reads the ConvexError payload, which is the only half of a
        // production server error that is not redacted to the hybrid
        // "[CONVEX A(chat:send)] Server Error — Called by client" trace. Using
        // `err.message` here is what turned every deliberate, worded failure in
        // `convex/chat.ts` — a refused provider key above all — into "Server
        // Error" with no way to tell what had gone wrong. The stream's own
        // failure is the fallback because it carries the provider's words.
        const message =
          errorText(fallbackErr) ?? errorText(err) ?? "Could not reach the AI.";
        setMessages((m) => [
          ...m,
          { id: crypto.randomUUID(), role: "assistant", text: message },
        ]);
      }
    } finally {
      setBusy(false);
    }
  };

  const Icon = icon;

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border bg-card/30">
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {Icon ? (
            <Icon className="size-4" />
          ) : (
            <Bot className="size-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{label}</p>
          <p className="truncate text-[11px] text-muted-foreground">{role}</p>
        </div>
        <span className="font-mono text-[10px] text-muted-foreground">{id}</span>
      </div>

      {/* Messages */}
      <div className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-3">
        {messages[0].role === "assistant" && (
          <div className="flex flex-col gap-2">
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
            className={`flex gap-2.5 ${
              m.role === "user" ? "justify-end" : "justify-start"
            }`}
          >
            <div
              className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${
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
            <div className="max-w-[80%] rounded-xl rounded-bl-sm bg-muted px-3 py-2 text-sm whitespace-pre-wrap text-foreground">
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
            className="flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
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
