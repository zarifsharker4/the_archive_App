import { MetricChip, TagAvatar } from "@/components/archive/bits";
import type { Post } from "@/components/archive/DropGrid";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { api } from "@/convex/_generated/api";
import {
  checkUnlocked,
  downloadFromVault,
  downloadFromStorage,
  downloadRelayed,
  rememberUnlock,
  shareDrop,
} from "@/lib/drops";
import { isOwnerTag } from "@/lib/owner";
import { getVaultFileByPostId } from "@/lib/vault";
import {
  KIND_META,
  formatBytes,
  kindOf,
  savingsPercent,
  timeAgo,
} from "@/lib/format";
import { useAction, useConvex, useMutation, useQuery } from "convex/react";
import {
  Download,
  HardDrive,
  Loader2,
  Lock,
  LockKeyhole,
  LockOpen,
  Share2,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from "lucide-react";
import { makePinHash } from "@/lib/pin";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";


export function DropDialog({
  post,
  onClose,
}: {
  post: Post | null;
  onClose: () => void;
}) {
  const convex = useConvex();
  const verifyPin = useMutation(api.posts.verifyPin);
  const deleteDrop = useMutation(api.posts.deleteDrop);
  const setReserved = useMutation(api.posts.setReserved);
  // Master Owner governance: these mutations are owner-gated on the server.
  const me = useQuery(api.users.currentUser);
  const ownerDelete = useMutation(api.posts.ownerDeleteDrop);
  const ownerSetPin = useMutation(api.posts.ownerSetDropPin);
  const ownerSetPrivacy = useMutation(api.posts.ownerSetDropPrivacy);
  const [ownerPin, setOwnerPin] = useState("");
  const isMaster = isOwnerTag(me?.tag);

  const key = post?._id ?? null;
  const [unlocked, setUnlocked] = useState(true);
  const [pin, setPin] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOwner = post?.mine ?? false;

  useEffect(() => {
    let alive = true;
    setError(null);
    setPin("");
    if (!key) return;
    (async () => {
      const ok = await checkUnlocked(key, post?.pinHash);
      if (alive) setUnlocked(ok);
    })();
    return () => {
      alive = false;
    };
  }, [key, post?.pinHash]);

  if (!post) return null;

  const kind = kindOf(post.mime, post.fileName);
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  const saved = savingsPercent(post.originalSize, post.compressedSize);

  const tryUnlock = async () => {
    setVerifying(true);
    setError(null);
    try {
      const ok = await verifyPin({ postId: post._id, pin });
      if (ok) {
        rememberUnlock(post._id);
        setUnlocked(true);
        toast.success("Drop unlocked");
      } else {
        setError("Wrong PIN");
        setPin("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unlock failed");
    } finally {
      setVerifying(false);
    }
  };

  const downloadApi = useAction(api.files.download);

  const download = async () => {
    setDownloading(true);
    try {
      // Owner-owned drops: download through the authenticated path so a stranger
      // holding a storage id cannot fetch them. Guest/public drops go through
      // the public storage URL by design (see downloadGuestDrop).
      if (post.storageId) {
        try {
          const url = await downloadApi({ storageId: post.storageId });
          if (url) {
            await downloadFromStorage(url, post.fileName);
            return;
          }
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "You do not have permission to download this file.";
          setError(message);
          return;
        }
      }
      // Fallback: own drops come out of this device's vault (original bytes).
      if (post.mine) {
        const local = await getVaultFileByPostId(post._id);
        if (local) {
          await downloadFromVault(post._id);
          return;
        }
      }
      await downloadRelayed(
        {
          fileName: post.fileName,
          payload: post.payload,
          pinHash: post.pinHash,
          onDeviceOnly: post.onDeviceOnly,
        },
        post.fileName,
      );
    } finally {
      setDownloading(false);
    }
  };

  const toggleReserve = async () => {
    try {
      await setReserved({ postId: post._id, reserved: !post.reserved });
      toast.success(
        post.reserved
          ? "Released to the global grid"
          : "Moved to your Personal Reserve (#pin)",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  const remove = async () => {
    try {
      await deleteDrop({ postId: post._id });
      toast.success("Drop deleted");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  // ── Master governance handlers (any drop, not just mine) ──────────────
  const masterLock = async () => {
    try {
      await ownerSetPin({ postId: post._id, pinHash: makePinHash(ownerPin) });
      setOwnerPin("");
      toast.success("Master: drop PIN-locked");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  const masterUnlock = async () => {
    try {
      await ownerSetPin({ postId: post._id });
      toast.success("Master: PIN cleared");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  const masterPrivacy = async () => {
    try {
      await ownerSetPrivacy({ postId: post._id, reserved: !post.reserved });
      toast.success(post.reserved ? "Master: published to The Feed" : "Master: moved to Reserve");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  const masterRemove = async () => {
    try {
      await ownerDelete({ postId: post._id });
      toast.success("Master: drop purged");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  return (
    <Dialog open={!!post} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="glass max-h-[92dvh] w-[calc(100vw-2rem)] max-w-md overflow-y-auto rounded-2xl p-0 sm:rounded-2xl">
        {/* Preview */}
        <div className="scanlines relative aspect-square w-full overflow-hidden rounded-t-2xl bg-black">
          {post.thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={post.thumb}
              alt={post.fileName}
              className="size-full object-contain"
            />
          ) : (
            <div
              className="flex size-full flex-col items-center justify-center gap-3"
              style={{
                background: `radial-gradient(130% 130% at 20% 0%, ${meta.from}2e 0%, #05070B 55%, ${meta.to}26 100%)`,
              }}
            >
              <Icon className="size-16" style={{ color: meta.from }} />
              <p className="max-w-[80%] break-all text-center font-mono text-xs text-muted-foreground">
                {post.fileName}
              </p>
            </div>
          )}
          {post.pinHash && !unlocked && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 backdrop-blur-sm">
              <span className="glow-pink flex size-12 items-center justify-center rounded-2xl bg-[var(--neon-2)]/15">
                <Lock className="size-6 text-[var(--neon-2)]" />
              </span>
              <p className="font-mono text-xs tracking-widest text-[var(--neon-2)] uppercase">
                Encrypted drop
              </p>
              <InputOTP maxLength={4} value={pin} onChange={setPin}>
                <InputOTPGroup>
                  <InputOTPSlot index={0} />
                  <InputOTPSlot index={1} />
                  <InputOTPSlot index={2} />
                  <InputOTPSlot index={3} />
                </InputOTPGroup>
              </InputOTP>
              <Button
                size="sm"
                className="w-40 font-semibold"
                disabled={pin.length !== 4 || verifying}
                onClick={() => void tryUnlock()}
              >
                {verifying ? <Loader2 className="size-4 animate-spin" /> : "Unlock"}
              </Button>
              {error && <p className="text-xs text-destructive">{error}</p>}
            </div>
          )}
        </div>

        <div className="p-4">
          {/* Uploader */}
          <DialogHeader className="mb-3 flex-row items-center gap-2.5 space-y-0 text-left">
            <Link
              to={`/dashboard/u/${encodeURIComponent(post.ownerTag)}`}
              onClick={onClose}
              className="flex min-w-0 items-center gap-2.5"
            >
              <TagAvatar tag={post.ownerTag} className="size-9 text-[10px]" />
              <span className="min-w-0">
                <DialogTitle className="truncate font-mono text-sm font-semibold text-primary">
                  {post.ownerTag}
                </DialogTitle>
                <p className="text-[11px] text-muted-foreground">
                  {timeAgo(post.createdAt)}
                </p>
              </span>
            </Link>
            {post.mine && <span className="ml-auto"><MetricChip tone="cyan">yours</MetricChip></span>}
          </DialogHeader>

          {post.caption && (
            <p className="mb-3 text-sm leading-6 text-foreground/90">
              {post.caption}
            </p>
          )}

          {/* Pipeline metrics */}
          <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-muted/30 p-2.5">
            <MetricChip icon={HardDrive}>
              {formatBytes(post.originalSize)} → {formatBytes(post.compressedSize)}
            </MetricChip>
            <MetricChip tone={saved > 2 ? "cyan" : "muted"}>
              −{saved}%
            </MetricChip>
            {post.reserved && <MetricChip tone="cyan">#pin reserved</MetricChip>}
            <span className="ml-auto font-mono text-[10px] text-muted-foreground">
              JSZip · L9
            </span>
          </div>

          {/* Actions */}
          <div className="flex gap-2">
            {unlocked && (
              <Button
                className="flex-1 font-semibold"
                disabled={
                  downloading ||
                  (!post.payload && !post.storageId && !post.mine)
                }
                onClick={() => void download()}
              >
                {downloading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Download className="size-4" />
                )}
                {post.payload || post.storageId || post.mine
                  ? "Download"
                  : "Unavailable"}
              </Button>
            )}
            {unlocked && (
              <Button
                variant="outline"
                size="icon"
                aria-label="Share drop"
                onClick={() =>
                  void shareDrop(
                    {
                      fileName: post.fileName,
                      payload: post.payload,
                      pinHash: post.pinHash,
                      onDeviceOnly: post.onDeviceOnly,
                    },
                    post.caption,
                  )
                }
              >
                <Share2 className="size-4" />
              </Button>
            )}
            {post.mine && (
              <>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label={post.reserved ? "Release to grid" : "Add to reserve"}
                  onClick={() => void toggleReserve()}
                >
                  {post.reserved ? <ShieldOff className="size-4" /> : <ShieldCheck className="size-4" />}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Delete drop"
                  className="text-destructive hover:bg-destructive/10"
                  onClick={() => void remove()}
                >
                  <Trash2 className="size-4" />
                </Button>
              </>
            )}
          </div>

          {post.pinHash && unlocked && (
            <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <LockOpen className="size-3 text-primary" />
              PIN verified — this drop stays unlocked on this device.
            </p>
          )}

          {/* Master Owner governance — moderate ANY drop in The Feed. */}
          {isMaster && (
            <div className="mt-3 rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-2.5">
              <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--neon-2)]">
                Master governance
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={ownerPin}
                  onChange={(e) =>
                    setOwnerPin(e.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="PIN"
                  aria-label="Master PIN to apply"
                  className="h-8 w-16 rounded-lg border border-border bg-input/60 px-2 text-center font-mono text-xs outline-none focus:border-primary"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={ownerPin.length !== 4}
                  onClick={() => void masterLock()}
                >
                  <LockKeyhole className="size-3.5" /> PIN-lock
                </Button>
                <Button variant="outline" size="sm" onClick={() => void masterUnlock()}>
                  <LockOpen className="size-3.5" /> Unlock
                </Button>
                <Button variant="outline" size="sm" onClick={() => void masterPrivacy()}>
                  {post.reserved ? <ShieldOff className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
                  {post.reserved ? "Publish" : "Reserve"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:bg-destructive/10"
                  onClick={() => void masterRemove()}
                >
                  <Trash2 className="size-3.5" /> Purge
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
