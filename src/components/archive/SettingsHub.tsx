import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  ChevronRight,
  Crown,
  Link2,
  Monitor,
  Music4,
  Palette,
  Plus,
  Repeat,
  Shield,
  Trash2,
  Type,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { UpsideDownView } from "@/components/archive/UpsideDownView";
import { NotesEngine } from "@/components/archive/NotesEngine";
import { Vault } from "@/components/archive/Vault";
import { LocalVault } from "@/components/archive/LocalVault";
import { NotificationEngine } from "@/components/archive/NotificationEngine";
import { VoiceNotebook } from "@/components/archive/VoiceNotebook";
import { isModuleHidden } from "@/lib/module-visibility";
import { AudioSettings } from "@/components/archive/AudioSettings";
import { CoOwnerWipePanel } from "@/components/archive/AccountPurge";
import { SignInCredentials } from "@/components/archive/SignInCredentials";
import { useAccounts } from "@/lib/account-context";
import { timeAgo } from "@/lib/format";
import { THEMES } from "@/lib/themes";
import { RoleBadge, SlotAvatar } from "./bits";
import { cn } from "@/lib/utils";

/**
 * Settings & Controls — the clean, streamlined per-user configuration panel.
 *
 * General preferences, UI options and standard adjustments only. Every
 * administrative surface permanently moved out:
 *   - Panic Lock was excised outright (Settings → Privacy Shield is gone; the
 *     feature has zero utility now).
 *   - Dungeon Master tools (Hellfire Wipe, Lighthouse beacon, Tag Pins, bulk Pro
 *     code/PIN issuance, system-wide API keys) live in /dashboard/master —
 *     Master Controls — reachable from the shell nav (owner only).
 *
 * The panel therefore renders identically for every account, including the
 * Dungeon Master in standard user mode: no administrative clutter can appear
 * here no matter who is signed in.
 */
/**
 * The four Settings-hub entries, in the mandated top-to-bottom order.
 *
 * Every target is an anchored section of the themes/music/UI/scaling module,
 * so a tap lands directly on the section instead of the top of a long page.
 */
const SETTINGS_HUB = [
  {
    to: "/dashboard/themes?section=themes",
    icon: Palette,
    title: "Themes",
    blurb: `${THEMES.length} palettes, applied instantly`,
  },
  {
    to: "/dashboard/themes?section=music",
    icon: Music4,
    title: "Music",
    blurb: "cloud audio vault + background playback",
  },
  {
    to: "/dashboard/themes?section=ui",
    icon: Monitor,
    title: "UI",
    blurb: "Right Side Up or the Upside Down",
  },
  {
    to: "/dashboard/themes?section=scaling",
    icon: Type,
    title: "Scaling Presets",
    blurb: "four global font-size presets",
  },
] as const;

