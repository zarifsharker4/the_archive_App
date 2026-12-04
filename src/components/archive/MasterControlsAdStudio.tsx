import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  BadgeCheck,
  Code2,
  Copy,
  CreditCard,
  Crown,
  Globe2,
  Mail,
  KeyRound,
  LayoutTemplate,
  Link2,
  Loader2,
  Megaphone,
  MonitorSmartphone,
  RotateCcw,
  Save,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Timer,
  Users2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AD_MODES,
  AD_SLOTS,
  AD_TIMER_SECONDS,
  FREE_CAP_MAX,
  FREE_CAP_MIN,
  PRO_DAILY_SKIPS,
  ULTRA_DAILY_SKIPS,
  applyDeliveryMode,
  checkBrandSafe,
  deliveryModeOf,
  normalizeAdConfig,
  type AdConfig,
  type AdMode,
  type AdPlacementConfig,
  type AdSlotId,
} from "@/lib/adManager";
import { cn } from "@/lib/utils";
import {
  AdCreative,
  setAdPreviewEnabled,
  useAdPreviewEnabled,
} from "@/components/archive/AdSlots";

/**
 * Master Controls → Ad Studio & Ad Settings.
 *
 * Everything the Dungeon Master needs, in one place, with no runtime automation
 * behind it:
 *
 *   - one mode selector per placement plus a global default mode;
 *   - AdSense client + per-slot IDs, AdMob app/banner/interstitial IDs and a raw
 *     snippet box per placement, pasted and saved directly here;
 *   - the calibrated caps (Free 25–40, Pro 25, Ultra 25) and skip allowances
 *     (Pro 20, Ultra 35);
 *   - the Plan & Perks view (Free · Pro · Ultra) with a Connect Card placeholder;
 *   - link-only invitation minting (no PINs) and direct tier switching.
 *
 * Every save is re-checked server-side (`monetization.saveAdConfig`): owner
 * only, brand-safety scanned, caps clamped. Nothing is injected anywhere else.
 */

const inputClass =
  "mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";
const monoLabel =
  "font-mono text-[10px] uppercase tracking-widest text-muted-foreground";

const MODE_TONE: Record<AdMode, string> = {
  disabled: "border-border text-muted-foreground",
  "house-safe": "border-primary/50 text-primary",
  "adsense-code": "border-amber-400/50 text-amber-300",
  "admob-config": "border-emerald-400/50 text-emerald-300",
  "custom-snippet": "border-[var(--neon-2)]/50 text-[var(--neon-2)]",
};

