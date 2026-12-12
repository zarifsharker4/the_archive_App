import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Check, Copy, KeyRound, Loader2, Lock, RefreshCw, Tag, Trash2 } from "lucide-react";
import React, { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { isOwnerTag } from "@/lib/owner";

/**
 * Tag-PIN association UI.
 *
 * Two surfaces on one contract (see `convex/tagPins.ts`):
 *
 *   - `TagPinReveal` — the secret keypad. Inside a project (for example the
 *     Nina Project opened through a Guest Account) typing a registered PIN —
 *     `1`, `2`, … or anything the owner chose — reveals the @tag bound to it.
 *     An unbound PIN simply reveals nothing and says so; nothing is locked,
 *     nothing is soft-locked, and the pad resets itself after a reveal.
 *   - `TagPinManager` — the association editor in Settings. The signed-in user
 *     binds / re-binds / removes a PIN for their own @tag; the Dungeon Master
 *     may wire any existing tag to any PIN (which is how `1` →
 *     `@Zarif_Sarker` exists in the first place).
 */

const pinOnly = (value: string) => value.replace(/\D/g, "").slice(0, 6);

/**
 * Recoverable boundary for the Tag-PIN surfaces.
 *
 * A backend that has not received the latest `convex deploy` yet answers a
 * PIN lookup with `Could not find public function for 'tagPins:...'`, and
 * `useQuery` surfaces that server error by throwing during render. Without
 * this boundary that throw escaped to the nearest huge boundary and showed
 * "The Archive hit a snag" for the whole page. Now only the PIN panel
 * degrades to a retry card — the rest of Settings (and every other surface
 * these panels live in) keeps rendering, and the same server error heals
 * itself the moment the backend deploy lands.
 */
class TagPinBoundary extends React.Component<
  { children: React.ReactNode; label: string },
  { error: Error | null; nonce: number }
> {
  state = { error: null as Error | null, nonce: 0 };
  static getDerivedStateFromError(error: Error) {
    return { error, nonce: 0 };
  }
  componentDidCatch(err: Error) {
    console.error(`[TagPinBoundary:${this.props.label}]`, err);
  }
  retry = () => this.setState((prev) => ({ error: null, nonce: prev.nonce + 1 }));
  render() {
    if (!this.state.error) {
      return <div key={this.state.nonce}>{this.props.children}</div>;
    }
    return (
      <section className="glass rounded-2xl p-4 sm:p-5" aria-label={this.props.label}>
        <div className="flex items-center gap-2">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/40 text-muted-foreground">
            <RefreshCw className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold">Tag PIN service is warming up</h2>
            <p className="text-[11px] text-muted-foreground">
              The backend is still syncing its latest functions, so this panel
              could not load just now. Try again in a moment — the rest of the
              app keeps working.
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={this.retry}
          className="mt-3 font-semibold"
        >
          <RefreshCw className="mr-1 size-3.5" /> Retry
        </Button>
      </section>
    );
  }
}

// ── Secret keypad (reveal) ───────────────────────────────────────────────────

export function TagPinReveal() {
  return (
    <TagPinBoundary label="Secret keypad">
      <TagPinRevealInner />
    </TagPinBoundary>
  );
}

function TagPinRevealInner() {
  const [pin, setPin] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // The lookup only fires for a committed PIN, so typing never leaks resting
  // results, and the answer stays fully reactive: unbinding the PIN makes the
  // reveal disappear the next time it is queried.
  const revealed = useQuery(
    api.tagPins.resolveTagByPin,
    submitted ? { pin: submitted } : "skip",
  );
  const resolved =
    submitted !== null && revealed !== undefined ? revealed : undefined;

  const reveal = () => {
    const value = pin.trim();
    if (!value) return;
    setSubmitted(value);
  };

  const reset = () => {
    setPin("");
    setSubmitted(null);
    setCopied(false);
  };

  const copyTag = (tag: string) => {
    void navigator.clipboard
      .writeText(tag)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => toast.error("Could not copy"));
  };

  return (
    <section className="glass rounded-2xl p-4 sm:p-5" aria-label="Secret keypad">
      <div className="flex items-center gap-2">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <KeyRound className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Secret keypad</h2>
          <p className="text-[11px] text-muted-foreground">
            Type a registered PIN to reveal the tag it carries — inside any
            project, any account, guests included.
          </p>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <Input
          value={pin}
          onChange={(e) => setPin(pinOnly(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              reveal();
            }
          }}
          inputMode="numeric"
          placeholder="PIN"
          aria-label="Tag PIN"
          className="w-28 text-center font-mono"
          autoComplete="off"
        />
        <Button
          type="button"
          size="sm"
          disabled={!pin.trim()}
          onClick={reveal}
          className="font-semibold"
        >
          Reveal
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={reset}>
          Clear
        </Button>
      </div>

      {submitted !== null && resolved === undefined && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-dashed border-border px-3 py-2.5 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Looking up PIN{" "}
          <span className="font-mono">{submitted}</span>…
        </div>
      )}

      {submitted !== null && resolved === null && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-dashed border-border px-3 py-2.5 text-sm text-muted-foreground">
          <Lock className="size-3.5 shrink-0" />
          No tag is registered on PIN{" "}
          <span className="font-mono">{submitted}</span>.
        </div>
      )}

      {resolved && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2.5">
          <Tag className="size-4 shrink-0 text-primary" />
          <p className="min-w-0 text-sm">
            <span className="font-mono text-xs text-muted-foreground">
              PIN {submitted} →
            </span>{" "}
            <span className="font-bold text-primary neon-cyan">{resolved.tag}</span>
            {resolved.name && (
              <span className="ml-1 text-muted-foreground">· {resolved.name}</span>
            )}
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2"
              onClick={() => copyTag(resolved.tag)}
            >
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
              Copy
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2"
              asChild
            >
              <Link
                to={`/dashboard/u/${encodeURIComponent(resolved.tag.replace(/^@+/, ""))}`}
              >
                Open
              </Link>
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

// ── Association manager (Settings) ───────────────────────────────────────────

export function TagPinManager() {
  return (
    <TagPinBoundary label="Tag PIN bindings">
      <TagPinManagerInner />
    </TagPinBoundary>
  );
}

function TagPinManagerInner() {
  const { user } = useAuth();
  const myTag = user?.tag ?? "";
  const isMaster = isOwnerTag(myTag);

  const rows = useQuery(api.tagPins.myTagPins);
  const attach = useMutation(api.tagPins.attachTagPin);
  const detach = useMutation(api.tagPins.detachTagPin);

  const [pin, setPin] = useState("");
  const [tagOverride, setTagOverride] = useState("");
  const [busy, setBusy] = useState(false);

  const targetTag = isMaster && tagOverride.trim() ? tagOverride.trim() : myTag;

  const bind = async () => {
    const cleanPin = pin.trim();
    if (!cleanPin || busy) return;
    setBusy(true);
    try {
      const row = await attach({ pin: cleanPin, tag: targetTag });
      toast.success(`PIN ${row.pin} is now bound to ${row.tag}`);
      setPin("");
      setTagOverride("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not bind that PIN.");
    } finally {
      setBusy(false);
    }
  };

  const unbind = async (cleanPin: string) => {
    setBusy(true);
    try {
      const { removed } = await detach({ pin: cleanPin });
      toast.success(removed ? `PIN ${cleanPin} unbound.` : "Nothing to remove.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass rounded-2xl p-4 sm:p-5" aria-label="Tag PIN bindings">
      <div className="flex items-center gap-2">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <KeyRound className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Tag PINs</h2>
          <p className="text-[11px] text-muted-foreground">
            Bind a numeric PIN to {isMaster ? "any @tag" : "your @tag"} — typing
            it into a project's secret keypad reveals the tag.
          </p>
        </div>
      </div>

      {myTag ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {isMaster && (
              <Input
                value={tagOverride}
                onChange={(e) => setTagOverride(e.target.value)}
                placeholder="@tag (Master override)"
                aria-label="Tag for this PIN"
                disabled={busy}
                className="w-48 font-mono text-sm"
              />
            )}
            <Input
              value={pin}
              onChange={(e) => setPin(pinOnly(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void bind();
                }
              }}
              inputMode="numeric"
              placeholder="PIN"
              aria-label="PIN to bind"
              disabled={busy || !targetTag}
              className="w-28 text-center font-mono"
            />
            <Button
              type="button"
              size="sm"
              disabled={busy || !pin.trim() || !targetTag}
              onClick={() => void bind()}
              className="font-semibold"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
              Bind PIN
            </Button>
          </div>

          {rows === undefined ? (
            <p className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> loading bindings…
            </p>
          ) : rows.length === 0 ? (
            <p className="mt-3 rounded-lg border border-dashed border-border px-3 py-3 text-center text-[11px] text-muted-foreground">
              No PIN bound yet. Type one above — “1” is a fine first binding.
            </p>
          ) : (
            <ul className="mt-3 flex flex-col gap-1.5">
              {rows.map((row) => (
                <li
                  key={row._id}
                  className="flex items-center gap-2 rounded-xl border border-border bg-card/60 px-3 py-2"
                >
                  <span className="font-mono text-xs text-primary neon-cyan">
                    {row.pin}
                  </span>
                  <span className="text-muted-foreground">→</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                    {row.tag}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-[11px] text-destructive hover:bg-destructive/10"
                    disabled={busy}
                    onClick={() => void unbind(row.pin)}
                  >
                    <Trash2 className="size-3" /> Unbind
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="mt-3 rounded-lg border border-dashed border-border px-3 py-3 text-center text-[11px] text-muted-foreground">
          Claim a permanent @tag first — guest sessions cannot hold a PIN
          binding.
        </p>
      )}
    </section>
  );
}
