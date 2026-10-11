import { DropDialog } from "@/components/archive/DropDialog";
import {
  DropGrid,
  DropRow,
  ViewToggle,
  type ArchiveView,
  type Post,
} from "@/components/archive/DropGrid";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { formatBytes } from "@/lib/format";
import { deleteVaultFile, getVaultFileByPostId } from "@/lib/vault";
import { useMutation, useQuery } from "convex/react";
import { Cloud, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const VIEW_KEY = "archive.view";

function readStoredView(): ArchiveView {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

/**
 * Personal Reserve (#pin).
 *
 * Reserved drops are ordinary drops flagged `reserved` — their compressed
 * bytes live in Convex Cloud Storage, so they are retrievable from any
 * browser, device or guest session. The old "local vault (this device)" copy
 * and its 10 GB per-device ceiling are gone: nothing is capped here and
 * nothing is tied to the uploader's browser.
 */
export function ReserveView() {
  const { user } = useAuth();
  const myDrops = useQuery(api.posts.listMyDrops);
  const setReserved = useMutation(api.posts.setReserved);
  const deleteDrop = useMutation(api.posts.deleteDrop);

  const [selected, setSelected] = useState<Post | null>(null);
  const [view, setView] = useState<ArchiveView>(readStoredView);

  const changeView = (next: ArchiveView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* private mode */
    }
  };

  const reservedPosts = (myDrops ?? []).filter((p) => p.reserved);
  const reservedBytes = reservedPosts.reduce(
    (s, p) => s + (p.compressedSize ?? 0),
    0,
  );

  const release = async (post: Post) => {
    try {
      await setReserved({ postId: post._id, reserved: false });
      toast.success("Released to the global grid");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  const remove = async (post: Post) => {
    try {
      // Soft delete: the drop moves to the Recycle Bin and stays recoverable.
      await deleteDrop({ postId: post._id });
      // Purge any legacy on-device copy left over from before cloud storage.
      await deleteVaultFileSafe(post._id);
      toast.success("Moved to the Recycle Bin", {
        description: "Recover it from Trash on The Grid any time.",
      });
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
        <Cloud className="mt-0.5 size-4 shrink-0 text-primary" />
        <p className="text-xs leading-5 text-muted-foreground">
          Reserved drops are kept in{" "}
          <b className="text-foreground">universal cloud storage</b> — every
          file syncs to Convex Storage and downloads from any browser, device
          or guest session. There is no per-device vault and no device
          capacity limit; nothing here auto-deletes.
        </p>
      </div>

      {/* Reserved posts */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold tracking-tight">
          Reserved drops {reservedPosts.length > 0 && `(${reservedPosts.length})`}
        </h2>
        <ViewToggle view={view} onChange={changeView} />
      </div>
      {myDrops === undefined ? (
        <div className="mb-6 flex h-24 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : reservedPosts.length === 0 ? (
        <p className="mb-6 rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
          Nothing reserved yet. Flip the{" "}
          <span className="font-mono text-primary">#pin</span> switch when
          dropping a file to shield it here.
        </p>
      ) : view === "grid" ? (
        <div className="mb-6">
          <DropGrid
            posts={reservedPosts.map((post) => ({ ...post, mine: true }))}
            onSelect={setSelected}
            view="grid"
          />
        </div>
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

      {/* Cloud storage status — no per-device cap */}
      <div className="mt-6 rounded-xl border border-border bg-muted/20 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Cloud className="size-3.5 text-primary" /> universal cloud storage
          </span>
          <span>
            {reservedPosts.length} reserved · {formatBytes(reservedBytes)} stored
          </span>
        </div>
        <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">
          Cross-device by design: sign in anywhere (or open a shared link as a
          guest) and the same bytes download.{" "}
          {user?.tag ? (
            <span className="font-mono text-primary">{user.tag}</span>
          ) : null}
        </p>
      </div>

      <DropDialog post={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

async function deleteVaultFileSafe(postId: string) {
  const f = await getVaultFileByPostId(postId);
  if (f) await deleteVaultFile(f.id);
}
