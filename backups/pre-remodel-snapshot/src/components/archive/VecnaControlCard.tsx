import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api } from "@/convex/_generated/api";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Activity,
  Copy,
  Eye,
  Loader2,
  MessageSquare,
  Plug,
  Radio,
  ShieldCheck,
} from "lucide-react";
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
  const listener = useQuery(api.discordBridge.bridgeStatus);
  const saveBotToken = useMutation(api.discordBridge.setBotToken);
  const syncNow = useAction(api.discordBridge.syncNow);
  const testListener = useAction(api.discordBridge.verifyListener);
  const [busy, setBusy] = useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = useState("");
  const [bridge, setBridge] = useState<{ token: string; endpoint: string } | null>(
    null,
  );

  const enabled = settings?.enabled ?? false;

  // Heartbeat: the cron writes `lastPollAt` on every tick, so a null or stale
  // value is the difference between "armed" and "nothing is polling".
  const pollAge = listener?.lastPollAt
    ? Date.now() - listener.lastPollAt
    : null;
  const poller = !listener?.configured
    ? { label: "waiting for a bot token", tone: "text-amber-300" }
    : listener.lastError
      ? { label: listener.lastError, tone: "text-red-300" }
      : pollAge !== null && pollAge < 90_000
        ? {
            label: `running · tick ${new Date(listener.lastPollAt ?? 0).toLocaleTimeString()}`,
            tone: "text-emerald-300",
          }
        : {
            label: listener?.lastPollAt
              ? `last tick ${new Date(listener.lastPollAt).toLocaleTimeString()} — cron looks paused`
              : "cron has not run yet",
            tone: "text-amber-300",
          };

  // The optional long-running relay process. "Offline" here is not a broken
  // channel: the cron above still answers. It tells the owner whether the fast
  // socket is up or whether they are running on the fallback alone.
  const relayAge = listener?.relay?.ageMs ?? null;
  const relay = !listener?.relay?.seen
    ? { label: "not running — cron is the only listener", tone: "text-muted-foreground" }
    : listener.relay.online
      ? {
          label: `${listener.relay.transport ?? "gateway"} · heartbeat ${
            relayAge === null ? "now" : `${Math.round(relayAge / 1000)}s ago`
          }${listener.relay.restarts ? ` · ${listener.relay.restarts} restarts` : ""}`,
          tone: "text-emerald-300",
        }
      : listener.relay.running
        ? {
            label: `${listener.relay.state ?? "reconnecting"} · heartbeat ${
              relayAge === null ? "now" : `${Math.round(relayAge / 1000)}s ago`
            } — cron still answers`,
            tone: "text-amber-300",
          }
            : {
              label: `offline · last heartbeat ${
                relayAge === null ? "never" : `${Math.round(relayAge / 1000)}s ago`
              }${listener.relay.error ? ` · ${listener.relay.error}` : " — cron still answers"}`,
              tone: "text-amber-300",
            };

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

  const saveListener = async () => {
    if (busy) return;
    setBusy("token");
    try {
      const result = await saveBotToken({ botToken: tokenDraft });
      setTokenDraft("");
      toast.success(
        result.saved
          ? "Bot token saved — the listener picks it up within 10 seconds."
          : "Bot token cleared.",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not save the bot token.",
      );
    } finally {
      setBusy(null);
    }
  };

  const sync = async () => {
    if (busy) return;
    setBusy("sync");
    try {
      const result = await syncNow({});
      if (result.reason === "no-token") {
        toast.error("No bot token yet — paste it below and save.");
      } else if (result.reason === "unreachable" || result.reason === "http-error") {
        toast.error(
          listener?.lastError ?? "The poll reached Discord but was refused.",
        );
      } else if (result.reason === "primed") {
        toast.success(
          "Listener primed. Send a message in the channel and it answers within ten seconds.",
        );
      } else if (result.reason === "overlap") {
        toast.success("The poller just ran — next tick in ten seconds.");
      } else {
        toast.success(`${result.replied ?? 0} message(s) answered.`);
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "The Discord sync failed.",
      );
    } finally {
      setBusy(null);
    }
  };

  const verify = async () => {
    if (busy) return;
    setBusy("verify");
    try {
      const result = await testListener({});
      if (result.ok) {
        toast.success("message" in result ? result.message : "Listener verified.");
      } else {
        toast.error(
          "error" in result && result.error
            ? result.error
            : "The listener could not be verified.",
        );
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "The listener test failed.",
      );
    } finally {
      setBusy(null);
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

      {/* ── Live listener ────────────────────────────────────────────── */}
      <div className="mt-3 rounded-xl border border-border/70 bg-card/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Radio className="size-3.5 text-primary" />
            Live listener
          </p>
          <span className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider">
            <span
              className={`size-1.5 rounded-full ${
                listener?.configured ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            {listener?.configured ? "armed" : "needs token"}
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
          A cron reads the channel every {listener?.pollIntervalSeconds ?? 10}{" "}
          seconds, skips bots and Vecna&apos;s own webhook posts, dedupes by
          message id and answers each new message once. Replies land here in
          Cerebro at the same moment.
        </p>

        <dl className="mt-2 space-y-1 font-mono text-[9px] leading-4 text-muted-foreground">
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">inbound</dt>
            <dd className="flex min-w-0 flex-1 items-start gap-1">
              <span className="break-all text-foreground">
                {listener?.endpoint ?? "—"}
              </span>
              {listener?.endpoint ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-5 shrink-0 cursor-pointer"
                  aria-label="Copy inbound bridge URL"
                  onClick={() => void copy(listener.endpoint ?? "", "Inbound URL")}
                >
                  <Copy className="size-3" />
                </Button>
              ) : null}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">outbound</dt>
            <dd className="min-w-0 flex-1">
              vecna webhook · {listener?.outboundWebhook ?? "compiled"}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">channel</dt>
            <dd className="min-w-0 flex-1 break-all">{listener?.channelId ?? "—"}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">bot</dt>
            <dd className="min-w-0 flex-1 break-all">
              {listener?.botIdentity ??
                (listener?.configured
                  ? `token ${listener.tokenHint ?? "set"} (${listener.source})`
                  : "no bot token")}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">poller</dt>
            <dd className={`min-w-0 flex-1 ${poller.tone}`}>{poller.label}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">relay</dt>
            <dd className={`min-w-0 flex-1 break-all ${relay.tone}`}>{relay.label}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">received</dt>
            <dd className="min-w-0 flex-1 break-all">
              {listener?.lastMessageAt
                ? `${new Date(listener.lastMessageAt).toLocaleString()}${
                    listener.lastMessageText
                      ? ` · “${listener.lastMessageText.slice(0, 60)}”`
                      : ""
                  }`
                : "nothing yet"}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="w-[52px] shrink-0 uppercase tracking-wider">reply</dt>
            <dd className="min-w-0 flex-1">
              {listener?.lastReplyAt
                ? new Date(listener.lastReplyAt).toLocaleString()
                : "none yet"}
            </dd>
          </div>
        </dl>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Input
            type="password"
            autoComplete="off"
            value={tokenDraft}
            onChange={(event) => setTokenDraft(event.target.value)}
            placeholder="Paste the Discord bot token"
            aria-label="Discord bot token"
            className="h-8 min-w-0 flex-1 font-mono text-[11px]"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void saveListener()}
            className="h-8 cursor-pointer px-2 text-[11px]"
          >
            {busy === "token" ? <Loader2 className="size-3 animate-spin" /> : null}
            Save
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void sync()}
            className="h-8 cursor-pointer gap-1.5 px-2 text-[11px]"
          >
            {busy === "sync" ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Radio className="size-3" />
            )}
            Sync now
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void verify()}
            className="h-8 cursor-pointer gap-1.5 px-2 text-[11px]"
          >
            {busy === "verify" ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Activity className="size-3" />
            )}
            Test listener
          </Button>
        </div>
        <p className="mt-1 font-mono text-[9px] leading-4 text-muted-foreground">
          The token is stored server-side and never shown again. It can also be
          set as DISCORD_BOT_TOKEN on the Convex deployment. Reading a channel
          needs a bot token — a webhook can only post — so without one the cron
          reports “waiting for a bot token” and nothing can be picked up.
        </p>
      </div>
    </section>
  );
}
