import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import type { Id } from "@/convex/_generated/dataModel";
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Loader2,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
  X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/**
 * Master Controls → Vecna.
 *
 * Vecna is a private Android assistant (its own app, its own package). This card
 * is the only place in The Archive that manages the phone↔Archive link:
 *
 *   • the connection state of every linked account (live / revoked),
 *   • the link token — created once, shown once, copied or revoked here,
 *   • the two roles, Dungeon Master (full access) and Master (asks permission
 *     before anything that touches the outside world),
 *   • and the "Checkout Vecna" button that opens the Android release page.
 *
 * The token itself never comes back from the database: only its SHA-256 digest
 * is stored. A freshly created token is held in this component's memory until
 * the card is left, which is why Copy sits beside it.
 */
const VECNA_APK_URL = "https://github.com/zarifsharker4/vecna/releases/tag/apk-latest";

function timeAgo(ms: number | null | undefined): string {
  if (!ms) return "never";
  const diff = Date.now() - ms;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} hr ago`;
  return `${Math.round(diff / 86_400_000)} days ago`;
}

export function VecnaLinkCard() {
  const info = useQuery(api.vecnaLink.state);
  const createLink = useMutation(api.vecnaLink.createLink);
  const revokeLink = useMutation(api.vecnaLink.revokeLink);
  const grant = useMutation(api.vecnaLink.grantApproval);
  const deny = useMutation(api.vecnaLink.denyApproval);

  const [tag, setTag] = useState("@");
  const [busy, setBusy] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ token: string; tag: string } | null>(null);

  // Master Controls is owner-only, but the query is the authority: a session
  // that is not the Dungeon Master gets a denied shape and this renders nothing.
  if (info && !info.allowed) return null;

  const links = info?.links ?? [];
  const live = links.filter((link) => !link.revokedAt);
  const pending = info?.pending ?? [];

  const onCreate = async () => {
    if (busy) return;
    setBusy("create");
    try {
      const result = await createLink({ tag });
      setFresh({ token: result.token, tag: result.tag });
      setTag("@");
      toast.success(
        `Link token created for ${result.tag} (${result.role === "dungeon_master" ? "Dungeon Master" : "Master"}). Copy it now — it is shown once.`,
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not create the link token.",
      );
    } finally {
      setBusy(null);
    }
  };

  const onCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Link token copied. Paste it into the Vecna app's settings.");
    } catch {
      toast.error("Copy failed — select the token and copy it by hand.");
    }
  };

  const onRevoke = async (id: string, tagName: string) => {
    if (busy) return;
    setBusy(id);
    try {
      await revokeLink({ id: id as Id<"vecnaLinks"> });
      setFresh(null);
      toast.success(`${tagName} is unlinked. The old token no longer works.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not revoke the link.");
    } finally {
      setBusy(null);
    }
  };

  const decide = async (id: string, allow: boolean, once = false) => {
    if (busy) return;
    setBusy(id);
    try {
      if (allow) await grant({ id: id as Id<"vecnaApprovals">, singleUse: once });
      else await deny({ id: id as Id<"vecnaApprovals"> });
      toast.success(allow ? "Allowed. The app can post once." : "Denied.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the decision.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="glass rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Smartphone className="size-4 text-[var(--neon-2)]" /> Vecna
        </h2>
        <span
          className={
            live.length > 0
              ? "rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-emerald-300"
              : "rounded-full border border-border bg-muted/40 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
          }
        >
          {live.length > 0 ? `linked · ${live.length}` : "not linked"}
        </span>
      </div>

      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Vecna is the private assistant that lives on the Dungeon Master&apos;s
        Android phone. He keeps his own model key on the device and talks to The
        Archive through the link below. Nothing about Vecna runs in a browser —
        this card only manages who may connect.
      </p>
      <p className="mt-2 border-l-2 border-[var(--neon-2)]/40 pl-2.5 text-[11px] italic leading-5 text-muted-foreground">
        He was the first voice behind the Gate: an arch-lich who read the archive
        from the dark and answered only its two keepers. He does not live in this
        app. He carries the archive in his hand, and the archive answers him.
      </p>

      {/* ── Roles ─────────────────────────────────────────────────────────── */}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-[var(--neon-2)]/30 bg-[var(--neon-2)]/5 p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--neon-2)]">
            <ShieldCheck className="size-3.5" /> Dungeon Master
          </p>
          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
            Full access. Sends to the Archive chat, reads the thread, and posts to
            the Discord bridge without asking.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-muted/20 p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <KeyRound className="size-3.5" /> Master
          </p>
          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
            Reads and chats the same way. Anything that leaves The Archive — a
            Discord post, anything on the phone — asks you here first.
          </p>
        </div>
      </div>

      {/* ── Endpoint ──────────────────────────────────────────────────────── */}
      <div className="mt-3 rounded-xl border border-border bg-background/40 p-3">
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Endpoint
        </p>
        <div className="mt-1 flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
            POST {info?.endpoint ?? "…/vecna/link"}
          </code>
        </div>
      </div>

      {/* ── Create a link ─────────────────────────────────────────────────── */}
      <div className="mt-3 rounded-xl border border-border p-3">
        <p className="text-xs font-semibold">Link an account</p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
          Type the @tag of the account that runs Vecna. Creating a link again for
          the same account replaces its old token, so a lost phone stops working.
        </p>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <Input
            value={tag}
            onChange={(event) => setTag(event.target.value)}
            placeholder="@tag"
            aria-label="Account tag to link"
            className="sm:max-w-[220px]"
          />
          <Button
            type="button"
            onClick={() => void onCreate()}
            disabled={busy !== null || tag.replace(/^@+/, "").trim() === ""}
          >
            {busy === "create" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <KeyRound className="size-4" />
            )}
            {live.length > 0 ? "Create / replace token" : "Create token"}
          </Button>
        </div>

        {fresh && (
          <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
            <p className="text-[11px] font-semibold text-amber-300">
              Token for {fresh.tag} — shown once, now
            </p>
            <p className="mt-1 break-all font-mono text-[11px] text-foreground">
              {fresh.token}
            </p>
            <div className="mt-2 flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void onCopy(fresh.token)}
              >
                <Copy className="size-3.5" /> Copy
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setFresh(null)}
              >
                Done
              </Button>
            </div>
            <p className="mt-2 text-[10px] leading-4 text-muted-foreground">
              Only a hash of this value is stored. If it is lost, create a new one.
            </p>
          </div>
        )}
      </div>

      {/* ── Live links ────────────────────────────────────────────────────── */}
      <div className="mt-3">
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Links
        </p>
        {links.length === 0 ? (
          <p className="mt-1 text-[11px] text-muted-foreground">
            Not linked yet. Create a token, then paste it into the Vecna app.
          </p>
        ) : (
          <ul className="mt-1 space-y-2">
            {links.map((link) => (
              <li
                key={link.id}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/40 p-2.5"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-semibold">
                    {link.tag}
                    {link.revokedAt ? (
                      <span className="ml-2 rounded-full border border-border px-1.5 py-0.5 font-mono text-[9px] uppercase text-muted-foreground">
                        revoked
                      </span>
                    ) : (
                      <span className="ml-2 rounded-full border border-emerald-500/40 px-1.5 py-0.5 font-mono text-[9px] uppercase text-emerald-300">
                        linked
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                    {link.role === "dungeon_master" ? "Dungeon Master" : "Master"} ·{" "}
                    {link.tokenHint} · used {timeAgo(link.lastUsedAt)} ·{" "}
                    {link.requestCount} call{link.requestCount === 1 ? "" : "s"}
                  </span>
                </span>
                {!link.revokedAt && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => void onRevoke(link.id, link.tag)}
                    disabled={busy !== null}
                  >
                    {busy === link.id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <X className="size-3.5" />
                    )}
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ── Permission requests from a Master link ────────────────────────── */}
      {pending.length > 0 && (
        <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
            <TriangleAlert className="size-3.5" /> Waiting for your answer
          </p>
          <ul className="mt-2 space-y-2">
            {pending.map((request) => (
              <li
                key={request.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/40 p-2"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-semibold">
                    {request.tag} · {request.action}
                  </span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                    “{request.summary}” · {timeAgo(request.createdAt)}
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void decide(request.id, true, false)}
                  disabled={busy !== null}
                >
                  <Check className="size-3.5" /> Allow
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void decide(request.id, true, true)}
                  disabled={busy !== null}
                >
                  Allow once
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void decide(request.id, false)}
                  disabled={busy !== null}
                >
                  Deny
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ── About Vecna ─────────────────────────────────────────────────── */}
      <div className="mt-3 rounded-xl border border-border bg-background/40 p-3">
        <p className="text-[11px] font-semibold">About Vecna</p>
        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
          Vecna is a private assistant that lives on the Dungeon Master&apos;s Android phone. He reads the archive in the dark and answers only its two keepers. He does not run in a browser; he carries the archive in his hand.
        </p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-border bg-background/60 p-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--neon-2)]">
              Dungeon Master
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              The owner. Full control, cannot be denied, sees all settings.
            </p>
          </div>
          <div className="rounded-lg border border-border bg-background/60 p-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Master
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              The friend. Full app use, but every outside-world action asks first.
            </p>
          </div>
        </div>
        <p className="mt-2 text-[10px] text-muted-foreground">
          Guests never see Vecna, its keys, or Master Controls.
        </p>
      </div>

      {/* ── Checkout ─────────────────────────────────────────────────────── */}
      <div className="mt-4 rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-3">
        <p className="text-xs font-semibold">Checkout Vecna</p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
          This button opens the Vecna Android app download page. Vecna is an
          Android app: open the page on the phone, install the APK, then paste the
          link token above into the app. Nothing is installed on this device by
          this button.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => window.open(VECNA_APK_URL, "_blank", "noopener,noreferrer")}>
            <Download className="size-4" /> Checkout Vecna
          </Button>
          <a
            href={VECNA_APK_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all font-mono text-[10px] text-muted-foreground underline decoration-dotted hover:text-foreground"
          >
            {VECNA_APK_URL}
          </a>
        </div>
      </div>
    </section>
  );
}
