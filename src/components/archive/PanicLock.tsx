import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  acknowledgePanicBanner,
  engagePanicLock,
  panicBannerAcknowledged,
  panicPinMatches,
  panicRemaining,
  readPanicState,
  releasePanicLock,
  formatRemaining,
  PANIC_BANNER_TEXT,
  type PanicState,
} from "@/lib/panic";
import { cn } from "@/lib/utils";

/**
 * Privacy Shield (Panic Lock 2.0) — the developer-view disguise.
 *
 * Engaging no longer blanks the screen with a countdown. Instead the whole app
 * is replaced, instantly, by a convincing full-screen code editor: a file
 * explorer, tab strip, line-numbered mock source, dark theme and a status bar.
 * Anyone glancing over a shoulder sees an ordinary developer's editor — no
 * The Archive UI, no notes, no drops, no DMs.
 *
 * The fake editor is also the recovery door: typing the secret recovery PIN
 * (default `0000`) straight into it — while the editor is focused, exactly
 * like typing code — silently validates and restores the exact pre-lock route
 * and scroll position. Typing is invisible: nothing appears on screen while
 * the PIN is being entered, so the disguise never breaks.
 *
 * The first-visit rule banner and the 90-second cooldown are preserved from
 * Panic Lock 1.0; during the cooldown a correct PIN is accepted only after
 * the timer expires (the editor just keeps looking like an editor).
 *
 * Component map:
 *   `PanicLockGate`        — mounted once, high in the tree (main.tsx);
 *   `PanicLockSettingsCard`— the trigger, which now lives ONLY in Settings.
 *
 * The old stealth header button was removed on purpose: a trigger in the app
 * chrome left an icon trail. Settings → Privacy Shield is the single entry.
 */

/** Mock source shown inside the editor — plausible TS, nothing sensitive. */
const FAKE_LINES: { text: string; indent: number; kind: string }[] = [
  { text: "import { createDeployment, healthCheck } from \"./runtime\";", indent: 0, kind: "kw" },
  { text: "import { Scheduler } from \"@orbital/scheduler\";", indent: 0, kind: "kw" },
  { text: "", indent: 0, kind: "plain" },
  { text: "const config = createDeployment({", indent: 0, kind: "plain" },
  { text: "region: \"us-east-1\",", indent: 1, kind: "str" },
  { text: "runtime: \"node20-lts\",", indent: 1, kind: "str" },
  { text: "replicas: 4,", indent: 1, kind: "num" },
  { text: "tls: { enabled: true, minVersion: \"1.3\" },", indent: 1, kind: "str" },
  { text: "});", indent: 0, kind: "plain" },
  { text: "", indent: 0, kind: "plain" },
  { text: "const scheduler = new Scheduler({", indent: 0, kind: "plain" },
  { text: "workers: config.replicas,", indent: 1, kind: "str" },
  { text: "retry: { attempts: 5, backoff: \"exponential\" },", indent: 1, kind: "str" },
  { text: "});", indent: 0, kind: "plain" },
  { text: "", indent: 0, kind: "plain" },
  { text: "export async function bootstrap() {", indent: 0, kind: "kw" },
  { text: "const ok = await healthCheck(config);", indent: 1, kind: "call" },
  { text: "if (!ok) throw new Error(\"healthcheck failed\");", indent: 1, kind: "kw" },
  { text: "return scheduler.start(config);", indent: 1, kind: "call" },
  { text: "}", indent: 0, kind: "kw" },
  { text: "", indent: 0, kind: "plain" },
  { text: "// pipeline: lint → typecheck → test → bundle → ship", indent: 0, kind: "cm" },
  { text: "bootstrap().catch((err) => { console.error(err); });", indent: 0, kind: "call" },
];

const FILE_TABS = [
  "deployment.config.ts",
  "scheduler.worker.ts",
  "health.routes.ts",
];

const EXPLORER_TREE = [
  { depth: 0, icon: "▾", name: "orbital-core" },
  { depth: 1, icon: "▾", name: "src" },
  { depth: 2, icon: "›", name: "runtime" },
  { depth: 2, icon: "●", name: "deployment.config.ts" },
  { depth: 2, icon: "›", name: "scheduler.worker.ts" },
  { depth: 2, icon: "›", name: "health.routes.ts" },
  { depth: 1, icon: "›", name: "config" },
  { depth: 1, icon: "›", name: "tests" },
  { depth: 0, icon: "›", name: "package.json" },
];