export function SettingsHub() {
  const me = useQuery(api.referrals.me);
  const profile = useQuery(api.profile.getMe);
  type Mode = "standard" | "pro";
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
        <p className="mt-1 text-[11px] text-muted-foreground">
          personal preferences · {me?.isOwner ? "administrative tools live in Master Controls" : "no admin clutter"}
        </p>
        {/* Build stamp: proves at a glance which deployment is being viewed. */}
        <p className="mt-1 font-mono text-[10px] text-muted-foreground/70">
          build {__BUILD_STAMP__}
        </p>
      </header>

      {/* ── Settings hub — exactly four vertically stacked sections, in this
          order: Themes → Music → UI → Scaling Presets. Each button jumps to
          the matching section of the themes/music/UI/scaling module. ─────── */}
      <section className="space-y-2" aria-label="Settings hub">
        <h2 className="px-1 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
          settings hub
        </h2>
        {SETTINGS_HUB.map((item, index) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.title}
              to={item.to}
              className="glass flex cursor-pointer items-center gap-3 rounded-2xl p-3.5 transition-colors hover:border-primary/50"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{item.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {index + 1} · {item.blurb}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          );
        })}
      </section>

      {/* Email sign-in credentials — the PIN and Secret Word that let this
          account sign in without Google or GitHub. Editable at any time. */}
      <SignInCredentials />

      {/* Vault — the PIN-locked, IndexedDB file store lives here in Settings.
          Device-local by design: nothing in this section is uploaded. */}
      <LocalVault />

      {/* Dungeon Master tools live on their own route; this is the only door to
          them from Settings, and it renders for the owner only. */}
      {me?.isOwner && (
        <Link
          to="/dashboard/master"
          className="glass flex cursor-pointer items-center gap-3 rounded-2xl p-4 transition-colors hover:border-[var(--neon-2)]/50"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
            <Shield className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Master Controls</span>
            <span className="block text-xs text-muted-foreground">
                                Hellfire wipe · Tag Pins · Pro PINs &amp; links · API keys
            </span>
          </span>
        </Link>
      )}

      {/* Dual mode — a plain toggle. No PIN, no modal, no barrier: switching
          into Pro either opens the Pro panel directly (Premium active) or
          shows the redemption card. */}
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
            title="Use Premium"
            blurb={
              me?.proUnlocked
                ? "Premium unlocks the full Pro toolset, including Harrington AI."
                : "Locked. Redeem a referral link or a Pro PIN."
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

      {/* Section 5 — Saved Keys & Passwords */}
      <Vault />

      {/* Section 6 — Follow graph + Web Push */}
      <NotificationEngine />

      {/* Section 7 — Pro-exclusive voice notebook.
          Hidden exactly like Cerebro Studio: the entry disappears from Settings
          while the component, its route and every backend query stay intact
          (see `HIDDEN_MODULES` in `src/lib/module-visibility.ts`). */}
      {!isModuleHidden("voice") && <VoiceNotebook />}

      {/* Section 9 — burn notes. */}
      <NotesEngine />

      {/* Section 2 — ambient background audio + custom track link */}
      <AudioSettings />

      {/* Section 3 — co-owner quarantine wipe (Master + Secondary Owners) */}
      <CoOwnerWipePanel />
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
        "flex cursor-pointer items-start gap-3 rounded-2xl border p-4 text-left transition-all",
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
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
          >
            <Plus className="size-3" />
            Add current
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-primary px-3 py-1.5 font-mono text-[11px] font-bold text-primary-foreground transition-opacity hover:opacity-90"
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
                  "group relative flex cursor-pointer flex-col items-center gap-2 rounded-2xl border p-3 text-center transition-all",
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
                  className="absolute left-2 top-2 cursor-pointer rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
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
 * PIN input (and the referral-token input) inside Profile Settings,
 * without depending on the standard/pro mode toggle. Redeeming patches the user
 * in Convex, so `isPremium` flips reactively — no page reload required.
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
      setNotice({ kind: "ok", text: "Lifetime Premium activated. The full Pro toolset unlocks instantly." });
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
        Redeem a 4-digit Pro PIN or a referral token from the Dungeon Master to
        unlock Lifetime Premium instantly.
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
              className="flex-1 cursor-pointer rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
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
              className="cursor-pointer rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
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

/**
 * The Pro panel: one mode, no PIN barrier. A Premium account sees its Upside
 * Down timeline immediately; everyone else sees the redemption card only.
 */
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
        <Crown className="size-4 text-[var(--neon-2)]" />
        Lifetime Premium
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Premium gates the full Pro toolset, including Harrington AI. It is
        granted by a single-use referral link or by the
        Dungeon Master's 4-digit Pro PIN. No PIN setup follows a redemption — you
        never set a second Pro PIN.
      </p>

      {/* Redemption mode toggle */}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={() => setMode("link")}
          className={`cursor-pointer rounded-lg px-3 py-1.5 font-mono text-xs transition-colors ${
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
          className={`cursor-pointer rounded-lg px-3 py-1.5 font-mono text-xs transition-colors ${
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

      {/* 4-digit daily PIN input — visible on client side */}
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
              toast.success("Lifetime Premium unlocked — enjoy Pro");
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
          className="cursor-pointer rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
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
          <br />
          <span className="text-amber-400">●</span> Pro PIN: generated by the Dungeon Master, one person, one use
        </p>
      </div>

      <p className="mt-2 font-mono text-[10px] text-muted-foreground">
        Tip: opening <Link className="text-primary underline" to="/unlock?token=…">/unlock?token=…</Link>{" "}
        works too — the token is filled in for you.
      </p>
    </section>
  );
}

