import { useMutation, useQuery } from "convex/react";
import { ShieldCheck, Smartphone, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { isOwnerTag } from "@/lib/owner";
import { cn } from "@/lib/utils";

/**
 * DEMOGORGON / MIND FLAYER MULTI-DEVICE GUARD.
 *
 * Hidden for Free and guest sessions; live for Pro, Ultra, Co-Owner and Master
 * Owner. Each device heartbeats one presence row (`convex/devices.ts`). When a
 * second device appears, the user gets an in-app alert; Settings lists every
 * device and can revoke any of them, which is a remote sign-out for that device
 * (the revoked device shows its own notice).
 *
 * The guard reports presence only. It never reads messages, files or location.
 */

const DEVICE_KEY = "archive.device.id.v1";

function readDeviceId(): string {
  try {
    const stored = localStorage.getItem(DEVICE_KEY);
    if (stored && stored.length >= 8) return stored;
    const fresh =
      (crypto.randomUUID?.() ?? `dev_${Math.random().toString(36).slice(2)}`) +
      Date.now().toString(36).slice(-4);
    localStorage.setItem(DEVICE_KEY, fresh);
    return fresh;
  } catch {
    return `volatile_${Math.random().toString(36).slice(2)}`;
  }
}

export function currentDeviceId(): string {
  return readDeviceId();
}

function platformName(): string {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iOS";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Macintosh|Mac OS X/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "Web";
}

function deviceLabel(): string {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const platform = platformName();
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  return `${platform} · ${browser}`;
}

/** Pro, Ultra, Co-Owner or Master Owner only. Guests never qualify. */
export function useDeviceGuardEligible(): boolean {
  const { user, isLoading } = useAuth();
  const plan = useQuery(api.monetization.planStatus);
  if (isLoading || !user) return false;
  const roleish = user as unknown as {
    role?: string;
    isCoOwner?: boolean;
    isSecondaryOwner?: boolean;
  };
  const tier = plan?.plan;
  return (
    isOwnerTag(user.tag) ||
    roleish.role === "co-owner" ||
    roleish.role === "secondary_owner" ||
    roleish.isCoOwner === true ||
    roleish.isSecondaryOwner === true ||
    tier === "pro" ||
    tier === "ultra"
  );
}

function relative(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 90_000) return "active now";
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/**
 * The always-on monitor. Mounted once in the shell; renders a dismissible
 * banner when a second device is live on the same account.
 */
export function DeviceGuardGlobal() {
  const eligible = useDeviceGuardEligible();
  const devices = useQuery(api.devices.list, eligible ? {} : "skip");
  const heartbeat = useMutation(api.devices.heartbeat);
  const [dismissed, setDismissed] = useState(false);
  const seenCount = useRef(0);
  const [beats, setBeats] = useState(0);
  const myId = currentDeviceId();

  useEffect(() => {
    if (!eligible) return;
    let alive = true;
    const beat = () => {
      if (!alive) return;
      setBeats((count) => count + 1);
      heartbeat({
        deviceId: myId,
        label: deviceLabel(),
        platform: platformName(),
      }).catch(() => {
        /* a flaky link must not paint an error bar */
      });
    };
    beat();
    const timer = window.setInterval(beat, 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [eligible, heartbeat, myId]);

  useEffect(() => {
    if (!devices) return;
    if (devices.length > seenCount.current && seenCount.current > 0) {
      setDismissed(false);
      toast.warning("Another device is on this account", {
        description: `${devices.length} devices are active. Manage them in Settings → Devices.`,
      });
    }
    seenCount.current = devices.length;
  }, [devices]);

  if (!eligible) return null;

  const here = devices?.some((device) => device.deviceId === myId) ?? true;
  const others = devices?.filter((device) => device.deviceId !== myId) ?? [];

  if (!dismissed && devices && devices.length > 1) {
    return (
      <div className="fixed inset-x-2 top-2 z-[60] mx-auto max-w-xl rounded-xl border border-[#ff3b47]/50 bg-[#12070a] p-3 text-[#f6e9ea] shadow-2xl">
        <div className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#ff6b74]" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-bold">
              Mind Flayer: {devices.length} devices on this account
            </p>
            <p className="mt-0.5 text-[11px] leading-5 text-[#b99a9e]">
              {others.length} other device{others.length === 1 ? "" : "s"} active. Open
              Settings → Devices to sign any of them out.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss device alert"
            className="cursor-pointer rounded p-1 text-[#b99a9e] hover:text-[#f6e9ea]"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>
    );
  }
  if (!dismissed && !here && devices && beats > 1) {
    return (
      <div className="fixed inset-x-2 top-2 z-[60] mx-auto max-w-xl rounded-xl border border-amber-500/50 bg-[#140d04] p-3 text-amber-100 shadow-2xl">
        <p className="text-[12px] font-bold">
          This device was removed from your account
        </p>
        <p className="mt-0.5 text-[11px] leading-5 text-amber-200/80">
          Another device signed this one out. Sign out here, then sign in again if this
          was not you.
        </p>
      </div>
    );
  }
  return null;
}

/** Settings → Devices: the list plus the remote sign-out controls. */
export function DeviceGuardPanel() {
  const eligible = useDeviceGuardEligible();
  const devices = useQuery(api.devices.list, eligible ? {} : "skip");
  const revoke = useMutation(api.devices.revoke);
  const revokeOthers = useMutation(api.devices.revokeOthers);
  const myId = currentDeviceId();
  const [busy, setBusy] = useState<string | null>(null);

  if (!eligible) return null;

  const onRevoke = async (deviceId: string) => {
    setBusy(deviceId);
    try {
      const result = await revoke({ deviceId });
      if (result.removed) {
        toast.success("Device signed out", {
          description: "That device will stop being listed on its next check.",
        });
      } else {
        toast.info("That device was already gone.");
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "That device could not be removed.",
      );
    } finally {
      setBusy(null);
    }
  };

  const onSignOutAll = async () => {
    setBusy("all");
    try {
      const result = await revokeOthers({ deviceId: myId });
      toast.success(
        result.removed
          ? `${result.removed} device${result.removed === 1 ? "" : "s"} signed out`
          : "No other device was active",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "The other devices could not be signed out.",
      );
    } finally {
      setBusy(null);
    }
  };

  const others = devices?.filter((device) => device.deviceId !== myId) ?? [];

  return (
    <section
      aria-label="Devices"
      className="space-y-2.5 rounded-2xl border border-border bg-card/40 p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-[#ff3b47]/40 bg-[#ff3b47]/10 text-[#ff6b74]">
          <ShieldCheck className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold">Devices</h2>
          <p className="text-[11px] leading-5 text-muted-foreground">
            Demogorgon guard · every device on this account · revoke any of them
            remotely.
          </p>
        </div>
        {others.length > 0 && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void onSignOutAll()}
            className="cursor-pointer rounded-lg border border-[#ff3b47]/50 bg-[#ff3b47]/10 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-[#ff6b74] transition-colors hover:bg-[#ff3b47]/20 disabled:opacity-40"
          >
            {busy === "all" ? "Signing out…" : "Sign out others"}
          </button>
        )}
      </div>

      {devices === undefined ? (
        <p className="rounded-xl border border-dashed border-border px-3 py-4 text-[11px] text-muted-foreground">
          Checking this account's devices…
        </p>
      ) : (
        <ul className="space-y-1.5">
          {devices.map((device) => {
            const mine = device.deviceId === myId;
            return (
              <li
                key={device.deviceId}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl border px-3 py-2",
                  mine ? "border-primary/40 bg-primary/5" : "border-border",
                )}
              >
                <Smartphone className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-semibold">
                    {device.label}
                    {mine && (
                      <span className="ml-1.5 rounded-full border border-primary/40 bg-primary/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
                        this device
                      </span>
                    )}
                  </p>
                  <p className="font-mono text-[10px] text-muted-foreground">
                    {device.platform} · {relative(device.lastSeen)}
                  </p>
                </div>
                {!mine && (
                  <button
                    type="button"
                    disabled={busy === device.deviceId}
                    onClick={() => void onRevoke(device.deviceId)}
                    aria-label={`Sign out ${device.label}`}
                    className="cursor-pointer rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:border-[#ff3b47]/50 hover:text-[#ff6b74] disabled:opacity-40"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground/70">
        no location · no IP · presence only
      </p>
    </section>
  );
}
