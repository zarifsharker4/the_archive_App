import { FolderLock, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { LocalVault } from "./LocalVault";
import { vaultExists } from "@/lib/secure-vault";
import { cn } from "@/lib/utils";

/**
 * Vault launcher for the Accounts area.
 *
 * The PIN-locked, device-local file vault used to render as a full section of
 * Settings, which forced a "Create Your Vault" / "Open Your Vault" decision on
 * everyone who simply wanted to change a preference. Settings now opens clean,
 * and this compact button sits beside the account actions here.
 *
 * The label is derived from real state, not a stored flag: `vaultExists()`
 * reads the PIN metadata row in IndexedDB, so a created vault always shows
 * "Open Your Vault" and a fresh device always shows "Create Your Vault".
 * Either way the PIN is required — creating sets it, opening must match it.
 */
export function VaultLauncher({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [exists, setExists] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    void vaultExists()
      .then((value) => {
        if (alive) setExists(value);
      })
      .catch(() => {
        // IndexedDB blocked (private mode, embedded WebView): treat it as "not
        // created" so the button still opens and explains the limitation.
        if (alive) setExists(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const label =
    exists === null
      ? "Checking Vault…"
      : exists
        ? "Open Your Vault"
        : "Create Your Vault";

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setExists(null);
          setOpen(true);
        }}
        disabled={exists === null}
        title="PIN-locked files stored on this device only"
        className={cn(
          "inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-card/50 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-50",
          className,
        )}
      >
        {exists === null ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <FolderLock className="size-3.5" />
        )}
        {label}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="z-[130] max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FolderLock className="size-4 text-primary" /> Your Vault
            </DialogTitle>
            <DialogDescription className="text-xs leading-5">
              Files stay on this device in IndexedDB — never uploaded. Set the
              4-digit PIN once to create it; every later visit must present that
              same PIN (or an enrolled fingerprint / face check).
            </DialogDescription>
          </DialogHeader>
          <LocalVault />
        </DialogContent>
      </Dialog>
    </>
  );
}
