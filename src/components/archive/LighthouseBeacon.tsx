import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useState } from "react";
import { AlertTriangle, Play, Trash2, Copy, Check } from "lucide-react";

/** Lighthouse Beacon — admin broadcast banner. Owner-only toggle: post a
 *  scrolling centered neon alert that all signed-in sessions read on the
 *  next page load. Requires the globalowner access pin. */

const MAX_LENGTH = 280;

export function LighthouseBeacon() {
  const { user } = useAuth();
  const ownerTag = user?.tag ?? null;
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const sendBroadcast = useMutation(api.lighthouse.sendBroadcast);
  const clearBroadcasts = useMutation(api.lighthouse.clearBroadcasts);

  // Read the broadcast from Convex; emits only for the owner session.
  const broadcasts = useQuery(api.lighthouse.listBroadcasts, {});

  // Update local display with latest
  const latest = broadcasts?.[broadcasts.length - 1];

  const handleSend = async () => {
    if (!message.trim()) return;
    if (message.length > MAX_LENGTH) {
      alert(`Broadcast must be 280 characters or fewer.`);
      return;
    }
    setBusy(true);
    setSent(false);
    try {
      await sendBroadcast({ message: message.trim(), ownerTag: ownerTag ?? "" });
      setMessage("");
      setSent(true);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Broadcast failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    if (!confirm("Clear this broadcast?")) return;
    setBusy(true);
    try {
      await clearBroadcasts({});
      setSent(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Clear failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <section className="glass rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <AlertTriangle className="size-4" />
        </span>
        <h2 className="text-base font-semibold">Broadcast Beacon</h2>
        <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          owner-only
        </span>
      </div>

      {/* Live scroll log */}
      {latest && (
        <div className="mt-3 overflow-hidden rounded-xl bg-black/40 py-3 text-center text-xs font-mono text-[var(--neon-2)] shadow-[0_0_30px_rgba(0,240,255,0.05)]">
          <span className="inline-block h-1 w-full overflow-hidden rounded-full bg-[var(--neon-2)]/20">
            <span className="flex h-full w-max animate-marquee items-center">
              <span className="whitespace-nowrap text-[var(--neon-2)]">{latest.message}</span>
            </span>
          </span>
        </div>
      )}

      <div className="mt-4 space-y-3">
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Type a broadcast…"
          maxLength={MAX_LENGTH}
          className="w-full resize-y rounded-lg border border-border bg-input px-3 py-2 font-mono text-sm text-foreground outline-none focus:border-primary/60"
        />
        <div className="flex justify-end gap-2">
          {latest && (
            <button
              type="button"
              onClick={handleClear}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 font-mono text-xs text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive disabled:opacity-40"
            >
              <Trash2 className="size-3.5" />
              Clear beacon
            </button>
          )}
          <button
            type="button"
            onClick={handleSend}
            disabled={!message.trim() || busy}
            className="inline-flex items-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-4 py-2 font-mono text-xs text-primary transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {busy ? (
              <>
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                Sending…
              </>
            ) : (
              <>
                <Play className="size-3.5" />
                Broadcast
              </>
            )}
          </button>
        </div>
        {sent && (
          <p className="text-[10px] text-emerald-400">Broadcast sent.</p>
        )}
      </div>

      {/* History + copy */}
      {broadcasts && broadcasts.length > 0 && (
        <div className="mt-4 space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            history ({broadcasts.length})
          </p>
          {broadcasts.map((b) => (
            <div
              key={b._id}
              className="flex items-center justify-between rounded-lg border border-border/70 bg-card/50 px-3 py-2"
            >
              <span className="truncate font-mono text-[11px] text-foreground">{b.message}</span>
              <button
                onClick={() => handleCopy(b.message)}
                className="ml-2 rounded-md border border-border p-1 text-muted-foreground hover:text-primary"
                aria-label="Copy broadcast"
              >
                {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