/** Tokenize one mock line into its colored spans (plain CSS classes, no lib). */
function tokenize(line: { text: string; kind: string }): { t: string; k: string }[] {
  const spans: { t: string; k: string }[] = [];
  let rest = line.text;
  const push = (t: string, k: string) => t.length > 0 && spans.push({ t, k });
  if (line.kind === "cm") return [{ t: rest, k: "cm" }];
  if (line.kind === "kw") {
    // Color keywords and strings distinctly on the same line.
    const kwRe = /^(import|from|export|async function|function|const|if|return|new|throw|await|catch)\b/;
    const strRe = /^"(?:[^"\\]|\\.)*"/;
    while (rest.length > 0) {
      const kw = kwRe.exec(rest);
      const str = strRe.exec(rest);
      if (str && str.index === 0) {
        push(str[0], "str");
        rest = rest.slice(str[0].length);
      } else if (kw && kw.index === 0) {
        push(kw[0], "kw");
        rest = rest.slice(kw[0].length);
      } else {
        const nextKw = kwRe.exec(rest);
        const nextStr = strRe.exec(rest);
        const nextIdx =
          nextKw && nextStr
            ? Math.min(nextKw.index, nextStr.index)
            : nextKw
              ? nextKw.index
              : nextStr
                ? nextStr.index
                : rest.length;
        push(rest.slice(0, nextIdx), "plain");
        rest = rest.slice(nextIdx);
      }
    }
    return spans;
  }
  if (line.kind === "str") {
    const str = /^"?[^,]*?"?[,]*$/.exec(rest);
    return [{ t: rest, k: str ? "str" : "plain" }];
  }
  if (line.kind === "num") return [{ t: rest, k: "kw" }];
  if (line.kind === "call") return [{ t: rest, k: "plain" }];
  return [{ t: rest, k: line.kind === "kw" ? "kw" : "plain" }];
}

/**
 * The trigger, mounted in Settings (and only in Settings). Renamed from the
 * legacy Panic Lock wording to match the new disguise concept.
 */
export function PanicLockSettingsCard() {
  const [confirming, setConfirming] = useState(false);

  // Freeze background scrolling while the confirm dialog is up.
  useBodyScrollLock(confirming);

  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirming(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming]);

  // Mirror the panic state (without subscribing to a timer) to report whether
  // the shield is currently engaged elsewhere in the app.
  const active = useMemo(() => readPanicState() !== null, [confirming]);

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <span className="text-lg" aria-hidden>
          🛡️
        </span>
        Privacy Shield
        {active && (
          <span className="ml-1 rounded-full bg-primary/20 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
            engaged
          </span>
        )}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Engage to instantly replace the entire interface with a real-looking
        developer code editor. Everything returns exactly where you left it when
        you type your secret recovery PIN (0000) inside the fake editor. The
        shield persists through refreshes for 90 seconds.
      </p>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="mt-3 inline-flex items-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2.5 text-sm font-bold text-primary transition-colors hover:bg-primary/20"
      >
        Engage Privacy Shield
      </button>

      {confirming && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="panic-confirm-title"
        >
          <div className="glass w-full max-w-sm rounded-2xl p-5">
            <h2
              id="panic-confirm-title"
              className="flex items-center gap-2 text-base font-bold"
            >
              <span aria-hidden>🛡️</span> Engage Privacy Shield?
            </h2>
            <p className="mt-2 text-sm">
              The interface will be replaced by a developer code view
              immediately.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Restore: type PIN 0000 inside the fake editor. Nothing is logged
              out or deleted — the app returns to this exact view afterward.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="flex-1 rounded-lg border border-border px-3 py-2 text-sm font-semibold transition-colors hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  engagePanicLock(window.location.pathname, window.scrollY);
                  setConfirming(false);
                }}
                className="flex-1 rounded-lg bg-destructive px-3 py-2 text-sm font-bold text-white transition-opacity hover:opacity-90"
              >
                Engage
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Mounted once, above the router outlet. While the shield is engaged the whole
 * app is covered by the fake code editor; typing the recovery PIN there
 * unlocks. Renders nothing while disengaged.
 */
