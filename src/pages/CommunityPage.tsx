import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  AlarmClock,
  ArrowDownToLine,
  CloudUpload,
  Database,
  FileQuestion,
  HardDrive,
  Loader2,
  MessageSquarePlus,
  Send,
  Trash2,
} from "lucide-react";
import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { TagAvatar } from "@/components/archive/bits";
import { base64ToBytes, bufToBase64, bytesToBlob } from "@/lib/codec";
import {
  deleteCommunityBlobs,
  hasLocalBlob,
  localCommunityUsage,
  MAX_INLINE_B64,
  MAX_UPLOAD_BYTES,
  probeStorage,
  readCommunityBlob,
  requestPersistence,
  saveCommunityFile,
  storageQuota,
  type StorageBackend,
} from "@/lib/community-storage";
import { saveBlob } from "@/lib/zip";
import { formatBytes, kindIconOf, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { uploadToConvexStorage } from "@/lib/storage";
import { downloadFromStorage, downloadStored } from "@/lib/drops";

interface CommunityEntry {
  _id: Id<"communityFiles">;
  ownerTag: string;
  kind: "request" | "file";
  title: string;
  description: string | null;
  fileName: string | null;
  mime: string | null;
  size: number | null;
  storageKey: string | null;
  storageId: string | null;
  payload: string | null;
  downloadable: boolean;
  purgeAt: number;
  downloads: number;
  createdAt: number;
}

export function CommunityPage() {
  const list = useQuery(api.community.list) as CommunityEntry[] | undefined;
  const createRequest = useMutation(api.community.createRequest);
  const registerFile = useMutation(api.community.registerFile);
  const recordDownload = useMutation(api.community.recordDownload);
  const removePost = useMutation(api.community.remove);
  const purgeExpired = useMutation(api.community.purgeExpired);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  const me = useQuery(api.profile.getMe);

  const [tab, setTab] = useState<"all" | "request" | "file">("all");
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [backend, setBackend] = useState<StorageBackend | null>(null);
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(
    null,
  );
  const [localBytes, setLocalBytes] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Probe the local backend once so the UI can tell the truth about it.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = await probeStorage();
      if (b === "indexeddb") {
        // Keep a 200 MB community file from being evicted under pressure.
        await requestPersistence();
      }
      if (alive) {
        setBackend(b);
        setQuota(await storageQuota());
        setLocalBytes(await localCommunityUsage());
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Automated 24h TTL cleanup: mark stale rows purged, free local bytes.
  const swept = useRef(false);
  useEffect(() => {
    if (swept.current) return;
    swept.current = true;
    void purgeExpired()
      .then((keys) => deleteCommunityBlobs(keys))
      .then(() => storageQuota())
      .then((q) => setQuota(q))
      .catch(() => undefined);
  }, [purgeExpired]);

  const rows = (list ?? []).filter((r) => (tab === "all" ? true : r.kind === tab));

  async function share() {
    if (!title.trim()) {
      toast.error("Give it a title first");
      return;
    }
    setBusy(true);
    setProgress(0);
    try {
      if (!file) {
        await createRequest({ title, description: description || undefined });
        toast.success("Request posted");
      } else {
        if (file.size > MAX_UPLOAD_BYTES) {
          toast.error("That file is over the 200 MB limit");
          return;
        }

        // 1. Bytes → Convex Storage first: that is the universal copy any
        //    device (and guest) can download. The local write below is now
        //    only a cache for fast re-download on this device.
        setProgress(55);
        const storageId = await uploadToConvexStorage(
          file,
          () => generateUploadUrl({}),
          file.type,
        );
        setProgress(80);

        // 2. Local cache (chunked, with progress).
        const stored = await saveCommunityFile(file, setProgress);

        // 3. Small files also get inlined as a legacy fallback.
        let payload: string | undefined;
        if (file.size <= MAX_INLINE_B64) {
          const buf = await file.arrayBuffer();
          const b64 = bufToBase64(buf);
          if (b64.length <= MAX_INLINE_B64) payload = b64;
        }

        // 4. Metadata → Convex.
        await registerFile({
          title,
          description: description || undefined,
          fileName: stored.name,
          mime: stored.mime,
          size: stored.size,
          storageKey: stored.key,
          storageId,
          payload,
        });

        toast.success("Shared — every device can download it now", {
          description: storageId
            ? "The bytes are in cloud storage. Purged automatically in 24h."
            : "Served from the inline relay copy. Purged automatically in 24h.",
        });
        setQuota(await storageQuota());
        setLocalBytes(await localCommunityUsage());
      }
      setTitle("");
      setDescription("");
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
      setProgress(0);
    }
  }

  const downloadApi = useAction(api.files.download);

  const download = useCallback(
    async (row: CommunityEntry) => {
      // Path 1: cloud storage — the canonical, universally downloadable copy.
      // The authenticated action first; when it refuses (a non-owner on an
      // older upload whose registry row is missing), the registry mint
      // (`files:getUrl`, any signed-in member) still hands back the bytes
      // instead of dead-ending on a permission toast.
      if (row.storageId) {
        let served = false;
        try {
          const url = await downloadApi({ storageId: row.storageId as Id<"_storage"> });
          if (url) {
            await downloadFromStorage(url, row.fileName ?? undefined);
            await recordDownload({ id: row._id });
            served = true;
          }
        } catch {
          /* permission / registry gap — the registry mint below still runs */
        }
        if (served) return;
        if (await downloadStored(row.storageId, { fileName: row.fileName ?? "community-file" })) {
          await recordDownload({ id: row._id });
          return;
        }
      }

      // Path 2: the bytes were inlined for cross-device retrieval.
      if (row.payload) {
        try {
          const bytes = base64ToBytes(row.payload);
          saveBlob(
            bytesToBlob(bytes, row.mime ?? "application/octet-stream"),
            row.fileName ?? "download",
          );
          await recordDownload({ id: row._id });
          return;
        } catch {
          /* fall through to the local copy */
        }
      }

      // Path 3: the uploader's own device still has the IndexedDB cache.
      try {
        const blob = await readCommunityBlob(row.storageKey ?? "");
        if (blob) {
          saveBlob(blob, row.fileName ?? "download");
          await recordDownload({ id: row._id });
          return;
        }
      } catch {
        /* fall through */
      }

      toast.error("File unavailable", {
        description:
          "The bytes are no longer available anywhere. Ask the owner to re-upload it.",
      });
    },
    [downloadApi, recordDownload],
  );

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-3 pb-8 pt-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">
          Requests, APKs &amp; Files
        </h1>
        <p className="font-mono text-xs text-muted-foreground">
          Cloud storage · download from any device · up to 200 MB per file ·
          purged automatically in 24h
        </p>
      </header>

      {/* Storage status — replaces the old "cloud not connected" banner */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-2 rounded-xl border p-3 text-xs",
          backend === "memory"
            ? "border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10"
            : "border-border bg-card/50",
        )}
      >
        {backend === null ? (
          <>
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
            <span className="text-muted-foreground">Checking local storage…</span>
          </>
        ) : backend === "indexeddb" ? (
          <>
            <Database className="size-3.5 shrink-0 text-primary" />
            <span className="font-semibold">Browser storage (IndexedDB)</span>
            <span className="text-muted-foreground">
              Files are written straight to this device — nothing is uploaded.
              {localBytes ? ` ${formatBytes(localBytes)} in community files.` : ""}
              {quota?.quota
                ? ` ${formatBytes(quota.usage)} of ${formatBytes(quota.quota)} used.`
                : ""}
            </span>
          </>
        ) : (
          <>
            <HardDrive className="size-3.5 shrink-0 text-[var(--neon-2)]" />
            <span className="font-semibold text-[var(--neon-2)]">
              Memory-only session storage
            </span>
            <span className="text-muted-foreground">
              IndexedDB is unavailable (private mode?), so files live in this tab
              and are lost on reload. Everything else works normally.
            </span>
          </>
        )}
      </div>

      {/* Composer */}
      <section className="glass rounded-2xl p-4">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title — e.g. “Need XY v2.3 mod APK”"
          aria-label="Post title"
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Details (optional): version, device, mirror notes…"
          aria-label="Post details"
          rows={2}
          className="mt-2 w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
        />

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0] ?? null;
              setFile(picked);
              setProgress(0);
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
          >
            <CloudUpload className="size-3.5" />
            {file ? `${file.name} · ${formatBytes(file.size)}` : "Attach any file"}
          </button>
          {file && (
            <>
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  setProgress(0);
                  if (fileRef.current) fileRef.current.value = "";
                }}
                className="font-mono text-[11px] text-muted-foreground hover:text-destructive"
              >
                remove
              </button>
              {file.size > MAX_UPLOAD_BYTES && (
                <span className="font-mono text-[11px] text-destructive">
                  over the 200 MB limit
                </span>
              )}
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void share()}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/15 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/25 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : file ? (
              <Send className="size-3.5" />
            ) : (
              <MessageSquarePlus className="size-3.5" />
            )}
            {busy ? `${progress}%` : file ? "Store & share" : "Post request"}
          </button>
        </div>
        {busy && file && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${progress}%` }}
            />
          </div>
        )}
      </section>

      {/* Tabs */}
      <div className="flex gap-1.5">
        {(["all", "file", "request"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={cn(
              "rounded-full border px-3 py-1 font-mono text-[11px] capitalize transition-colors",
              tab === t
                ? "border-primary/60 bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            {t === "all" ? "Everything" : t === "file" ? "Files & APKs" : "Requests"}
          </button>
        ))}
      </div>

      {/* List */}
      <div className="space-y-2.5">
        {rows.length === 0 && (
          <p className="py-12 text-center font-mono text-xs text-muted-foreground">
            Nothing here yet. Post the first request.
          </p>
        )}
        {rows.map((row) => (
          <CommunityRow
            key={row._id}
            row={row}
            isMine={row.ownerTag === me?.tag}
            onDownload={() => void download(row)}
            onRemove={async () => {
              if (row.storageKey) await deleteCommunityBlobs([row.storageKey]);
              await removePost({ id: row._id });
              setQuota(await storageQuota());
              setLocalBytes(await localCommunityUsage());
            }}
          />
        ))}
      </div>
    </div>
  );
}

function CommunityRow({
  row,
  isMine,
  onDownload,
  onRemove,
}: {
  row: CommunityEntry;
  isMine: boolean;
  onDownload: () => void;
  onRemove: () => void;
}) {
  // Pre-built element, not a component value: a component created during
  // render would remount (losing state) on every re-render of the row.
  const iconEl = createElement(
    row.kind === "file"
      ? kindIconOf(row.mime ?? "", row.fileName ?? "")
      : FileQuestion,
    { className: "size-3" },
  );
  const [left, setLeft] = useState(() => row.purgeAt - Date.now());
  // Whether *this* device still holds the bytes.
  const [local, setLocal] = useState<boolean | null>(null);

  useEffect(() => {
    const t = window.setInterval(
      () => setLeft(row.purgeAt - Date.now()),
      30_000,
    );
    return () => window.clearInterval(t);
  }, [row.purgeAt]);

  useEffect(() => {
    let alive = true;
    if (row.kind === "file" && row.storageKey) {
      void hasLocalBlob(row.storageKey).then((has) => {
        if (alive) setLocal(has);
      });
    }
    return () => {
      alive = false;
    };
  }, [row.kind, row.storageKey]);

  const hours = Math.max(0, Math.floor(left / 3_600_000));
  const mins = Math.max(0, Math.floor((left % 3_600_000) / 60_000));
  // Downloadable from cloud storage, the inline relay, or this device's cache.
  const canFetch =
    row.kind === "file" && (!!row.storageId || !!row.payload || local === true);

  return (
    <article className="glass flex gap-3 rounded-xl p-3">
      <TagAvatar tag={row.ownerTag} className="size-9 text-[10px]" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <p className="truncate text-sm font-semibold">{row.title}</p>
          <span className="font-mono text-[10px] text-muted-foreground">
            {row.ownerTag} · {timeAgo(row.createdAt)}
          </span>
        </div>
        {row.description && (
          <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">
            {row.description}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
          {row.kind === "file" ? (
            <>
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5">
                {iconEl}
                {row.fileName}
              </span>
              <span>{formatBytes(row.size ?? 0)}</span>
              <span>· {row.downloads} downloads</span>
              <span className="inline-flex items-center gap-1 text-[var(--neon-2)]">
                <AlarmClock className="size-3" />
                {left > 0 ? `purge in ${hours}h ${mins}m` : "purging…"}
              </span>
              {row.storageId || row.payload ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-primary"
                  title="Stored in the cloud — downloadable from any device"
                >
                  <CloudUpload className="size-3" />
                  cloud storage
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5"
                  title="Uploaded before cloud storage existed — the bytes may only exist on the uploader's device"
                >
                  <HardDrive className="size-3" />
                  legacy local copy
                </span>
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5">
              <FileQuestion className="size-3" />
              open request
            </span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-1.5">
        {canFetch && (
          <button
            type="button"
            onClick={onDownload}
            aria-label="Download"
            className="rounded-lg border border-primary/50 bg-primary/10 p-2 text-primary transition-colors hover:bg-primary/20"
          >
            <ArrowDownToLine className="size-3.5" />
          </button>
        )}
        {isMine && (
          <button
            type="button"
            onClick={onRemove}
            aria-label="Delete"
            className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>
    </article>
  );
}