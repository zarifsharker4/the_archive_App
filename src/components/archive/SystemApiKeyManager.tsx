import { Trash2, Unlock, Lock, KeyRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/**
 * System-Wide API Key Manager — rendered only inside Master Controls.
 * Provides UI for setting, and removing the global OpenRouter / Harrington
 * keys. Values live server-side in Convex; this component keeps the entry
 * form the Master types into and nothing else.
 */
export function SystemApiKeyManager({
  currentKey,
  setKey,
  removeKey,
  saving,
  title = "OpenRouter API Key",
  placeholder = "Paste your OpenRouter API key here...",
  hint = "(sk-or-... or eyJ...)",
  note = "This key is used by Henderson AI and Archive AI chatbots. Standard users and @Guest sessions route through this key automatically — no per-user setup required.",
}: {
  currentKey: string | null | undefined;
  setKey: (args: { key: string }) => Promise<{ success: boolean }>;
  removeKey: (args: Record<string, never>) => Promise<{ success: boolean }>;
  saving: boolean;
  /** Field label — one manager per assistant family. */
  title?: string;
  placeholder?: string;
  hint?: string;
  note?: string;
}) {
  const [keyValue, setKeyValue] = useState("");
  const [busy, setBusy] = useState(false);

  // Sync input when the key loads from Convex — adjusted during render, not
  // with a synchronous setState inside an effect.
  const [syncedKey, setSyncedKey] = useState(currentKey ?? null);
  if (currentKey && currentKey !== syncedKey) {
    setSyncedKey(currentKey);
    setKeyValue(currentKey);
  }

  const handleSave = async () => {
    if (!keyValue.trim() || busy || saving) return;
    setBusy(true);
    try {
      await setKey({ key: keyValue.trim() });
      toast.success("System-wide API key saved. All users will now route through it.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save API key.");
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (busy || saving) return;
    setBusy(true);
    try {
      await removeKey({} as Record<string, never>);
      setKeyValue("");
      toast.success("System-wide API key removed.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove API key.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 space-y-3">
      {/* Key status indicator */}
      <div className="flex items-center gap-2">
        {currentKey ? (
          <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 font-mono text-[10px] text-emerald-400">
            <Unlock className="size-3" />
            Key configured
          </span>
        ) : (
          <span className="flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 font-mono text-[10px] text-muted-foreground">
            <Lock className="size-3" />
            No key set
          </span>
        )}
        <span className="font-mono text-[10px] text-muted-foreground">
          All chatbots use this key automatically
        </span>
      </div>

      {/* Key input (masked) */}
      <div className="rounded-xl border border-border bg-background p-3">
        <label className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <KeyRound className="size-3.5 shrink-0" />
          {title}
          <span className="ml-1 font-mono text-[10px] text-muted-foreground">
            {hint}
          </span>
        </label>
        <div className="mt-2 flex gap-2">
          <input
            value={keyValue}
            onChange={(e) => setKeyValue(e.target.value)}
            placeholder={placeholder}
            type="password"
            aria-label={title}
            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary"
          />
          <button
            type="button"
            disabled={busy || saving}
            onClick={() => void handleSave()}
            className="shrink-0 cursor-pointer rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            {busy || saving ? "Saving…" : "Save Key"}
          </button>
        </div>
        {keyValue && !currentKey && (
          <p className="mt-1.5 text-[10px] text-muted-foreground">
            Key will be stored server-side. Only the Dungeon Master can view or remove it.
          </p>
        )}
      </div>

      {/* Remove button (only when key is set) */}
      {currentKey && (
        <button
          type="button"
          disabled={busy || saving}
          onClick={() => void handleRemove()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-1.5 font-mono text-xs text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-40"
        >
          <Trash2 className="size-3.5" />
          {busy || saving ? "Removing…" : "Remove System-Wide Key"}
        </button>
      )}

      {/* Info note */}
      <p className="text-[10px] leading-4 text-muted-foreground">{note}</p>
    </div>
  );
}
