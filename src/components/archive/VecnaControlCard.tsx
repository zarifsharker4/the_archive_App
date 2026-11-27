import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "@/convex/_generated/api";
import { useAction, useMutation, useQuery } from "convex/react";
import { Copy, Eye, Loader2, MessageSquare, Plug, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/**
 * Master Controls → Vecna.
 *
 * The single switch is the feature flag the specification asks for:
 *
 *   • OFF — the top-bar Vecna widget renders nothing at all, so the header is
 *     exactly as it was and no gap is left behind.
 *   • ON  — the widget appears in the header beside Settings and the project
 *     controls, on desktop and on a 360px phone.
 *
 * The card also states the guardrails and offers one real bridge test, so the
 * owner can prove the Discord channel is wired before relying on it.
 */
export function VecnaControlCard() {
  const settings = useQuery(api.vecna.getSettings);
  const setEnabled = useMutation(api.vecna.setEnabled);
  const testBridge = useAction(api.vecna.testDiscordBridge);
  const ensureBridge = useMutation(api.vecna.ensureBridge);
  const [busy, setBusy] = useState<string | null>(null);
  const [bridge, setBridge] = useState<{ token: string; endpoint: string } | null>(
    null,
  );

  const enabled = settings?.enabled ?? false;

  const toggle = async (next: boolean) => {
    if (busy) return;
    setBusy("toggle");
    try {
      await setEnabled({ enabled: next });
      toast.success(
        next
          ? "Vecna is on — the header widget is now visible to the Master Owner."
          : "Vecna is off — the header widget is hidden.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change Vecna.");
    } finally {
      setBusy(null);
    }
  };

  const openBridge = async () => {
    if (busy) return;
    setBusy("bridge");
    try {
      const info = await ensureBridge({});
      setBridge(info);
      toast.success("Bridge key ready. Paste the endpoint and key into your Discord relay.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not create the bridge key.",
      );
    } finally {
      setBusy(null);
    }
  };

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied.`);
    } catch {
      toast.error("Copy failed — select the value and copy it manually.");
    }
  };

  const test = async () => {
    if (busy) return;
    setBusy("discord");
    try {
      const result = await testBridge({});
      toast.success(result.message);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Discord bridge test failed.",
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Eye className="size-4 text-primary" />
            Vecna
            <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
              master only
            </span>
          </h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            The Master Owner&apos;s operational assistant. Turn it on and the
            <strong className="text-foreground"> T </strong>and
            <strong className="text-foreground"> microphone </strong>
            controls appear in the top header beside Settings. Vecna proposes an
            allow-listed plan, restates targets and impact, and waits for an
            explicit OK on every single step.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            {enabled ? "on" : "off"}
          </span>
          <Switch
            checked={enabled}
            disabled={busy === "toggle" || settings === undefined}
            onCheckedChange={(next) => void toggle(next)}
            aria-label="Turn On Vecna"
          />
        </div>
      </div>

      <p className="mt-2 font-mono text-[11px] font-semibold text-foreground">
        Turn On Vecna
      </p>

      <ul className="mt-2 space-y-1 font-mono text-[10px] leading-4 text-muted-foreground">
        <li>· No source-code mutation: only allow-listed operational actions.</li>
        <li>· No auto-execution: one OK per action, step by step for multi-action commands.</li>
        <li>· Every plan, result and error is mirrored to the vecna Discord channel.</li>
        <li>· Powered by the system-wide OpenRouter pool (Vecna option → System-Wide AI).</li>
      </ul>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy !== null}
          onClick={() => void test()}
          className="cursor-pointer gap-1.5 text-xs"
        >
          {busy === "discord" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <MessageSquare className="size-3.5" />
          )}
          Test Discord bridge
        </Button>
        <span className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
          <ShieldCheck className="size-3 text-emerald-400" />
          guardrails always on
        </span>
      </div>

      {/* ── Discord chat bridge ──────────────────────────────────────── */}
      <div className="mt-4 rounded-xl border border-border/70 bg-card/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Plug className="size-3.5 text-primary" />
            Discord chat bridge
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void openBridge()}
            className="h-7 cursor-pointer gap-1.5 px-2 text-[11px]"
          >
            {busy === "bridge" ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Plug className="size-3" />
            )}
            {bridge ? "Show bridge key" : "Create bridge key"}
          </Button>
        </div>
        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
          Chat with Vecna from Discord. A Discord webhook can only post, so a
          relay or bot forwards each channel message to this endpoint; Vecna
          answers through the same <code className="font-mono">vecna</code>{" "}
          webhook and both sides land in the drawer&apos;s thread. Operational
          commands are still refused here and need your OK in the app.
        </p>

        {bridge ? (
          <div className="mt-2 space-y-2">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                endpoint
              </p>
              <div className="mt-1 flex items-center gap-1.5">
                <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-background/70 px-2 py-1.5 font-mono text-[10px] text-foreground">
                  {bridge.endpoint}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0 cursor-pointer"
                  aria-label="Copy bridge endpoint"
                  onClick={() => void copy(bridge.endpoint, "Endpoint")}
                >
                  <Copy className="size-3.5" />
                </Button>
              </div>
            </div>
            <div>
              <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                bridge key (x-vecna-token)
              </p>
              <div className="mt-1 flex items-center gap-1.5">
                <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-background/70 px-2 py-1.5 font-mono text-[10px] text-foreground">
                  {bridge.token}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0 cursor-pointer"
                  aria-label="Copy bridge key"
                  onClick={() => void copy(bridge.token, "Bridge key")}
                >
                  <Copy className="size-3.5" />
                </Button>
              </div>
            </div>
            <p className="font-mono text-[9px] leading-4 text-muted-foreground">
              POST {`{ "content": "Hi" }`} with header x-vecna-token. Share it
              only with the relay — anyone holding it can talk to Vecna.
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
