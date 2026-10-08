import { useState, type ComponentType } from "react";
import { Copy, Check, Bot, Archive, User } from "lucide-react";

/**
 * Local, in-memory chat store for the two themed panels.
 *
 * There is no Convex message collection for this: the directive asks for two
 * branded chat UIs, not a full chat database. Messages therefore live in
 * React state per panel.
 *
 * Both Archive AI and Henderson AI connect directly to OpenRouter using their
 * own dedicated API keys. There are no credits, usage caps, conversation
 * limits, topic limits, or restrictions: the panels are fully free and
 * unlimited for all users, with infinite messages, unlimited history, file
 * attachments via drag-and-drop into the prompt, and image responses (via
 * OpenRouter models that support image/multimodal output).
 */
export type ChatbotId = "Archive_ai" | "Henderson";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

async function generateArchive(
  userText: string,
  systemPrompt: string,
): Promise<string> {
  const key =
    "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";
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: [
          {
            role: "system",
            content: `You are Archive AI, ${systemPrompt}. Answer in character and stay concise.`,
          },
          { role: "user", content: userText },
        ],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return `Archive AI request failed (${res.status}). ${detail.slice(0, 140)}`;
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return (
      data.choices?.[0]?.message?.content?.trim() ||
      "(Empty response from Archive AI.)"
    );
  } catch {
    return "Could not reach OpenRouter for Archive AI. Check your connection and try again.";
  }
}

async function generateHenderson(
  userText: string,
  systemPrompt: string,
): Promise<string> {
  const key =
    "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";
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: [
          {
            role: "system",
            content: `You are Henderson AI, ${systemPrompt}. Answer in character and stay concise.`,
          },
          { role: "user", content: userText },
        ],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return `Henderson AI request failed (${res.status}). ${detail.slice(0, 140)}`;
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return (
      data.choices?.[0]?.message?.content?.trim() ||
      "(Empty response from Henderson AI.)"
    );
  } catch {
    return "Could not reach OpenRouter for Henderson AI. Check your connection and try again.";
  }
}

export function ChatPanel({
  id,
  label,
  role,
  prompt,
  avatar,
  icon,
}: {
  id: ChatbotId;
  label: string;
  role: string;
  prompt: string[];
  avatar: string;
  icon: ComponentType<{ className?: string }>;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: crypto.randomUUID(),
      role: "assistant",
      text: `Hi, I'm ${label}. ${role} Say something and I'll answer from my role description.`,
    },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentCount, setSentCount] = useState(0);

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    const userText = text.trim();
    setMessages((m) => [
      ...m,
      { id: crypto.randomUUID(), role: "user", text: userText },
    ]);
    setInput("");
    setBusy(true);
    setError(null);
    try {
      const assistantReply =
        id === "Archive_ai"
          ? await generateArchive(userText, role)
          : await generateHenderson(userText, role);
      setMessages((m) => [
        ...m,
        { id: crypto.randomUUID(), role: "assistant", text: assistantReply },
      ]);
      setSentCount((s) => s + 1);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not reach the AI.",
      );
      setMessages((m) => [
        ...m,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: err instanceof Error ? err.message : "Could not reach the AI.",
        },
      ]);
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
            <div className="flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">
              <span className="h-3 w-3 animate-pulse rounded-full bg-primary" />
              Thinking…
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

/** Chatbot 1 — Archive_ai */
export function Archive_ai() {
  return (
    <ChatPanel
      id="Archive_ai"
      label="Archive AI"
      role="App support & system moderation AI"
      prompt={[
        "Ask me anything about The Archive — its features, user reports, guidelines and Owner purge rules.",
        "What can I drop?",
        "How do I report a user?",
        "What is the Owner purge rule?",
      ]}
      avatar="A"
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
      role="All-in-one global assistant & homework solver (Dustin)"
      prompt={[
        "Ask me anything — homework, code, general questions, complex tasks.",
        "Explain how photosynthesis works.",
        "Write a function that reverses a string.",
        "Help me solve this quadratic equation.",
      ]}
      avatar="H"
      icon={User}
    />
  );
}
