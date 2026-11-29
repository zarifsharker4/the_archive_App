import { useAction, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  ArrowLeft,
  Code2,
  Crown,
  Eye,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  Sparkles,
  Terminal,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * `Zcode terminal` — the Pro/Ultra coding bay inside The Grid.
 *
 * A single-document code editor (HTML · CSS · JS) with a live preview, a
 * Harrington-assisted rewrite box, and a button layout deliberately different
 * from AI Hub's tab row: a compact vertical tool rail on the left and a
 * horizontal action bar above the preview.
 *
 * Access is resolved server-side by `monetization.planStatus`: Free accounts
 * get `zcodeUnlocked: false` and this page renders its locked card without
 * mounting an editor at all. Dungeon Master and Co-Owners always pass.
 *
 * The preview is theme-adaptive: before every render it reads the Archive's
 * live CSS variables, so the sandbox matches whatever theme is active.
 */

const STARTER = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        font-family: ui-sans-serif, system-ui, sans-serif;
        background: var(--zcode-bg);
        color: var(--zcode-fg);
      }
      h1 { font-size: 28px; letter-spacing: -0.02em; margin: 0 0 6px; }
      p  { color: var(--zcode-muted); margin: 0; font-size: 13px; }
      button {
        margin-top: 18px; padding: 9px 16px; border-radius: 10px;
        border: 1px solid var(--zcode-accent);
        background: color-mix(in srgb, var(--zcode-accent) 14%, transparent);
        color: var(--zcode-accent); font-weight: 700; cursor: pointer;
      }
    </style>
  </head>
  <body>
    <main style="text-align:center">
      <h1>Zcode terminal</h1>
      <p>Edit this document and press Run.</p>
      <button onclick="document.querySelector('h1').textContent='It runs.'">
        Try it
      </button>
    </main>
  </body>
