import { Button } from "@/components/ui/button";
import {
  APP_VERSION_URL,
  checkForAppUpdate,
  dismissUpdate,
  downloadApkNow,
  isAndroidApp,
  isUpdateDismissed,
  openApkDownload,
  type AppUpdateState,
} from "@/lib/app-update";
import { Download, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * The in-app "new version" surface for the Android build.
 *
 * Both pieces render nothing outside the APK, so the website behaves exactly
 * as it does today. The check runs once after mount, never blocks a render,
 * and fails silently.
 */

function useAppUpdate(): {
  state: AppUpdateState | null;
  checking: boolean;
  check: (options?: { force?: boolean }) => void;
  available: boolean;
  dismiss: () => void;
  dismissed: boolean;
} {
  const [state, setState] = useState<AppUpdateState | null>(null);
  const [checking, setChecking] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!isAndroidApp()) return;
    let alive = true;
    void checkForAppUpdate().then((result) => {
      if (!alive || !result) return;
      setState(result);
      setDismissed(
        result.updateAvailable &&
          result.latest !== null &&
          isUpdateDismissed(result.latest.versionCode),
      );
    });
    return () => {
      alive = false;
    };
  }, []);

  const check = (options?: { force?: boolean }) => {
    if (!isAndroidApp() || checking) return;
    setChecking(true);
    void checkForAppUpdate(options).then((result) => {
      setChecking(false);
      if (!result) return;
      setState(result);
      if (!result.updateAvailable) setDismissed(false);
    });
  };

  const latest = state?.latest ?? null;
  const available =
    !!state?.updateAvailable &&
    !!latest &&
    state.current.versionCode > 0 &&
    latest.versionCode > state.current.versionCode;

  return {
    state,
    checking,
    check,
    available,
    dismissed,
    dismiss: () => {
      if (latest) dismissUpdate(latest.versionCode);
      setDismissed(true);
    },
  };
}

/** Banner shown at the top of every dashboard screen inside the APK only. */
export function AppUpdateNotice() {
  const { state, available, dismissed, dismiss } = useAppUpdate();
  if (!available || dismissed || !state?.latest) return null;
  const latest = state.latest;

  return (
    <div
      className="sticky top-0 z-20 mb-3 flex items-start gap-3 rounded-2xl border border-primary/40 bg-primary/10 px-3 py-2.5 backdrop-blur"
      role="status"
      aria-label="App update available"
    >
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-primary/40 bg-primary/15 text-primary">
        <Download className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold leading-5">
          Please update to the newest version
        </p>
        <p className="text-[11px] leading-4 text-muted-foreground">
          Version {latest.versionName} is published. Tap the button to start the
          download, then tap install when Android asks.
        </p>
        <Button
          type="button"
          size="sm"
          className="mt-2 h-7 gap-1.5 px-2.5 text-[11px] font-semibold"
          onClick={() => downloadApkNow(latest.apkUrl)}
        >
          <Download className="size-3.5" />
          Download newest APK
        </Button>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 text-muted-foreground"
        aria-label="Dismiss update notice"
        onClick={dismiss}
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}

/** About / Version row for Settings — current build, latest build, check. */
export function AppVersionCard() {
  const { state, checking, check, available } = useAppUpdate();
  if (!isAndroidApp()) return null;

  const current = state?.current;
  const latest = state?.latest;

  return (
    <section className="glass rounded-2xl p-4 sm:p-5" aria-label="About this app">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">About</h2>
        <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          version
        </span>
      </div>
      <dl className="mt-3 grid gap-1.5 text-[12px]">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Current version</dt>
          <dd className="font-mono">
            {current
              ? `${current.versionName} · ${current.versionCode}`
              : "reading…"}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Latest version</dt>
          <dd className="font-mono">
            {latest ? `${latest.versionName} · ${latest.versionCode}` : "—"}
          </dd>
        </div>
      </dl>

      {available && latest && (
        <Button
          type="button"
          size="sm"
          className="mt-3 h-8 w-full gap-1.5 text-[12px] font-semibold"
          onClick={() => downloadApkNow(latest.apkUrl)}
        >
          <Download className="size-3.5" />
          Download version {latest.versionName}
        </Button>
      )}

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-2 h-8 w-full gap-1.5 text-[12px] font-semibold"
        onClick={() => check({ force: true })}
        disabled={checking}
      >
        <RefreshCw className={checking ? "size-3.5 animate-spin" : "size-3.5"} />
        {checking ? "Checking…" : "Check for updates"}
      </Button>

      <p className="mt-2 truncate font-mono text-[10px] text-muted-foreground/70">
        {APP_VERSION_URL.replace("https://", "")}
      </p>
    </section>
  );
}
