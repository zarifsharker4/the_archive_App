import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  ArrowDownToLine,
  Eraser,
  Lock,
  LogOut,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PinPad } from "@/components/archive/PinPad";
import { formatBytes, timeAgo } from "@/lib/format";
import { makePinHash } from "@/lib/pin";
import { compressFile, saveBlob } from "@/lib/zip";
import {
  deleteUdFile,
  eraseUd,
  getUdProfile,
  isUdUnlocked,
  listUdFiles,
  saveUdFile,
  setUdUnlocked,
  udStorageBytes,
  type UdFile,
} from "@/lib/upsidedown";
import { cn } from "@/lib/utils";

/**
 * The Upside Down: PIN-gated ghost account with its own handle, its own
 * IndexedDB database, and zero connection to the standard accounts or vault.
 */
export function UpsideDownView() {
  const verifyPin = useMutation(api.referrals.verifyProPin);
  const setPin = useMutation(api.referrals.setProPin);
  const me = useQuery(api.referrals.me);

  const [open, setOpen] = useState<boolean>(() => isUdUnlocked());
  const [pinError, setPinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<UdFile[]>([]);
  const [bytes, setBytes] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const profile = getUdProfile();
  const needsSetup = !!me && !me.hasProPin;

  const refresh = useCallback(async () => {
    setFiles(await listUdFiles());
    setBytes(await udStorageBytes());
  }, []);

  // Load the sealed timeline when the view opens. The state commits happen
  // inside promise callbacks — never synchronously in the effect body — so
  // opening the view cannot trigger a cascading render pass.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void listUdFiles().then((list) => {
      if (alive) setFiles(list);
    });
    void udStorageBytes().then((b) => {
      if (alive) setBytes(b);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  const handlePin = useCallback(
    async (pin: string) => {
      setBusy(true);
      setPinError(null);
      try {
        if (needsSetup) {
          await setPin({ pinHash: makePinHash(pin) });
          setUdUnlocked(true);
          setOpen(true);
          toast.success("Pro PIN set — the other side is open");
        } else {
          const res = await verifyPin({ pin });
          if (!res.ok) {
            setPinError("Wrong PIN. Try again.");
            return;
          }
          setUdUnlocked(true);
          setOpen(true);
        }
      } catch (err) {
        setPinError(err instanceof Error ? err.message : "Could not verify PIN");
      } finally {
        setBusy(false);
      }
    },
    [needsSetup, setPin, verifyPin],
  );

  const lock = () => {
    setUdUnlocked(false);
    setOpen(false);
  };

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const zipped = await compressFile(file);
      await saveUdFile({
        name: file.name,
        mime: file.type || "application/octet-stream",
        originalSize: file.size,
        compressedSize: zipped.compressedSize,
        data: zipped.data,
      });
      await refresh();
      toast.success("Sealed into the Upside Down");
    } catch {
      toast.error("Could not seal that file");
    }
  };

  if (!open) {
    return (
      <div className="glass scanlines mx-auto w-full max-w-md rounded-2xl p-6 text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-border bg-card">
          <Lock className="size-5 text-primary" />
        </div>
        <h3 className="text-lg font-bold tracking-tight">
          {needsSetup ? "Set your Pro PIN" : "The Upside Down"}
        </h3>
        <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted-foreground">
          {needsSetup
            ? "First entry. Choose a 4-digit PIN that guards this account."
            : "Enter your 4-digit PIN to cross over. Wrong turns are logged elsewhere."}
        </p>
        <div className="mt-6">
          <PinPad onSubmit={handlePin} busy={busy} error={pinError} />
        </div>
      </div>
    );
  }

  return (
    <div className="glass scanlines rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary">
            the other side
          </p>
          <h3 className="truncate font-mono text-xl font-bold text-gradient-neon">
            {profile.handle}
          </h3>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            since {timeAgo(profile.createdAt)} · {profile.entryCount} entries ·{" "}
            {formatBytes(bytes)} sealed
          </p>
        </div>
        <div className="flex gap-2">
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              void onPick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-3 py-1.5 font-mono text-xs text-primary transition-colors hover:bg-primary/20"
          >
            <Upload className="size-3.5" />
            Seal a file
          </button>
          <button
            type="button"
            onClick={lock}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <LogOut className="size-3.5" />
            Seal it
          </button>
        </div>
      </div>

      <p className="mt-3 rounded-lg border border-border/70 bg-background/60 px-3 py-2 font-mono text-[11px] text-muted-foreground">
        Isolated silo: this timeline lives in its own IndexedDB database and never
        appears in your standard accounts, feed, or vault.
      </p>

      <div className="mt-4 space-y-2">
        {files.length === 0 ? (
          <p className="py-8 text-center font-mono text-xs text-muted-foreground">
            Nothing sealed here yet.
          </p>
        ) : (
          files.map((f) => (
            <div
              key={f.id}
              className="flex items-center gap-3 rounded-xl border border-border bg-card/60 px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{f.name}</p>
                <p className="font-mono text-[10px] text-muted-foreground">
                  {formatBytes(f.originalSize)} →{" "}
                  {formatBytes(f.compressedSize)} · {timeAgo(f.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  saveBlob(
                    new Blob([f.data], { type: f.mime }),
                    f.name,
                  )
                }
                className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:text-primary"
                aria-label="Download"
              >
                <ArrowDownToLine className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  await deleteUdFile(f.id);
                  await refresh();
                }}
                className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:text-destructive"
                aria-label="Delete"
              >
                <Eraser className="size-3.5" />
              </button>
            </div>
          ))
        )}
      </div>

      <button
        type="button"
        onClick={async () => {
          if (!confirm("Erase the entire Upside Down? This cannot be undone."))
            return;
          await eraseUd();
          lock();
          toast.success("Timeline erased");
        }}
        className={cn(
          "mt-4 inline-flex items-center gap-1.5 font-mono text-[11px]",
          "text-destructive/80 transition-colors hover:text-destructive",
        )}
      >
        <Eraser className="size-3" />
        Erase this timeline
      </button>
    </div>
  );
}
