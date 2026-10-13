import { type ComponentType } from "react";
import {} from "lucide-react";

/** Key/value shape for the chatbot row rendered in Settings.tsx. */
export interface ChatbotOption {
  id: string;
  label: string;
  role: string;
  prompt: string;
  avatar: string;
  icon: ComponentType<{ className?: string }>;
}

/** Persisted OpenRouter API keys (per-browser, localStorage so no server state). */

export const ARCHIVE_AI_KEY_KEY = "archive.ai.keys.archive";
export const HENDERSON_AI_KEY_KEY = "archive.ai.keys.henderson";

export function readArchiveAiKey(): string | null {
  try {
    return localStorage.getItem(ARCHIVE_AI_KEY_KEY);
  } catch {
    return null;
  }
}

export function writeArchiveAiKey(key: string): void {
  try {
    localStorage.setItem(ARCHIVE_AI_KEY_KEY, key);
  } catch {
    // ignore quota/privacy errors in private mode
  }
}

export function clearArchiveAiKey(): void {
  try {
    localStorage.removeItem(ARCHIVE_AI_KEY_KEY);
  } catch {
    // ignore
  }
}

export function readHendersonAiKey(): string | null {
  try {
    return localStorage.getItem(HENDERSON_AI_KEY_KEY);
  } catch {
    return null;
  }
}

export function writeHendersonAiKey(key: string): void {
  try {
    localStorage.setItem(HENDERSON_AI_KEY_KEY, key);
  } catch {
    // ignore quota/privacy errors in private mode
  }
}

export function clearHendersonAiKey(): void {
  try {
    localStorage.removeItem(HENDERSON_AI_KEY_KEY);
  } catch {
    // ignore
  }
}

/** Deterministic random seed + nonce for the 008.ai image endpoint. */
export function make008Seed(): number {
  const rng =
    (window as unknown as { _008Seed: number })._008Seed ||
    (Date.now() ^ (crypto.getRandomValues(new Uint32Array(1))[0] >>> 0));
  (window as unknown as { _008Seed: number })._008Seed = (rng + 1) & 0xffffffff;
  return rng;
}

/** Build the 008.ai illusion-image endpoint exactly as requested. */
export function build008Url(prompt: string): string {
  const seed = make008Seed();
  return (
    "https://image.pollinations.ai/prompt/" +
    encodeURIComponent(prompt) +
    `?width=1024&height=1024&seed=${seed}&model=flux`
  );
}

type ChatbotButtonProps = {
  id: string;
  label: string;
  role: string;
  prompt: string;
  avatar: string;
  icon: ComponentType<{ className?: string }>;
};

export function ChatbotButton(props: ChatbotButtonProps) {
  const { id, label, role, avatar, icon } = props;
  
  const is008 = id === "008.ai";
  const borderClass = is008
    ? "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]"
    : "border-primary/40 bg-primary/10 text-primary";
  const Icon = icon;

  return (
    <button
      type="button"
      data-chatbot-id={id}
      className="group flex w-full items-center gap-3 rounded-2xl border border-border bg-card/60 p-4 text-left transition-all hover:border-[var(--neon-2)]/50 hover:bg-card"
    >
      <span
        className={"flex size-10 shrink-0 items-center justify-center rounded-xl border " + borderClass}
      >
        {Icon ? (
          <Icon className="size-5" />
        ) : (
          <span className="text-base">{avatar}</span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{label}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{role}</span>
      </span>
      <span className="shrink-0 text-muted-foreground transition-colors group-hover:text-primary">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-4"
        >
          <path d="M5 12h14M12 5l7 7-7 7" />
        </svg>
      </span>
    </button>
  );
}
