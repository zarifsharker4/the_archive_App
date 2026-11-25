import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  AlertTriangle,
  BadgeCheck,
  Check,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  Music4,
  Plus,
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
  const [hours, setHours] = useState(24);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ pin: string; expiresAt: number } | null>(
    null,
  );

  const mint = async () => {
    setBusy(true);
    try {
      const res = await generate({ validHours: hours });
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
        Pro PIN
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          instant access
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Generate one four-digit PIN and send it to a single person. Redeeming it
        grants Premium immediately for the window below, and the PIN dies on
        first use.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span className="font-mono uppercase tracking-widest">premium for</span>
          <select
            value={hours}
            onChange={(event) => setHours(Number(event.target.value))}
            className="rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-xs text-foreground outline-none focus:border-primary"
          >
            <option value={24}>1 day</option>
            <option value={72}>3 days</option>
            <option value={168}>7 days</option>
            <option value={720}>30 days</option>
          </select>
        </label>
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
            live until {new Date(fresh.expiresAt).toLocaleString()}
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
        Pro Referral Links
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          single use
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Mint one private link per invite. Each link unlocks Lifetime Premium the
        moment it is redeemed and dies immediately after — it can never be
        reused or forwarded twice.
      </p>

      <button
        type="button"
        disabled={busy}
        onClick={() => void mint()}
        className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
      >
        <Link2 className="size-3.5" />
        {busy ? "Minting…" : "Create Pro referral link"}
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

