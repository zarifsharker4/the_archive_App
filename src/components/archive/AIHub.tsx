import { Archive, ImageIcon, Sparkles } from "lucide-react";
import { useState } from "react";
import { Archive_ai, Henderson, _008_ai } from "./Chatbots";
import { cn } from "@/lib/utils";

/**
 * The three core AI modules, mounted in one place.
 *
 *  - Henderson AI — General conversational & reasoning assistant (dialogue,
 *    coding, homework, general queries).
 *  - 008 AI       — Image generation from a text prompt (Pollinations).
 *  - Archive AI   — Platform knowledge & support for The Archive itself.
 *
 * The panels themselves live in `Chatbots.tsx`; this module only chooses
 * between them, so the definitions stay single-sourced.
 */
export type AiBotId = "henderson" | "008" | "archive";

const BOTS: {
  id: AiBotId;
  label: string;
  blurb: string;
  icon: typeof Sparkles;
  accent: "cyan" | "pink";
}[] = [
  {
    id: "henderson",
    label: "Henderson AI",
    blurb: "General conversation, reasoning, code and homework help.",
    icon: Sparkles,
    accent: "cyan",
  },
  {
    id: "008",
    label: "008 AI",
    blurb: "Image generation — describe a picture and it renders one.",
    icon: ImageIcon,
    accent: "pink",
  },
  {
    id: "archive",
    label: "Archive AI",
    blurb: "Everything about The Archive: features, docs and support.",
    icon: Archive,
    accent: "cyan",
  },
];

export function AIHub({ initial }: { initial?: AiBotId }) {
  const [active, setActive] = useState<AiBotId>(initial ?? "henderson");

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-3 pb-8 pt-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">AI Modules</h1>
        <p className="font-mono text-xs text-muted-foreground">
          Henderson · 008 · Archive — three assistants, one console
        </p>
      </header>

      {/* Module picker — same responsive grid language as The Grid. */}
      <div className="grid gap-3 sm:grid-cols-3">
        {BOTS.map((bot) => {
          const Icon = bot.icon;
          const isActive = bot.id === active;
          return (
            <button
              key={bot.id}
              type="button"
              onClick={() => setActive(bot.id)}
              aria-pressed={isActive}
              className={cn(
                "flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition-all",
                isActive
                  ? bot.accent === "cyan"
                    ? "border-primary/70 bg-primary/10"
                    : "border-[var(--neon-2)]/70 bg-[var(--neon-2)]/10"
                  : "border-border bg-card/50 hover:border-primary/40",
              )}
            >
              <span
                className={cn(
                  "flex size-9 items-center justify-center rounded-lg border",
                  bot.accent === "cyan"
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]",
                )}
              >
                <Icon className="size-4" />
              </span>
              <span className="text-sm font-semibold">{bot.label}</span>
              <span className="text-[11px] leading-4 text-muted-foreground">
                {bot.blurb}
              </span>
            </button>
          );
        })}
      </div>

      {/* The active assistant. `key` remounts so each bot keeps its own thread. */}
      <div className="h-[62vh] min-h-80">
        {active === "henderson" && <Henderson key="henderson" />}
        {active === "008" && <_008_ai key="008" />}
        {active === "archive" && <Archive_ai key="archive" />}
      </div>
    </div>
  );
}
