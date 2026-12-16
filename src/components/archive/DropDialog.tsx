import { MetricChip, TagAvatar } from "@/components/archive/bits";
import type { Post } from "@/components/archive/DropGrid";
import { Button } from "@/components/ui/button";
import type { Id } from "@/convex/_generated/dataModel";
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
  downloadStored,
  localBlobUrl,
  rememberUnlock,
  resolveStoredUrl,
  shareDrop,
} from "@/lib/drops";
import { isOwnerTag } from "@/lib/owner";
import { readDocument, stageReaderDocument } from "@/lib/doc-reader";
import { unwrapLegacyFile } from "@/lib/archive-unwrap";
import { useNavigate } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { GRID_DOWNLOAD_PRICE, chargeGridDownload } from "@/lib/economy";
import { useIsOnline } from "@/hooks/use-offline-queue";
import { base64ToBytes } from "@/lib/codec";
import { enqueue } from "@/lib/offline-queue";
import { getVaultFileByPostId } from "@/lib/vault";
import { KIND_META, formatBytes, kindOf, timeAgo } from "@/lib/format";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Download,
  ExternalLink,
  FileText,
  HardDrive,
  Hash,
  History,
  Loader2,
  Lock,
  LockKeyhole,
  LockOpen,
  RotateCcw,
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
  const online = useIsOnline();
  const { user } = useAuth();
  const verifyPin = useMutation(api.posts.verifyPin);
  const deleteDrop = useMutation(api.posts.deleteDrop);
  const setReserved = useMutation(api.posts.setReserved);
  // Dungeon Master governance: these mutations are owner-gated on the server.
  const me = useQuery(api.users.currentUser);
  const ownerDelete = useMutation(api.posts.ownerDeleteDrop);
  const ownerSetPin = useMutation(api.posts.ownerSetDropPin);
  const ownerSetPrivacy = useMutation(api.posts.ownerSetDropPrivacy);
  // Declared here, with the other hooks: this used to sit *below* the
  // `if (!post) return null` guard, so the hook count changed the moment a drop
  // was selected (or cleared) — React rejects that as a conditional hook call
  // and takes the whole view down with it.
  const downloadApi = useAction(api.files.download);
  // Authenticated registry mint (`files:getUrl`). Unlike the headerless
  // backend fetches inside `resolveStoredUrl`, a `useQuery` call carries the
  // Convex Auth session, so the backend's grandfather clause lets ANY
  // signed-in member mint a URL for pre-registry uploads — from this and
  // every other device — on today's backend, with no local re-upload needed.
  const registryUrl = useQuery(
    api.files.getUrl,
    post?.storageId ? { storageId: post.storageId } : "skip",
  );
  const [ownerPin, setOwnerPin] = useState("");
  const isMaster = isOwnerTag(me?.tag);

  const key = post?._id ?? null;
  const [unlocked, setUnlocked] = useState(true);
  const [pin, setPin] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [openingArchive, setOpeningArchive] = useState(false);
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  // Double-tap guard: every mutating button is disabled while one is in flight.
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset the unlock UI whenever a different drop is opened. This adjusts
  // state during render (the sanctioned alternative to a synchronous setState
  // inside an effect), so no committed pass ever shows the previous drop's
  // PIN state under the new one.
  const [prevKey, setPrevKey] = useState(key);
  if (key !== prevKey) {
    setPrevKey(key);
    setError(null);
    setPin("");
    setUnlocked(true);
    setVerifying(false);
  }

  useEffect(() => {
    let alive = true;
    if (!key) return;
    (async () => {
      const ok = await checkUnlocked(key, post?.pinHash);
      if (alive) setUnlocked(ok);
    })();
    return () => {
      alive = false;
    };
  }, [key, post?.pinHash]);

  // ── In-app playback ────────────────────────────────────────────────────
  // Every feed file (video, audio, image, PDF, text, Office, EPUB) is loaded
  // here and played/rendered inside the dialog — no download needed first.
  // Legacy single-file ZIP drops are unwrapped to the real file before use.
  const [preview, setPreview] = useState<{
    url: string | null;
    kind: string;
    text: string | null;
    note: string | null;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    if (!post || !unlocked) {
      setPreview(null);
      setPreviewLoading(false);
      return;
    }
    setPreview(null);
    setPreviewLoading(true);
    const sid = post.storageId;
    (async () => {
      let url: string | null = registryUrl ?? null;
      if (!url && post.mine && sid) {
        try {
          url = await downloadApi({ storageId: sid });
        } catch {
          /* next resolver */
        }
      }
      if (!url && sid) {
        url = await resolveStoredUrl({ storageId: sid, postId: post._id });
      }
      let bytes: Uint8Array | null = null;
      if (url) {
        try {
          const res = await fetch(url);
          if (res.ok) bytes = new Uint8Array(await res.arrayBuffer());
        } catch {
          /* try local copies below */
        }
      }
      if (!bytes && post.mine) {
        try {
          const local = await getVaultFileByPostId(post._id);
          if (local) bytes = new Uint8Array(local.data);
        } catch {
          /* no local copy */
        }
      }
      if (!bytes && post.payload && !post.pinHash) {
        try {
          bytes = base64ToBytes(post.payload);
        } catch {
          /* unreadable relay payload */
        }
      }
      if (!alive) return;
      if (!bytes) {
        setPreview({
          url: null,
          kind: "none",
          text: null,
          note: post.pinHash
            ? "Unlock to preview this drop."
            : post.storageId || post.payload
              ? "This file could not be loaded here."
              : "This drop has no file bytes on this device.",
        });
        setPreviewLoading(false);
        return;
      }
      const unwrapped = await unwrapLegacyFile(post.fileName, post.mime ?? "", bytes);
      const playKind = kindOf(unwrapped.mime, unwrapped.name);
      const buffer = unwrapped.bytes;
      if (
        playKind === "video" ||
        playKind === "audio" ||
        playKind === "image" ||
        playKind === "pdf"
      ) {
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: unwrapped.mime }));
        if (!alive) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        setPreview({ url: objectUrl, kind: playKind, text: null, note: null });
      } else {
        const result = await readDocument({
          name: unwrapped.name,
          mime: unwrapped.mime,
          bytes: buffer,
        });
        if (!alive) return;
        setPreview({
          url: null,
          kind: result.kind,
          text: result.text,
          note: result.note ?? null,
        });
      }
      setPreviewLoading(false);
    })().catch(() => {
      if (alive) {
        setPreview({ url: null, kind: "none", text: null, note: "This file could not be loaded here." });
        setPreviewLoading(false);
      }
    });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [post, unlocked, registryUrl, downloadApi]);

  if (!post) return null;

  const kind = kindOf(post.mime, post.fileName);
  const meta = KIND_META[kind];
  const Icon = meta.icon;

  // ── Open (view in place) ───────────────────────────────────────────────
  //
  // Opens the drop's live cloud copy in a new tab / native viewer instead of
  // running a download: the backend-minted storage URL is a bearer link, so
  // the same resolution that makes Cross-Device Download work makes Open work
  // from any device — browser tab or Capacitor shell. Only stored files can
  // open (inline relay payloads cannot become a servable URL).
  const openFile = async () => {
    if (opening) return;
    setOpening(true);
    try {
      // Fetch the real bytes first so the new tab gets the true file with the
      // right MIME type — legacy drops are unwrapped out of their ZIP wrapper,
      // and the stored copy is never re-labelled.
      let url: string | null = registryUrl ?? null;
      if (!url && post.mine && post.storageId) {
        try {
          url = await downloadApi({ storageId: post.storageId });
        } catch {
          /* next resolver */
        }
      }
      if (!url && post.storageId) {
        url = await resolveStoredUrl({ storageId: post.storageId, postId: post._id });
      }
      let bytes: Uint8Array | null = null;
      if (url) {
        try {
          const res = await fetch(url);
          if (res.ok) bytes = new Uint8Array(await res.arrayBuffer());
        } catch {
          /* try local copies below */
        }
      }
      if (!bytes && post.mine) {
        try {
          const local = await getVaultFileByPostId(post._id);
          if (local) bytes = new Uint8Array(local.data);
        } catch {
          /* no local copy */
        }
      }
      if (!bytes && post.payload && !post.pinHash) {
        try {
          bytes = base64ToBytes(post.payload);
        } catch {
          bytes = null;
        }
      }
      let target: string | null = null;
      if (bytes) {
        const unwrapped = await unwrapLegacyFile(post.fileName, post.mime ?? "", bytes);
        target = localBlobUrl(new Uint8Array(unwrapped.bytes), unwrapped.mime);
      } else if (url) {
        target = url;
      }
      if (!target) {
        toast.error("Nothing to open", {
          description: post.pinHash
            ? "This PIN-locked drop's bytes stay on the device that dropped it."
            : "This drop has no stored copy — download from the dropping device.",
        });
        return;
      }
      // A new tab with an isolated window handle, so the drop page cannot
      // reach back into the app's context. Works in every shell — browser
      // tabs and the Android/iOS WebViews both resolve external URLs here.
      if (typeof window !== "undefined") {
        window.open(target, "_blank", "noopener,noreferrer");
      }
    } finally {
      setOpening(false);
    }
  };

  /**
   * Archive Documents: the same URL resolution as Open, but the bytes are
   * fetched and handed to the built-in reader instead of a new tab, so the
   * file can be read, edited and signed without leaving the app.
   */
  const openInArchive = async () => {
    if ((!post.storageId && !post.payload && !post.mine) || openingArchive) return;
    setOpeningArchive(true);
    try {
      let url: string | null = registryUrl ?? null;
      if (!url && post.mine && post.storageId) {
        try {
          url = await downloadApi({ storageId: post.storageId });
        } catch {
          /* next resolver */
        }
      }
      if (!url && post.storageId) {
        url = await resolveStoredUrl({ storageId: post.storageId, postId: post._id });
      }

      let bytes: ArrayBuffer | null = null;
      if (url) {
        try {
          const response = await fetch(url);
          if (response.ok) bytes = await response.arrayBuffer();
        } catch {
          bytes = null;
        }
      }
      if (!bytes && post.payload && !post.pinHash) {
        const raw = base64ToBytes(post.payload);
        bytes = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
      }
      if (!bytes) {
        toast.error("Archive Documents could not read this drop", {
          description: "Use Open externally, or download a copy first.",
        });
        return;
      }
      const unwrapped = await unwrapLegacyFile(post.fileName, post.mime ?? "", bytes);
      stageReaderDocument({
        name: unwrapped.name,
        mime: unwrapped.mime,
        bytes: unwrapped.bytes,
        source: "The Feed",
      });
      navigate("/dashboard/reader");
    } finally {
      setOpeningArchive(false);
    }
  };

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

  const download = async () => {
    // Every Grid file download costs the same 25 Archive Coins. The balance is
    // checked and the deduction written before a byte is fetched, so a refused
    // download never touches the file.
    const charge = chargeGridDownload(user?.tag, post.fileName);
    if (!charge.ok) {
      toast.error(
        `Downloading from The Grid costs ${GRID_DOWNLOAD_PRICE} Archive Coins`,
        {
          description: `${charge.reason}. Your balance is ${charge.balance}.`,
        },
      );
      return;
    }
    if (Number.isFinite(charge.balance)) {
      toast.success(`−${GRID_DOWNLOAD_PRICE} Archive Coins`, {
        description: `${post.fileName} · balance ${charge.balance}`,
      });
    }
    setDownloading(true);
    try {
      // Owner-owned drops: download through the authenticated path so a stranger
      // holding a storage id cannot mint the owner's URL. A storage-registry
      // miss (uploads older than the `files` table) still falls through to the
      // local vault below instead of dead-ending here.
      if (post.storageId) {
        if (post.mine) {
          try {
            const url = await downloadApi({ storageId: post.storageId });
            if (url) {
              await downloadFromStorage(url, post.fileName);
              return;
            }
          } catch {
            /* registry gap — this device may still hold the original bytes */
          }
        }
        // Authenticated first: the signed-in registry query mints for registry
        // rows AND grandfathered uploads alike, from any device or tab (see
        // `registryUrl`) — the unauthenticated fetches below cannot.
        if (registryUrl) {
          await downloadFromStorage(registryUrl, post.fileName);
          return;
        }
        // Cross-device fix: any device, any tab, any session — the backend
        // mints the live storage URL (`files:getUrl`, then
        // `posts:publicDropUrl` for uploads older than the registry). The
        // old client-built `/api/storage/<id>` path is rejected by current
        // deployments with `InvalidStoragePath`.
        if (
          await downloadStored(post.storageId, {
            postId: post._id,
            fileName: post.fileName,
          })
        ) {
          return;
        }
        // Mint/network failed: fall through to the local vault / relay.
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
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Download failed");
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
    if (working) return;
    // Offline: journal the delete so it is never lost, then let the queue
    // replay it on reconnect (Module 4).
    if (!online) {
      enqueue("posts.deleteDrop", { postId: post._id }, post._id);
      toast.success("Queued for the Recycle Bin", {
        description: "It moves to Trash as soon as you're back online.",
      });
      onClose();
      return;
    }
    setWorking(true);
    try {
      // Soft delete: the drop is moved to the Recycle Bin and stays fully
      // recoverable until it is purged for good.
      await deleteDrop({ postId: post._id });
      toast.success("Moved to the Recycle Bin", {
        description: "Restore it from Trash on The Grid any time.",
      });
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setWorking(false);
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
          {preview?.url && preview.kind === "video" ? (
            <video
              key={preview.url}
              src={preview.url}
              controls
              playsInline
              preload="metadata"
              className="size-full object-contain"
            />
          ) : preview?.url && preview.kind === "audio" ? (
            <div className="flex size-full flex-col items-center justify-center gap-4 p-4">
              <p className="max-w-[85%] break-all text-center font-mono text-xs text-muted-foreground">
                {post.fileName}
              </p>
              <audio src={preview.url} controls className="w-full max-w-xs" />
            </div>
          ) : preview?.url && preview.kind === "image" ? (
            <img
              src={preview.url}
              alt={post.fileName}
              className="size-full object-contain"
            />
          ) : preview?.url && preview.kind === "pdf" ? (
            <iframe
              src={preview.url}
              title={post.fileName}
              className="size-full bg-white"
            />
          ) : preview?.text !== null && preview?.text !== undefined ? (
            <pre className="size-full overflow-auto p-3 text-left font-mono text-[11px] leading-5 break-words whitespace-pre-wrap text-foreground/90">
              {preview.text}
            </pre>
          ) : post.thumb ? (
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
              {preview?.note ? (
                <p className="max-w-[85%] text-center font-mono text-[10px] text-muted-foreground">
                  {preview.note}
                </p>
              ) : previewLoading ? (
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              ) : null}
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

          {/* File facts — the stored size is the real size, nothing is shrunk */}
          <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-muted/30 p-2.5">
            <MetricChip icon={HardDrive}>{formatBytes(post.originalSize)}</MetricChip>
            {post.reserved && <MetricChip tone="cyan">#pin reserved</MetricChip>}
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
            {unlocked && (post.storageId || post.payload || post.mine) && (
              <>
              <Button
                variant="outline"
                className="font-semibold"
                aria-label="Open this drop in Archive Documents"
                onClick={() => void openInArchive()}
                disabled={opening || openingArchive}
              >
                {openingArchive ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <FileText className="size-4" />
                )}
                Archive Documents
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void openFile()}
                disabled={opening || openingArchive}
              >
                {opening ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ExternalLink className="size-4" />
                )}
                Open externally
              </Button>
              </>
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
                  disabled={working}
                  aria-label={post.reserved ? "Release to grid" : "Add to reserve"}
                  onClick={() => void toggleReserve()}
                >
                  {post.reserved ? <ShieldOff className="size-4" /> : <ShieldCheck className="size-4" />}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  disabled={working}
                  aria-label="Move drop to trash"
                  className="text-destructive hover:bg-destructive/10"
                  onClick={() => void remove()}
                >
                  {working ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Trash2 className="size-4" />
                  )}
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

          {post.mine && <TagEditor post={post} />}
          {post.mine && <VersionHistory postId={post._id} />}

          {/* Dungeon Master governance — moderate ANY drop in The Feed. */}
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

/** Parse a free-form tag field into the canonical stored list. */
function parseTags(input: string): string[] {
  return Array.from(
    new Set(
      input
        .split(/[,\s]+/)
        .map((t) => t.trim().toLowerCase().replace(/^#+/, ""))
        .filter((t) => /^[a-z0-9_-]{1,24}$/.test(t)),
    ),
  ).slice(0, 12);
}

/**
 * Inline multi-tag editor for one of your own drops.
 *
 * Editing snapshots the previous state into the version history server-side,
 * so a tag change is always reversible from the Versions panel below.
 */
function TagEditor({ post }: { post: Post }) {
  const updateDrop = useMutation(api.posts.updateDrop);
  const [value, setValue] = useState((post.tags ?? []).join(", "));
  const [busy, setBusy] = useState(false);
  const parsed = parseTags(value);
  const dirty = parsed.join(" ") !== (post.tags ?? []).join(" ");

  // Re-seed the editor when a different drop is opened. Render-time state
  // adjustment instead of a synchronous setState inside an effect.
  const [prevId, setPrevId] = useState(post._id);
  if (post._id !== prevId) {
    setPrevId(post._id);
    setValue((post.tags ?? []).join(", "));
  }

  const save = async () => {
    if (busy || !dirty) return;
    setBusy(true);
    try {
      await updateDrop({ postId: post._id, tags: parsed });
      toast.success("Tags updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save tags");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-border bg-muted/20 p-2.5">
      <p className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
        <Hash className="size-3" /> tags
      </p>
      <div className="flex gap-2">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="work, urgent, q3"
          className="min-w-0 flex-1 rounded-lg border border-border bg-input/60 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-primary"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : "Save"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Version history with rollback.
 *
 * Every edit and rollback snapshots the pre-change state server-side, so this
 * list always has something to restore. Rolling back is itself snapshotted by
 * the backend, which makes the operation reversible — nothing is ever lost.
 */
function VersionHistory({ postId }: { postId: Id<"posts"> }) {
  const versions = useQuery(api.posts.listVersions, { postId });
  const rollback = useMutation(api.posts.rollbackVersion);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const restore = async (versionId: Id<"postVersions">) => {
    if (busy) return;
    setBusy(versionId);
    try {
      await rollback({ postId, versionId });
      toast.success("Rolled back", { description: "Previous state kept as a new revision." });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rollback failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-border bg-muted/20 p-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground"
      >
        <History className="size-3" /> versions
        <span className="ml-auto">
          {versions === undefined ? "…" : `${versions.length} saved`}
        </span>
      </button>

      {open && (
        <div className="mt-2 space-y-1.5">
          {versions === undefined ? (
            <div className="flex h-12 items-center justify-center text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
            </div>
          ) : versions.length === 0 ? (
            <p className="py-2 text-center font-mono text-[11px] text-muted-foreground">
              No edits yet. Change tags, caption or privacy to start a history.
            </p>
          ) : (
            versions.map((version) => (
              <div
                key={version._id}
                className="flex items-center gap-2 rounded-lg border border-border bg-card/60 px-2.5 py-1.5"
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 font-mono text-[10px] text-primary">
                  v{version.revision}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[11px]">
                    {version.fileName}
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {version.reason} · {timeAgo(version.createdAt)}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 text-[10px]"
                  disabled={busy !== null}
                  onClick={() => void restore(version._id)}
                >
                  {busy === version._id ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <RotateCcw className="size-3" />
                  )}
                  Restore
                </Button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
