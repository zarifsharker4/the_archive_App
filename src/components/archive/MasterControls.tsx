import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  BadgeCheck,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Layers2,
  Lock,
  Sparkles,
  UserMinus,
  Users2,
} from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { SystemApiKeyManager } from "./SystemApiKeyManager";

/**
 * Master Controls internals — the restricted, master-owner-only toolbelt,
 * deliberately separate from /dashboard/settings.
 *
 * Housed here (and nowhere else):
 *   - the bulk Pro code / mass daily PIN forge (batch codes validating up to
 *     50 distinct users each);
 *   - system-wide + Harrington AI key management;
 *   - Tag-PIN association management;
 *   - the one command that toggles or removes the splash-screen fourth author
 *     credit.
 *
 * Every query and mutation re-checks the owner tag server-side; a non-owner
 * account can never see contents (empty results) even if the page mounted.
 */

interface IssuedCode {
  code: string;
  maxUses: number;
  expiresAt: number | null;
}

/**
 * The bulk forge: batch referral codes and mass daily PINs in one pass.
 * Code lists are shown once with copy-all support; the plaintext codes never
 * round-trip from the database.
 */
export function BulkProForge() {
  const generateCodes = useMutation(api.referrals.generateBulkProCodes);
  const generatePins = useMutation(api.referrals.generateBulkDailyPins);
  const issued = useQuery(api.referrals.listBatchIssue);

  const [codeCount, setCodeCount] = useState("5");
  const [usesPerCode, setUsesPerCode] = useState("50");
  const [expiresDays, setExpiresDays] = useState("0");
  const [pinCount, setPinCount] = useState("3");
  const [validHours, setValidHours] = useState("24");
  const [pinUses, setPinUses] = useState("50");

  const [busy, setBusy] = useState(false);
  const [newCodes, setNewCodes] = useState<IssuedCode[] | null>(null);
  const [newPins, setNewPins] = useState<string[] | null>(null);
  const [pinExpiry, setPinExpiry] = useState<number | null>(null);
  const [reveal, setReveal] = useState(true);

  const forgeCodes = async () => {
    setBusy(true);
    try {
      const res = await generateCodes({
        count: Number(codeCount) || 1,
        maxUsesPerCode: Number(usesPerCode) || 1,
        expiresDays: Number(expiresDays) > 0 ? Number(expiresDays) : undefined,
      });
      setNewCodes(res.codes);
      toast.success(`${res.codes.length} batch codes issued · ${res.totalCapacity} total redemptions`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Forge failed");
    } finally {
      setBusy(false);
    }
  };

  const forgePins = async () => {
    setBusy(true);
    try {
      const res = await generatePins({
        count: Number(pinCount) || 1,
        validHours: Number(validHours) >= 1 ? Number(validHours) : 24,
        maxUsesPerPin: Number(pinUses) > 0 ? Number(pinUses) : undefined,
      });
      setNewPins(res.pins.map((p) => p.pin));
      setPinExpiry(res.expiresAt);
      toast.success(`${res.pins.length} daily PINs minted — broadcast away`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Forge failed");
    } finally {
      setBusy(false);
    }
  };

  const copyAll = (lines: string[]) => {
    void navigator.clipboard.writeText(lines.join("\n"));
    toast.success("All copied to clipboard");
  };

  return (
    <section className="glass rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Layers2 className="size-4 text-[var(--neon-2)]" />
        Bulk Pro Code Forge
        <span className="rounded-full bg-[var(--neon-2)]/15 px-2 py-0.5 font-mono text-[10px] uppercase text-[var(--neon-2)]">
          mass issuance
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Issue whole batches in one command. A batch code may validate up to{" "}
        <strong className="text-foreground">50 distinct accounts</strong>; daily
        PINs broadcast en masse each carry their own validity window and budget.
        Plaintext codes are shown only here, at issuance.
      </p>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {/* Batch codes */}
        <div className="rounded-xl border border-border bg-background/60 p-3">
          <p className="font-mono text-[11px] font-semibold text-[var(--neon-2)]">
            BATCH REFERRAL CODES
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <NumberField
              id="forge-code-count"
              label="count"
              value={codeCount}
              onChange={setCodeCount}
              max={100}
            />
            <NumberField
              id="forge-code-uses"
              label="uses each"
              value={usesPerCode}
              onChange={setUsesPerCode}
              max={50}
              hint="≤ 50"
            />
            <NumberField
              id="forge-code-expiry"
              label="days live"
              value={expiresDays}
              onChange={setExpiresDays}
              max={365}
              hint="0 = never"
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void forgeCodes()}
            className="mt-3 w-full cursor-pointer rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs font-semibold text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
          >
            Forge batch codes
          </button>
        </div>

        {/* Mass daily PINs */}
        <div className="rounded-xl border border-border bg-background/60 p-3">
          <p className="font-mono text-[11px] font-semibold text-primary">
            MASS DAILY PINS
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <NumberField
              id="forge-pin-count"
              label="pins"
              value={pinCount}
              onChange={setPinCount}
              max={50}
            />
            <NumberField
              id="forge-pin-hours"
              label="valid hours"
              value={validHours}
              onChange={setValidHours}
              max={720}
            />
            <NumberField
              id="forge-pin-uses"
              label="uses each"
              value={pinUses}
              onChange={setPinUses}
              max={50}
              hint="0 = ∞"
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void forgePins()}
            className="mt-3 w-full cursor-pointer rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            Mint daily PINs
          </button>
        </div>
      </div>

      {/* Fresh codes — displayed with reveal + copy-all */}
      {newCodes && newCodes.length > 0 && (
        <div className="mt-4 rounded-xl border border-border bg-background p-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {newCodes.length} fresh batch codes
            </p>
            <button
              type="button"
              onClick={() => setReveal((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground hover:text-foreground"
            >
              {reveal ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
              {reveal ? "mask" : "reveal"}
            </button>
            <button
              type="button"
              onClick={() => copyAll(newCodes.map((c) => `${c.code} (×${c.maxUses})`))}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground hover:text-primary"
            >
              <Copy className="size-3" /> copy all
            </button>
          </div>
          <div className="mt-2 max-h-40 space-y-1 overflow-auto">
            {newCodes.map((c) => (
              <div
                key={c.code}
                className="flex items-center gap-2 rounded-lg border border-border/70 px-2 py-1.5 font-mono text-[11px]"
              >
                <code className="min-w-0 flex-1 truncate text-foreground">
                  {reveal ? c.code : `${c.code.slice(0, 6)}${"•".repeat(12)}`}
                </code>
                <span className="shrink-0 text-muted-foreground">×{c.maxUses}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(c.code);
                    toast.success("Copied");
                  }}
                  aria-label="Copy code"
                  className="cursor-pointer rounded-md border border-border p-1 text-muted-foreground hover:text-primary"
                >
                  <Copy className="size-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {newPins && newPins.length > 0 && (
        <div className="mt-3 rounded-xl border border-border bg-background p-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {newPins.length} fresh daily PINs
            </p>
            <button
              type="button"
              onClick={() => copyAll(newPins)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground hover:text-primary"
            >
              <Copy className="size-3" /> copy all
            </button>
            {pinExpiry && (
              <span className="font-mono text-[10px] text-muted-foreground">
                live until {new Date(pinExpiry).toLocaleString()}
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {newPins.map((pin, i) => (
              <button
                key={`${pin}-${i}`}
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(pin);
                  toast.success("Copied");
                }}
                className="cursor-pointer rounded-lg border border-primary/40 bg-primary/5 px-3 py-1.5 font-mono text-lg font-bold tracking-[0.3em] text-primary hover:bg-primary/15"
              >
                {pin}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Issuance ledger */}
      {issued && issued.length > 0 && (
        <div className="mt-4">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            issuance ledger
          </p>
          <ul className="mt-1.5 max-h-44 space-y-1 overflow-auto">
            {issued.slice(0, 12).map((row) => (
              <li
                key={row._id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-1.5 font-mono text-[11px]"
              >
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 text-[9px] uppercase",
                    row.isDailyPin
                      ? "bg-primary/15 text-primary"
                      : "bg-[var(--neon-2)]/15 text-[var(--neon-2)]",
                  )}
                >
                  {row.isDailyPin ? "daily pin" : "batch"}
                </span>

                <span className="text-foreground">
                  {row.useCount}/{row.maxUses} used
                </span>
                <span
                  className={cn(
                    row.exhausted ? "text-destructive" : "text-emerald-400",
                  )}
                >
                  {row.exhausted ? "exhausted" : "live"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Small labelled numeric input used by the forge. */
function NumberField({
  id,
  label,
  value,
  onChange,
  max,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  hint?: string;
}) {
  return (
    <label className="block" htmlFor={id}>
      <span className="mb-0.5 block font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
        {label} {hint ? `(${hint})` : ""}
      </span>
      <input
        id={id}
        type="number"
        min={0}
        max={max}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
        className="w-full rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-xs outline-none focus:border-primary"
      />
    </label>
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
 * Key management block (system-wide OpenRouter + Harrington AI master key),
 * plus the deployment-vs-saved overview rendered under it.
 */
export function MasterKeySection() {
  const systemOpenRouterKey = useQuery(api.masterApiKey.getOpenRouterKey);
  const setSystemOpenRouterKey = useMutation(api.masterApiKey.setOpenRouterKey);
  const removeSystemOpenRouterKey = useMutation(api.masterApiKey.removeOpenRouterKey);
  const harringtonKey = useQuery(api.masterApiKey.getHarringtonKey);
  const setHarringtonKey = useMutation(api.masterApiKey.setHarringtonKey);
  const removeHarringtonKey = useMutation(api.masterApiKey.removeHarringtonKey);
  const keyOverview = useQuery(api.masterApiKey.getKeyOverview);
  const [apiSaving] = useState(false);

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <KeyRound className="size-4 text-primary" />
        API Key Management
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Keys live server-side in Convex, reserved for @Zarif_Sarker. Regular
        members and Co-Owners can only ever see whether each assistant is ready.
      </p>

      <div className="mt-3 space-y-5">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Lock className="size-3.5 text-primary" />
            System-Wide OpenRouter Key
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            The global key all users and guest sessions route through for the
            Archive AI / Henderson assistants.
          </p>
          <SystemApiKeyManager
            currentKey={systemOpenRouterKey}
            setKey={setSystemOpenRouterKey}
            removeKey={removeSystemOpenRouterKey}
            saving={apiSaving}
          />
        </div>

        <div className="border-t border-border pt-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Sparkles className="size-3.5 text-amber-400" />
            Harrington AI Master Key
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            The default key every Pro account's Harrington AI inherits. A member
            can still paste their own key, which then wins for their requests.
          </p>
          <SystemApiKeyManager
            currentKey={harringtonKey}
            setKey={setHarringtonKey}
            removeKey={removeHarringtonKey}
            saving={apiSaving}
            title="Harrington AI key"
            placeholder="AQ.… or AIza…"
            hint="(Google AI Studio key)"
            note="Used by Harrington AI for every Pro account. Members can still paste their own key in API Integrations, which replaces this one for their requests only."
          />
        </div>

        {keyOverview && (
          <div className="space-y-1 rounded-xl border border-border bg-background/60 p-3 font-mono text-[10px] text-muted-foreground">
            <p className="text-[10px] uppercase tracking-widest">
              key visibility — master only
            </p>
            <p>
              Cerebro AI (Gemini):{" "}
              {keyOverview.deployment.gemini ? "deployment key bound" : "no deployment key"}
            </p>
            <p>
              Henderson AI (OpenRouter):{" "}
              {keyOverview.deployment.henderson ? "deployment key bound" : "falls back to the saved OpenRouter key"}
            </p>
            <p>
              Archive AI (OpenRouter):{" "}
              {keyOverview.deployment.archive ? "deployment key bound" : "falls back to the saved OpenRouter key"}
            </p>
            <p>
              Harrington AI (Gemini):{" "}
              {keyOverview.deployment.harrington
                ? "deployment key bound"
                : keyOverview.harrington
                  ? "master key saved"
                  : "no key configured"}
            </p>
          </div>
        )}
      </div>
    </section>
  );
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

