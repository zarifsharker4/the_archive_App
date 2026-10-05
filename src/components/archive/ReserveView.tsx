import { DropDialog } from "@/components/archive/DropDialog";
import { DropRow, type Post } from "@/components/archive/DropGrid";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { downloadFromVault } from "@/lib/drops";
import { formatBytes, timeAgo } from "@/lib/format";
import {
  deleteVaultFile,
  getVaultFileByPostId,
  listVaultFiles,
  vaultUsage,
  VAULT_CAPACITY_BYTES,
  type VaultFile,
  type VaultUsage,
} from "@/lib/vault";
import { useMutation, useQuery } from "convex/react";
import {
  CloudOff,
  HardDrive,
  Loader2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

export function ReserveView() {
  const { user } = useAuth();
  const myDrops = useQuery(api.posts.listMyDrops);
  const setReserved = useMutation(api.posts.setReserved);
  const deleteDrop = useMutation(api.posts.deleteDrop);

  const [vaultFiles, setVaultFiles] = useState<VaultFile[] | null>(null);
  const [usage, setUsage] = useState<VaultUsage | null>(null);
  const [selected, setSelected] = useState<Post | null>(null);

  const refreshVault = useCallback(async () => {
    setVaultFiles(await listVaultFiles());
    setUsage(await vaultUsage());
  }, []);

  useEffect(() => {
    void refreshVault();
  }, [refreshVault, myDrops]);

  const reservedPosts = (myDrops ?? []).filter((p) => p.reserved);

  const release = async (post: Post) => {
    try {
      await setReserved({ postId: post._id, reserved: false });
      toast.success("Released to the global grid");
      void refreshVault();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  const remove = async (post: Post) => {
    try {
      await deleteDrop({ postId: post._id });
      await deleteVaultFileSafe(post._id);
      toast.success("Drop deleted everywhere it lives");
      void refreshVault();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  return (
    <div className="px-4 py-6 sm:px-6">
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-xl font-black tracking-tight sm:text-2xl">
          Personal Reserve <span className="font-mono text-primary">#pin</span>
        </h1>
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
          shielded from the feed · yours until you delete it
        </p>
      </header>

      <div className="mb-6 flex items-start gap-3 rounded-xl border border-primary/25 bg-primary/5 p-3.5">
        <CloudOff className="mt-0.5 size-4 shrink-0 text-primary" />
        <p className="text-xs leading-5 text-muted-foreground">
          Reserve drops stay isolated to your account and this device's vault.
          Nothing here auto-deletes — every file is kept until you remove it,
          inside a strict <b className="text-foreground">10 GB per-device</b>{" "}
          capacity with itemized manual deletion when it fills up.
        </p>
      </div>

      {/* Reserved posts */}
      <h2 className="mb-3 text-sm font-bold tracking-tight">
        Reserved drops {reservedPosts.length > 0 && `(${reservedPosts.length})`}
      </h2>
      {myDrops === undefined ? (
        <div className="flex h-24 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : reservedPosts.length === 0 ? (
        <p className="mb-6 rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
          Nothing reserved yet. Flip the{" "}
          <span className="font-mono text-primary">#pin</span> switch when
          dropping a file to shield it here.
        </p>
      ) : (
        <div className="mb-6 space-y-2">
          {reservedPosts.map((post) => (
            <div key={post._id} className="relative">
              <DropRow post={{ ...post, mine: true }} onSelect={setSelected} />
              <div className="absolute right-2 top-1/2 flex -translate-y-1/2 gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                  onClick={() => void release(post)}
                >
                  Release
                </Button>
                <Button
                  size="icon"
                  variant="outline"
                  className="size-7 text-destructive"
                  onClick={() => void remove(post)}
                  aria-label="Delete drop"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Local vault */}
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold tracking-tight">
          Local vault <span className="text-muted-foreground">(this device)</span>
        </h2>
        {user?.tag && (
          <span className="font-mono text-[10px] text-muted-foreground">{user.tag}</span>
        )}
      </div>
      {vaultFiles === null ? (
        <div className="flex h-24 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : vaultFiles.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
          Vault is empty. Files you drop land here (IndexedDB) — bytes never
          leave this browser.
        </p>
      ) : (
        <div className="space-y-2">
          {vaultFiles.map((f) => (
            <VaultRow key={f.id} file={f} onChanged={refreshVault} />
          ))}
        </div>
      )}

      {/* 10 GB vault storage meter */}
      {usage && (
        <div className="mt-6 rounded-xl border border-border bg-muted/20 p-3.5">
          <div className="mb-2 flex items-center justify-between font-mono text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <HardDrive className="size-3.5" /> vault capacity (this device)
            </span>
            <span>
              Used: {formatBytes(usage.usedBytes)} / {formatBytes(usage.capacityBytes)}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${Math.min(100, (usage.usedBytes / usage.capacityBytes) * 100)}%` }}
            />
          </div>
          {usage.systemQuota > 0 && (
            <p className="mt-1.5 text-right font-mono text-[10px] text-muted-foreground">
              browser quota: {formatBytes(usage.systemUsage)} / {formatBytes(usage.systemQuota)} · delete any file above to free space
            </p>
          )}
        </div>
      )}

      <DropDialog post={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

async function deleteVaultFileSafe(postId: string) {
  const f = await getVaultFileByPostId(postId);
  if (f) await deleteVaultFile(f.id);
}

function VaultRow({ file, onChanged }: { file: VaultFile; onChanged: () => Promise<void> }) {
  const shielded = file.reserved;

  return (
    <div className="glass flex items-center gap-3 rounded-xl p-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
        {shielded ? (
          <ShieldCheck className="size-4 text-primary" />
        ) : (
          <HardDrive className="size-4 text-muted-foreground" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-xs font-medium">{file.name}</p>
        <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
          {formatBytes(file.originalSize)} → {formatBytes(file.compressedSize)} ·{" "}
          {timeAgo(file.createdAt)} ·{" "}
          {shielded ? (
            <span className="text-primary">shielded</span>
          ) : (
            "kept until you delete it"
          )}
        </p>
      </div>
      <Button
        size="icon"
        variant="outline"
        className="size-8"
        onClick={async () => {
          await downloadFromVault(file.postId ?? file.id);
        }}
        aria-label={`Download ${file.name}`}
      >
        <HardDrive className="size-3.5" />
      </Button>
      <Button
        size="icon"
        variant="outline"
        className="size-8 text-destructive"
        onClick={async () => {
          await deleteVaultFile(file.id);
          toast.success("Removed from local vault");
          await onChanged();
        }}
        aria-label={`Delete ${file.name}`}
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}
