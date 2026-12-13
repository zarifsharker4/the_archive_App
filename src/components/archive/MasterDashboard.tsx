import { useAction, useMutation, useQuery } from "convex/react";
import {
  Archive,
  BarChart3,
  BookOpen,
  Brain,
  ChevronRight,
  Coins,
  Crown,
  Eye,
  Flame,
  FlaskConical,
  KeyRound,
  Megaphone,
  Music4,
  Palette,
  Radio,
  RotateCcw,
  Shield,
  Smartphone,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserX,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getFxEngine } from "@/lib/audio-fx";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { HellfirePanel } from "@/components/archive/HellfirePanel";
import { LighthouseBeacon } from "@/components/archive/LighthouseBeacon";
import {
  BeyondGateManifestoCard,
  BeyondGateMusicCard,
  DeploymentResetCard,
  FooterCreditsCard,
  MasterKeySection,
  StandardUserModeSwitch,
} from "@/components/archive/MasterControls";
import { MasterControlsAdStudio } from "@/components/archive/MasterControlsAdStudio";
import { MasterVoiceControls } from "@/components/archive/MasterVoiceControls";
import { LogoManager } from "@/components/archive/LogoManager";
import { MasterMemberAdmin } from "@/components/archive/MasterMemberAdmin";
import { VecnaControlCard } from "@/components/archive/VecnaControlCard";
import { VecnaLinkCard } from "@/components/archive/VecnaLinkCard";
import { Vecna001TestBench } from "@/components/archive/Vecna001TestBench";
import { ThemeCustomizer } from "@/components/archive/ThemeCustomizer";
import { DungeonMasterDailyPin } from "@/components/archive/DungeonMasterDailyPin";
import {
  DungeonMasterCoinsCard,
  MasterMusicCard,
} from "@/components/archive/MasterEconomy";

/**
 * Dungeon Master Dashboard (Section 3) — the bundle of Hellfire controls,
 * quarantine recovery, premium policing and the master toolbelt.
 *
 * The Quarantined Trash bin + Premium Members panel. When a Secondary Owner
 * wipes an account it is *quarantined*, not destroyed. Only the Master
 * (@Zarif_Sarker) can see these lists and take action.
 */
import { TagPinManager } from "@/components/archive/TagPins";
import { MasterSector } from "@/components/archive/MasterSector";

