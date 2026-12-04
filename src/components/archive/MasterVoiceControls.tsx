import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  Check,
  KeyRound,
  Loader2,
  Mic,
  Repeat,
  Save,
  Volume2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  ASSISTANT_META,
  ELEVENLABS_MODELS,
  VOICE_ASSISTANTS,
  type VoiceAssistant,
  type VoiceScope,
} from "@/lib/voice-meta";
import { browserSpeechSupported, playBase64Audio, speakWithBrowser } from "@/lib/voice-playback";
import { cn } from "@/lib/utils";

/**
 * Master Controls → Voice & Speech.
 *
 * The primary block is the **System-Wide Voice**: one ElevenLabs key and one
 * voice that Vecna, the Morse Guide and the Chess Coach all use by default.
 * Below it, each assistant has its own card: a dedicated key and/or voice id,
 * or one click back to "Use System-Wide". Every save re-checks the Dungeon
 * Master tag server-side, and keys are write-only — the panel only ever shows a
 * masked hint such as `sk_9b34…f509`.
 */

const inputClass =
  "mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";
const monoLabel = "font-mono text-[10px] uppercase tracking-widest text-muted-foreground";

interface ProfileDraft {
  voiceId: string;
  modelId: string;
  stability: number;
  similarity: number;
  speed: number;
  enabled: boolean;
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-center justify-between font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
        <span className="text-primary">{value.toFixed(2)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1 w-full accent-[var(--primary)]"
        aria-label={label}
      />
    </label>
  );
}

function useVoiceTest() {
  const preview = useAction(api.voiceControls.preview);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const test = async (scope: VoiceScope) => {
    if (testing) return;
    setTesting(true);
    setResult(null);
    const sample =
      scope === "chess"
        ? "Chess coach online. A pawn moves one square forward and captures diagonally."
        : scope === "morse"
          ? "Morse guide online. A is dot dash."
          : scope === "system"
            ? "System-wide voice is online. Every assistant can use this voice."
            : "Vecna is online. The voice controls are yours, Dungeon Master.";
    try {
      const response = await preview({ scope, text: sample });
      if (response.ok) {
        await playBase64Audio(response.audio, response.mime);
        setResult("ElevenLabs · played");
        toast.success("ElevenLabs voice played");
      } else if (browserSpeechSupported()) {
        await speakWithBrowser(sample);
        setResult(`Browser fallback · ${response.reason}`);
        toast.warning(`ElevenLabs did not answer (${response.reason}) — played with the device voice`);
      } else {
        setResult(`Failed · ${response.reason}`);
        toast.error(`Voice failed: ${response.reason}`);
      }
    } catch (error) {
      setResult(error instanceof Error ? error.message : "Voice failed");
      toast.error("Could not reach the voice engine");
    } finally {
      setTesting(false);
    }
  };

  return { test, testing, result };
}

