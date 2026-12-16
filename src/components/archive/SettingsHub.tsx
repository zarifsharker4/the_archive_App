import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  ArrowUpRight,
  ChevronRight,
  Crown,
  Link2,
  Monitor,
  MoonStar,
  Music4,
  Palette,
  Plus,
  Repeat,
  RotateCcw,
  Shield,
  Sparkles,
  Timer,
  Trash2,
  Type,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { UpsideDownView } from "@/components/archive/UpsideDownView";
import { NotesEngine } from "@/components/archive/NotesEngine";
import { Vault } from "@/components/archive/Vault";
import { NotificationEngine } from "@/components/archive/NotificationEngine";
import { VoiceNotebook } from "@/components/archive/VoiceNotebook";
import { isModuleHidden } from "@/lib/module-visibility";
import { CoOwnerWipePanel } from "@/components/archive/AccountPurge";
import { DeviceGuardPanel } from "@/components/archive/DeviceGuard";
import { GhostSettingsEntry } from "@/components/archive/GhostPanel";
import { AppVersionCard } from "@/components/archive/AppUpdateNotice";
import { PlanPerksCard } from "@/components/archive/PlanPerks";
import { useAccounts } from "@/lib/account-context";
import { timeAgo } from "@/lib/format";
import { THEMES, themeMeta } from "@/lib/themes";
import {
  EXPERIENCES,
  getActiveExperience,
  resetExperienceToDefault,
  subscribeExperience,
} from "@/lib/experiences";
import { getExperienceAudio } from "@/lib/experience-audio";
import { useTheme } from "@/lib/theme-provider";

import { RoleBadge, SlotAvatar } from "./bits";
import { ZGuideSettings } from "./ZGuide";
import { cn } from "@/lib/utils";

/**
 * Settings & Controls — the clean, streamlined per-user configuration panel.
 *
 * General preferences, UI options, the Standard / Premium tier switch and the
 * Pro redemption card only. Every administrative surface lives elsewhere:
 *   - Dungeon Master tools (Hellfire Wipe, Lighthouse beacon, Tag Pins, Pro
 *     issuance, system-wide API keys, manifesto/music) live in
 *     /dashboard/master — Master Controls — reachable from the shell nav
 *     (owner only).
 *   - The old "Audio Command" module/panel was removed from Settings. Ambient
 *     playback is still controlled by the mute control in the shell header;
 *     Settings no longer carries a duplicated audio console.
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

type TierMode = "standard" | "premium";

const MODE_KEY = "archive.mode";
const EXPIRY_HINT_KEY = "archive.pro.expiry";

function readStoredMode(): TierMode {
  try {
    return localStorage.getItem(MODE_KEY) === "pro" ? "premium" : "standard";
  } catch {
    return "standard";
  }
}

function writeStoredMode(mode: TierMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode === "premium" ? "pro" : "standard");
  } catch {
    /* private mode */
  }
}

function rememberExpiry(expiresAt: number | null | undefined): void {
  try {
    if (expiresAt === null || expiresAt === undefined) {
      localStorage.setItem(EXPIRY_HINT_KEY, "lifetime");
    } else {
      localStorage.setItem(EXPIRY_HINT_KEY, String(expiresAt));
    }
  } catch {
    /* private mode */
  }
}