</html>`;

function themeVars(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    "--zcode-bg": read("--background", "#000000"),
    "--zcode-fg": read("--foreground", "#f5f5f5"),
    "--zcode-muted": read("--muted-foreground", "#a1a1aa"),
    "--zcode-accent": read("--primary", "#22d3ee"),
  };
}

export function ZcodeTerminal() {
  const status = useQuery(api.monetization.planStatus);
  const ask = useAction(api.chat.send);

  const [code, setCode] = useState(STARTER);
  const [preview, setPreview] = useState(STARTER);
  const [vars, setVars] = useState<Record<string, string>>({});
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setVars(themeVars());
  }, []);

  // Debounced live preview — typing stays responsive on a phone.
  useEffect(() => {
    const timer = window.setTimeout(() => setPreview(code), 650);
    return () => window.clearTimeout(timer);
  }, [code]);

  const doc = useMemo(() => {
    if (!Object.keys(vars).length) return preview;
    const root = Object.entries(vars)
      .map(([key, value]) => `${key}:${value};`)
      .join("");
    const styleTag = `<style>:root{${root}}</style>`;
    if (/<head[^>]*>/i.test(preview)) {
      return preview.replace(/<head([^>]*)>/i, `<head$1>${styleTag}`);
    }
    return styleTag + preview;
  }, [preview, vars]);

  if (status === undefined) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-16 text-center">
        <Loader2 className="mx-auto size-5 animate-spin text-primary" />
        <p className="mt-2 font-mono text-xs text-muted-foreground">
          Checking your plan…
        </p>
      </div>
    );
  }

  if (!status.zcodeUnlocked) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-12">
        <section className="glass rounded-2xl border-primary/30 p-6 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl border border-border bg-muted/40 text-muted-foreground">
            <Lock className="size-5" />
          </span>
          <h1 className="mt-3 flex items-center justify-center gap-2 text-xl font-bold">
            <Terminal className="size-5 text-primary" /> Zcode terminal
          </h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Zcode terminal is part of Pro and Ultra. Your current plan is{" "}
            <strong className="text-foreground">{status.label}</strong> — no
            editor is opened and no request is sent on a Free account.
          </p>
          <div className="mt-4 space-y-2 text-left text-xs text-muted-foreground">
            <p className="rounded-lg border border-border bg-card/50 px-3 py-2">
              · Pro — 25 ads/day · 20 instant skips · AI Hub, Harrington AI,
              Cerebro Studio and Zcode terminal.
            </p>
            <p className="rounded-lg border border-border bg-card/50 px-3 py-2">
              · Ultra — 25 ads/day · 35 instant skips · everything in Pro, max
              perks.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link
              to="/dashboard/settings"
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground"
            >
              <Crown className="size-4" /> Unlock Pro
            </Link>
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-4 py-2.5 text-sm font-semibold text-muted-foreground"
            >
              <ArrowLeft className="size-4" /> Back to The Grid
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const runHarrington = async () => {
    const instruction = prompt.trim();
    if (!instruction || busy) return;
    setBusy(true);
    try {
      const result = await ask({
        bot: "Henderson",
        text:
          `Current document:\n\n\`\`\`html\n${code.slice(0, 6000)}\n\`\`\`\n\n` +
          `Task: ${instruction}\n\n` +
          "Return the complete updated HTML document in one ```html code block and nothing else.",
        role:
          "you are Harrington, the Archive's Pro builder: you write complete, self-contained, production-quality front-end code and you always return one full HTML document",
      });
      const match = result.text.match(/```(?:html)?\s*([\s\S]*?)```/i);
      const next = (match ? match[1] : result.text).trim();
      if (!next.includes("<")) {
        toast.error("Harrington did not return a document — try a more specific request.");
        return;
      }
      setCode(next);
      setPreview(next);
      setPreviewKey((n) => n + 1);
      toast.success("Harrington rewrote the document");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Harrington could not answer");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-3 pb-10 pt-4">
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Terminal className="size-5 text-primary" /> Zcode terminal
        </h1>
        <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
          {status.label}
        </span>
        <Link
          to="/dashboard"
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3" /> The Grid
        </Link>
      </header>

      <div className="grid gap-3 lg:grid-cols-[1fr_1fr]">
        {/* Editor column */}
        <section className="glass flex min-h-[420px] flex-col rounded-2xl p-3">
          <div className="mb-2 flex items-center gap-1.5">
            <span className="grid size-8 place-items-center rounded-lg border border-primary/40 bg-primary/10 text-primary">
              <Code2 className="size-4" />
            </span>
            <p className="text-sm font-semibold">Document</p>
            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                title="Run"
                aria-label="Run the document"
                onClick={() => {
                  setPreview(code);
                  setPreviewKey((n) => n + 1);
                }}
                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-emerald-400/50 bg-emerald-400/10 text-emerald-300 transition-colors hover:bg-emerald-400/20"
              >
                <Play className="size-4" />
              </button>
              <button
                type="button"
                title="Reset to starter"
                aria-label="Reset to the starter document"
                onClick={() => {
                  if (!window.confirm("Replace the document with the starter?")) return;
                  setCode(STARTER);
                  setPreview(STARTER);
                }}
                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground"
              >
                <RotateCcw className="size-4" />
              </button>
            </div>
          </div>
          <textarea
            ref={editorRef}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            spellCheck={false}
            aria-label="Zcode document editor"
            className="min-h-[320px] flex-1 resize-y rounded-xl border border-border bg-background/80 p-3 font-mono text-[12px] leading-5 outline-none focus:border-primary"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void runHarrington();
                }
              }}
              placeholder="Tell Harrington what to build…"
              aria-label="Harrington instruction"
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
            <button
              type="button"
              disabled={busy || !prompt.trim()}
              onClick={() => void runHarrington()}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs font-semibold text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20",
                "disabled:cursor-not-allowed disabled:opacity-40",
              )}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}
              {busy ? "Harrington…" : "Build"}
            </button>
          </div>
        </section>

        {/* Preview column */}
        <section className="glass flex min-h-[420px] flex-col rounded-2xl p-3">
          <div className="mb-2 flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-lg border border-border bg-muted/40 text-muted-foreground">
              <Eye className="size-4" />
            </span>
            <p className="text-sm font-semibold">Live preview</p>
            <span className="ml-auto flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
              <Sparkles className="size-3" /> {status.plan.toUpperCase()}
            </span>
          </div>
          <iframe
            key={previewKey}
            title="Zcode live preview"
            sandbox="allow-scripts allow-forms allow-modals"
            srcDoc={doc}
            className="min-h-[340px] w-full flex-1 rounded-xl border border-border bg-white"
          />
        </section>
      </div>
    </div>
  );
}
