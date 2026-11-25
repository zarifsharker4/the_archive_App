import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  AlertTriangle,
  BadgeCheck,
  Check,
  Copy,
  FileText,
  KeyRound,
  Link2,
  Loader2,
  Megaphone,
  Music4,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  UserMinus,
  Users2,
} from "lucide-react";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  DEFAULT_GATE_MANIFESTO,
  GATE_MANIFESTO_LIMITS,
  type GateManifestoConfig,
} from "@/lib/gate-manifesto";
import { MasterApiHandler } from "./MasterApiHandler";

/**
 * Master Controls internals — the restricted, Dungeon Master-only toolbelt,
 * deliberately separate from /dashboard/settings.
 *
 * Housed here (and nowhere else):
 *   - the single-use Pro PIN generator and the one-on-one Pro referral link;
 *   - system-wide + Harrington AI key management;
 *   - Tag-PIN association management;
 *   - the one command that toggles or removes the splash-screen fourth author
 *     credit.
 *
 * Every query and mutation re-checks the owner tag server-side; a non-owner
 * account can never see contents (empty results) even if the page mounted.
 */

/**
 * Pro PIN — the clean, original workflow.
 *
 * One four-digit PIN, one defined validity window (1 day by default), one
 * person. The moment it is redeemed that account gets Premium instantly and
 * the PIN dies. There is deliberately no batch counter, no per-user code list
 * and no mass-issuance form here: that system was removed.
 */