function KeyRow({
  scope,
  hint,
  saved,
  note,
}: {
  scope: VoiceScope;
  hint: string;
  saved: boolean;
  note?: string;
}) {
  const saveKey = useMutation(api.voiceControls.saveKey);
  const clearKey = useMutation(api.voiceControls.clearKey);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"save" | "clear" | null>(null);

  const submit = async () => {
    if (!draft.trim() || busy) return;
    setBusy("save");
    try {
      const result = await saveKey({ scope, apiKey: draft });
      setDraft("");
      toast.success(`Key saved · ${result.keyHint}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That key was rejected");
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy("clear");
    try {
      await clearKey({ scope });
      toast.success("Saved key removed — the fallback credential is used again");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove the key");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-background/60 p-3">
      <p className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        <KeyRound className="size-3 text-primary" /> ElevenLabs API key
        <span className="ml-auto rounded-full border border-border px-1.5 py-0.5 normal-case tracking-normal text-foreground">
          {saved ? hint : "shipped key"}
        </span>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value.slice(0, 120))}
          onKeyDown={(event) => {
            if (event.key === "Enter") void submit();
          }}
          type="password"
          autoComplete="off"
          placeholder="sk_… (48 characters)"
          aria-label={`ElevenLabs key for ${scope}`}
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-xs outline-none focus:border-primary"
        />
        <button
          type="button"
          disabled={!draft.trim() || busy !== null}
          onClick={() => void submit()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-2.5 py-2 font-mono text-[11px] font-semibold text-primary disabled:opacity-40"
        >
          {busy === "save" ? <Loader2 className="size-3 animate-spin" /> : <Save className="size-3" />}
          Save key
        </button>
        {saved && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void remove()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-2.5 py-2 font-mono text-[11px] text-destructive disabled:opacity-40"
          >
            {busy === "clear" ? <Loader2 className="size-3 animate-spin" /> : null}
            Remove
          </button>
        )}
      </div>
      <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
        {note ?? "Write-only: stored server-side and never returned to the browser. A leading Sk_ is normalised to sk_ automatically."}
      </p>
    </div>
  );
}

/** One editable voice configuration (System-Wide or a single assistant). */
function VoiceEditor({
  scope,
  profile,
  hasKey,
  keyHint,
  savedKey,
  seedAvailable,
  onModeChange,
  mode,
  systemKeyHint,
}: {
  scope: VoiceScope;
  profile: ProfileDraft;
  hasKey: boolean;
  keyHint: string;
  savedKey: boolean;
  seedAvailable: boolean;
  mode?: "system" | "custom";
  systemKeyHint?: string;
  onModeChange?: (mode: "system" | "custom") => void;
}) {
  const saveProfile = useMutation(api.voiceControls.saveProfile);
  const [draft, setDraft] = useState<ProfileDraft>(profile);
  const [busy, setBusy] = useState(false);
  const { test, testing, result } = useVoiceTest();

  const set = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) =>
    setDraft((previous) => ({ ...previous, [key]: value }));

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await saveProfile({ scope, ...draft });
      toast.success(`${scope === "system" ? "System-Wide voice" : ASSISTANT_META[scope].label} saved`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the voice settings");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="block">
          <span className={monoLabel}>Voice id</span>
          <input
            value={draft.voiceId}
            onChange={(event) => set("voiceId", event.target.value.slice(0, 64))}
            aria-label={`Voice id for ${scope}`}
            className={cn(inputClass, "font-mono text-xs")}
          />
        </label>
        <label className="block">
          <span className={monoLabel}>Model</span>
          <select
            value={draft.modelId}
            onChange={(event) => set("modelId", event.target.value)}
            aria-label={`Model for ${scope}`}
            className={inputClass}
          >
            {ELEVENLABS_MODELS.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-3">
        <Slider label="Stability" value={draft.stability} min={0} max={1} step={0.05} onChange={(v) => set("stability", v)} />
        <Slider label="Similarity" value={draft.similarity} min={0} max={1} step={0.05} onChange={(v) => set("similarity", v)} />
        <Slider label="Speed" value={draft.speed} min={0.7} max={1.2} step={0.05} onChange={(v) => set("speed", v)} />
      </div>

      <label className="flex items-center gap-2 text-xs font-semibold">
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(event) => set("enabled", event.target.checked)}
          className="size-4 accent-[var(--primary)]"
        />
        {scope === "system" ? "System-Wide voice enabled" : "This assistant may speak"}
        <span className="ml-auto font-mono text-[10px] font-normal text-muted-foreground">
          {hasKey ? `key ${keyHint}` : "no key"}
        </span>
      </label>

      {scope !== "system" && onModeChange && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-background/60 px-2.5 py-2">
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            {mode === "custom" ? "own configuration" : "inherits system-wide"}
          </span>
          {mode === "custom" ? (
            <button
              type="button"
              onClick={() => onModeChange("system")}
              className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-400/10 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-emerald-300"
            >
              <Repeat className="size-3" /> Use System-Wide
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onModeChange("custom")}
              className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-primary"
            >
              <Mic className="size-3" /> Give it its own voice
            </button>
          )}
          {mode === "system" && systemKeyHint && (
            <p className="w-full text-[10px] text-muted-foreground">
              Using the System-Wide key ({systemKeyHint}) and voice.
            </p>
          )}
        </div>
      )}

      <KeyRow
        scope={scope}
        hint={keyHint || "—"}
        saved={savedKey}
        note={
          scope === "system"
            ? seedAvailable
              ? "A shipped credential already works. Save a key here to replace it; the shipped one is used whenever nothing is saved."
              : "Paste the System-Wide ElevenLabs key. Every assistant inherits it unless it has its own."
            : "Optional: this assistant can use a different ElevenLabs account. Leave it empty to inherit the System-Wide key."
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary disabled:opacity-40"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          {busy ? "Saving…" : "Save voice"}
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={() => void test(scope)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-2 font-mono text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-40"
        >
          {testing ? <Loader2 className="size-3.5 animate-spin" /> : <Volume2 className="size-3.5" />}
          {testing ? "Speaking…" : "Test voice"}
        </button>
        {result && <span className="font-mono text-[10px] text-muted-foreground">{result}</span>}
      </div>
    </div>
  );
}

export function MasterVoiceControls() {
  const settings = useQuery(api.voiceControls.masterSettings);
  const setMode = useMutation(api.voiceControls.setMode);

  if (!settings) {
    return (
      <section className="glass rounded-2xl p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Volume2 className="size-4 text-primary" /> Voice &amp; Speech
        </h2>
        <p className="mt-2 font-mono text-[11px] text-muted-foreground">loading voice controls…</p>
      </section>
    );
  }

  const changeMode = async (assistant: VoiceAssistant, mode: "system" | "custom") => {
    try {
      await setMode({ assistant, mode });
      toast.success(
        mode === "system"
          ? `${ASSISTANT_META[assistant].label} now uses the System-Wide voice`
          : `${ASSISTANT_META[assistant].label} can now be configured on its own`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not switch the voice mode");
    }
  };

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
        <Volume2 className="size-4 text-primary" /> Voice &amp; Speech Controls
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          ElevenLabs
        </span>
      </h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        One System-Wide ElevenLabs key and voice powers Vecna, the Morse Guide
        and the Chess Coach by default. Each assistant can be given its own key
        or voice below, and switched back with one click. Keys stay on the
        server — this panel only shows masked hints. If ElevenLabs is disabled,
        out of characters or unreachable, the app falls back to the device voice
        automatically.
      </p>
      <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
        status: {settings.system.enabled ? "system voice on" : "system voice off"} ·{" "}
        {settings.system.usingShippedKey ? "shipped key" : `saved key ${settings.system.keyHint}`} ·{" "}
        {settings.updatedAt ? `saved ${new Date(settings.updatedAt).toLocaleString()}` : "defaults"}
      </p>

      <div className="mt-4 space-y-3">
        <div className="rounded-xl border border-primary/40 bg-primary/5 p-3">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <Mic className="size-4 text-primary" /> System-Wide Voice Mode · default
            <span className="rounded-full border border-primary/40 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
              primary
            </span>
          </h3>
          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
            The shared voice for every assistant that has not been overridden.
          </p>
          <div className="mt-2.5">
            <VoiceEditor
              key={`system-${settings.updatedAt}`}
              scope="system"
              profile={settings.system}
              hasKey={settings.system.hasKey}
              keyHint={settings.system.keyHint}
              savedKey={settings.system.savedKey}
              seedAvailable={settings.seedAvailable}
            />
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-3">
          {VOICE_ASSISTANTS.map((assistant) => {
            const row = settings.assistants[assistant];
            const meta = ASSISTANT_META[assistant];
            return (
              <div
                key={assistant}
                className={cn(
                  "rounded-xl border p-3",
                  row.mode === "custom" ? "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5" : "border-border",
                )}
              >
                <h3 className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                  <Volume2 className="size-3.5 text-[var(--neon-2)]" /> {meta.label}
                  <span
                    className={cn(
                      "ml-auto rounded-full border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider",
                      row.mode === "custom"
                        ? "border-[var(--neon-2)]/50 text-[var(--neon-2)]"
                        : "border-emerald-400/40 text-emerald-300",
                    )}
                  >
                    {row.mode === "custom" ? "own voice" : "system-wide"}
                  </span>
                </h3>
                <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{meta.hint}</p>
                <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                  {row.effectiveEnabled ? "speaking" : "muted"} · {row.hasKey ? "key ready" : "no key"}
                </p>
                <div className="mt-2">
                  <VoiceEditor
                    key={`${assistant}-${settings.updatedAt}`}
                    scope={assistant}
                    profile={row}
                    hasKey={row.hasKey}
                    keyHint={row.mode === "custom" ? row.keyHint : row.systemKeyHint}
                    savedKey={row.mode === "custom" && !!row.keyHint}
                    seedAvailable={settings.seedAvailable}
                    mode={row.mode}
                    systemKeyHint={row.systemKeyHint}
                    onModeChange={(mode) => void changeMode(assistant, mode)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <p className="mt-3 rounded-lg border border-border bg-background/60 px-2.5 py-2 font-mono text-[10px] leading-4 text-muted-foreground">
        mic input uses the browser's own speech recognition · voice output uses
        ElevenLabs `{settings.system.modelId}` · the shipped credential is used
        only while no key is saved here
      </p>
    </section>
  );
}
