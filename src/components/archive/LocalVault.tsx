import {
  Download,
  File as FileIcon,
  FolderLock,
  HardDrive,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  Unlock,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTimedAdGate } from "@/components/archive/AdSlots";
import {
  DeviceUnlockEnrollment,
  DeviceUnlockPanel,
} from "@/components/archive/DeviceUnlock";
import {
  addFilesToVault,
  createVault,
  deleteVaultFile,
  destroyVault,
  formatBytes,
  listVaultFiles,
  readVaultFile,
  requestPersistentStorage,
  unlockVault,
  vaultExists,
  vaultUsage,
  VaultPinError,
  type SecureVaultFile,
  type VaultUsage,
} from "@/lib/secure-vault";

/**
 * Vault — Settings → Vault.
 *
 * A PIN-locked, device-local file store built on IndexedDB. The first visit
 * asks for a 4-digit PIN; every later visit requires that PIN before the file
 * list is even read. Files of any type are written as disk-backed chunks, so
 * multi-gigabyte uploads never have to fit in memory, and nothing is ever sent
 * to a server.
 */

type Phase = "loading" | "create" | "locked" | "open";

export function LocalVault() {
  // 5-second open/download gate for eligible accounts; never for the Dungeon
  // Master or Co-Owner, who resolve immediately with no timer and no counter.
  const vaultAd = useTimedAdGate("vault_gate");
  const [phase, setPhase] = useState<Phase>("loading");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<SecureVaultFile[]>([]);
  const [usage, setUsage] = useState<VaultUsage | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<{ name: string; percent: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void vaultExists()
      .then((exists) => {
        if (!cancelled) setPhase(exists ? "locked" : "create");
      })
      .catch(() => {
        if (!cancelled) {
          setPhase("create");
          setError("This browser blocked IndexedDB, so the Vault cannot open here.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(async () => {
    const [nextFiles, nextUsage] = await Promise.all([listVaultFiles(), vaultUsage()]);
    setFiles(nextFiles);
    setUsage(nextUsage);
  }, []);

  const handleCreate = async () => {
    if (busy) return;
    if (pin.length !== 4) {
      setError("Choose exactly 4 digits.");
      return;
    }
    if (pin !== confirmPin) {
      setError("The two PINs do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createVault(pin);
      await refresh();
      setPin("");
      setConfirmPin("");
      setPhase("open");
      toast.success("Vault created", {
        description: "Enter your PIN whenever you come back to it.",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the Vault.");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async () => {
    if (busy) return;
    if (pin.length !== 4) {
      setError("Enter your 4-digit PIN.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await unlockVault(pin);
      await refresh();
      setPin("");
      setPhase("open");
    } catch (err) {
      if (err instanceof VaultPinError && err.remainingAttempts !== undefined) {
        setError(`${err.message} ${err.remainingAttempts} attempt${err.remainingAttempts === 1 ? "" : "s"} left.`);
      } else {
        setError(err instanceof Error ? err.message : "That PIN did not work.");
      }
      setPin("");
    } finally {
      setBusy(false);
    }
  };

  const upload = async (incoming: FileList | File[] | null) => {
    if (!incoming) return;
    const list = Array.from(incoming);
    if (list.length === 0 || uploading) return;
    setUploading(true);
    setError(null);
    try {
      await requestPersistentStorage();
      await addFilesToVault(list, ({ fileName, processed, total }) => {
        setProgress({
          name: fileName,
          percent: total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 100,
        });
      });
      await refresh();
      toast.success(
        list.length === 1 ? `${list[0].name} saved to the Vault` : `${list.length} files saved to the Vault`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save that file.";
      setError(
        /quota|storage/i.test(message)
          ? "There is not enough browser storage for that file. Free some space and try again."
          : message,
      );
    } finally {
      setProgress(null);
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const download = async (file: SecureVaultFile) => {
    if (!(await vaultAd.request())) return;
    try {
      const blob = await readVaultFile(file.id);
      if (!blob) {
        toast.error("That file is no longer in the Vault.");
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.name;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      // Large blobs take a moment to reach the download manager; revoking
      // immediately can abort the save.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      toast.error("Could not read that file from the Vault.");
    }
  };

  const remove = async (file: SecureVaultFile) => {
    if (!window.confirm(`Delete "${file.name}" from this device? This cannot be undone.`)) return;
    try {
      await deleteVaultFile(file.id);
      await refresh();
      toast.success("Deleted");
    } catch {
      toast.error("Could not delete that file.");
    }
  };

  const resetVault = async () => {
    const first = window.confirm(
      "Reset the Vault? Every file stored in it on this device will be deleted.",
    );
    if (!first) return;
    try {
      await destroyVault();
      setFiles([]);
      setUsage(null);
      setPin("");
      setConfirmPin("");
      setPhase("create");
      toast.success("Vault reset");
    } catch {
      toast.error("Could not reset the Vault.");
    }
  };

  const lock = () => {
    setPin("");
    setError(null);
    setFiles([]);
    setPhase("locked");
  };

  /**
   * Open the Vault after a device check (fingerprint or face scan).
   *
   * Those checks are only ever enrolled from inside an unlocked Vault, so a
   * verified sensor is equivalent to having presented the PIN that was required
   * to set it up.
   */
  const openAfterDeviceCheck = () => {
    void refresh();
    setPin("");
    setError(null);
    setPhase("open");
  };

  const header = (
    <div className="flex items-start gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
        <FolderLock className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          Vault
          {phase === "open" && (
            <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-primary">
              unlocked
            </span>
          )}
        </h2>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
          Files stay on this device in IndexedDB — never uploaded. Any format,
          any size your browser has room for, locked behind your 4-digit PIN.
        </p>
      </div>
      {phase === "open" && (
        <button
          type="button"
          onClick={lock}
          className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          <Lock className="mr-1 inline size-3" /> Lock
        </button>
      )}
    </div>
  );

  return (
    <section className="glass space-y-4 rounded-2xl p-4 sm:p-5" aria-label="Vault">
      {vaultAd.overlay}
      {header}

      {error && (
        <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-mono text-[11px] text-destructive">
          {error}
        </p>
      )}

      {phase === "loading" && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Opening the Vault…
        </p>
      )}

      {phase === "create" && (
        <div className="space-y-3 rounded-xl border border-dashed border-border p-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4 text-primary" /> Create your Vault
          </p>
          <p className="text-xs leading-5 text-muted-foreground">
            Set a 4-digit PIN. You will need it every time you open the Vault or
            reach a saved file, so keep it somewhere safe — it cannot be
            recovered.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              inputMode="numeric"
              maxLength={4}
              autoFocus
              placeholder="••••"
              aria-label="New Vault PIN"
              className="w-32 rounded-lg border border-border bg-background px-3 py-2.5 text-center font-mono text-xl tracking-[0.5em] outline-none focus:border-primary"
            />
            <input
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              inputMode="numeric"
              maxLength={4}
              placeholder="confirm"
              aria-label="Confirm Vault PIN"
              className="w-32 rounded-lg border border-border bg-background px-3 py-2.5 text-center font-mono text-lg tracking-[0.4em] outline-none focus:border-primary"
            />
            <button
              type="button"
              disabled={busy || pin.length !== 4 || pin !== confirmPin}
              onClick={() => void handleCreate()}
              className="glow-cyan flex-1 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {busy ? "Creating…" : "Create Vault"}
            </button>
          </div>
          <p className="font-mono text-[10px] text-muted-foreground">
            Only a PBKDF2 hash of the PIN is stored — the digits themselves never are.
          </p>
        </div>
      )}

      {phase === "locked" && (
        <>
          <DeviceUnlockPanel onVerified={openAfterDeviceCheck} />
        <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Unlock className="size-4 text-primary" /> Enter your PIN
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleUnlock();
                }
              }}
              type="password"
              inputMode="numeric"
              maxLength={4}
              autoFocus
              placeholder="••••"
              aria-label="Vault PIN"
              className="w-32 rounded-lg border border-border bg-background px-3 py-2.5 text-center font-mono text-xl tracking-[0.5em] outline-none focus:border-primary"
            />
            <button
              type="button"
              disabled={busy || pin.length !== 4}
              onClick={() => void handleUnlock()}
              className="flex-1 rounded-lg border border-primary/50 bg-primary/10 px-4 py-2.5 text-sm font-bold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
            >
              {busy ? <Loader2 className="mx-auto size-4 animate-spin" /> : "Unlock Vault"}
            </button>
          </div>
          <p className="font-mono text-[10px] text-muted-foreground">
            Files are only listed after the correct PIN.
          </p>
        </div>
        </>
      )}

      {phase === "open" && (
        <>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void upload(e.dataTransfer.files);
            }}
            className={`rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
              dragOver ? "border-primary bg-primary/10" : "border-border bg-background/40"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => void upload(e.target.files)}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="mx-auto flex cursor-pointer items-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
            >
              {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              {uploading ? "Saving…" : "Add files"}
            </button>
            <p className="mt-2 text-[11px] text-muted-foreground">
              or drop files here — any format, large files welcome
            </p>
            {progress && (
              <div className="mt-3">
                <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground">
                  <span className="max-w-[70%] truncate">{progress.name}</span>
                  <span>{progress.percent}%</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width]"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <HardDrive className="size-3" />
              {usage ? `${files.length} file${files.length === 1 ? "" : "s"} · ${formatBytes(usage.usedBytes)}` : "…"}
            </span>
            {usage && usage.quota > 0 && <span>browser quota {formatBytes(usage.quota)}</span>}
            <button
              type="button"
              onClick={() => void resetVault()}
              className="ml-auto inline-flex items-center gap-1 text-destructive/80 transition-colors hover:text-destructive"
            >
              <Trash2 className="size-3" /> Reset Vault
            </button>
          </div>

          {files.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
              The Vault is empty. Add a file above.
            </p>
          ) : (
            <ul className="space-y-2">
              {files.map((file) => (
                <li
                  key={file.id}
                  className="flex items-center gap-3 rounded-xl border border-border bg-card/50 p-3"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-muted-foreground">
                    <FileIcon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{file.name}</p>
                    <p className="truncate font-mono text-[10px] text-muted-foreground">
                      {formatBytes(file.size)} · {new Date(file.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Download ${file.name}`}
                    onClick={() => void download(file)}
                    className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
                  >
                    <Download className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${file.name}`}
                    onClick={() => void remove(file)}
                    className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <DeviceUnlockEnrollment />

          <p className="font-mono text-[10px] leading-4 text-muted-foreground">
            Stored on this device only. Clearing site data or using private
            browsing removes the Vault; no copy exists on the server.
          </p>
        </>
      )}
    </section>
  );
}