export function ProAccessPinCard() {
  const generate = useMutation(api.referrals.generateProPin);
  const recent = useQuery(api.referrals.listProPins);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ pin: string; expiresAt: number } | null>(
    null,
  );

  const mint = async () => {
    setBusy(true);
    try {
      // The PIN stays live for 24 hours so it can be shared ahead of time.
      // Redemption always grants only the remainder of that recipient's UTC day.
      const res = await generate({ validHours: 24 });
      setFresh({ pin: res.pin, expiresAt: res.expiresAt });
      try {
        await navigator.clipboard.writeText(res.pin);
        toast.success(`Pro PIN ${res.pin} created and copied`);
      } catch {
        toast.success(`Pro PIN ${res.pin} created`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create a PIN");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <KeyRound className="size-4 text-primary" />
        One-Time / Daily PIN
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          today only
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        The <strong className="text-foreground">day-scoped</strong> workflow —
        not the permanent One-Time Link below. Mint one four-digit PIN for a
        single person or a whole group; the PIN stays redeemable for 24 hours
        and every redemption grants Pro only until the end of that
        recipient&apos;s UTC day.
      </p>
      <ul className="mt-2 space-y-1 font-mono text-[10px] leading-4 text-muted-foreground">
        <li>· Works on guest sessions and full accounts.</li>
        <li>· One redemption per account, then the account returns to Standard at midnight UTC.</li>
        <li>· No monthly quota — mint as many PINs as the day needs.</li>
      </ul>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void mint()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
        >
          <Plus className="size-3.5" />
          {busy ? "Generating…" : "Generate PIN"}
        </button>
      </div>

      {fresh && (
        <div className="mt-3 rounded-xl border border-primary/40 bg-primary/5 p-3">
          <div className="flex items-center gap-3">
            <code className="font-mono text-3xl font-bold tracking-[0.35em] text-primary">
              {fresh.pin}
            </code>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(fresh.pin);
                toast.success("PIN copied");
              }}
              aria-label="Copy PIN"
              className="ml-auto cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-primary"
            >
              <Copy className="size-3.5" />
            </button>
          </div>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
            PIN redeemable until {new Date(fresh.expiresAt).toLocaleString()} ·
            access ends at midnight UTC on the redemption day
          </p>
        </div>
      )}

      {recent && recent.length > 0 && (
        <div className="mt-4">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            recent PINs
          </p>
          <ul className="mt-1.5 space-y-1">
            {recent.slice(0, 5).map((row) => (
              <li
                key={row._id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-1.5 font-mono text-[11px]"
              >
                <span className="text-foreground">{row.pin ?? "····"}</span>
                <span
                  className={cn(
                    row.used
                      ? "text-muted-foreground"
                      : row.expired
                        ? "text-destructive"
                        : "text-emerald-400",
                  )}
                >
                  {row.used ? "used" : row.expired ? "expired" : "live"}
                </span>
                {row.usedBy && (
                  <span className="truncate text-muted-foreground">
                    · {row.usedBy}
                  </span>
                )}
                <span className="ml-auto text-muted-foreground">
                  {row.expiresAt
                    ? new Date(row.expiresAt).toLocaleDateString()
                    : "no expiry"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * Pro referral links — one-on-one single-use tokens.
 *
 * One private link per invite: it grants Premium the instant it is opened and
 * dies immediately after. The mutation hashes the token server-side and hands
 * back the plaintext exactly once, at mint time, so the link never has to be
 * read back from the database.
 */
export function ProReferralLinkCard() {
  const generate = useMutation(api.referrals.generateReferral);
  const history = useQuery(api.referrals.listReferrals);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const mint = async () => {
    setBusy(true);
    try {
      const result = await generate({});
      const url = `${window.location.origin}${result.url}`;
      setLink(url);
      try {
        await navigator.clipboard.writeText(url);
        toast.success("Single-use Pro link created and copied");
      } catch {
        toast.success("Single-use Pro link created");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not mint a link");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Link2 className="size-4 text-primary" />
        One-Time Link · Lifetime Pro
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          single use
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        The <strong className="text-foreground">permanent</strong> workflow —
        not the day-scoped PIN above. Mint one private link per invite;
        redeeming it grants lifetime Pro to that account and consumes the link
        immediately, so it can never be reused across arbitrary accounts. Guest
        sessions cannot claim a lifetime link.
      </p>
      <ul className="mt-2 space-y-1 font-mono text-[10px] leading-4 text-muted-foreground">
        <li>· 48-character single-use token; it dies on first redemption.</li>
        <li>· Full accounts only — never grants access to a guest session.</li>
        <li>· No monthly quota — create one link per person, whenever needed.</li>
      </ul>

      <button
        type="button"
        disabled={busy}
        onClick={() => void mint()}
        className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
      >
        <Link2 className="size-3.5" />
        {busy ? "Minting…" : "Create One-Time Link"}
      </button>

      {link && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-border bg-background p-2">
          <input
            readOnly
            value={link}
            aria-label="Fresh referral link"
            onFocus={(event) => event.currentTarget.select()}
            className="min-w-0 flex-1 bg-transparent px-1 font-mono text-[11px] outline-none"
          />
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(link);
              toast.success("Copied");
            }}
            aria-label="Copy referral link"
            className="cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-primary"
          >
            <Copy className="size-3" />
          </button>
        </div>
      )}

      {history && history.length > 0 && (
        <div className="mt-4">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            recent links
          </p>
          <ul className="mt-1.5 space-y-1">
            {history.slice(0, 5).map((row) => (
              <li
                key={row._id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-1.5 font-mono text-[11px]"
              >
                <span
                  className={
                    row.redeemed ? "text-muted-foreground" : "text-emerald-400"
                  }
                >
                  {row.redeemed ? "consumed" : "unused"}
                </span>
                {row.redeemedTag && (
                  <span className="truncate text-muted-foreground">
                    · {row.redeemedTag}
                  </span>
                )}
                <span className="ml-auto text-muted-foreground">
                  {new Date(row.createdAt).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * The two Pro issuance workflows, spelled out side by side.
 *
 * Master Controls renders this once above the two generators so the Dungeon
 * Master never has to remember which card does what: a permanent link is
 * lifetime and single-use, a PIN is day-scoped and may be shared with a group.
 * Neither workflow has a monthly quota — only the rules listed here apply.
 */
export function ProIssuanceGuide() {
  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Sparkles className="size-4 text-primary" />
        Pro issuance · two separate workflows
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Both grants unlock the same Pro toolset, but they are issued, tracked
        and expired differently. There is no monthly limit on either — mint as
        many as you need.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-card/40 p-3">
          <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-primary">
            <Link2 className="size-3.5" /> PERMANENT ONE-TIME LINK
          </p>
          <ul className="mt-1.5 space-y-1 text-[11px] leading-4 text-muted-foreground">
            <li>· 48-character single-use token, minted per invite.</li>
            <li>· Grants lifetime Pro; Standard mode only parks the toolset.</li>
            <li>· Consumed on first redemption — never reusable across accounts.</li>
            <li>· Full accounts only; guest sessions are refused.</li>
          </ul>
        </div>
        <div className="rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-3">
          <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--neon-2)]">
            <KeyRound className="size-3.5" /> DAY-SCOPED ONE-TIME / DAILY PIN
          </p>
          <ul className="mt-1.5 space-y-1 text-[11px] leading-4 text-muted-foreground">
            <li>· Four digits, redeemable inside a 24-hour window.</li>
            <li>· Grants Pro only until the end of the redeemer&apos;s UTC day.</li>
            <li>· Works on guest sessions and full accounts.</li>
            <li>· Reverts to Standard automatically — nothing to revoke.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

/**
 * Splash-screen fourth author credit — the single command surface from
 * Master Controls: switch visibility, rename, done.
 */
export function SplashCreditCommandCard() {
  const credits = useQuery(api.appSettings.getSplashCredits);
  const setCredits = useMutation(api.appSettings.setSplashCredits);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const update = async (showFourthAuthor: boolean) => {
    setBusy(true);
    try {
      await setCredits({
        showFourthAuthor,
        fourthAuthor: name.trim() || undefined,
      });
      toast.success(showFourthAuthor ? "Fourth author credit shown on the splash screen" : "Fourth author credit removed from the splash screen");
      setName("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Sparkles className="size-4 text-amber-400" />
        Splash Screen Credits
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        One command controls the fourth author credit under "All Rights
        Reserved" on the guest/login splash. It renders for every visitor until
        you remove it here.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value.trimStart().slice(0, 80))}
          placeholder={credits?.fourthAuthor || "Fourth contributor name"}
          aria-label="Fourth author display name"
          className="min-w-[12rem] flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
        />
        {credits?.showFourthAuthor ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void update(false)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-40"
          >
            {busy ? "…" : <><UserMinus className="size-3.5" /> Remove credit</>}
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void update(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-400/60 bg-emerald-400/10 px-3 py-2 font-mono text-xs text-emerald-300 transition-colors hover:bg-emerald-400/20 disabled:opacity-40"
          >
            {busy ? "…" : <><Check className="size-3.5" /> Add credit</>}
          </button>
        )}
      </div>

      <p className="mt-2 font-mono text-[10px] text-muted-foreground">
        current: {credits?.showFourthAuthor ? "visible" : "hidden"} · name tweak on {credits?.fourthAuthor}
      </p>
    </section>
  );
}

/**
 * Footer credits — the four author names at the bottom of the landing page.
 *
 * Dungeon Master only (enforced again server-side). One save writes all four
 * names, so the footer can be corrected from the UI without touching source.
 */
const FOOTER_FIELDS = [
  { key: "masterAuthor", label: "Master author", hint: "Main owner and creator" },
  { key: "coAuthor1", label: "Co-author 1", hint: "First co-author" },
  { key: "coAuthor2", label: "Co-author 2", hint: "Second co-author" },
  { key: "coAuthor3", label: "Co-author 3", hint: "Third co-author" },
] as const;

type FooterFieldKey = (typeof FOOTER_FIELDS)[number]["key"];

export function FooterCreditsCard() {
  const credits = useQuery(api.appSettings.getFooterCredits);
  const save = useMutation(api.appSettings.setFooterCredits);
  const [draft, setDraft] = useState<Partial<Record<FooterFieldKey, string>>>(
    {},
  );
  const [busy, setBusy] = useState(false);

  const valueFor = (key: FooterFieldKey) =>
    draft[key] ?? credits?.[key] ?? "";

  const submit = async () => {
    if (busy || !credits) return;
    setBusy(true);
    try {
      await save({
        masterAuthor: valueFor("masterAuthor"),
        coAuthor1: valueFor("coAuthor1"),
        coAuthor2: valueFor("coAuthor2"),
        coAuthor3: valueFor("coAuthor3"),
      });
      toast.success("Footer credits updated");
      setDraft({});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save credits");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Users2 className="size-4 text-primary" />
        Footer Credits
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Edit all four author names printed under &ldquo;All Rights Reserved&rdquo; at the
        bottom of the landing page. Changes are stored in the backend and apply
        immediately for every visitor — no source edit required.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {FOOTER_FIELDS.map((field) => (
          <label key={field.key} className="block">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {field.label}
            </span>
            <input
              value={valueFor(field.key)}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  [field.key]: event.target.value.slice(0, 80),
                }))
              }
              placeholder={credits ? field.hint : "loading…"}
              aria-label={`${field.label} display name`}
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </label>
        ))}
      </div>

      <button
        type="button"
        disabled={busy || !credits}
        onClick={() => void submit()}
        className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
      >
        <Check className="size-3.5" />
        {busy ? "Saving…" : "Save credits"}
      </button>
    </section>
  );
}

/**
 * Absolute deployment reset — master only.
 *
 * This is the one control that destroys accounts. It preserves the Master
 * Owner and their records, removes every other profile, credential, session,
 * verification code and owned artifact, then leaves the deployment clean for
 * fresh registrations. The server requires the exact phrase as well as the
 * live master session, so the button cannot be triggered by accident or by a
 * member who somehow reaches the route.
 */
const RESET_PHRASE = "PURGE ALL EXCEPT MASTER";

interface DeploymentResetReport {
  ok: true;
  usersDeleted: number;
  rowsDeleted: number;
  relationRowsDeleted: number;
  authRowsDeleted: number;
  masterTag: string | null;
  remainingUsers: number;
}

export function DeploymentResetCard() {
  const preview = useQuery(api.masterPurge.purgePreview);
  const purge = useAction(api.masterPurge.purgeAllExceptMaster);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<DeploymentResetReport | null>(null);

  const run = async () => {
    if (busy || phrase.trim() !== RESET_PHRASE) return;
    setBusy(true);
    try {
      const result = await purge({ confirmation: phrase.trim() });
      setReport(result as DeploymentResetReport);
      setPhrase("");
      toast.success(`Reset complete — ${result.usersDeleted} account(s) removed`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not complete the reset",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-rose-900/50 bg-rose-950/20 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-rose-200">
        <AlertTriangle className="size-4 text-rose-400" />
        Deployment Reset
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Permanently delete every account except the Dungeon Master, including all
        profiles, sessions, verification codes and owned drops, messages and
        notes. Global settings, music and the master account are kept. This
        cannot be undone.
      </p>

      <div className="mt-3 rounded-lg border border-rose-900/40 bg-black/20 p-3 font-mono text-[11px] text-rose-200">
        <p>
          master: {preview?.masterTag ?? "@Zarif_Sarker"} ·{" "}
          {preview?.masterEmail ?? "loading…"}
        </p>
        <p className="mt-1">
          accounts to remove:{" "}
          {preview ? preview.removableUsers : "loading…"} of{" "}
          {preview ? preview.totalUsers : "…"}
        </p>
      </div>

      <label className="mt-3 block">
        <span className="font-mono text-[10px] uppercase tracking-widest text-rose-300">
          Type {RESET_PHRASE} to confirm
        </span>
        <input
          value={phrase}
          onChange={(event) => setPhrase(event.target.value)}
          placeholder={RESET_PHRASE}
          aria-label="Reset confirmation phrase"
          className="mt-1 w-full rounded-lg border border-rose-900/50 bg-background px-3 py-2 font-mono text-sm text-rose-100 outline-none focus:border-rose-500"
        />
      </label>

      <button
        type="button"
        disabled={
          busy ||
          phrase.trim() !== RESET_PHRASE ||
          !preview ||
          preview.removableUsers === 0
        }
        onClick={() => void run()}
        className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/60 bg-rose-500/10 px-3 py-2 font-mono text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Trash2 className="size-3.5" />
        {busy ? "Purging…" : "Purge all except master"}
      </button>

      {report ? (
        <div className="mt-3 rounded-lg border border-emerald-900/40 bg-emerald-950/20 p-3 text-xs text-emerald-200">
          <p className="font-semibold">Reset complete</p>
          <p className="mt-1 font-mono">
            accounts removed: {report.usersDeleted} · rows removed:{" "}
            {report.rowsDeleted} · users remaining: {report.remainingUsers}
          </p>
          <p className="mt-1 font-mono">
            master preserved: {report.masterTag ?? "@Zarif_Sarker"}
          </p>
        </div>
      ) : null}
    </section>
  );
}

/**
 * The consolidated API Handler.
 *
 * This used to be a stack of separate key panels (system-wide OpenRouter,
 * grammar fixer, Harrington master). They are now one unified surface with five
 * options — Henderson AI, Harrington AI, Archive AI, 404 Game and System-Wide AI
 * — and the old components were removed so there is exactly one place to manage
 * every AI credential.
 */
export function MasterKeySection() {
  return <MasterApiHandler />;
}

/**
 * The explicit "standard user mode" switch: one click lands the Master in
 * Settings, which by construction renders identically to every normal
 * account's settings — zero administrative tiles.
 */
export function StandardUserModeSwitch() {
  const navigate = useNavigate();
  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Users2 className="size-4 text-emerald-400" />
        Role Switching
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Master privileges attach to this panel only. Toggle back to standard
        user mode and Settings re-renders exactly like any regular account —
        all administrative clutter vanishes until you return here.
      </p>
      <button
        type="button"
        onClick={() => navigate("/dashboard/settings")}
        className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-400/60 bg-emerald-400/10 px-3 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-400/20"
      >
        <BadgeCheck className="size-3.5" />
        Switch to standard user mode
      </button>
    </section>
  );
}

/**
 * "Beyond The Gate Music File" — the manifesto's audio master.
 *
 * One audio file, uploaded here and stored in Convex Storage, so
 * `/beyond-the-gate` plays it on every device without a rebuild. Supports
 * select → upload (with progress), replace, and remove. When nothing is
 * uploaded the manifesto falls back to the packaged
 * `public/audio/golden-brown.mp3` (if present).
 */
export function BeyondGateMusicCard() {
  const current = useQuery(api.gateMusic.get);
  const generateUploadUrl = useMutation(api.gateMusic.uploadUrl);
  const attach = useMutation(api.gateMusic.attach);
  const remove = useMutation(api.gateMusic.remove);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const uploadFile = async (file: File) => {
    if (busy) return;
    if (!/^audio\//i.test(file.type) && !/\.(mp3|ogg|wav|m4a|aac|flac)$/i.test(file.name)) {
      setError("Pick an audio file: MP3, OGG, WAV, M4A or AAC.");
      return;
    }
    setBusy(true);
    setError(null);
    setPercent(0);
    try {
      const postUrl = await generateUploadUrl({});
      const storageId = await new Promise<string>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", postUrl, true);
        xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            setPercent(Math.round((event.loaded / event.total) * 100));
          }
        };
        xhr.onload = () => {
          if (xhr.status < 200 || xhr.status >= 300) {
            reject(new Error(`Upload failed (HTTP ${xhr.status}).`));
            return;
          }
          try {
            const json = JSON.parse(xhr.responseText) as { storageId?: string };
            if (json.storageId) resolve(json.storageId);
            else reject(new Error("The upload did not return a storage id."));
          } catch {
            reject(new Error("The upload response was not valid JSON."));
          }
        };
        xhr.onerror = () => reject(new Error("Upload failed — check your connection."));
        xhr.ontimeout = () => reject(new Error("Upload timed out."));
        xhr.send(file);
      });
      setPercent(100);
      const saved = await attach({
        storageId: storageId as Id<"_storage">,
        fileName: file.name,
      });
      toast.success(`${saved.fileName} is now the Beyond The Gate track`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload that file.");
    } finally {
      setBusy(false);
      setPercent(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const removeFile = async () => {
    if (removing || busy) return;
    setRemoving(true);
    setError(null);
    try {
      const result = await remove({});
      toast.success(result.removed ? "Beyond The Gate track removed" : "Nothing was uploaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove that file.");
    } finally {
      setRemoving(false);
    }
  };

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Music4 className="size-4 text-primary" />
        Beyond The Gate Music File
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          manifesto audio
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Upload the ambient track that plays behind the BEYOND THE GATE
        manifesto. Any supported audio file works (MP3, OGG, WAV, M4A, AAC) and
        is stored in Convex Storage, so every device streams the same master.
        With nothing uploaded, the page falls back to the packaged
        <span className="font-mono"> /audio/golden-brown.mp3</span>.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background/60 p-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-primary/40 bg-primary/10 text-primary">
          <Music4 className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[11px] text-foreground">
            {current === undefined
              ? "checking the current master…"
              : current
                ? current.fileName
                : "no file uploaded — packaged fallback in use"}
          </p>
          <p className="font-mono text-[10px] text-muted-foreground">
            {current
              ? `${(current.bytes / (1024 * 1024)).toFixed(2)} MB · ${current.mime} · uploaded ${new Date(current.uploadedAt).toLocaleString()}`
              : "select an audio file below to set the track"}
          </p>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="audio/*,.mp3,.ogg,.wav,.m4a,.aac,.flac"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void uploadFile(file);
        }}
      />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || removing}
          onClick={() => inputRef.current?.click()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
          {busy ? "Uploading…" : current ? "Replace audio file" : "Select audio file"}
        </button>
        {current && (
          <button
            type="button"
            disabled={busy || removing}
            onClick={() => void removeFile()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-40"
          >
            {removing ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
            {removing ? "Removing…" : "Remove file"}
          </button>
        )}
      </div>

      {percent !== null && (
        <div className="mt-3">
          <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground">
            <span>uploading…</span>
            <span>{percent}%</span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <p className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-mono text-[11px] text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * BEYOND THE GATE — editable manifesto copy and bottom slot.
 *
 * One save publishes every field: the page copy (eyebrow, title, subtitle,
 * body paragraphs, closing lines), the slim manifesto button and the optional
 * Featured Ad that can replace that button on The Grid. Clearing a copy field
 * restores its shipped default server-side, and "Reset to default" deletes the
 * saved row entirely.
 */
export function BeyondGateManifestoCard() {
  const saved = useQuery(api.gateManifesto.get);
  const save = useMutation(api.gateManifesto.set);
  const reset = useMutation(api.gateManifesto.reset);
  // Only edited fields live in the draft; everything else is derived from the
  // saved row (or the shipped defaults). No effect is needed to hydrate the
  // editor, so loading the row can never trigger a cascading render.
  const [draft, setDraft] = useState<Partial<GateManifestoConfig> | null>(null);
  const [busy, setBusy] = useState<"save" | "reset" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const base: GateManifestoConfig = saved
    ? {
        eyebrow: saved.eyebrow,
        title: saved.title,
        subtitle: saved.subtitle,
        body: saved.body,
        closingLabel: saved.closingLabel,
        signature: saved.signature,
        buttonEnabled: saved.buttonEnabled,
        buttonLabel: saved.buttonLabel,
        buttonHref: saved.buttonHref,
        featuredAdEnabled: saved.featuredAdEnabled,
        adBadge: saved.adBadge,
        adTitle: saved.adTitle,
        adCopy: saved.adCopy,
        adHref: saved.adHref,
        adCtaLabel: saved.adCtaLabel,
      }
    : DEFAULT_GATE_MANIFESTO;
  const value: GateManifestoConfig = { ...base, ...(draft ?? {}) };

  const setField = <K extends keyof GateManifestoConfig>(
    key: K,
    next: GateManifestoConfig[K],
  ) => {
    setDraft((prev) => ({ ...(prev ?? {}), [key]: next }));
  };

  const submit = async () => {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      await save(value);
      setDraft(null);
      toast.success("Brand manifesto published — live visitors see it immediately");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the manifesto");
    } finally {
      setBusy(null);
    }
  };

  const restoreDefaults = async () => {
    if (busy) return;
    setBusy("reset");
    setError(null);
    try {
      await reset({});
      setDraft(null);
      toast.success("Manifesto reset to the shipped default copy");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset the manifesto");
    } finally {
      setBusy(null);
    }
  };

  const inputClass =
    "mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";
  const monoLabel =
    "font-mono text-[10px] uppercase tracking-widest text-muted-foreground";

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <FileText className="size-4 text-primary" />
        Beyond The Gate · Manifesto
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          live copy
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Edit the BEYOND THE GATE page copy and the bottom slot on The Grid.
        Saving writes the backend row every visitor reads; clearing a field
        restores its shipped default. Paragraphs in the body are separated by a
        blank line.
      </p>
      <p className="mt-2 font-mono text-[10px] text-muted-foreground">
        status:{" "}
        {saved === undefined
          ? "loading…"
          : saved.isCustom
            ? `custom · saved ${saved.updatedAt ? new Date(saved.updatedAt).toLocaleString() : "just now"}`
            : "shipped default copy"}
      </p>

      <div className="mt-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={monoLabel}>Eyebrow</span>
            <input
              value={value.eyebrow}
              maxLength={GATE_MANIFESTO_LIMITS.eyebrow}
              onChange={(e) => setField("eyebrow", e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className={monoLabel}>Title</span>
            <input
              value={value.title}
              maxLength={GATE_MANIFESTO_LIMITS.title}
              onChange={(e) => setField("title", e.target.value)}
              className={inputClass}
            />
          </label>
        </div>

        <label className="block">
          <span className={monoLabel}>Subtitle</span>
          <input
            value={value.subtitle}
            maxLength={GATE_MANIFESTO_LIMITS.subtitle}
            onChange={(e) => setField("subtitle", e.target.value)}
            className={inputClass}
          />
        </label>

        <label className="block">
          <span className={monoLabel}>Body copy (blank line = new paragraph)</span>
          <textarea
            value={value.body}
            maxLength={GATE_MANIFESTO_LIMITS.body}
            onChange={(e) => setField("body", e.target.value)}
            rows={12}
            className={cn(inputClass, "font-sans leading-6")}
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={monoLabel}>Closing line</span>
            <input
              value={value.closingLabel}
              maxLength={GATE_MANIFESTO_LIMITS.closingLabel}
              onChange={(e) => setField("closingLabel", e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className={monoLabel}>Signature</span>
            <input
              value={value.signature}
              maxLength={GATE_MANIFESTO_LIMITS.signature}
              onChange={(e) => setField("signature", e.target.value)}
              className={inputClass}
            />
          </label>
        </div>
      </div>

      {/* Bottom slot — slim manifesto button */}
      <div className="mt-5 rounded-xl border border-border bg-card/40 p-3">
        <label className="flex items-center gap-2 text-xs font-semibold">
          <input
            type="checkbox"
            checked={value.buttonEnabled}
            onChange={(e) => setField("buttonEnabled", e.target.checked)}
            className="size-4 accent-[var(--primary)]"
          />
          Show the bottom manifesto button
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={monoLabel}>Button label</span>
            <input
              value={value.buttonLabel}
              maxLength={GATE_MANIFESTO_LIMITS.buttonLabel}
              onChange={(e) => setField("buttonLabel", e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className={monoLabel}>Button destination</span>
            <input
              value={value.buttonHref}
              maxLength={GATE_MANIFESTO_LIMITS.href}
              placeholder="/beyond-the-gate or https://…"
              onChange={(e) => setField("buttonHref", e.target.value)}
              className={inputClass}
            />
          </label>
        </div>
      </div>

      {/* Featured Ad — replaces the slim button when enabled. */}
      <div className="mt-3 rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-3">
        <label className="flex items-center gap-2 text-xs font-semibold">
          <input
            type="checkbox"
            checked={value.featuredAdEnabled}
            onChange={(e) => setField("featuredAdEnabled", e.target.checked)}
            className="size-4 accent-[var(--neon-2)]"
          />
          <Megaphone className="size-3.5 text-[var(--neon-2)]" />
          Featured Ad in the bottom slot
        </label>
        <p className="mt-1 text-[11px] text-muted-foreground">
          When enabled, this replaces the slim BEYOND THE GATE button on The
          Grid. Leave the ad destination empty to show it without a link.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={monoLabel}>Ad badge</span>
            <input
              value={value.adBadge}
              maxLength={GATE_MANIFESTO_LIMITS.adBadge}
              onChange={(e) => setField("adBadge", e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className={monoLabel}>Ad title</span>
            <input
              value={value.adTitle}
              maxLength={GATE_MANIFESTO_LIMITS.adTitle}
              onChange={(e) => setField("adTitle", e.target.value)}
              className={inputClass}
            />
          </label>
        </div>
        <label className="mt-3 block">
          <span className={monoLabel}>Ad copy</span>
          <textarea
            value={value.adCopy}
            maxLength={GATE_MANIFESTO_LIMITS.adCopy}
            rows={2}
            onChange={(e) => setField("adCopy", e.target.value)}
            className={inputClass}
          />
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={monoLabel}>Ad destination</span>
            <input
              value={value.adHref}
              maxLength={GATE_MANIFESTO_LIMITS.href}
              placeholder="https://… (optional)"
              onChange={(e) => setField("adHref", e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className={monoLabel}>Ad button label</span>
            <input
              value={value.adCtaLabel}
              maxLength={GATE_MANIFESTO_LIMITS.adCtaLabel}
              onChange={(e) => setField("adCtaLabel", e.target.value)}
              className={inputClass}
            />
          </label>
        </div>
      </div>

      {error && (
        <p className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-mono text-[11px] text-destructive">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void submit()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
        >
          {busy === "save" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Save className="size-3.5" />
          )}
          {busy === "save" ? "Publishing…" : "Publish manifesto"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void restoreDefaults()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-2 font-mono text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-40"
        >
          {busy === "reset" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RotateCcw className="size-3.5" />
          )}
          Reset to default
        </button>
      </div>
    </section>
  );
}