export function PanicLockGate() {
  const [state, setState] = useState<PanicState | null>(() => readPanicState());
  const [now, setNow] = useState(() => Date.now());
  // The invisible PIN buffer: keystrokes accumulate while the fake editor is
  // focused and are dropped if a wrong sequence completes.
  const [pinBuffer, setPinBuffer] = useState("");
  const [showBanner, setShowBanner] = useState(() => !panicBannerAcknowledged());
  const [deniedAt, setDeniedAt] = useState(0); // ms — flashes the status bar

  const remaining = state ? panicRemaining(state, now) : 0;
  const cooldownDone = remaining <= 0;

  // Tick for the cooldown clock.
  useEffect(() => {
    if (!state) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [state]);

  // Any tab can be the one that engaged the shield.
  useEffect(() => {
    const sync = () => setState(readPanicState());
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);

  // While engaged: hard-lock scrolling so nothing behind the editor moves.
  useBodyScrollLock(!!state);

  // Focus the invisible input right when the shield lands, and re-focus it on
  // any click inside the editor — so typing "just works" like in an editor.
  const hiddenInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (state) hiddenInputRef.current?.focus();
  }, [state]);

  const unlock = useCallback(() => {
    setState(null);
    setPinBuffer("");
    const restore = releasePanicLock();
    if (restore) {
      window.history.replaceState(null, "", restore.route);
      requestAnimationFrame(() => window.scrollTo(0, restore.scrollY));
    }
  }, []);

  const handleType = useCallback(
    (digit: string) => {
      if (!state) return;
      const next = (pinBuffer + digit).slice(-4);
      setPinBuffer(next);
      if (next.length === 4) {
        if (!cooldownDone) {
          setDeniedAt(Date.now());
          setPinBuffer("");
          return;
        }
        if (panicPinMatches(next)) unlock();
        else {
          setDeniedAt(Date.now());
          setPinBuffer("");
        }
      }
    },
    [cooldownDone, pinBuffer, state, unlock],
  );

  // The denial flash lives ~130ms after the last wrong attempt.
  useEffect(() => {
    if (!deniedAt) return;
    const id = window.setTimeout(() => setDeniedAt(0), 260);
    return () => window.clearTimeout(id);
  }, [deniedAt]);

  if (!state) {
    return showBanner ? <ShieldRuleBanner onAck={() => setShowBanner(false)} /> : null;
  }

  const activeTabs = FILE_TABS;



  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Developer code view"
      className="fixed inset-0 z-[220] flex flex-col overflow-hidden bg-[#0b0e13] font-mono text-[13px] leading-6 text-[#c8d3e0] outline-none"
      style={{ fontSize: "clamp(10px, 1.35vw, 14px)" }}
      tabIndex={-1}
    >
      {/* Steals every keystroke while the shield is engaged. Fully invisible. */}
      <input
        ref={hiddenInputRef}
        autoFocus
        aria-hidden
        className="pointer-events-none absolute h-px w-px opacity-0"
        inputMode="numeric"
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "");
          for (const d of digits) handleType(d);
          e.target.value = "";
        }}
        // Physical key fallback when the field never commits (some desktop
        // shells). Digit keys only — the editor keeps looking inert.
        onKeyDown={(e) => {
          if (/^[0-9]$/.test(e.key)) {
            e.preventDefault();
            handleType(e.key);
          }
        }}
      />
      {/* Click anywhere in the editor → focus the hidden input again. */}
      <button
        type="button"
        aria-label="Focus editor"
        className="absolute inset-0 z-0 cursor-text opacity-0"
        onClick={() => hiddenInputRef.current?.focus()}
      />

      {/* ── Editor title bar (VS Code dark + frame-less look) ──────────── */}
      <div className="relative z-10 flex shrink-0 items-center gap-2 border-b border-[#1d222c] bg-[#0d1117] px-3 py-2 text-[11px]">
        <span className="size-3 rounded-full bg-[#ff5f57]" />
        <span className="size-3 rounded-full bg-[#febc2e]" />
        <span className="size-3 rounded-full bg-[#28c840]" />
        <span className="ml-2 flex min-w-0 items-center gap-2 opacity-70">
          <span className="truncate">orbital-core — orbital-core</span>
          <span className="hidden sm:inline">— main</span>
        </span>
        <span
          className={cn(
            "ml-auto rounded-md px-2 py-0.5 text-[10px] transition-colors",
            deniedAt
              ? "bg-[rgba(248,81,73,0.25)] text-[#ff928b]"
              : pinBuffer.length > 0
                ? "bg-[rgba(63,185,80,0.15)] text-[#7ee787]"
                : "opacity-40",
          )}
        >
          terminal · npm run build
        </span>
      </div>

      <div className="relative z-10 flex min-h-0 flex-1">
        {/* ── File explorer ──────────────────────────────────────────────── */}
        <aside className="hidden w-52 shrink-0 border-r border-[#1d222c] bg-[#0e131a] py-3 sm:block">
          <p className="px-4 pb-2 text-[10px] uppercase tracking-widest opacity-50">
            explorer
          </p>
          {EXPLORER_TREE.map((row) => (
            <p
              key={row.name}
              className="truncate px-4 py-[3px] text-[12px] opacity-80"
              style={{ paddingLeft: 16 + row.depth * 14 }}
            >
              <span className="mr-1.5 opacity-60">{row.icon}</span>
              {row.name}
            </p>
          ))}
          <div className="mt-3 border-t border-[#1d222c] px-4 pt-3 text-[10px] opacity-50">
            <p>git: main ✓</p>
            <p>0 problems · 0 errors</p>
          </div>
        </aside>

        {/* ── Editor body ─────────────────────────────────────────────────── */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Tab strip */}
          <div className="flex shrink-0 items-stretch border-b border-[#1d222c] bg-[#0b0e13] text-[11px]">
            {activeTabs.map((tab, i) => (
              <span
                key={tab}
                className={cn(
                  "flex items-center gap-1.5 truncate px-4 py-2",
                  i === 0
                    ? "border-t border-x border-[#1d222c] bg-[#0d1117] text-[#c8d3e0]"
                    : "opacity-50",
                )}
              >
                <span aria-hidden className="text-[#ff928b]">
                  TS
                </span>
                {tab}
              </span>
            ))}
          </div>

          {/* Line-numbered mock source (cost: static, plausible, harmless) */}
          <div className="min-h-0 flex-1 overflow-hidden bg-[#0d1117] px-0 py-3">
            {FAKE_LINES.map((line, i) => {
              const isCursor = i === 18;
              return (
                <div key={i} className="flex">
                  <span className="w-12 shrink-0 select-none pr-2 text-right opacity-30">
                    {String(i + 1).padStart(2, " ")}
                  </span>
                  <span
                    className="relative min-w-0 flex-1 whitespace-pre"
                    style={{ paddingLeft: line.indent * 24 }}
                  >
                    {tokenize(line).map((s, j) => (
                      <span
                        key={j}
                        className={
                          s.k === "kw"
                            ? "text-[#ff7b72]"
                            : s.k === "str"
                              ? "text-[#a5d6ff]"
                              : s.k === "cm"
                                ? "text-[#8b949e] italic"
                                : "text-[#c8d3e0]"
                        }
                      >
                        {s.t}
                      </span>
                    ))}
                    {isCursor && (
                      <span
                        aria-hidden
                        className="ml-0.5 inline-block h-[1.15em] w-[2px] translate-y-[2px] bg-[#c8d3e0]"
                      />
                    )}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Status bar — leaks nothing, but tells the owner the truth:
              during the cooldown a correct PIN is silently accepted only
              after the timer runs out. */}
          <div className="flex shrink-0 items-center gap-3 border-t border-[#1d222c] bg-[#10151c] px-3 py-1 text-[10px]">
            <span className={cn("transition-colors", deniedAt && "text-[#ff928b]")}>
              {deniedAt
                ? pinBuffer.length === 0
                  ? "no monitor attached this session"
                  : "auth failed — retry"
                : cooldownDone
                  ? pinBuffer.length > 0
                    ? `${"•".repeat(pinBuffer.length)}  unlock armed`
                    : "ready"
                  : `cooldown ${formatRemaining(remaining)} — pin accepted after cooldown`}
            </span>
            <span className="ml-auto opacity-50">
              Ln 19, Col 8 · Spaces: 2 · UTF-8 · LF · TypeScript
            </span>
          </div>
        </div>
      </div>

      {/* Cooldown acknowledgement (kept visible — factual, non-alarming) */}
      {!cooldownDone && (
        <p className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-md bg-[#0d1117]/90 px-3 py-1 text-[10px] opacity-60">
          pin access begins in {formatRemaining(remaining)}
        </p>
      )}
    </div>
  );
}

/** First-visit rule banner. Acknowledged once, then never shown again. */
function ShieldRuleBanner({ onAck }: { onAck: () => void }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-[150] border-t-2 border-destructive bg-background/97 p-4 backdrop-blur-xl">
      <div className="mx-auto flex max-w-2xl flex-col gap-3 sm:flex-row sm:items-center">
        <span className="shrink-0 text-lg" aria-hidden>
          🛡️
        </span>
        <p className="flex-1 text-sm font-semibold">{PANIC_BANNER_TEXT}</p>
        <button
          type="button"
          onClick={() => {
            acknowledgePanicBanner();
            onAck();
          }}
          className="shrink-0 rounded-lg bg-destructive px-3 py-2 text-sm font-bold text-white"
        >
          I screenshotted it
        </button>
      </div>
    </div>
  );
}