export function MasterControlsAdStudio() {
  const record = useQuery(api.monetization.getAdConfig);
  const overview = useQuery(api.monetization.adOverview);
  const save = useMutation(api.monetization.saveAdConfig);
  const reset = useMutation(api.monetization.resetAdConfig);
  const mint = useMutation(api.monetization.mintInvite);
  const mintPin = useMutation(api.monetization.mintAccessPin);
  const revoke = useMutation(api.monetization.revokeInvite);
  const setPlan = useMutation(api.monetization.setUserPlan);

  const [draft, setDraft] = useState<AdConfig | null>(null);
  const [providerMode, setProviderMode] = useState<
    "adsense-code" | "admob-config" | "custom-snippet"
  >("adsense-code");
  const [previewPlatform, setPreviewPlatform] = useState<
    "web" | "desktop" | "mobile"
  >("web");
  const previewOn = useAdPreviewEnabled();
  const [busy, setBusy] = useState<"save" | "reset" | "invite" | "pin" | "plan" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const base = normalizeAdConfig(record?.config ?? null);
  const value: AdConfig = { ...base, ...(draft ?? {}) };
  const activePlacements: AdPlacementConfig[] = AD_SLOTS.map((slot) => {
    const fromValue = value.placements.find((p) => p.slot === slot.id);
    const fromBase = base.placements.find((p) => p.slot === slot.id)!;
    return { ...fromBase, ...(fromValue ?? {}), slot: slot.id };
  });

  const [invitePlan, setInvitePlan] = useState<
    "none" | "standard" | "pro" | "ultra" | "coowner"
  >("standard");
  const [inviteCoins, setInviteCoins] = useState(0);
  const [inviteUses, setInviteUses] = useState(1);
  const [inviteLabel, setInviteLabel] = useState("");
  const [freshInvite, setFreshInvite] = useState<{
    url: string;
    plan: string;
    coins: number;
  } | null>(null);
  const [freshPins, setFreshPins] = useState<Partial<Record<"pro" | "ultra", string>>>({});
  const [planTag, setPlanTag] = useState("");
  const [planChoice, setPlanChoice] = useState<"free" | "pro" | "ultra">("pro");
  const [cardNote, setCardNote] = useState<string | null>(null);

  const setField = <K extends keyof AdConfig>(key: K, next: AdConfig[K]) => {
    setDraft((prev) => ({ ...(prev ?? base), [key]: next }));
  };

  const setPlacement = (slot: AdSlotId, patch: Partial<AdPlacementConfig>) => {
    const next = activePlacements.map((placement) =>
      placement.slot === slot ? { ...placement, ...patch } : placement,
    );
    setDraft((prev) => ({ ...(prev ?? base), placements: next }));
  };

  const submit = async () => {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      // Local pre-flight so the owner sees the exact slot that failed before
      // the round trip; the backend repeats the same check as the authority.
      for (const placement of activePlacements) {
        const safety = checkBrandSafe(
          placement.code,
          placement.headline,
          placement.body,
          placement.ctaLabel,
        );
        if (!safety.safe) {
          const meta = AD_SLOTS.find((slot) => slot.id === placement.slot);
          throw new Error(
            `${meta?.label ?? placement.slot}: brand-safe policy rejected ${safety.reason}.`,
          );
        }
      }
      if (value.freeDailyCap < FREE_CAP_MIN || value.freeDailyCap > FREE_CAP_MAX) {
        throw new Error(`The Free cap must stay between ${FREE_CAP_MIN} and ${FREE_CAP_MAX}.`);
      }
      await save({
        enabled: value.enabled,
        globalMode: value.globalMode,
        adsenseClient: value.adsenseClient,
        adsenseSlotBanner: value.adsenseSlotBanner,
        adsenseSlotManifesto: value.adsenseSlotManifesto,
        adsenseSlotVideoExport: value.adsenseSlotVideoExport,
        adsenseSlotFileVault: value.adsenseSlotFileVault,
        admobAppId: value.admobAppId,
        admobBannerId: value.admobBannerId,
        admobInterstitialId: value.admobInterstitialId,
        customScriptUrl: value.customScriptUrl,
        freeDailyCap: value.freeDailyCap,
        proDailySkips: value.proDailySkips,
        ultraDailySkips: value.ultraDailySkips,
        placements: activePlacements.map((placement) => ({ ...placement })),
      });
      setDraft(null);
      toast.success("Ad Studio saved — every placement reads this configuration live");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the Ad Studio");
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
      toast.success("Ad Studio reset to the shipped defaults");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset the Ad Studio");
    } finally {
      setBusy(null);
    }
  };

  /**
   * Mint an invitation link from the form: grant tier, optional coin bonus,
   * use count and a note. `none` is a plain email/link invitation with no tier
   * grant and no bonus, so a standard invite never silently upgrades anyone.
   */
  const createInvite = async () => {
    if (busy) return;
    setBusy("invite");
    setError(null);
    try {
      const result = await mint({
        plan: invitePlan,
        maxUses: inviteUses,
        coinBonus: inviteCoins > 0 ? inviteCoins : undefined,
        label: inviteLabel.trim() || undefined,
      });
      const url = `${window.location.origin}/invite/${result.token}`;
      setFreshInvite({ url, plan: result.plan, coins: result.coinBonus });
      try {
        await navigator.clipboard.writeText(url);
        toast.success("Invitation link created and copied");
      } catch {
        toast.success("Invitation link created");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mint an invitation");
    } finally {
      setBusy(null);
    }
  };

  const createPin = async (plan: "pro" | "ultra") => {
    if (busy) return;
    setBusy("pin");
    setError(null);
    try {
      const result = await mintPin({ plan });
      setFreshPins((prev) => ({ ...prev, [plan]: result.pin }));
      try {
        await navigator.clipboard.writeText(result.pin);
        toast.success(`New ${plan.toUpperCase()} PIN ${result.pin} created and copied`);
      } catch {
        toast.success(`New ${plan.toUpperCase()} PIN ${result.pin} created`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create a PIN");
    } finally {
      setBusy(null);
    }
  };

  const switchPlan = async () => {
    if (busy || !planTag.trim()) return;
    setBusy("plan");
    setError(null);
    try {
      const result = await setPlan({ tag: planTag, plan: planChoice });
      toast.success(`${result.tag} is now ${result.plan.toUpperCase()}`);
      setPlanTag("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch that plan");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="glass space-y-5 rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5">
      <header className="flex flex-wrap items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <Megaphone className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">Ad Studio &amp; Ad Settings</h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Manual control over every placement, mode and code snippet. Paste
            AdSense / AdMob / custom code here and save — the app renders exactly
            this configuration and invents no ad network of its own. Dungeon
            Master and Co-Owner accounts are permanently exempt.
          </p>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
            status: {record === undefined
              ? "loading…"
              : record.isCustom
                ? `saved · ${record.updatedAt ? new Date(record.updatedAt).toLocaleString() : "just now"}${record.updatedBy ? ` by ${record.updatedBy}` : ""}`
                : "shipped defaults (nothing saved yet)"}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void submit()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            {busy === "save" ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
            {busy === "save" ? "Saving…" : "Save Ad Studio"}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void restoreDefaults()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-2 font-mono text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-40"
          >
            {busy === "reset" ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
            Reset
          </button>
        </div>
      </header>

      {error && (
        <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}

      {/* Master Ad Mode switch — ads render ONLY when this is on */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-3">
        <button
          type="button"
          role="switch"
          aria-checked={value.enabled}
          aria-label="Master Ad Mode"
          onClick={() => setField("enabled", !value.enabled)}
          className={cn(
            "relative h-7 w-14 shrink-0 cursor-pointer rounded-full border transition-colors",
            value.enabled
              ? "border-emerald-400/60 bg-emerald-400/25"
              : "border-border bg-muted",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 size-5 rounded-full transition-all",
              value.enabled
                ? "left-[2.1rem] bg-emerald-300"
                : "left-0.5 bg-muted-foreground",
            )}
          />
        </button>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Megaphone className="size-3.5 text-primary" /> Ad Mode {value.enabled ? "ON" : "OFF"}
          </p>
          <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
            {value.enabled
              ? "Live: each enabled placement below renders its configured ad. Dungeon Master and Co-Owner accounts stay completely ad-free."
              : "Off: no banner, overlay, export or vault ad renders anywhere and no impression is counted. Structural slots are preserved."}
          </p>
        </div>
        <span
          className={cn(
            "rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider",
            value.enabled
              ? "border-emerald-400/50 text-emerald-300"
              : "border-border text-muted-foreground",
          )}
        >
          {value.enabled ? "ads live" : "ads off"}
        </span>
      </div>

      {/* Delivery mode switch — House-Safe ⇄ Ad Provider */}
      <div className="rounded-xl border border-border bg-card/40 p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Megaphone className="size-3.5 text-primary" /> Delivery mode
        </p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
          Switch the whole Ad Studio between promoting The Archive itself and
          serving external provider units. The switch applies immediately to all
          four placements — no code edits.
        </p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {(
            [
              { id: "house-safe", label: "House-Safe Mode", hint: "The Archive promotes itself · clean cards · working Open action" },
              { id: "provider", label: "Ad Provider Mode", hint: "AdSense / AdMob / custom units · safe house fallback on no-fill" },
            ] as const
          ).map((mode) => {
            const active = deliveryModeOf(value) === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  if (mode.id === "house-safe") {
                    setDraft((prev) => applyDeliveryMode(prev ?? base, "house-safe"));
                  } else {
                    setDraft((prev) => applyDeliveryMode(prev ?? base, "provider", providerMode));
                  }
                }}
                className={cn(
                  "cursor-pointer rounded-lg border px-3 py-2 text-left transition-colors",
                  active
                    ? "border-primary/70 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
                )}
              >
                <span className="block font-mono text-[11px] font-bold uppercase">
                  {mode.label}
                </span>
                <span className="mt-0.5 block text-[10px] leading-4 opacity-80">
                  {mode.hint}
                </span>
              </button>
            );
          })}
        </div>

        {deliveryModeOf(value) === "provider" && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              provider
            </span>
            {(
              [
                ["adsense-code", "Google AdSense"],
                ["admob-config", "Google AdMob"],
                ["custom-snippet", "Custom snippet"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={providerMode === id}
                onClick={() => {
                  setProviderMode(id);
                  setDraft((prev) => applyDeliveryMode(prev ?? base, "provider", id));
                }}
                className={cn(
                  "cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors",
                  providerMode === id
                    ? "border-primary/60 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/40",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Master Owner preview */}
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 px-2.5 py-2">
          <button
            type="button"
            role="switch"
            aria-checked={previewOn}
            aria-label="Preview ads on the Master account"
            onClick={() => setAdPreviewEnabled(!previewOn)}
            className={cn(
              "relative h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors",
              previewOn
                ? "border-[var(--neon-2)]/60 bg-[var(--neon-2)]/25"
                : "border-border bg-muted",
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 size-4.5 rounded-full transition-all",
                previewOn
                  ? "left-[1.6rem] bg-[var(--neon-2)]"
                  : "left-0.5 bg-muted-foreground",
              )}
            />
          </button>
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[11px] font-semibold text-[var(--neon-2)]">
              Master Owner preview {previewOn ? "ON" : "OFF"}
            </p>
            <p className="text-[10px] leading-4 text-muted-foreground">
              Renders the live creative on this account without counting an
              impression or spending a skip. Co-Owners and members keep their
              normal exemption and caps.
            </p>
          </div>
        </div>
      </div>

      {/* Global mode */}
      <div className="rounded-xl border border-border bg-card/40 p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <ShieldCheck className="size-3.5 text-primary" /> Global default mode
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          The fallback every placement starts from. Each slot can still override
          it below. Brand-safe rules are enforced for every mode.
        </p>
        <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
          {AD_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              title={mode.hint}
              onClick={() => setField("globalMode", mode.id)}
              className={cn(
                "cursor-pointer rounded-lg border px-2 py-1.5 font-mono text-[10px] font-semibold transition-colors",
                value.globalMode === mode.id
                  ? "border-primary/70 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:border-primary/40",
              )}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>

      {/* Placement cards */}
      <div className="space-y-3">
        {AD_SLOTS.map((slotMeta) => {
          const placement = activePlacements.find((p) => p.slot === slotMeta.id)!;
          return (
            <div key={slotMeta.id} className="rounded-xl border border-border bg-card/40 p-3">
              <div className="flex flex-wrap items-start gap-2">
                <label className="flex min-w-0 flex-1 items-start gap-2">
                  <input
                    type="checkbox"
                    checked={placement.enabled}
                    onChange={(event) =>
                      setPlacement(slotMeta.id, { enabled: event.target.checked })
                    }
                    className="mt-0.5 size-4 accent-[var(--primary)]"
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                      {slotMeta.label}
                      {slotMeta.timed && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                          <Timer className="size-2.5" /> {AD_TIMER_SECONDS}s
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                      {slotMeta.where}
                    </span>
                  </span>
                </label>
                <span
                  className={cn(
                    "shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase",
                    placement.enabled
                      ? MODE_TONE[placement.mode]
                      : "border-border text-muted-foreground",
                  )}
                >
                  {placement.enabled ? placement.mode : "off"}
                </span>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
                {AD_MODES.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    title={mode.hint}
                    onClick={() => setPlacement(slotMeta.id, { mode: mode.id })}
                    className={cn(
                      "cursor-pointer rounded-lg border px-2 py-1.5 font-mono text-[10px] transition-colors",
                      placement.mode === mode.id
                        ? "border-primary/70 bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:border-primary/40",
                    )}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="block">
                  <span className={monoLabel}>House headline</span>
                  <input
                    value={placement.headline}
                    maxLength={120}
                    onChange={(event) =>
                      setPlacement(slotMeta.id, { headline: event.target.value })
                    }
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className={monoLabel}>House copy</span>
                  <input
                    value={placement.body}
                    maxLength={400}
                    onChange={(event) =>
                      setPlacement(slotMeta.id, { body: event.target.value })
                    }
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className={monoLabel}>CTA label</span>
                  <input
                    value={placement.ctaLabel}
                    maxLength={40}
                    onChange={(event) =>
                      setPlacement(slotMeta.id, { ctaLabel: event.target.value })
                    }
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className={monoLabel}>CTA destination (/path or https://)</span>
                  <input
                    value={placement.ctaHref}
                    onChange={(event) =>
                      setPlacement(slotMeta.id, { ctaHref: event.target.value })
                    }
                    placeholder="/dashboard"
                    className={inputClass}
                  />
                </label>
              </div>

              <label className="mt-2 block">
                <span className={monoLabel}>
                  Pasted ad code / unit config for this placement
                </span>
                <textarea
                  value={placement.code}
                  onChange={(event) =>
                    setPlacement(slotMeta.id, { code: event.target.value })
                  }
                  rows={3}
                  spellCheck={false}
                  placeholder={
                    placement.mode === "adsense-code"
                      ? "<ins class=\"adsbygoogle\" …> or a full AdSense <script> snippet"
                      : placement.mode === "admob-config"
                        ? "{ \"unit\": \"ca-app-pub-…/…\", \"format\": \"banner\" }"
                        : placement.mode === "custom-snippet"
                          ? "<div>…approved HTML/JS…</div>"
                          : "House-safe mode does not use code"
                  }
                  className={cn(inputClass, "font-mono text-[11px] leading-5")}
                />
              </label>
            </div>
          );
        })}
      </div>

      {/* Cross-platform appearance preview */}
      <div className="rounded-xl border border-primary/30 bg-card/40 p-3">
        <p className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <LayoutTemplate className="size-3.5 text-primary" /> Appearance preview
          <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase text-primary">
            {deliveryModeOf(value) === "house-safe" ? "house-safe" : "ad provider"}
          </span>
        </p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
          Exactly what the current draft renders across the four placements on
          web, desktop (Windows · Linux) and mobile (Android · iOS).
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(
            [
              ["web", "Web"],
              ["desktop", "Desktop · Windows / Linux"],
              ["mobile", "Mobile · Android / iOS"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={previewPlatform === id}
              onClick={() => setPreviewPlatform(id)}
              className={cn(
                "cursor-pointer rounded-lg border px-2.5 py-1 font-mono text-[10px] transition-colors",
                previewPlatform === id
                  ? "border-primary/60 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:border-primary/40",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          className={cn(
            "mt-2 rounded-xl border border-border bg-background/60 p-2",
            previewPlatform === "mobile" && "mx-auto max-w-xs",
          )}
        >
          {previewPlatform === "desktop" && (
            <div className="mb-2 flex items-center gap-1 rounded-t-lg border-b border-border pb-1.5">
              <span className="size-2 rounded-full bg-rose-400/70" />
              <span className="size-2 rounded-full bg-amber-400/70" />
              <span className="size-2 rounded-full bg-emerald-400/70" />
              <span className="ml-2 truncate font-mono text-[9px] text-muted-foreground">
                The Archive · desktop shell
              </span>
            </div>
          )}
          {previewPlatform === "mobile" && (
            <div className="mx-auto mb-2 h-1 w-12 rounded-full bg-muted-foreground/40" />
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {AD_SLOTS.map((slotMeta) => {
              const placement = activePlacements.find((p) => p.slot === slotMeta.id)!;
              return (
                <div
                  key={slotMeta.id}
                  className="rounded-lg border border-border/70 bg-card/50 p-2"
                >
                  <p className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                    {slotMeta.label}
                    {slotMeta.timed && (
                      <span className="rounded-full border border-border px-1 text-[8px]">
                        5s
                      </span>
                    )}
                  </p>
                  <div className="mt-1.5">
                    {placement.enabled ? (
                      <div className={cn(previewPlatform === "mobile" && "text-[11px]")}>
                        <AdCreative
                          config={value}
                          placement={placement}
                          compact={slotMeta.id !== "manifesto_inline"}
                        />
                      </div>
                    ) : (
                      <p className="rounded-lg border border-dashed border-border px-2 py-3 text-center font-mono text-[10px] text-muted-foreground">
                        slot off · nothing renders in this placement
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
          Free 25–40 ads/day · Pro 25 · Ultra 25 · skips Pro 20 / Ultra 35 ·
          Dungeon Master &amp; Co-Owner always ad-free.
        </p>
      </div>

      {/* AdSense + AdMob IDs */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-card/40 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Globe2 className="size-3.5 text-amber-300" /> Google AdSense
          </p>
          <label className="mt-2 block">
            <span className={monoLabel}>Client ID (ca-pub-…)</span>
            <input
              value={value.adsenseClient}
              onChange={(event) => setField("adsenseClient", event.target.value)}
              placeholder="ca-pub-0000000000000000"
              className={inputClass}
            />
          </label>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {(
              [
                ["adsenseSlotBanner", "Floating banner slot"],
                ["adsenseSlotManifesto", "Manifesto slot"],
                ["adsenseSlotVideoExport", "Video export slot"],
                ["adsenseSlotFileVault", "File vault slot"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="block">
                <span className={monoLabel}>{label}</span>
                <input
                  value={value[key]}
                  onChange={(event) => setField(key, event.target.value)}
                  placeholder="1234567890"
                  className={inputClass}
                />
              </label>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card/40 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Smartphone className="size-3.5 text-emerald-300" /> Google AdMob
          </p>
          <label className="mt-2 block">
            <span className={monoLabel}>App ID</span>
            <input
              value={value.admobAppId}
              onChange={(event) => setField("admobAppId", event.target.value)}
              placeholder="ca-app-pub-0000000000000000~0000000000"
              className={inputClass}
            />
          </label>
          <label className="mt-2 block">
            <span className={monoLabel}>Banner unit ID</span>
            <input
              value={value.admobBannerId}
              onChange={(event) => setField("admobBannerId", event.target.value)}
              placeholder="ca-app-pub-…/…"
              className={inputClass}
            />
          </label>
          <label className="mt-2 block">
            <span className={monoLabel}>Interstitial / rewarded unit ID</span>
            <input
              value={value.admobInterstitialId}
              onChange={(event) => setField("admobInterstitialId", event.target.value)}
              placeholder="ca-app-pub-…/…"
              className={inputClass}
            />
          </label>
        </div>
      </div>

      <label className="block rounded-xl border border-border bg-card/40 p-3">
        <span className={monoLabel}>Global custom ad script URL (optional)</span>
        <input
          value={value.customScriptUrl}
          onChange={(event) => setField("customScriptUrl", event.target.value)}
          placeholder="https://cdn.example.com/approved-ads.js"
          className={inputClass}
        />
        <span className="mt-1 block font-mono text-[10px] text-muted-foreground">
          Build-time fallbacks VITE_ADSENSE_* / VITE_ADMOB_* / VITE_CUSTOM_AD_SCRIPT_URL
          only fill fields left empty here.
        </span>
      </label>

      {/* Caps & skips */}
      <div className="rounded-xl border border-border bg-card/40 p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Timer className="size-3.5 text-primary" /> Calibrated daily caps &amp; instant skips
        </p>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className={monoLabel}>Free cap · {FREE_CAP_MIN}–{FREE_CAP_MAX}</span>
            <input
              type="number"
              min={FREE_CAP_MIN}
              max={FREE_CAP_MAX}
              value={value.freeDailyCap}
              onChange={(event) =>
                setField(
                  "freeDailyCap",
                  Math.max(
                    FREE_CAP_MIN,
                    Math.min(FREE_CAP_MAX, Number(event.target.value) || FREE_CAP_MIN),
                  ),
                )
              }
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className={monoLabel}>Pro cap (fixed)</span>
            <input value={25} readOnly aria-readonly className={cn(inputClass, "opacity-70")} />
          </label>
          <label className="block">
            <span className={monoLabel}>Ultra cap (fixed)</span>
            <input value={25} readOnly aria-readonly className={cn(inputClass, "opacity-70")} />
          </label>
          <label className="block">
            <span className={monoLabel}>Pro instant skips</span>
            <input
              type="number"
              min={0}
              max={200}
              value={value.proDailySkips}
              onChange={(event) => setField("proDailySkips", Number(event.target.value) || 0)}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className={monoLabel}>Ultra instant skips</span>
            <input
              type="number"
              min={0}
              max={400}
              value={value.ultraDailySkips}
              onChange={(event) => setField("ultraDailySkips", Number(event.target.value) || 0)}
              className={inputClass}
            />
          </label>
          <div className="rounded-lg border border-border bg-background/60 p-2 font-mono text-[10px] leading-4 text-muted-foreground">
            Free 0 skips · Pro {PRO_DAILY_SKIPS} · Ultra {ULTRA_DAILY_SKIPS} (defaults)
          </div>
        </div>
      </div>

      {/* Plan & Perks */}
      <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
        <p className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <Crown className="size-3.5 text-primary" /> Plan &amp; Perks
          <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase text-primary">
            Free · Pro · Ultra
          </span>
        </p>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {[
            {
              plan: "Free",
              cap: `${FREE_CAP_MIN}–${FREE_CAP_MAX} ads/day`,
              skips: "0 instant skips",
              access: "Henderson AI unlimited · AI Hub, Harrington, Cerebro, Zcode locked",
            },
            {
              plan: "Pro",
              cap: "25 ads/day",
              skips: `${PRO_DAILY_SKIPS} instant skips/day`,
              access: "AI Hub always open · Harrington · Cerebro · Zcode · Henderson unlimited",
            },
            {
              plan: "Ultra",
              cap: "25 ads/day",
              skips: `${ULTRA_DAILY_SKIPS} instant skips/day`,
              access: "Everything in Pro, max skips and priority perks",
            },
          ].map((tier) => (
            <div
              key={tier.plan}
              className={cn(
                "rounded-lg border bg-background/60 p-2.5",
                tier.plan === "Ultra" ? "border-[var(--neon-2)]/40" : "border-border",
              )}
            >
              <p className="font-mono text-[11px] font-bold uppercase text-primary">
                {tier.plan}
              </p>
              <p className="mt-1 font-mono text-[10px] text-foreground">{tier.cap}</p>
              <p className="font-mono text-[10px] text-foreground">{tier.skips}</p>
              <p className="mt-1 text-[10px] leading-4 text-muted-foreground">
                {tier.access}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/60 p-2.5">
          <CreditCard className="size-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1 text-[11px] leading-4 text-muted-foreground">
            Billing is not connected yet. Card and payment method connection is a
            placeholder — invitations and Master Controls tier switching grant
            plans today without any PIN or card.
          </p>
          <button
            type="button"
            onClick={() =>
              setCardNote(
                "Payment-method connection is a placeholder in this build. Plans are granted by link-only invitation or from Master Controls.",
              )
            }
            className="cursor-pointer rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
          >
            Connect Card
          </button>
        </div>
        {cardNote && (
          <p className="mt-2 rounded-lg border border-border bg-background/60 px-2.5 py-2 font-mono text-[10px] leading-4 text-muted-foreground">
            {cardNote}
          </p>
        )}
      </div>

      {/* Pro / Ultra links + PINs */}
      <div className="rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Link2 className="size-3.5 text-[var(--neon-2)]" /> Invitation links · tier grant, coins and PINs
        </p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
          One generator for every invitation. Pick the grant (plain, Standard,
          Pro, Ultra or Co-Owner), attach an optional Archive Coins bonus, then
          copy the link or send it by email. A PIN is four digits, copied here
          and revoked from the same list once used.
        </p>

        <div className="mt-3 rounded-lg border border-border bg-background/60 p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className={monoLabel}>Grant on sign-up</span>
              <div className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                {(
                  [
                    ["none", "None"],
                    ["standard", "Standard"],
                    ["pro", "Pro"],
                    ["ultra", "Ultra"],
                    ["coowner", "Co-Owner"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={invitePlan === id}
                    onClick={() => setInvitePlan(id)}
                    className={cn(
                      "cursor-pointer rounded-lg border px-2 py-1.5 font-mono text-[10px] font-semibold transition-colors",
                      invitePlan === id
                        ? "border-primary/70 bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:border-primary/40",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="mt-1 block font-mono text-[10px] leading-4 text-muted-foreground">
                {invitePlan === "none"
                  ? "Plain invitation: the link validates and counts a use, but grants no tier and no coins."
                  : invitePlan === "standard"
                    ? "Standard: the account keeps the Free tier — no premium grant."
                    : invitePlan === "coowner"
                      ? "Co-Owner: full secondary-owner role, always Ultra and ad-exempt."
                      : `${invitePlan === "pro" ? "Pro" : "Ultra"}: premium access and the ad limits for that tier.`}
              </span>
            </label>
            <label className="block">
              <span className={monoLabel}>Bonus Archive Coins (optional)</span>
              <input
                type="number"
                min={0}
                max={100000}
                value={inviteCoins}
                onChange={(event) =>
                  setInviteCoins(
                    Math.max(0, Math.min(100000, Math.round(Number(event.target.value) || 0))),
                  )
                }
                aria-label="Bonus Archive Coins"
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className={monoLabel}>Uses allowed</span>
              <input
                type="number"
                min={1}
                max={10000}
                value={inviteUses}
                onChange={(event) =>
                  setInviteUses(
                    Math.max(1, Math.min(10000, Math.round(Number(event.target.value) || 1))),
                  )
                }
                aria-label="Uses allowed"
                className={inputClass}
              />
            </label>
            <label className="block sm:col-span-2">
              <span className={monoLabel}>Note shown in the list (optional)</span>
              <input
                value={inviteLabel}
                onChange={(event) => setInviteLabel(event.target.value)}
                placeholder="Founding members"
                aria-label="Invitation note"
                className={inputClass}
              />
            </label>
          </div>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void createInvite()}
            className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-[11px] font-semibold text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
          >
            {busy === "invite" ? <Loader2 className="size-3 animate-spin" /> : <Link2 className="size-3" />}
            Generate invitation link
          </button>

          {freshInvite && (
            <div className="mt-2 rounded-lg border border-[var(--neon-2)]/40 bg-background p-2">
              <p className="font-mono text-[10px] text-muted-foreground">
                {freshInvite.plan === "none" ? "Plain invitation" : `Grant: ${freshInvite.plan}`}
                {freshInvite.coins > 0
                  ? ` · +${freshInvite.coins} coins on join`
                  : " · no coin bonus"}
              </p>
              <div className="mt-1 flex items-center gap-1.5">
                <input
                  readOnly
                  value={freshInvite.url}
                  aria-label="Fresh invitation link"
                  onFocus={(event) => event.currentTarget.select()}
                  className="min-w-0 flex-1 bg-transparent px-1 font-mono text-[10px] outline-none"
                />
                <button
                  type="button"
                  aria-label="Copy invitation link"
                  onClick={() => {
                    void navigator.clipboard.writeText(freshInvite.url);
                    toast.success("Copied");
                  }}
                  className="cursor-pointer rounded border border-border p-1 text-muted-foreground hover:text-primary"
                >
                  <Copy className="size-2.5" />
                </button>
                <a
                  href={`mailto:?subject=${encodeURIComponent("Your Archive invitation")}&body=${encodeURIComponent(`You are invited to The Archive:\n\n${freshInvite.url}\n`)}`}
                  aria-label="Send invitation by email"
                  className="rounded border border-border p-1 text-muted-foreground hover:text-primary"
                >
                  <Mail className="size-2.5" />
                </a>
              </div>
            </div>
          )}

          <ul className="mt-2 space-y-1">
            {(overview?.invites ?? []).slice(0, 8).map((invite) => (
              <li
                key={invite._id}
                className="flex flex-wrap items-center gap-1.5 rounded border border-border/60 bg-card/50 px-1.5 py-1 font-mono text-[9px]"
              >
                <span className="font-bold uppercase text-primary">{invite.plan}</span>
                {invite.coinBonus > 0 && (
                  <span className="text-amber-300">+{invite.coinBonus}c</span>
                )}
                <span
                  className={
                    invite.revoked
                      ? "text-destructive"
                      : invite.uses >= invite.maxUses
                        ? "text-muted-foreground"
                        : "text-emerald-400"
                  }
                >
                  {invite.revoked ? "revoked" : invite.uses >= invite.maxUses ? "used" : "live"}
                </span>
                <span className="truncate text-muted-foreground">
                  {invite.uses}/{invite.maxUses}
                </span>
                <span className="ml-auto text-muted-foreground">
                  {new Date(invite.createdAt).toLocaleDateString()}
                </span>
                {!invite.revoked && invite.uses < invite.maxUses && (
                  <button
                    type="button"
                    onClick={() => void revoke({ id: invite._id })}
                    className="cursor-pointer rounded border border-destructive/40 px-1 text-destructive hover:bg-destructive/10"
                  >
                    revoke
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {(["pro", "ultra"] as const).map((plan) => (
            <div key={plan} className="rounded-lg border border-border bg-background/60 p-2.5">
              <p className="font-mono text-[11px] font-bold uppercase text-primary">
                {plan} PIN
              </p>
              <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                four digits · one use
              </p>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void createPin(plan)}
                className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
              >
                {busy === "pin" ? <Loader2 className="size-3 animate-spin" /> : <KeyRound className="size-3" />}
                Generate New {plan === "pro" ? "Pro" : "Ultra"} PIN
              </button>
              {freshPins[plan] && (
                <div className="mt-2 flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-2 py-1.5">
                  <code className="font-mono text-xl font-bold tracking-[0.3em] text-primary">
                    {freshPins[plan]}
                  </code>
                  <button
                    type="button"
                    aria-label={`Copy ${plan} PIN`}
                    onClick={() => {
                      void navigator.clipboard.writeText(freshPins[plan] ?? "");
                      toast.success("Copied");
                    }}
                    className="ml-auto cursor-pointer rounded border border-border p-1 text-muted-foreground hover:text-primary"
                  >
                    <Copy className="size-2.5" />
                  </button>
                </div>
              )}
              <ul className="mt-2 space-y-1">
                {(overview?.pins ?? [])
                  .filter((pin) => pin.plan === plan)
                  .slice(0, 4)
                  .map((pin) => (
                    <li
                      key={pin._id}
                      className="flex items-center gap-1.5 rounded border border-border/60 bg-card/50 px-1.5 py-1 font-mono text-[9px]"
                    >
                      <span className="font-bold text-foreground">{pin.pin}</span>
                      <span className={pin.revoked ? "text-destructive" : pin.uses >= pin.maxUses ? "text-muted-foreground" : "text-emerald-400"}>
                        {pin.revoked ? "revoked" : pin.uses >= pin.maxUses ? "used" : "live"}
                      </span>
                      <span className="ml-auto text-muted-foreground">
                        {new Date(pin.createdAt).toLocaleDateString()}
                      </span>
                      {!pin.revoked && pin.uses < pin.maxUses && (
                        <button
                          type="button"
                          onClick={() => void revoke({ id: pin._id })}
                          className="cursor-pointer rounded border border-destructive/40 px-1 text-destructive hover:bg-destructive/10"
                        >
                          revoke
                        </button>
                      )}
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      {/* Master tier switch */}
      <div className="rounded-xl border border-border bg-card/40 p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Users2 className="size-3.5 text-primary" /> Switch an account's plan
        </p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="block min-w-[10rem] flex-1">
            <span className={monoLabel}>@tag</span>
            <input
              value={planTag}
              onChange={(event) => setPlanTag(event.target.value)}
              placeholder="@member"
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className={monoLabel}>Plan</span>
            <select
              value={planChoice}
              onChange={(event) =>
                setPlanChoice(event.target.value as "free" | "pro" | "ultra")
              }
              className={inputClass}
            >
              <option value="free">Free</option>
              <option value="pro">Pro</option>
              <option value="ultra">Ultra</option>
            </select>
          </label>
          <button
            type="button"
            disabled={busy !== null || !planTag.trim()}
            onClick={() => void switchPlan()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            {busy === "plan" ? <Loader2 className="size-3.5 animate-spin" /> : <BadgeCheck className="size-3.5" />}
            Apply
          </button>
        </div>
        <p className="mt-1 font-mono text-[10px] text-muted-foreground">
          Dungeon Master and Co-Owner accounts ignore this: they are always Ultra
          and always ad-exempt.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 font-mono text-[10px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <LayoutTemplate className="size-3" /> 4 placements
        </span>
        <span className="inline-flex items-center gap-1">
          <MonitorSmartphone className="size-3" /> web · native shells
        </span>
        <span className="inline-flex items-center gap-1">
          <Code2 className="size-3" /> AdSense + AdMob + raw snippets
        </span>
        <span className="inline-flex items-center gap-1">
          <Sparkles className="size-3" /> brand-safe policy enforced
        </span>
      </div>
    </section>
  );
}
