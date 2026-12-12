import { useAction, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  ArrowLeft,
  Check,
  Code2,
  Crown,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  Settings,
  Sparkles,
  Terminal,
  Trash2,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  ZCODE_PROVIDERS,
  clearZcodeApiKey,
  hasHarringtonConfig,
  maskKey,
  readZcodeSettings,
  saveZcodeApiKey,
  saveZcodeConfigCode,
  saveZcodeProvider,
  type ZcodeProvider,
  type ZcodeSettings,
} from "@/lib/zcode-settings";

/**
 * `Zcode terminal` — the free code editor inside The Grid.
 *
 * A single-document code editor (HTML · CSS · JS) with a live preview and a
 * compact vertical tool rail on the left. Opening and editing the document is
 * free for every account; the Harrington AI rewrite box is the Pro/Ultra
 * add-on and is gated server-side by `monetization.planStatus`.
 * Dungeon Master and Co-Owners always get both.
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

  // ── Z Code settings: the Harrington config code and provider API keys ────
  const [settings, setSettings] = useState<ZcodeSettings>(() => readZcodeSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [codeDraft, setCodeDraft] = useState(() => readZcodeSettings().configCode);
  const [keyDraft, setKeyDraft] = useState("");

  const harringtonReady =
    status?.harringtonUnlocked === true || hasHarringtonConfig(settings);
  const savedKey = settings.apiKeys[settings.provider] ?? "";
  const providerHint =
    ZCODE_PROVIDERS.find((option) => option.id === settings.provider)?.hint ?? "";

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
          free editor · {status.label}
        </span>
        <span className="rounded-full border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-[var(--neon-2)]">
          Harrington {harringtonReady ? "attached" : "add-on"}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
            <DialogTrigger asChild>
              <button
                type="button"
                aria-label="Z Code settings"
                title="Z Code settings — config code and API keys"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
              >
                <Settings className="size-3.5" />
                <span className="hidden sm:inline">Settings</span>
              </button>
            </DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Settings className="size-4 text-primary" /> Z Code settings
                </DialogTitle>
                <DialogDescription>
                  Attach Harrington with a config code, or connect your own
                  provider key. Everything stays on this device.
                </DialogDescription>
              </DialogHeader>

              {/* 1 · Config code → Harrington */}
              <section className="rounded-xl border border-border bg-card/40 p-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <Terminal className="size-3.5 text-primary" /> Add your config
                  code
                </h3>
                <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                  Paste the code from AI Hub → Harrington AI → “Get config
                  code”. Saving it attaches Harrington to this terminal.
                </p>
                <textarea
                  value={codeDraft}
                  onChange={(event) => setCodeDraft(event.target.value)}
                  spellCheck={false}
                  rows={4}
                  aria-label="Harrington config code"
                  placeholder={'{ "app": "the-archive", "surface": "harrington", … }'}
                  className="mt-2 w-full resize-y rounded-lg border border-border bg-background p-2 font-mono text-[11px] leading-5 outline-none focus:border-primary"
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const next = saveZcodeConfigCode(codeDraft);
                      setSettings(next);
                      if (hasHarringtonConfig(next)) {
                        setSettingsOpen(false);
                        toast.success("Config code saved — Harrington is connected");
                      } else {
                        toast.error("That code is too short to connect Harrington.");
                      }
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-primary"
                  >
                    <Check className="size-3.5" /> Save config code
                  </button>
                  {settings.configCode && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = saveZcodeConfigCode("");
                        setSettings(next);
                        setCodeDraft("");
                        toast.success("Config code removed");
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      <Trash2 className="size-3.5" /> Remove
                    </button>
                  )}
                  <span
                    className={cn(
                      "ml-auto rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                      harringtonReady
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                        : "border-border text-muted-foreground",
                    )}
                  >
                    {harringtonReady ? "Harrington connected" : "Not connected"}
                  </span>
                </div>
              </section>

              {/* 2 · Provider API key */}
              <section className="rounded-xl border border-border bg-card/40 p-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <KeyRound className="size-3.5 text-primary" /> Provider API key
                </h3>
                <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                  Pick a provider and save your own key. The key is masked after
                  saving and never leaves this device.
                </p>
                <label className="mt-2 block font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Provider
                </label>
                <select
                  value={settings.provider}
                  onChange={(event) => {
                    const provider = event.target.value as ZcodeProvider;
                    const next = saveZcodeProvider(provider);
                    setSettings(next);
                    setKeyDraft("");
                  }}
                  aria-label="API provider"
                  className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-border bg-background px-2 text-sm outline-none focus:border-primary"
                >
                  {ZCODE_PROVIDERS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">
                  {providerHint}
                </p>

                <label className="mt-2 block font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  API key
                </label>
                <input
                  type="password"
                  value={keyDraft}
                  onChange={(event) => setKeyDraft(event.target.value)}
                  placeholder={savedKey ? maskKey(savedKey) : "Paste your API key"}
                  aria-label="Provider API key"
                  autoComplete="off"
                  className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2 font-mono text-xs outline-none focus:border-primary"
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (keyDraft.trim().length < 8) {
                        toast.error("Enter the full API key before saving.");
                        return;
                      }
                      const next = saveZcodeApiKey(settings.provider, keyDraft);
                      setSettings(next);
                      setKeyDraft("");
                      toast.success(
                        `API key saved for ${
                          ZCODE_PROVIDERS.find((o) => o.id === next.provider)?.label ?? next.provider
                        }`,
                      );
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-primary"
                  >
                    <Check className="size-3.5" /> Save key
                  </button>
                  {savedKey && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = clearZcodeApiKey(settings.provider);
                        setSettings(next);
                        setKeyDraft("");
                        toast.success("API key removed");
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      <Trash2 className="size-3.5" /> Remove
                    </button>
                  )}
                  <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                    {savedKey ? `Saved · ${maskKey(savedKey)}` : "No key saved"}
                  </span>
                </div>
                <p className="mt-2 font-mono text-[10px] text-muted-foreground">
                  {Object.keys(settings.apiKeys).length} of {ZCODE_PROVIDERS.length}{" "}
                  providers configured
                </p>
              </section>
            </DialogContent>
          </Dialog>

          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3" /> The Grid
          </Link>
        </div>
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
          {harringtonReady ? (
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
          ) : (
            <div className="mt-2 rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-2.5">
              <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--neon-2)]">
                <Lock className="size-3" /> Harrington AI · Pro / Ultra add-on
              </p>
              <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                The editor, tabs and live preview are free. Harrington AI —
                generate, refactor and debug the document for you — is a Pro and
                Ultra add-on: redeem an invitation link or a Pro PIN in Settings,
                or open the gear in this header and add your config code.
              </p>
              <Link
                to="/dashboard/settings"
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 px-2.5 py-1.5 font-mono text-[10px] font-semibold text-[var(--neon-2)]"
              >
                <Crown className="size-3" /> Unlock Harrington
              </Link>
            </div>
          )}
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
