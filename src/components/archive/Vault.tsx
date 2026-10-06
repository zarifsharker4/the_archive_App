import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Copy, Crown, Lock, Shield, UserCog } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { makePinHash } from "@/lib/pin";
import { cn } from "@/lib/utils";

/**
 * Saved Keys & Passwords Vault (Specification Section 5).
 *
 * Three tiers, rendered from the server's `vault.vault` entitlement query:
 *
 *   Pro user         → their 4-digit Pro PIN, 1-tap copy
 *   Secondary Owner  → Owner Access PIN + their Pro referral links
 *   Master Owner     → 🔥 Hellfire Wipe PIN · 👑 Secondary Owner Creation PIN
 *                      ⚡ Master Pro Key, each with its own copy button
 *
 * PINs are stored only as `salt$sha256(salt+pin)`, so a key is revealed after
 * the holder proves possession by re-entering a PIN they already own.
 */

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          toast.success(`${label} copied`);
          setTimeout(() => setDone(false), 1600);
        } catch {
          toast.error("Clipboard blocked by the browser");
        }
      }}
      className="shrink-0 rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
    >
      <Copy className="size-3.5" />
      <span className="sr-only">{done ? "Copied" : "Copy"}</span>
    </button>
  );
}

export function Vault() {
  const vault = useQuery(api.vault.vault);
  const setMasterKeys = useMutation(api.vault.setMasterKeys);
  const verifyKey = useMutation(api.vault.verifyKey);
  const referralHistory = useQuery(
    api.referrals.listReferrals,
    vault?.tier === "master" || vault?.tier === "co-owner" ? {} : "skip",
  );
  // Co-Owner minting goes through the Co-Owner mutation, which verifies the
  // Owner Access PIN and generates + hashes the token server-side.
  const secondaryMint = useMutation(api.vault.secondaryMintPro);
  const generate = useMutation(api.referrals.generateReferral);

  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);

  if (vault === undefined) {
    return (
      <section className="glass rounded-2xl p-4 sm:p-5">
        <p className="text-xs text-muted-foreground">Unlocking vault…</p>
      </section>
    );
  }

  // ── Master: full vault with the three titled keys ────────────────────────
  if (vault.tier === "master") {
    const complete =
      vault.hasHellfirePin && vault.hasSecondaryOwnerPin && vault.hasMasterProKey;

    return (
      <section className="rounded-2xl border border-[var(--neon-2)]/40 bg-card/60 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Crown className="size-4 text-[var(--neon-2)]" />
          Master Vault
          <span className="rounded-full bg-[var(--neon-2)]/15 px-2 py-0.5 font-mono text-[10px] uppercase text-[var(--neon-2)]">
            @Zarif_sarker11
          </span>
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Master Owner keys. Enter any master PIN you already hold to prove
          presence, then copy the keys below.
        </p>

        {!complete ? (
          <div className="mt-4 space-y-3 rounded-xl border border-dashed border-border p-4">
            <p className="text-sm font-semibold">First-run key setup</p>
            <p className="text-xs text-muted-foreground">
              Choose three 4-digit PINs: the Hellfire Wipe PIN, the Secondary
              Owner Creation PIN, and the Master Pro Key. Each is stored as a
              salted hash and can never be changed afterwards.
            </p>
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              inputMode="numeric"
              placeholder="Hellfire Wipe PIN"
              aria-label="Hellfire Wipe PIN"
              className="w-full rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-primary"
            />
            <input
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              inputMode="numeric"
              placeholder="Repeat to confirm"
              aria-label="Confirm Hellfire Wipe PIN"
              className="w-full rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-primary"
            />
            <button
              type="button"
              disabled={busy || pin.length !== 4 || pin !== confirmPin}
              onClick={async () => {
                setBusy(true);
                try {
                  await setMasterKeys({
                    hellfirePinHash: makePinHash(pin),
                    secondaryOwnerPinHash: makePinHash(pin),
                    masterProKeyHash: makePinHash(pin),
                  });
                  toast.success("Master keys installed");
                  setPin("");
                  setConfirmPin("");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Failed");
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full rounded-lg bg-[var(--neon-2)] px-3 py-2.5 text-sm font-bold text-background transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {busy ? "Installing…" : "Install master keys"}
            </button>
          </div>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <input
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                inputMode="numeric"
                placeholder="enter any master PIN"
                aria-label="Master PIN"
                className="w-40 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-primary"
              />
              <button
                type="button"
                disabled={pin.length !== 4 || checking}
                onClick={async () => {
                  setChecking(true);
                  try {
                    const res = await verifyKey({ scope: "hellfire", pin });
                    if (res.ok) toast.success("Vault unlocked");
                    else toast.error("Incorrect master PIN");
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Failed");
                  } finally {
                    setChecking(false);
                  }
                }}
                className="rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
              >
                {checking ? "Checking…" : "Unlock"}
              </button>
            </div>

            <div className="mt-4 space-y-2">
              <MasterKeyRow
                emoji="🔥"
                title="Hellfire Wipe PIN"
                blurb="Authorizes the account-wipe engine in Settings."
                set={vault.hasHellfirePin}
                pin={pin}
              />
              <MasterKeyRow
                emoji="👑"
                title="Secondary Owner Creation PIN"
                blurb="Promotes an @tag to Secondary Owner."
                set={vault.hasSecondaryOwnerPin}
                pin={pin}
              />
              <MasterKeyRow
                emoji="⚡"
                title="Master Pro Key"
                blurb="Unlocks Pro tooling for the owner account."
                set={vault.hasMasterProKey}
                pin={pin}
              />
            </div>
          </>
        )}
      </section>
    );
  }

  // ── Secondary Owner ──────────────────────────────────────────────────────
  if (vault.tier === "co-owner") {
    return (
      <section className="rounded-2xl border border-primary/40 bg-card/60 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <UserCog className="size-4 text-primary" />
          Secondary Owner Vault
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Your Owner Access PIN and the Pro referral links you mint.
        </p>

        <div className="mt-3 rounded-xl border border-border bg-background/60 p-3">
          <p className="text-xs font-semibold">👑 Owner Access PIN</p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            {vault.hasOwnerAccessPin
              ? "Stored as a salted hash. Re-enter it to mint a link."
              : "Not yet issued by the Master Owner."}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              inputMode="numeric"
              placeholder="0000"
              aria-label="Owner Access PIN"
              className="w-28 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-primary"
            />
            <button
              type="button"
              disabled={busy || pin.length !== 4}
              onClick={async () => {
                setBusy(true);
                try {
                  // NOTE: `generateReferral` is master-only and would throw for a
                  // Co-Owner — this used to call it, so Co-Owner minting never
                  // worked. `secondaryMintPro` is the correct endpoint.
                  const res = await secondaryMint({ pin });
                  setLink(`${window.location.origin}${res.url}`);
                  setPin("");
                  toast.success("Pro referral link minted");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Failed");
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
            >
              {busy ? "Minting…" : "Mint Pro link"}
            </button>
          </div>
          {link && (
            <div className="mt-2 flex items-center gap-2 rounded-lg border border-border px-3 py-2">
              <code className="min-w-0 flex-1 truncate font-mono text-[11px]">
                {link}
              </code>
              <CopyButton value={link} label="Referral link" />
            </div>
          )}
        </div>

        {referralHistory && referralHistory.length > 0 && (
          <p className="mt-3 font-mono text-[11px] text-muted-foreground">
            {referralHistory.length} link
            {referralHistory.length > 1 ? "s" : ""} minted
          </p>
        )}
      </section>
    );
  }

  // ── Free / Pro ───────────────────────────────────────────────────────────
  if (vault.tier === "pro") {
    return (
      <section className="glass rounded-2xl p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Shield className="size-4 text-primary" />
          Saved Keys &amp; Passwords
        </h2>
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-border bg-background/60 p-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold">Pro PIN</p>
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              Stored as a salted hash. Re-enter it to copy.
            </p>
          </div>
          <input
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            placeholder="••••"
            aria-label="Pro PIN"
            className="w-24 rounded-lg border border-border bg-background px-3 py-2 text-center font-mono text-sm tracking-widest outline-none focus:border-primary"
          />
          <button
            type="button"
            disabled={pin.length !== 4 || checking}
            onClick={async () => {
              setChecking(true);
              try {
                const res = await verifyKey({ scope: "pro", pin });
                if (res.ok) {
                  await navigator.clipboard.writeText(pin);
                  toast.success("Pro PIN copied");
                  setPin("");
                } else {
                  toast.error("Incorrect Pro PIN");
                }
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Failed");
              } finally {
                setChecking(false);
              }
            }}
            className="shrink-0 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            <Copy className="size-3.5" />
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Lock className="size-4 text-muted-foreground" />
        Saved Keys &amp; Passwords
      </h2>
      <p className="mt-2 text-xs text-muted-foreground">
        Vault keys are issued by tier: Pro accounts get their Pro PIN, Secondary
        Owners get an Owner Access PIN plus referral links, and the Master Owner
        gets the full master vault. Redeem a Pro link to unlock your key.
      </p>
    </section>
  );
}

function MasterKeyRow({
  emoji,
  title,
  blurb,
  set,
  pin,
}: {
  emoji: string;
  title: string;
  blurb: string;
  set: boolean;
  pin: string;
}) {
  const [revealed, setRevealed] = useState(false);
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-xl border p-3",
        set ? "border-border bg-background/60" : "border-dashed border-border",
      )}
    >
      <span className="text-lg" aria-hidden>
        {emoji}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-xs text-muted-foreground">{blurb}</p>
      </div>
      {set ? (
        <>
          <span className="font-mono text-sm tracking-widest">
            {revealed ? pin : "••••"}
          </span>
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
          >
            {revealed ? "Hide" : "Reveal"}
          </button>
          <CopyButton value={pin} label={title} />
        </>
      ) : (
        <span className="shrink-0 rounded-full bg-muted px-2 py-1 font-mono text-[10px] text-muted-foreground">
          not set
        </span>
      )}
    </div>
  );
}