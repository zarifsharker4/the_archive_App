import {
  ArrowDownToLine,
  Eraser,
  LogOut,
  Upload,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { formatBytes, timeAgo } from "@/lib/format";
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
 * The Upside Down: the Pro private panel — its own handle, its own IndexedDB
 * database, and zero connection to the standard accounts or vault.
 *
 * The legacy secondary "set/verify a 4-digit Pro PIN" barrier was permanently
 * deprecated with the Pro model redesign: Pro status is granted by the Master
 * Owner's codes, and Premium now gates Cerebro Studio, Voice Notebook and
 * Harrington AI directly. There is deliberately no PIN prompt, modal or setup
 * step between "Use Standard" and "Use Pro" anymore — the panel opens
 * instantly for a Premium account.
 */
export function UpsideDownView() {
  const [open, setOpen] = useState<boolean>(() => isUdUnlocked());
  const [files, setFiles] = useState<UdFile[]>([]);
  const [bytes, setBytes] = useState(0);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setUdUnlocked(true);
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
      setFiles(await listUdFiles());
      setBytes(await udStorageBytes());
      toast.success("Sealed into the Upside Down");
    } catch {
      toast.error("Could not seal that file");
    }
  };

  if (!open) {
    return (
      <div className="glass rounded-2xl p-6 text-center">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mx-auto mb-3 flex size-12 cursor-pointer items-center justify-center rounded-full border border-primary/50 bg-primary/10 text-primary transition-colors hover:bg-primary/20"
          aria-label="Open the Upside Down"
        >
          <LogOut className="size-5 rotate-180" />
        </button>
        <h3 className="text-lg font-bold tracking-tight">The Upside Down</h3>
        <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted-foreground">
          Premium is active — step into your isolated Pro timeline. Files sealed
          here live in a separate local database.
        </p>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-primary/60 bg-primary/10 px-4 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
        >
          Enter the Upside Down
        </button>
      </div>
    );
  }

  return (
    <div className="glass rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary">
            the other side
          </p>
          <h3 className="truncate font-mono text-xl font-bold text-gradient-neon">
            {getUdProfile().handle}
          </h3>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            since {timeAgo(getUdProfile().createdAt)} · {files.length} entries ·{" "}
            {formatBytes(bytes)} sealed
          </p>
        </div>
        <div className="flex gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-3 py-1.5 font-mono text-xs text-primary transition-colors hover:bg-primary/20">
            <Upload className="size-3.5" />
            Seal a file
            <input
              type="file"
              className="hidden"
              onChange={(e) => {
                void onPick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          <button
            type="button"
            onClick={lock}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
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
                className="cursor-pointer rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:text-primary"
                aria-label="Download"
              >
                <ArrowDownToLine className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  await deleteUdFile(f.id);
                  setFiles(await listUdFiles());
                }}
                className="cursor-pointer rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:text-destructive"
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
          "mt-4 inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px]",
          "text-destructive/80 transition-colors hover:text-destructive",
        )}
      >
        <Eraser className="size-3" />
        Erase this timeline
      </button>
    </div>
  );
}
