import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { BadgeCheck, Copy, Crown, KeyRound, Link2, Palette, Plus, Repeat, Shield, Sparkles, Trash2, UserCog, Users, Lock, Unlock } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { UpsideDownView } from "@/components/archive/UpsideDownView";
import { PanicLockSettingsCard } from "@/components/archive/PanicLock";
import { NotesEngine } from "@/components/archive/NotesEngine";
import { Vault } from "@/components/archive/Vault";
import { HellfirePanel } from "@/components/archive/HellfirePanel";
import { NotificationEngine } from "@/components/archive/NotificationEngine";
import { VoiceNotebook } from "@/components/archive/VoiceNotebook";
import { AudioSettings } from "@/components/archive/AudioSettings";
import { CoOwnerWipePanel, SelfDeleteCard } from "@/components/archive/AccountPurge";
import { LighthouseBeacon } from "@/components/archive/LighthouseBeacon";
import { TagPinManager } from "@/components/archive/TagPins";
import { useAccounts } from "@/lib/account-context";
import { timeAgo } from "@/lib/format";
import { THEMES } from "@/lib/themes";
import { RoleBadge, SlotAvatar } from "./bits";
import { cn } from "@/lib/utils";

type Mode = "standard" | "pro";

export function SettingsHub() {
  const me = useQuery(api.referrals.me);
  const profile = useQuery(api.profile.getMe);
  const ensureOwnerRole = useMutation(api.referrals.ensureOwnerRole);
  const [mode, setMode] = useState<Mode>(() => {
    // Private-mode WebViews can throw on any localStorage access.
    try {
      return localStorage.getItem("archive.mode") === "pro" ? "pro" : "standard";
    } catch {
      return "standard";
    }
  });

  // Keep the signed-in account in the switcher registry.
  useEffect(() => {
    if (me?.ownerId) {
      import("@/lib/accounts").then(({ addAccount }) =>
        addAccount(me.ownerId!, me.tag ?? "anonymous"),
      );
    }
  }, [me?.ownerId, me?.tag]);

  // The owner tag always carries full admin rights.
  useEffect(() => {
    if (me?.isOwner && profile && profile.role !== "admin") {
      void ensureOwnerRole({}).catch(() => undefined);
    }
  }, [me?.isOwner, profile, ensureOwnerRole]);

  const pick = (next: Mode) => {
    try {
      localStorage.setItem("archive.mode", next);
    } catch {
      /* private mode */
    }
    setMode(next);
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-3 pb-8 pt-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
          <span>{me?.tag ?? "…"}</span>
          <RoleBadge user={me ? { ...me, role: profile?.role } : null} />
        </div>
      </header>

      {/* Appearance + background music live in one standalone module. */}
      <Link
        to="/dashboard/themes"
        className="glass flex items-center gap-3 rounded-2xl p-4 transition-colors hover:border-primary/50"
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <Palette className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">
            Themes, Music, UI & Scaling Presets
          </span>
          <span className="block text-xs text-muted-foreground">
            {THEMES.length} themes, 25 cloud tracks, 4 scaling presets
          </span>
        </span>
      </Link>

      {/* Dual mode */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">Mode</h2>
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            standard / pro
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <ModeCard
            active={mode === "standard"}
            onClick={() => pick("standard")}
            icon={Users}
            title="Use Standard"
            blurb="Unlimited free account switching across all your normal accounts."
            accent="cyan"
          />
          <ModeCard
            active={mode === "pro"}
            onClick={() => pick("pro")}
            icon={Shield}
            title="Use Pro"
            blurb={
              me?.proUnlocked
                ? "Pro unlocked. PIN-gated access to the Upside Down."
                : "Locked. Requires a single-use Pro referral link."
            }
            accent="pink"
          />
        </div>
      </section>

      {mode === "standard" ? (
        <AccountSwitcher currentId={me?.ownerId} currentTag={me?.tag} />
      ) : (
        <ProPanel unlocked={!!me?.proUnlocked} />
      )}

      {/* Always-visible Lifetime Premium redemption — the 4-digit daily PIN input
          lives here regardless of the standard/pro mode toggle. */}
      <DailyPinRedeem isPremium={!!me?.isPremium} />

      {/* Tag-PIN association — bind a numeric PIN to a @tag; typing it into a
          project's secret keypad reveals the tag (see `convex/tagPins.ts`). */}
      <TagPinManager />

      {/* Section 5 — Saved Keys & Passwords */}
      <Vault />

      {/* Section 6 — Follow graph + Web Push */}
      <NotificationEngine />

      {/* Section 7 — Pro-exclusive voice notebook */}
      <VoiceNotebook />

      {/* Privacy Shield (Panic Lock 2.0): the fake-code-editor duress disguise.
          The trigger lives ONLY here now — no stealth icon sits in app chrome. */}
      <PanicLockSettingsCard />

      {/* Section 9 — burn notes. The legacy decoy dashboard was removed:
          Privacy Shield (Settings → Privacy Shield) covers duress now. */}
      <NotesEngine />

      {/* Section 2 — ambient background audio + custom track link */}
      <AudioSettings />

      {me?.isOwner && (
        <>
          <OwnerPanel />
          {/* Section 3 — master-owner wipe engine */}
          <HellfirePanel />
          {/* Section 2b — master-owner broadcast beacon */}
          <LighthouseBeacon />
        </>
      )}

      {/* Section 3 — co-owner quarantine wipe (Master + Secondary Owners) */}
      <CoOwnerWipePanel />

      {/* Section 1 — user self-delete, the absolute purge path */}
      <SelfDeleteCard tag={me?.tag} />
    </div>
  );
}

function ModeCard({
  active,
  onClick,
  icon: Icon,
  title,
  blurb,
  accent,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Users;
  title: string;
  blurb: string;
  accent: "cyan" | "pink";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex items-start gap-3 rounded-2xl border p-4 text-left transition-all",
        active
          ? "border-primary/70 bg-primary/10"
          : "border-border bg-card/50 hover:border-primary/40",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border",
          accent === "cyan"
            ? "border-primary/40 bg-primary/10 text-primary"
            : "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]",
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{blurb}</span>
      </span>
    </button>
  );
}

function AccountSwitcher({
  currentId,
  currentTag,
}: {
  currentId?: string;
  currentTag?: string | null;
}) {
  const { accounts, saveCurrent, remove, switchTo, setAddOpen } =
    useAccounts();

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Repeat className="size-4 text-primary" />
          Account switcher
        </h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              if (!currentId) return;
              saveCurrent(currentId, currentTag ?? "anonymous");
              toast.success("Saved for 1-tap switching");
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
          >
            <Plus className="size-3" />
            Add current
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 font-mono text-[11px] font-bold text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Plus className="size-3" />+ Add Account
          </button>
        </div>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        Unlimited free accounts. Sessions are snapshotted locally — switching
        never hits the network.
      </p>

      {accounts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
          No saved accounts yet. Tap “+ Add Account” to name a slot, or save the
          one you're signed into now.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {accounts.map((acct) => {
            const isCurrent = acct.id === currentId;
            return (
              <button
                key={acct.id}
                type="button"
                onClick={() => {
                  if (isCurrent) return;
                  const result = switchTo(acct.id);
                  if (result === "needs-signin") {
                    toast.info("Sign in to finish adding this account", {
                      description: `${acct.tag} has no saved session on this device yet.`,
                    });
                    setAddOpen(false);
                  }
                }}
                disabled={isCurrent}
                aria-label={`Switch to ${acct.label} ${acct.tag}`}
                className={cn(
                  "group relative flex flex-col items-center gap-2 rounded-2xl border p-3 text-center transition-all",
                  isCurrent
                    ? "border-primary/70 bg-primary/10"
                    : "border-border bg-card/60 hover:border-primary/50 hover:bg-card",
                )}
              >
                {isCurrent && (
                  <span className="absolute right-2 top-2 rounded-full bg-primary px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-primary-foreground">
                    active
                  </span>
                )}
                <SlotAvatar
                  tag={acct.tag || "@ghost"}
                  avatar={acct.avatar}
                  label={acct.label}
                  className="size-14 text-lg"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-bold">{acct.label}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {acct.tag || "@ghost"}
                  </span>
                  <span className="block font-mono text-[10px] text-muted-foreground/70">
                    {isCurrent ? "in use" : timeAgo(acct.lastUsedAt)}
                  </span>
                </span>
                {!isCurrent && (
                  <span className="mt-auto inline-flex items-center gap-1 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1 font-mono text-[10px] font-bold text-primary">
                    <Repeat className="size-3" /> 1-tap switch
                  </span>
                )}
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    remove(acct.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.stopPropagation();
                      remove(acct.id);
                    }
                  }}
                  aria-label={`Forget ${acct.label} ${acct.tag}`}
                  className="absolute left-2 top-2 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <Trash2 className="size-3" />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * Always-visible Lifetime Premium redemption card. Exposes the 4-digit daily
 * PIN input (and the referral-token input) inside Profile Settings, without
 * depending on the standard/pro mode toggle. Redeeming patches the user in
 * Convex, so `isPremium` flips reactively — no page reload required.
 */
export function DailyPinRedeem({ isPremium }: { isPremium: boolean }) {
  const redeem = useMutation(api.referrals.redeemPremium);
  const [pinCode, setPinCode] = useState("");
  const [tokenCode, setTokenCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const submit = async (code: string) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await redeem({ code });
      if (!result.ok) {
        // Structured backend feedback — rendered as ordinary card copy, not a
        // crashed handler.
        setNotice({ kind: "err", text: result.error });
        return;
      }
      try {
        localStorage.setItem("archive.mode", "pro");
      } catch {
        /* private mode — the redemption itself already succeeded */
      }
      setNotice({ kind: "ok", text: "Lifetime Premium activated." });
      setPinCode("");
      setTokenCode("");
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not redeem that code.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Crown className="size-4 text-[var(--neon-2)]" />
        Lifetime Premium
        {isPremium && (
          <span className="ml-1 rounded-full bg-[var(--neon-2)]/20 px-2 py-0.5 font-mono text-[10px] text-[var(--neon-2)]">
            active
          </span>
        )}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Redeem today's 4-digit daily PIN or a single-use referral link to unlock
        Lifetime Premium immediately.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {/* 4-digit daily PIN */}
        <div className="rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-3">
          <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--neon-2)]">
            <Shield className="size-3.5" /> 4-DIGIT DAILY PIN
          </p>
          <div className="mt-2 flex gap-2">
            <input
              value={pinCode}
              onChange={(e) => setPinCode(e.target.value.replace(/\D/g, "").slice(0, 4))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && pinCode.length === 4) {
                  e.preventDefault();
                  void submit(pinCode);
                }
              }}
              inputMode="numeric"
              maxLength={4}
              placeholder="••••"
              aria-label="4-digit daily PIN"
              className="w-24 rounded-lg border border-border bg-background px-3 py-2 text-center font-mono text-lg tracking-[0.4em] outline-none focus:border-[var(--neon-2)]"
            />
            <button
              type="button"
              disabled={busy || pinCode.length !== 4}
              onClick={() => void submit(pinCode)}
              className="flex-1 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
            >
              {busy ? "Redeeming…" : "Redeem PIN"}
            </button>
          </div>
        </div>

        {/* Referral link token */}
        <div className="rounded-xl border border-border bg-muted/20 p-3">
          <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-primary">
            <Link2 className="size-3.5" /> REFERRAL LINK TOKEN
          </p>
          <div className="mt-2 flex gap-2">
            <input
              value={tokenCode}
              onChange={(e) => setTokenCode(e.target.value.trim())}
              onKeyDown={(e) => {
                if (e.key === "Enter" && tokenCode.length >= 16) {
                  e.preventDefault();
                  void submit(tokenCode);
                }
              }}
              placeholder="Paste referral token"
              aria-label="Referral token"
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary"
            />
            <button
              type="button"
              disabled={busy || tokenCode.length < 16}
              onClick={() => void submit(tokenCode)}
              className="rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
            >
              {busy ? "Redeeming…" : "Redeem link"}
            </button>
          </div>
        </div>
      </div>

      {notice && (
        <p
          className={cn(
            "mt-3 rounded-lg border px-3 py-2 font-mono text-[11px]",
            notice.kind === "ok"
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-destructive/40 bg-destructive/10 text-destructive",
          )}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
}

export function ProPanel({ unlocked }: { unlocked: boolean }) {
  const [code, setCode] = useState("");
  const redeem = useMutation(api.referrals.redeemPremium);
  const dailyPinState = useQuery(api.referrals.getDailyPinState);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"link" | "pin">("pin");
  const [pinCode, setPinCode] = useState("");

  if (unlocked) {
    return (
      <section className="space-y-3">
        <UpsideDownView />
      </section>
    );
  }

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <KeyRound className="size-4 text-[var(--neon-2)]" />
        Pro is locked
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Pro access is granted by either a single-use referral link OR today's 4-digit
        broadcast PIN from the master owner.
      </p>

      {/* Redemption mode toggle */}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={() => setMode("link")}
          className={`rounded-lg px-3 py-1.5 font-mono text-xs transition-colors ${
            mode === "link"
              ? "border-primary/70 bg-primary/10 text-primary"
              : "border-border bg-card/50 text-muted-foreground hover:border-primary/40"
          }`}
        >
          Referral Link
        </button>
        <button
          type="button"
          onClick={() => setMode("pin")}
          className={`rounded-lg px-3 py-1.5 font-mono text-xs transition-colors ${
            mode === "pin"
              ? "border-[var(--neon-2)]/70 bg-[var(--neon-2)]/10 text-[var(--neon-2)]"
              : "border-border bg-card/50 text-muted-foreground hover:border-[var(--neon-2)]/40"
          }`}
        >
          Daily PIN (4 digits)
        </button>
      </div>

      {/* Daily PIN status (when in pin mode) */}
      {mode === "pin" && dailyPinState && (
        <div className="mt-3 rounded-lg border border-border bg-muted/30 px-3 py-2">
          <p className="font-mono text-[10px] text-muted-foreground">
            {dailyPinState.isSet ? (
              <span className="text-primary">
                Daily PIN is active · rotates in {dailyPinState.hoursRemaining}h {dailyPinState.minutesRemaining}m
              </span>
            ) : (
              <span className="text-destructive">
                No daily PIN configured yet
              </span>
            )}
          </p>
        </div>
      )}

      {/* 4-digit daily PIN input — visible on client side (settings + login flow) */}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          value={mode === "pin" ? pinCode : code}
          onChange={(e) => {
            const val = e.target.value.trim();
            if (mode === "pin") {
              setPinCode(val.replace(/\D/g, "").slice(0, 4));
            } else {
              setCode(val);
            }
          }}
          placeholder={mode === "pin" ? "Enter 4-digit PIN" : "Paste referral token"}
          aria-label={mode === "pin" ? "Daily PIN" : "Referral token"}
          className="flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary"
          maxLength={mode === "pin" ? 4 : undefined}
          inputMode={mode === "pin" ? "numeric" : "text"}
        />
        <button
          type="button"
          disabled={busy || (mode === "pin" ? pinCode.length !== 4 : code.length < 16)}
          onClick={async () => {
            setBusy(true);
            try {
              const codeToRedeem = mode === "pin" ? pinCode : code;
              const result = await redeem({ code: codeToRedeem });
              if (!result.ok) {
                toast.error(result.error);
                return;
              }
              toast.success(
                mode === "pin"
                  ? "Premium unlocked via daily PIN — set your PIN on the next step"
                  : "Premium unlocked via referral link — set your PIN on the next step",
              );
              if (mode === "pin") setPinCode("");
              else setCode("");
            } catch (err) {
              toast.error(
                err instanceof Error ? err.message : "Could not redeem that code",
              );
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
        >
          {busy ? "Redeeming…" : mode === "pin" ? "Redeem PIN" : "Redeem link"}
        </button>
      </div>

      {/* Dual method info */}
      <div className="mt-3 rounded-lg border border-border bg-muted/30 p-3">
        <p className="font-mono text-[10px] text-muted-foreground">
          <span className="text-primary">●</span> Referral link: one-on-one sharing, single use
          <br />
          <span className="text-[var(--neon-2)]">●</span> Daily PIN: broadcast to everyone, rotates every 24h
        </p>
      </div>

      <p className="mt-2 font-mono text-[10px] text-muted-foreground">
        Tip: opening <Link className="text-primary underline" to="/unlock?token=…">/unlock?token=…</Link>{" "}
        works too — the token is filled in for you.
      </p>
    </section>
  );
}

function OwnerPanel() {
  const generate = useMutation(api.referrals.generateReferral);
  const generateDailyPin = useMutation(api.referrals.generateDailyPin);
  const dailyPinState = useQuery(api.referrals.getDailyPinState);
  const createCoOwner = useMutation(api.vault.createSecondaryOwner);
  const history = useQuery(api.referrals.listReferrals);
  const [link, setLink] = useState<string | null>(null);
  const [dailyPin, setDailyPin] = useState<{ pin: string; expiresAt: number } | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [coTag, setCoTag] = useState("");
  const [coPin, setCoPin] = useState("");
  const [coBusy, setCoBusy] = useState(false);

  // System-Wide API Key management — Master Owner only, by construction:
  // this panel is rendered behind `me?.isOwner`, and every query/mutation it
  // calls re-checks the owner tag server-side. Regular members and Co-Owners
  // never mount this component and never receive a key value.
  const systemOpenRouterKey = useQuery(api.masterApiKey.getOpenRouterKey);
  const setSystemOpenRouterKey = useMutation(api.masterApiKey.setOpenRouterKey);
  const removeSystemOpenRouterKey = useMutation(api.masterApiKey.removeOpenRouterKey);
  const harringtonKey = useQuery(api.masterApiKey.getHarringtonKey);
  const setHarringtonKey = useMutation(api.masterApiKey.setHarringtonKey);
  const removeHarringtonKey = useMutation(api.masterApiKey.removeHarringtonKey);
  const keyOverview = useQuery(api.masterApiKey.getKeyOverview);
  const [apiSaving] = useState(false);

  return (
    <section className="glass rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Crown className="size-4 text-[var(--neon-2)]" />
        Master owner panel
        <BadgeCheck className="size-3.5 text-[var(--neon-2)]" />
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Visible only to @Zarif_Sarker. Each button mints one single-use Pro referral
        link; it expires permanently the moment it is redeemed.
      </p>
      <Link
        to="/dashboard/master"
        className="mt-3 flex items-center justify-between rounded-lg border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 px-3 py-2 font-mono text-[11px] text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/15"
      >
        <span className="flex items-center gap-1.5">
          <Users className="size-3.5" />
          Premium members &amp; revoke table
        </span>
        <span aria-hidden>→</span>
      </Link>

      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const res = await generate({});
            setLink(`${window.location.origin}${res.url}`);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed");
          } finally {
            setBusy(false);
          }
        }}
        className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-50"
      >
        <Link2 className="size-3.5" />
        {busy ? "Generating…" : "Generate Pro referral link"}
      </button>

      {link && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
          <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
            {link}
          </code>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(link);
              toast.success("Copied");
            }}
            aria-label="Copy link"
            className="rounded-md border border-border p-1.5 text-muted-foreground hover:text-primary"
          >
            <Copy className="size-3.5" />
          </button>
        </div>
      )}

      {/* ── 4-Digit Daily PIN (broadcast / mass sharing) ───────────────────
          Rotates automatically every 24h; the plaintext PIN is only ever
          returned at generation time. */}
      <div className="mt-5 border-t border-border pt-4">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Shield className="size-3.5 text-[var(--neon-2)]" />
          4-Digit Daily PIN
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Broadcast for mass sharing. Rotates automatically every 24 hours —
          anyone who enters it unlocks Lifetime Premium instantly.
        </p>

        {/* Today's live PIN, straight from the owner-gated query, so it can be
            broadcast any time — not only at the instant it was minted. */}
        {dailyPinState?.currentPin && (
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-[var(--neon-2)]/40 bg-background px-3 py-2">
            <code className="font-mono text-2xl font-bold tracking-[0.4em] text-[var(--neon-2)]">
              {dailyPinState.currentPin}
            </code>
            <span className="min-w-0 flex-1 font-mono text-[10px] text-muted-foreground">
              live · rotates in {dailyPinState.hoursRemaining}h {dailyPinState.minutesRemaining}m
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(dailyPinState.currentPin ?? "");
                toast.success("Copied");
              }}
              aria-label="Copy active daily PIN"
              className="rounded-md border border-border p-1.5 text-muted-foreground hover:text-primary"
            >
              <Copy className="size-3.5" />
            </button>
          </div>
        )}

        {dailyPinState && !dailyPinState.currentPin && (
          <p className="mt-2 font-mono text-[10px] text-muted-foreground">
            {dailyPinState.isSet ? "previous PIN expired — rotate for a new one" : "no PIN generated yet"}
          </p>
        )}

        <button
          type="button"
          disabled={pinBusy}
          onClick={async () => {
            setPinBusy(true);
            try {
              const res = await generateDailyPin({});
              setDailyPin({ pin: res.pin, expiresAt: res.expiresAt });
              toast.success("Daily PIN ready to broadcast");
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Failed");
            } finally {
              setPinBusy(false);
            }
          }}
          className="mt-2 inline-flex items-center gap-2 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-50"
        >
          <Shield className="size-3.5" />
          {pinBusy ? "Rotating…" : "Generate / rotate daily PIN"}
        </button>

        {dailyPin && (
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-[var(--neon-2)]/40 bg-background px-3 py-2">
            <code className="font-mono text-2xl font-bold tracking-[0.4em] text-[var(--neon-2)]">
              {dailyPin.pin}
            </code>
            <span className="min-w-0 flex-1 font-mono text-[10px] text-muted-foreground">
              <PinExpiry
                key={`${dailyPin.pin}-${dailyPin.expiresAt}`}
                expiresAt={dailyPin.expiresAt}
              />
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(dailyPin.pin);
                toast.success("Copied");
              }}
              aria-label="Copy daily PIN"
              className="rounded-md border border-border p-1.5 text-muted-foreground hover:text-primary"
            >
              <Copy className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {history && history.length > 0 && (
        <div className="mt-4 space-y-1.5">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            recent links
          </p>
          {history.map((h) => (
            <div
              key={h._id}
              className="flex items-center justify-between rounded-lg border border-border/70 bg-card/50 px-3 py-1.5 font-mono text-[11px]"
            >
              <span className="text-muted-foreground">
                {timeAgo(h.createdAt)}
              </span>
              {h.redeemed ? (
                <span className="text-destructive">
                  burned · {h.redeemedTag ?? "unknown"}
                </span>
              ) : (
                <span className="text-primary">live · unredeemed</span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ── Promote a Co-Owner (Secondary Owner) ──────────────────────────
          This is the only place the role can be granted. It was missing
          entirely, so `createSecondaryOwner` had no caller and the role was
          unreachable without editing the database by hand. */}
      <div className="mt-5 border-t border-border pt-4">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <UserCog className="size-3.5 text-emerald-400" />
          Promote a Co-Owner
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Grants Secondary Admin powers: minting Pro referral links and
          quarantining accounts. Requires the Secondary Owner Creation PIN. The
          Co-Owner gets their own Owner Access PIN to authorize those actions.
        </p>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <input
            value={coTag}
            onChange={(e) => setCoTag(e.target.value)}
            placeholder="@target_tag"
            aria-label="Target account tag"
            className="rounded-lg border border-border bg-input px-3 py-2 text-sm outline-none focus:border-primary/60"
          />
          <input
            value={coPin}
            onChange={(e) => setCoPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            maxLength={4}
            placeholder="Promotion PIN (1395)"
            aria-label="Co-Owner Promotion PIN"
            className="rounded-lg border border-border bg-input px-3 py-2 font-mono text-sm outline-none focus:border-primary/60"
          />
        </div>
        <button
          type="button"
          data-fx="danger"
          disabled={coBusy || !coTag.trim() || coPin.length !== 4}
          onClick={async () => {
            setCoBusy(true);
            try {
              await createCoOwner({
                tag: coTag.trim(),
                promotionPin: coPin,
              });
              toast.success(`${coTag.trim()} is now a Co-Owner (Access PIN: 1395)`);
              setCoTag("");
              setCoPin("");
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Failed");
            } finally {
              setCoBusy(false);
            }
          }}
          className="mt-2 inline-flex items-center gap-2 rounded-lg border border-emerald-400/60 bg-emerald-400/10 px-3 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-400/20 disabled:opacity-50"
        >
          <UserCog className="size-3.5" />
          {coBusy ? "Promoting…" : "Grant Co-Owner"}
        </button>
      </div>

      {/* ── System-Wide API Key (Master Owner only) ──────────────────────
          The Master Owner can configure a global OpenAI/Gemini/Claude API key
          that all standard users and @Guest sessions use automatically.
          Keys are stored server-side in Convex — never exposed to regular users. */}
      <div className="mt-5 border-t border-border pt-4">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Lock className="size-3.5 text-primary" />
          System-Wide API Key
          <span className="font-mono text-[10px] text-muted-foreground">(Master Owner only)</span>
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Configure a global API key that all users and guest sessions route through.
          Currently supports OpenRouter (OpenAI/Gemini/Claude compatible).
        </p>

        <SystemApiKeyManager
          currentKey={systemOpenRouterKey}
          setKey={setSystemOpenRouterKey}
          removeKey={removeSystemOpenRouterKey}
          saving={apiSaving}
        />

        {keyOverview && (
          <div className="mt-3 space-y-1 rounded-xl border border-border bg-background/60 p-3 font-mono text-[10px] text-muted-foreground">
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
            <p className="pt-1 text-[9px] leading-4 normal-case tracking-normal">
              These keys are never sent to a member or a Co-Owner. Their
              settings only ever show whether an assistant is ready.
            </p>
          </div>
        )}
      </div>

      {/* ── Harrington AI master key (Master Owner only) ──────────────────
          Harrington runs on its own Google AI Studio credential, so it needs
          its own field — an OpenRouter key cannot serve it. Pro users inherit
          this key automatically; a Pro user can still override it in API
          Integrations → My AI keys. */}
      <div className="mt-5 border-t border-border pt-4">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Sparkles className="size-3.5 text-amber-400" />
          Harrington AI Master Key
          <span className="font-mono text-[10px] text-muted-foreground">(Master Owner only)</span>
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          The default key every Pro account&apos;s Harrington AI runs on. Stored
          server-side; hidden from members and Co-Owners.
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
    </section>
  );
}

/**
 * Hours-left label for a freshly minted daily PIN.
 *
 * `Date.now` is impure, so it lives in a lazy state initializer instead of the
 * render body; the caller remounts this component (via `key`) whenever a new
 * PIN is minted, so the number is always fresh when it matters.
 */
function PinExpiry({ expiresAt }: { expiresAt: number }) {
  const [hours] = useState(() =>
    Math.max(0, Math.floor((expiresAt - Date.now()) / 3_600_000)),
  );
  return <>expires in {hours}h</>;
}

/**
 * System-Wide API Key Manager — visible only to the Master Owner.
 * Provides UI for setting, viewing, and removing the global OpenRouter API key.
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
      await removeKey({});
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
            onClick={handleSave}
            className="shrink-0 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            {busy || saving ? "Saving…" : "Save Key"}
          </button>
        </div>
        {keyValue && !currentKey && (
          <p className="mt-1.5 text-[10px] text-muted-foreground">
            Key will be stored server-side. Only the Master Owner can view or remove it.
          </p>
        )}
      </div>

      {/* Remove button (only when key is set) */}
      {currentKey && (
        <button
          type="button"
          disabled={busy || saving}
          onClick={handleRemove}
          className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-1.5 font-mono text-xs text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-40"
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