function TagPinsSection() {
  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="text-base font-semibold">Tag Pins</h2>
      <p className="mt-1 mb-3 text-xs text-muted-foreground">
        Bind numeric PINs to @tags — a project's secret keypad reveals the bound
        tag. Management lives here now; regular members create entries for their
        own tags from the tools grid.
      </p>
      <TagPinManager />
    </section>
  );
}
export function MasterDashboard() {
  const quarantined = useQuery(api.hellfire.listQuarantined);
  const restore = useAction(api.hellfire.restoreAccount);
  const purge = useAction(api.hellfire.hellfireWipe);
  const premiumMembers = useQuery(api.referrals.listPremiumMembers);
  const premiumCount = useQuery(api.referrals.premiumMemberCount);
  const revokePremium = useMutation(api.referrals.revokePremium);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restored, setRestored] = useState<string | null>(null);
  const [revoked, setRevoked] = useState<string | null>(null);

  const onRestore = async (tag: string) => {
    setBusy(tag);
    setError(null);
    setRestored(null);
    try {
      await restore({ tag });
      setRestored(tag);
      getFxEngine().play("switch");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Restore failed");
      getFxEngine().play("danger");
    } finally {
      setBusy(null);
    }
  };

  const onRevoke = async (userId: string, tag: string) => {
    setBusy(tag);
    setError(null);
    setRevoked(null);
    try {
      await revokePremium({ userId: userId as Id<"users"> });
      setRevoked(tag);
      getFxEngine().play("danger");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Revoke failed");
      getFxEngine().play("danger");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-3 pb-10 pt-4">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Crown className="size-5 text-primary" />
          Master Controls
        </h1>
        <p className="mt-0.5 text-xs text-muted-foreground">
          The Ascendant Directive · restricted to @Zarif_Sarker
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Every master-privilege surface lives here and only here: Pro / Ultra
          links and PINs (inside Ad Studio), member tags, restrict/ban controls,
          Co-Owner promotion, the theme customizer/renamer, the Hellfire wipe
          engine, Tag Pins, system-wide API keys and the display commands.
          Turning to standard user mode leaves this panel behind — Settings then
          renders exactly like a normal account&apos;s settings.
        </p>
      </header>

      {/* ── Sector 1 · Role & Session ──────────────────────────────────────── */}
      <MasterSector
        id="sector-role"
        title="Role & Session"
        hint="Standard user mode · how privileges apply"
        icon={Shield}
        count={1}
        defaultOpen
      >
        <StandardUserModeSwitch />
      </MasterSector>

      {/* Master-only surfaces moved out of The Grid: the Discord bridge,
          analytics and trash/quarantine now live behind this panel instead of
          sitting among the member tiles. */}
      <section className="glass rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Crown className="size-4 text-[var(--neon-2)]" /> Master-only surfaces
        </h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          These entries no longer appear in The Grid for any account. Each
          destination re-checks the Dungeon Master tag server-side.
        </p>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <Link
            to="/dashboard/vecna"
            className="flex items-center gap-2 rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 px-3 py-2 transition-colors hover:bg-[var(--neon-2)]/10"
          >
            <Eye className="size-4 shrink-0 text-[var(--neon-2)]" />
            <span className="min-w-0 flex-1 truncate text-xs font-semibold">
              Discord bridge &amp; media
            </span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </Link>
          <Link
            to="/dashboard/modules/analytics"
            className="flex items-center gap-2 rounded-xl border border-border px-3 py-2 transition-colors hover:border-primary/50"
          >
            <BarChart3 className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate text-xs font-semibold">
              Analytics &amp; performance
            </span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </Link>
          <Link
            to="/dashboard/modules/logs"
            className="flex items-center gap-2 rounded-xl border border-border px-3 py-2 transition-colors hover:border-primary/50"
          >
            <Trash2 className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate text-xs font-semibold">
              Trash &amp; quarantine
            </span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </Link>
        </div>
      </section>

      {/* ── Vecna · the Android app's link ───────────────────────────────────
          The only Vecna entry point in Master Controls: connection state, the
          link token, the two roles, the permission queue and the download
          button. The old in-app switch and Discord bridge panel stay below in
          Signals & Broadcasts, untouched, because that panel is also the
          bridge's own console. */}
      <MasterSector
        id="sector-vecna"
        title="Vecna"
        hint="Android link · token · roles · permission queue · Checkout"
        icon={Smartphone}
        count={1}
        accent="pink"
        defaultOpen
      >
        <VecnaLinkCard />
      </MasterSector>

      {/* ── Sectors 2–15 · every control, grouped and collapsible ─────────────
          Nothing was removed: each entry below is the same component as before,
          now reachable through one dropdown header. */}
      <MasterSector
        id="sector-ai"
        title="AI & Models"
        hint="Henderson · Harrington · Archive · 404 · system keys"
        icon={Sparkles}
        count={1}
      >
        <MasterKeySection />
      </MasterSector>

      {/* The remodeled OpenUltron: a master-only bench, isolated from every
          member flow and from the existing Vecna. */}
      <MasterSector
        id="sector-vecna001"
        title="Vecna001 test bench"
        hint="Remodeled OpenUltron · permissions · key pool · capability tests"
        icon={FlaskConical}
        count={1}
      >
        <Vecna001TestBench />
      </MasterSector>

      <MasterSector
        id="sector-ads"
        title="Ads & Monetization"
        hint="Ad studio · slots · Pro and Ultra issuance"
        icon={Megaphone}
        count={1}
        accent="pink"
      >
        <MasterControlsAdStudio />
      </MasterSector>

      <MasterSector
        id="sector-users"
        title="Users & Roles"
        hint="Member list · restrict, ban and Co-Owner promotion"
        icon={Users}
        count={1}
      >
        <MasterMemberAdmin />
      </MasterSector>

      <MasterSector
        id="sector-invitations"
        title="Invitations & Access"
        hint="Daily Dungeon Master PIN · Tag Pins"
        icon={KeyRound}
        count={2}
      >
        <DungeonMasterDailyPin />
        <TagPinsSection />
      </MasterSector>

      <MasterSector
        id="sector-coins"
        title="Coins & Economy"
        hint="Coin issue rules · balances · reward settings"
        icon={Coins}
        count={1}
      >
        <DungeonMasterCoinsCard />
      </MasterSector>

      <MasterSector
        id="sector-workspace"
        title="Workspace, Voice & Learn"
        hint="Voice controls · Learn pass behaviour"
        icon={Brain}
        count={1}
      >
        <MasterVoiceControls />
      </MasterSector>

      <MasterSector
        id="sector-appearance"
        title="Themes & Appearance"
        hint="Theme customizer · logo manager"
        icon={Palette}
        count={2}
      >
        <ThemeCustomizer />
        <LogoManager />
      </MasterSector>

      <MasterSector
        id="sector-music"
        title="Music & Audio"
        hint="Per-UI music assignment · background playback"
        icon={Music4}
        count={1}
      >
        <MasterMusicCard />
      </MasterSector>

      <MasterSector
        id="sector-credits"
        title="Branding & Credits"
        hint="Footer author names · splash credit"
        icon={BookOpen}
        count={1}
      >
        <FooterCreditsCard />
      </MasterSector>

      <MasterSector
        id="sector-signals"
        title="Signals & Broadcasts"
        hint="Lighthouse beacon · Vecna control"
        icon={Radio}
        count={2}
        accent="pink"
      >
        <LighthouseBeacon />
        <VecnaControlCard />
      </MasterSector>

      <MasterSector
        id="sector-hellfire"
        title="Hellfire Wipe"
        hint="Permanent account wipe · PIN protected"
        icon={Flame}
        count={1}
        accent="pink"
      >
        <HellfirePanel />
      </MasterSector>

      <MasterSector
        id="sector-gate"
        title="Beyond The Gate"
        hint="Manifesto copy · bottom slot ad · background track"
        icon={Eye}
        count={2}
      >
        <BeyondGateManifestoCard />
        <BeyondGateMusicCard />
      </MasterSector>

      <MasterSector
        id="sector-moderation"
        title="Moderation & Lockdown"
        hint="Quarantine bin · premium grants · wipe rules"
        icon={ShieldAlert}
        count={4}
        accent="rose"
      >
      <section className="glass rounded-2xl p-4 sm:p-5">
        <div className="mb-1 flex items-center gap-2">
          <Trash2 className="size-4 text-primary" />
          <h2 className="text-base font-semibold">Quarantined Accounts</h2>
        </div>
        <p className="mb-4 text-xs text-muted-foreground">
          Accounts wiped by a Secondary Owner land here instead of being
          destroyed. Nothing has been deleted — restore returns the profile,
          credentials and every retained artifact exactly as they were.
        </p>

        {error && (
          <p className="mb-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        {restored && (
          <p className="mb-3 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs">
            Restored @{restored.replace(/^@/, "")}. They can sign in again.
          </p>
        )}

        {quarantined === undefined ? (
          <div className="space-y-2" aria-busy>
            {[0, 1].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : quarantined.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-10 text-center">
            <Archive className="size-6 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">The trash is empty</p>
            <p className="text-xs text-muted-foreground">
              Quarantined accounts will appear here for recovery.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {quarantined.map((q) => (
              <li
                key={`${q.tag}-${q.quarantinedAt}`}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card/60 p-3"
              >
                {q.image ? (
                  <img
                    src={q.image}
                    alt=""
                    className="size-10 shrink-0 rounded-full border border-border object-cover"
                  />
                ) : (
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-muted">
                    <UserX className="size-4 text-muted-foreground" aria-hidden />
                  </span>
                )}

                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">
                    {q.tag ?? "(untagged)"}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {q.email ?? "no email on file"}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground/80">
                    Quarantined {timeAgo(q.quarantinedAt)} ago
                    {q.quarantinedByTag ? ` by ${q.quarantinedByTag}` : ""}
                    {q.reason ? ` · ${q.reason}` : ""}
                  </span>
                  {/* Proof that restore has something to bring back. */}
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Retained: {q.retained.posts} drop{q.retained.posts === 1 ? "" : "s"}{", "}
                    {q.retained.messages} message{q.retained.messages === 1 ? "" : "s"}{", "}
                    {q.retained.burnNotes} note{q.retained.burnNotes === 1 ? "" : "s"}{", "}
                    {q.retained.voiceNotes} voice note{q.retained.voiceNotes === 1 ? "" : "s"}
                  </span>
                </span>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRestore(q.tag ?? "")}
                    disabled={busy === q.tag || !q.tag}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-xs font-medium transition-colors",
                      "hover:bg-primary/20 disabled:opacity-40",
                    )}
                  >
                    <RotateCcw className="size-3.5" aria-hidden />
                    {busy === q.tag ? "Restoring…" : "Restore"}
                  </button>
                  <button
                    type="button"
                    data-fx="danger"
                    onClick={async () => {
                      if (confirm(`Purge @{q.tag ?? ""} permanently? This hard-deletes the profile, credentials, sessions, local storage and IndexedDB, and removes them from every directory, DM list and feed. Type the owner access PIN 0101 to execute.`)) {
                        setBusy(q.tag);
                        setError(null);
                        try {
                          await purge({ tag: q.tag!, pin: "0101" });
                          getFxEngine().play("danger");
                        } catch (e) {
                          setError(e instanceof Error ? e.message : "Purge failed.");
                          getFxEngine().play("danger");
                        } finally {
                          setBusy(null);
                        }
                      }
                    }}
                    disabled={busy === q.tag || !q.tag}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs font-medium transition-colors",
                      "hover:bg-destructive/20 disabled:opacity-40",
                    )}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                    {busy === q.tag ? "Purging…" : "Purge (0101)"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Premium Members Panel (Section: Lifetime Premium Access) ──────────
          List all active premium users with revoke control. */}
      <section className="glass rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5">
        <div className="mb-1 flex items-center gap-2">
          <Users className="size-4 text-[var(--neon-2)]" />
          <h2 className="text-base font-semibold">
            Premium Members
            {premiumCount !== undefined && premiumCount > 0 && (
              <span className="ml-2 rounded-full bg-[var(--neon-2)]/20 px-2 py-0.5 font-mono text-[10px] text-[var(--neon-2)]">
                {premiumCount} active
              </span>
            )}
          </h2>
        </div>
        <p className="mb-4 text-xs text-muted-foreground">
          Active Premium members: lifetime One-Time Link grants and today&apos;s
          temporary PIN grants. A PIN grant expires on its own at the end of
          the UTC day; use &quot;Revoke&quot; to cancel a lifetime grant immediately.
        </p>

        {error && (
          <p className="mb-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        {revoked && (
          <p className="mb-3 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs">
            Premium revoked from @{revoked.replace(/^@/, "")}. They are now a free @guest.
          </p>
        )}

        {premiumMembers === undefined ? (
          <div className="space-y-2" aria-busy>
            {[0, 1].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : premiumMembers.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-10 text-center">
            <Shield className="size-6 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">No premium members yet</p>
            <p className="text-xs text-muted-foreground">
              Generate a referral link or daily PIN to start granting access.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {premiumMembers.map((m) => (
              <li
                key={m._id}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card/60 p-3"
              >
                {m.image ? (
                  <img
                    src={m.image}
                    alt=""
                    className="size-10 shrink-0 rounded-full border border-border object-cover"
                  />
                ) : (
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-muted">
                    <UserX className="size-4 text-muted-foreground" aria-hidden />
                  </span>
                )}

                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">
                    {m.tag ?? "(untagged)"}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {m.email ?? "no email on file"}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground/80">
                    Premium since {m.proUnlockedAt ? timeAgo(m.proUnlockedAt) : "unknown"}
                    {m.hasProPin ? " · PIN set" : " · no PIN"}
                  </span>
                </span>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRevoke(m._id, m.tag ?? "")}
                    disabled={busy === m._id}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs font-medium transition-colors",
                      "hover:bg-destructive/20 disabled:opacity-40",
                    )}
                  >
                    <X className="size-3.5" aria-hidden />
                    {busy === m._id ? "Revoking…" : "Revoke Premium"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── How premium access works ──────────────────────────────────────────── */}
      <section className="glass rounded-2xl p-4 sm:p-5">
        <div className="mb-1 flex items-center gap-2">
          <ShieldAlert className="size-4 text-primary" />
          <h2 className="text-base font-semibold">Premium Access Methods</h2>
        </div>
        <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground">
          <li>
            • <strong className="text-foreground">One-Time Link</strong> →
            One-on-one sharing. Single-use token that grants permanent /
            lifetime Pro and dies the moment it is redeemed.
          </li>
          <li>
            • <strong className="text-foreground">One-Time / Daily PIN</strong> →
            Batch / group sharing. The PIN lives for 24 hours; each redemption
            grants Pro only for that recipient&apos;s UTC day and then reverts
            to Standard automatically. Guest sessions can redeem it.
          </li>
          <li>
            • <strong className="text-foreground">Standard / Premium switch</strong> →
            Members park or resume the Pro toolset from Settings without losing
            their entitlement. Day-scoped grants still expire on schedule.
          </li>
        </ul>
      </section>

      <section className="glass rounded-2xl p-4 sm:p-5">
        <div className="mb-1 flex items-center gap-2">
          <ShieldAlert className="size-4 text-primary" />
          <h2 className="text-base font-semibold">How wipes resolve</h2>
        </div>
        <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground">
          <li>
            • <strong className="text-foreground">Secondary Owner wipe</strong> →
            quarantined. Signed out, hidden from every directory, DM and feed.
            Recoverable here.
          </li>
          <li>
            • <strong className="text-foreground">Master Hellfire wipe</strong> →
            absolute purge. Permanently destroyed, including credentials, so the
            email and @tag are free to re-register.
          </li>
          <li>
            • <strong className="text-foreground">Self-delete</strong> → the same
            absolute purge, run by the account itself.
          </li>
        </ul>
      </section>
      </MasterSector>

      <MasterSector
        id="sector-system"
        title="System & Maintenance"
        hint="Deployment reset · destructive actions"
        icon={Wrench}
        count={1}
        accent="rose"
      >
        <DeploymentResetCard />
      </MasterSector>
    </div>
  );
}