function formatRemaining(ms: number): string {
  const totalMinutes = Math.max(0, Math.ceil(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** A live clock so a day-scoped grant flips back the moment it expires,
 *  without waiting for a database change (Convex does not tick on time). */
function useClock(intervalMs = 15000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function SettingsHub() {
  const me = useQuery(api.referrals.me);
  const profile = useQuery(api.profile.getMe);
  const setProMode = useMutation(api.referrals.setProMode);
  const [mode, setMode] = useState<TierMode>(readStoredMode);
  const [notice, setNotice] = useState<string | null>(null);
  const now = useClock();
  const syncedRef = useRef(false);
  const wasPremiumRef = useRef(false);

  const expiresAt = me?.proExpiresAt ?? null;
  const premiumActive =
    !!me?.isPremium && (expiresAt === null || expiresAt > now);
  const temporary = premiumActive && expiresAt !== null;

  // Keep the signed-in account in the switcher registry.
  useEffect(() => {
    if (me?.ownerId) {
      import("@/lib/accounts").then(({ addAccount }) =>
        addAccount(me.ownerId!, me.tag ?? "anonymous"),
      );
    }
  }, [me?.ownerId, me?.tag]);

  // Adopt the persisted account preference the first time the row arrives.
  useEffect(() => {
    if (syncedRef.current || me === undefined) return;
    syncedRef.current = true;
    const next: TierMode = premiumActive
      ? me.proMode === "standard"
        ? "standard"
        : "premium"
      : "standard";
    setMode(next);
    writeStoredMode(next);
    if (premiumActive) wasPremiumRef.current = true;
  }, [me, premiumActive]);

  // Automatic switch-back: a temporary PIN grant that has ended returns the
  // panel to Standard and says so, instead of leaving the UI on Premium.
  useEffect(() => {
    if (premiumActive) {
      wasPremiumRef.current = true;
      return;
    }
    if (!wasPremiumRef.current) return;
    wasPremiumRef.current = false;
    setMode("standard");
    writeStoredMode("standard");
    setNotice(
      "Temporary Pro has ended for today. The account is back on Standard — redeem a fresh PIN or link to continue.",
    );
    try {
      localStorage.removeItem(EXPIRY_HINT_KEY);
    } catch {
      /* private mode */
    }
  }, [premiumActive]);

  const pick = async (next: TierMode) => {
    setNotice(null);
    setMode(next);
    writeStoredMode(next);
    if (!me) return;

    if (next === "standard") {
      // Park the Pro toolset but keep the grant intact.
      if (me.isOwner || me.isProActive) {
        try {
          await setProMode({ mode: "standard" });
        } catch {
          /* the local switch still renders correctly; the server retries on reload */
        }
      }
      return;
    }

    if (!premiumActive) {
      setNotice(
        me.isGuest
          ? "Premium needs today's One-Time / Daily PIN. Enter it below — guests can hold day-scoped Pro."
          : "Premium is not active yet. Redeem a permanent One-Time Link or today's One-Time / Daily PIN below.",
      );
      return;
    }

    try {
      const result = await setProMode({ mode: "premium" });
      if (!result.ok) setNotice(result.error);
    } catch {
      /* local switch is already applied */
    }
  };

  const tierLabel = me?.isOwner
    ? "Dungeon Master"
    : premiumActive
      ? temporary
        ? "Premium · today"
        : "Premium · lifetime"
      : "Standard";

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-3 pb-8 pt-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
          <span>{me?.tag ?? "…"}</span>
          <RoleBadge user={me ? { ...me, role: profile?.role } : null} />
          <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-widest">
            {tierLabel}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          personal preferences ·{" "}
          {me?.isOwner
            ? "administrative tools live in Master Controls"
            : "no admin clutter"}
        </p>
        {/* Build stamp: proves at a glance which deployment is being viewed. */}
        <p className="mt-1 font-mono text-[10px] text-muted-foreground/70">
          build {__BUILD_STAMP__}
        </p>
      </header>

      {/* Very top of Settings: the ordinary Nina Project shortcut, with the
          Pro / Ultra-only ghost trigger tucked beneath it. Standard accounts
          never see the trigger, so they cannot enter the stealth partition. */}
      <GhostSettingsEntry me={me} />

      {/* Upside Mirror — the shadow profile that sits beside the standard one. */}
      <Link
        to="/dashboard/mirror"
        className="glass flex cursor-pointer items-center gap-3 rounded-2xl p-3.5 transition-colors hover:border-[var(--neon-2)]/50"
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <MoonStar className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Upside Mirror</span>
          <span className="block truncate text-xs text-muted-foreground">
            shadow profile · switch faces without touching records
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>

      {/* About — the running Android build, the published build and the
          download link. Renders only inside the APK. */}
      <AppVersionCard />

      {/* Reset to Default — only while one of the ten specialised UIs is
          active. Restores that UI's dedicated theme and its default background
          music in one tap. */}
      <ResetToDefaultCard />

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

      {/* Z guide — one row, on by default, saved with the account. */}
      <ZGuideSettings />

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
              Hellfire wipe · Tag Pins · One-Time Links &amp; PINs · API keys ·
              Manifesto
            </span>
          </span>
        </Link>
      )}

      {/* ── Tier switcher — Standard / Premium. A Premium grant is never
          consumed by switching: Standard parks the toolset, Premium resumes it.
          A temporary PIN grant auto-reverts to Standard when its day ends. ── */}
      <section className="space-y-3" aria-label="Account tier">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">Tier</h2>
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            standard / premium
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <ModeCard
            active={mode === "standard"}
            onClick={() => void pick("standard")}
            icon={Users}
            title="Standard"
            blurb="The free archive — every non-Pro surface, unlimited account switching."
            accent="cyan"
          />
          <ModeCard
            active={mode === "premium"}
            onClick={() => void pick("premium")}
            icon={Shield}
            title="Premium"
            blurb={
              premiumActive
                ? temporary
                  ? `Pro is active today · ends in ${formatRemaining((expiresAt ?? now) - now)}.`
                  : "Pro is active permanently — the full Pro toolset."
                : me?.isGuest
                  ? "Locked. Redeem today's One-Time / Daily PIN below — guests are supported."
                  : "Locked. Redeem a One-Time Link (lifetime) or today's PIN."
            }
            accent="pink"
          />
        </div>

        <p className="px-1 text-[11px] text-muted-foreground">
          {premiumActive
            ? temporary
              ? `Temporary Pro from a One-Time / Daily PIN expires ${new Date(expiresAt ?? now).toUTCString()}. The account then switches back to Standard automatically.`
              : "Lifetime Pro from a permanent One-Time Link. Switching to Standard keeps the grant; Premium resumes it."
            : "Premium is granted by a permanent One-Time Link or a day-scoped One-Time / Daily PIN. No second PIN is ever required."}
        </p>

        {notice && (
          <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 font-mono text-[11px] text-amber-200">
            {notice}
          </p>
        )}
      </section>

      {/* Plan & Perks — Free / Pro / Ultra, today's ad budget and skips, the
          Connect Card placeholder and the link-only invitation note. */}
      <PlanPerksCard />

      {mode === "standard" ? (
        <AccountSwitcher currentId={me?.ownerId} currentTag={me?.tag} />
      ) : (
        <ProPanel
          unlocked={premiumActive}
          onActivated={() => {
            setMode("premium");
            writeStoredMode("premium");
            wasPremiumRef.current = true;
            setNotice(null);
          }}
        />
      )}

      {/* Devices — the Demogorgon / Mind Flayer multi-device guard. Hidden for
          Free and guest sessions; the component itself re-checks the tier. */}
      <DeviceGuardPanel />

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

      {/* Section 3 — co-owner quarantine wipe (Master + Secondary Owners) */}
      <CoOwnerWipePanel />

      {/* Security System — read-only A_ccount counts, Dungeon Master only. */}
      {me?.isOwner && <SecuritySystemPanel />}
    </div>
  );
}

/**
 * Security System — read-only A_ccount counts for the Dungeon Master.
 * The Convex query re-checks the owner tag and returns `null` for anyone else.
 */
function SecuritySystemPanel() {
  const stats = useQuery(api.accountAuth.accountSecurityStats, {});
  if (stats === null) return null;

  const rows: [string, number | string][] = stats
    ? [
        ["Total A_ccounts", stats.total],
        ["Signed in · last 7 days", stats.active7],
        ["Signed in · last 30 days", stats.active30],
        ["Inactive · 30+ days or never", stats.inactive],
        ["Disabled", stats.disabled],
        ["Linked to Archive", stats.linkedArchive],
        ["Linked to Vecna", stats.linkedVecna],
      ]
    : [];

  return (
    <section className="glass rounded-2xl p-4 sm:p-5" aria-label="Security System">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Shield className="size-4 text-primary" />
        Security System
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">Only you can see this.</p>
      {!stats ? (
        <p className="mt-3 font-mono text-[11px] text-muted-foreground">Loading…</p>
      ) : (
        <>
          <div className="mt-3 overflow-hidden rounded-xl border border-border">
            {rows.map(([label, value]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-3 border-b border-border/60 px-3 py-2 text-xs last:border-b-0"
              >
                <span className="text-muted-foreground">{label}</span>
                <span className="font-mono font-semibold">{value}</span>
              </div>
            ))}
          </div>
          {stats.newestSignIns.length > 0 && (
            <div className="mt-3">
              <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                Newest sign-ins
              </p>
              <ul className="mt-1.5 space-y-1">
                {stats.newestSignIns.map((row) => (
                  <li
                    key={`${row.email}-${row.at}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-1.5 font-mono text-[11px]"
                  >
                    <span className="min-w-0 truncate">{row.email}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {new Date(row.at).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Contextual "Reset to Default" card.
 *
 * Rendered only when a specialised UI is active. It restores that UI's
 * dedicated default theme (dropping any normal-theme override) and returns its
 * background music to the default assignment.
 */
function ResetToDefaultCard() {
  const { setTheme } = useTheme();
  const active = useSyncExternalStore(
    subscribeExperience,
    getActiveExperience,
    () => null,
  );
  const def = EXPERIENCES.find((experience) => experience.id === active);
  if (!def) return null;
  const meta = themeMeta(def.theme);

  return (
    <section className="glass rounded-2xl border-primary/40 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <RotateCcw className="size-4 text-primary" />
        Reset to Default
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{def.name}</span> is the
        active UI. Reset it to restore its dedicated theme (
        <span className="font-mono text-[11px]">{meta.label}</span>) and its
        default background music.
      </p>
      <button
        type="button"
        onClick={() => {
          const restored = resetExperienceToDefault(def.id);
          if (!restored) return;
          setTheme(restored.theme);
          void getExperienceAudio().revertToDefault(restored.id);
          toast.success(`${restored.name} restored to its default theme`);
        }}
        className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
      >
        <RotateCcw className="size-3.5" />
        Reset {def.name} to default
      </button>
    </section>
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
 * Premium tier panel — one clean surface for the whole Pro model.
 *
 * It shows the live grant (lifetime, today-only or none) and exposes exactly
 * two redemption inputs:
 *
 *   - One-Time / Daily PIN — four digits, works for guests and full accounts,
 *     grants Pro only for the current UTC day and then reverts to Standard.
 *   - One-Time Link — the permanent / lifetime grant, consumed on first use
 *     and never reusable across accounts.
 */
export function ProPanel({
  unlocked,
  onActivated,
}: {
  unlocked?: boolean;
  onActivated?: () => void;
}) {
  const me = useQuery(api.referrals.me);
  const redeem = useMutation(api.referrals.redeemPremium);
  const setProMode = useMutation(api.referrals.setProMode);
  const now = useClock();
  const [pin, setPin] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<"pin" | "link" | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null,
  );

  const expiresAt = me?.proExpiresAt ?? null;
  const livePremium =
    !!me?.isPremium && (expiresAt === null || expiresAt > now);
  const active = unlocked ?? (me ? me.isProActive && livePremium : false);
  const temporary = livePremium && expiresAt !== null;

  const submit = async (kind: "pin" | "link") => {
    if (busy) return;
    const code = kind === "pin" ? pin : link.trim();
    if (kind === "pin" && code.length !== 4) return;
    if (kind === "link" && code.length < 16) return;

    setBusy(kind);
    setNotice(null);
    try {
      const result = await redeem({ code });
      if (!result.ok) {
        setNotice({ kind: "err", text: result.error });
        return;
      }
      setPin("");
      setLink("");
      const grantExpiresAt = result.expiresAt ?? null;
      rememberExpiry(grantExpiresAt);
      writeStoredMode("premium");
      setNotice({
        kind: "ok",
        text:
          result.method === "referral_link"
            ? "One-Time Link redeemed. Lifetime Premium is active on this account."
            : `Today's PIN accepted. Pro is active until ${new Date(
                grantExpiresAt ?? Date.now(),
              ).toUTCString()} and then switches back to Standard automatically.`,
      });
      // The redemption already persisted Premium mode server-side; reflect it
      // locally so the Pro surface opens immediately.
      if (me?.isOwner === false) {
        try {
          await setProMode({ mode: "premium" });
        } catch {
          /* redemption already set proMode = premium server-side */
        }
      }
      onActivated?.();
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not redeem that code.",
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="space-y-3">
      <div className="glass rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Crown className="size-4 text-[var(--neon-2)]" />
            Premium tier
          </h2>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest",
              active
                ? "bg-[var(--neon-2)]/20 text-[var(--neon-2)]"
                : "border border-border text-muted-foreground",
            )}
          >
            {active ? "active" : "not active"}
          </span>
          {livePremium && (
            <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
              <Timer className="size-3" aria-hidden />
              {temporary
                ? `${formatRemaining((expiresAt ?? now) - now)} left today`
                : "lifetime"}
            </span>
          )}
        </div>

        <p className="mt-1 text-xs text-muted-foreground">
          Premium unlocks Cerebro Studio, the Voice Notebook and the full Pro
          toolset. A One-Time Link is permanent; a One-Time / Daily
          PIN is day-scoped and switches the account back to Standard when the
          day ends.
        </p>

        {me?.isGuest && (
          <p className="mt-3 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 font-mono text-[10px] text-amber-200">
            Guest session · today&apos;s One-Time / Daily PIN works here and
            expires automatically. A permanent One-Time Link needs a full
            account.
          </p>
        )}

        {livePremium && !active && (
          <p className="mt-3 rounded-lg border border-border bg-muted/30 px-3 py-2 font-mono text-[10px] text-muted-foreground">
            A Premium grant is active but Standard mode is selected. Choose
            Premium above to reopen the Pro toolset.
          </p>
        )}
      </div>

      {active && <UpsideDownView />}

      {!active && (
        <div className="glass rounded-2xl p-4 sm:p-5">
          <h3 className="text-sm font-semibold">Redeem Pro access</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Two separate grants, two separate inputs. A permanent One-Time Link
            is lifetime and dies on first use; a One-Time / Daily PIN lasts only
            until the end of today (UTC). Both are validated and consumed by the
            backend.
          </p>

          <div className="mt-3 space-y-3">
            {/* One-Time / Daily PIN — guests and full accounts. */}
            <div className="rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--neon-2)]">
                  <Shield className="size-3.5" /> ONE-TIME / DAILY PIN
                </p>
                <span className="rounded-full border border-[var(--neon-2)]/50 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--neon-2)]">
                  day-scoped · guest ok
                </span>
              </div>
              <ul className="mt-1.5 space-y-0.5 text-[10px] leading-4 text-muted-foreground">
                <li>· Four digits from the Dungeon Master — one redemption per account.</li>
                <li>· Works on guest sessions and full accounts.</li>
                <li>· Pro ends at midnight UTC, then the account returns to Standard.</li>
              </ul>
              <div className="mt-2 flex gap-2">
                <input
                  value={pin}
                  onChange={(e) =>
                    setPin(e.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && pin.length === 4) {
                      e.preventDefault();
                      void submit("pin");
                    }
                  }}
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="••••"
                  aria-label="4-digit One-Time or Daily PIN"
                  className="w-24 rounded-lg border border-border bg-background px-3 py-2 text-center font-mono text-lg tracking-[0.4em] outline-none focus:border-[var(--neon-2)]"
                />
                <button
                  type="button"
                  disabled={busy !== null || pin.length !== 4}
                  onClick={() => void submit("pin")}
                  className="flex-1 cursor-pointer rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
                >
                  {busy === "pin" ? "Redeeming…" : "Redeem PIN"}
                </button>
              </div>
              <p className="mt-2 font-mono text-[10px] text-muted-foreground">
                Temporary: nothing here outlives today (UTC).
              </p>
            </div>

            {/* Permanent One-Time Link — full accounts only. */}
            <div className="rounded-xl border border-border bg-muted/20 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-primary">
                  <Link2 className="size-3.5" /> ONE-TIME LINK · LIFETIME
                </p>
                <span className="rounded-full border border-primary/50 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-primary">
                  permanent · single use
                </span>
              </div>
              <ul className="mt-1.5 space-y-0.5 text-[10px] leading-4 text-muted-foreground">
                <li>· Lifetime Pro on the redeeming account, until Premium is revoked.</li>
                <li>· Dies on first redemption — it can never be reused on another account.</li>
                <li>· Full accounts only; guest sessions must use today&apos;s PIN.</li>
              </ul>
              <div className="mt-2 flex gap-2">
                <input
                  value={link}
                  onChange={(e) => setLink(e.target.value.trim())}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && link.trim().length >= 16) {
                      e.preventDefault();
                      void submit("link");
                    }
                  }}
                  placeholder={
                    me?.isGuest
                      ? "Full account required"
                      : "Paste the One-Time Link or its token"
                  }
                  aria-label="One-Time Link token"
                  disabled={!!me?.isGuest}
                  className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={
                    busy !== null || link.trim().length < 16 || !!me?.isGuest
                  }
                  onClick={() => void submit("link")}
                  className="cursor-pointer rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
                >
                  {busy === "link" ? "Redeeming…" : "Redeem link"}
                </button>
              </div>
              <p className="mt-2 font-mono text-[10px] text-muted-foreground">
                Permanent · the grant stays after redeeming; Standard mode only parks it.
              </p>
            </div>
          </div>

          {notice && (
            <p
              role="status"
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

          <p className="mt-2 font-mono text-[10px] text-muted-foreground">
            Tip: opening{" "}
            <Link className="text-primary underline" to="/unlock">
              /unlock
            </Link>{" "}
            also accepts a link token or today&apos;s PIN.
          </p>
        </div>
      )}
    </section>
  );
}
