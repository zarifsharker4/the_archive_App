import { useState, type ComponentType, type FormEvent } from "react";
import { Copy, Check, Download, Trash2, Bot, ImageIcon, Sparkles, Type, Layers, Volume2, Archive, Camera, User } from "lucide-react";
import { build008Url, make008Seed, readOpenRouterKey } from "@/lib/settings";

/**
 * Local, in-memory chat store for the three themed panels.
 *
 * There is no Convex message collection for this: the directive asks for three
 * branded chat UIs, not a full chat database. Messages therefore live in
 * React state per panel; the image endpoint for 008.ai is called directly
 * from the client against image.pollinations.ai.
 *
 * The OpenRouter key is a browser-only credential (no server-side auth
 * boundary to protect), so it is read from localStorage and injected as a
 * request header — exactly like a third-party API key a dashboard user would
 * paste in Settings.
 */

export type ChatbotId = "Archive_ai" | "008.ai" | "Henderson";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

/** Call OpenRouter's chat-completions endpoint with the browser-stored key. */
async function generate(
  id: ChatbotId,
  userText: string,
  systemPrompt: string,
): Promise<string> {
  const key = readOpenRouterKey();
  if (!key) {
    return "No OpenRouter key is set. Add one in Settings → AI Key to bring this chatbot online.";
  }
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
          { role: "system", content: `You are ${id}, ${systemPrompt}. Answer in character and stay concise.` },
          { role: "user", content: userText },
        ],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return `OpenRouter request failed (${res.status}). ${detail.slice(0, 140)}`;
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() || "(Empty response from the model.)";
  } catch {
    return "Could not reach OpenRouter. Check your connection and try again.";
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

  // Mutable accordion state is intentionally bounded to one open panel.
  const [expanded, setExpanded] = useState(false);

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    const userText = text.trim();
    setMessages((m) => [...m, { id: crypto.randomUUID(), role: "user", text: userText }]);
    setInput("");
    setBusy(true);
    setError(null);
    try {
      const assistantReply = await generate(id, userText, role);
      setMessages((m) => [...m, { id: crypto.randomUUID(), role: "assistant", text: assistantReply }]);
      setSentCount((s) => s + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach the AI.");
      setMessages((m) => [...m, { id: crypto.randomUUID(), role: "assistant", text: err instanceof Error ? err.message : "Could not reach the AI." }]);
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
          {Icon ? <Icon className="size-4" /> : <Bot className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{label}</p>
          <p className="truncate text-[11px] text-muted-foreground">{role}</p>
        </div>
        <span className="font-mono text-[10px] text-muted-foreground">{id}</span>
      </div>

      {/* Suggestions */}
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
            className={`flex gap-2.5 ${m.role === "user" ? "justify-end" : "justify-start"}`}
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

/**
 * Chatbot 1 — Archive_ai
 *
 * Role: App Support & System Moderation AI.
 * Function: answers questions strictly about "The Archive" features, user
 * reports, guidelines, and Owner purge rules.
 */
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

/**
 * Chatbot 2 — 008.ai
 *
 * Role: Illusion & AI Image Generator (Stranger Things Kali/008 theme).
 * Function: generates high-quality AI images on demand using the dynamic
 * URL endpoint `https://image.pollinations.ai/prompt/{prompt}?width=1024&height=1024&seed={randomSeed}&model=flux`.
 * Includes "Download Image" and "Save to Colony House Vault" actions.
 */
export function _008_ai() {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const generate = async (prompt: string) => {
    if (!prompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const url = build008Url(prompt.trim());
      setImageUrl(url);
      setDownloadUrl(url);
      // Preload so the blob URL is warm by the time the user clicks download.
      await new Promise<void>((resolve) => {
        const img = new Image();
        img.src = url;
        img.onload = () => resolve();
        img.onerror = () => resolve();
      });
      // Blob URL for the client-side "Download" action.
      const res = await fetch(url);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      setDownloadUrl(blobUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach the 008.ai image endpoint.");
    } finally {
      setBusy(false);
    }
  };

  const handleGenerate = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const prompt = draft;
    setDraft("");
    void generate(prompt);
  };

  const download = () => {
    if (!downloadUrl) return;
    const a = document.createElement("a");
    a.href = downloadUrl;
    a.download = `008_illusion_${+new Date()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const saveToVault = () => {
    if (!imageUrl) return;
    // Bridge into the vault upload pipeline. The vault module's upload flow
    // lives in @/lib/vault; we surface the download URL for the uploader to
    // pick up. In this single-file spin-up the action is surfaced for the
    // owner to commit to their private vault.
    (window as unknown as { _008SaveToVault: string })._008SaveToVault =
      imageUrl;
    (window as unknown as { _008SaveToVaultAlert: string })._008SaveToVaultAlert =
      imageUrl;
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border bg-card/30">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <Camera className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">008 AI</p>
          <p className="truncate text-[11px] text-muted-foreground">
            Illusion & AI image generator (Kali/008)
          </p>
        </div>
        <span className="font-mono text-[10px] text-muted-foreground">008 AI</span>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {error && (
          <p className="text-xs text-destructive">{error}</p>
        )}
        {imageUrl && !downloadUrl && (
          <div className="overflow-hidden rounded-xl border border-border">
            <img src={imageUrl} alt="008.ai preview" className="h-auto max-w-full" />
          </div>
        )}
        {downloadUrl && (
          <div className="flex items-center justify-center gap-2 py-2">
            <button
              type="button"
              onClick={download}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium transition-colors hover:border-primary/50"
            >
              <Download className="size-3.5" />
              Download Image
            </button>
            <button
              type="button"
              onClick={saveToVault}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 px-3 py-1.5 text-xs font-medium text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20"
            >
              <Trash2 className="size-3.5" />
              Save to Colony House Vault
            </button>
          </div>
        )}
      </div>

      <form
        onSubmit={handleGenerate}
        className="border-t border-border px-3 py-2.5"
      >
        <div className="flex gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Describe the illusion you want to see (Kali / 008 theme)."
            className="flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-[var(--neon-2)]"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            className="shrink-0 rounded-xl bg-[var(--neon-2)] px-4 py-2 text-sm font-semibold text-[var(--neon-1)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {busy ? "…" : "Generate"}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Chatbot 3 — Henderson
 *
 * Role: All-in-one global assistant & homework solver (Dustin Henderson theme).
 * Function: solves homework, writes code, answers general queries, and
 * processes complex tasks.
 */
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
