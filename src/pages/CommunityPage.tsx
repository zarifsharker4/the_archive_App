import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  AlarmClock,
  ArrowDownToLine,
  CloudUpload,
  FileQuestion,
  Loader2,
  MessageSquarePlus,
  Send,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { TagAvatar } from "@/components/archive/bits";
import {
  communityPath,
  deleteCommunityPaths,
  downloadUrl,
  firebaseConfigured,
  FIREBASE_KEYS,
  uploadCommunityFile,
} from "@/lib/firebase";
import { formatBytes, kindIconOf, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Mirrors the 200 MB ceiling enforced in storage.rules. */
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

interface CommunityEntry {
  _id: Id<"communityFiles">;
  ownerTag: string;
  kind: "request" | "file";
  title: string;
  description: string | null;
  fileName: string | null;
  mime: string | null;
  size: number | null;
  storagePath: string | null;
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
  const me = useQuery(api.profile.getMe);

  const [tab, setTab] = useState<"all" | "request" | "file">("all");
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Automated 24h TTL cleanup: mark stale rows purged, then delete the blobs.
  const swept = useRef(false);
  useEffect(() => {
    if (swept.current) return;
    swept.current = true;
    void purgeExpired()
      .then((paths) => deleteCommunityPaths(paths))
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
        if (!firebaseConfigured) {
          toast.error("Firebase isn't configured yet — see the setup card");
          return;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          toast.error("That file is over the 200 MB community limit");
          return;
        }
        const path = communityPath(file.name);
        await uploadCommunityFile(file, path, setProgress);
        await registerFile({
          title,
          description: description || undefined,
          fileName: file.name,
          mime: file.type || "application/octet-stream",
          size: file.size,
          storagePath: path,
        });
        toast.success("Shared — purged automatically in 24h");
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

  async function download(row: CommunityEntry) {
    if (!row.storagePath) return;
    try {
      const url = await downloadUrl(row.storagePath);
      window.open(url, "_blank", "noopener");
      await recordDownload({ id: row._id });
    } catch {
      toast.error("Could not open that file");
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-3 pb-8 pt-4">
      <header>
        <h1 className="text-xl font-bold tracking-tight">
          Requests, APKs &amp; Files
        </h1>
        <p className="font-mono text-xs text-muted-foreground">
          Community board · every file is purged exactly 24h after upload
        </p>
      </header>

      {!firebaseConfigured && (
        <div className="rounded-xl border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 p-3">
          <p className="flex items-center gap-2 text-xs font-semibold text-[var(--neon-2)]">
            <TriangleAlert className="size-3.5" />
            Cloud storage not connected yet
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Add {FIREBASE_KEYS.join(", ")} in the Keys tab, then publish the
            bundled <code className="text-foreground">storage.rules</code>{" "}
            (Firebase console → Storage → Rules). Requests still post in the
            meantime, and uploads cap at 200&nbsp;MB per file.
          </p>
        </div>
      )}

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
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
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
            <button
              type="button"
              onClick={() => {
                setFile(null);
                if (fileRef.current) fileRef.current.value = "";
              }}
              className="font-mono text-[11px] text-muted-foreground hover:text-destructive"
            >
              remove
            </button>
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
            {busy ? `${progress}%` : file ? "Share file" : "Post request"}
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
              if (row.storagePath) await deleteCommunityPaths([row.storagePath]);
              await removePost({ id: row._id });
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
  const Icon =
    row.kind === "file"
      ? kindIconOf(row.mime ?? "", row.fileName ?? "")
      : FileQuestion;
  const [left, setLeft] = useState(() => row.purgeAt - Date.now());

  useEffect(() => {
    const t = window.setInterval(
      () => setLeft(row.purgeAt - Date.now()),
      30_000,
    );
    return () => window.clearInterval(t);
  }, [row.purgeAt]);

  const hours = Math.max(0, Math.floor(left / 3_600_000));
  const mins = Math.max(0, Math.floor((left % 3_600_000) / 60_000));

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
                <Icon className="size-3" />
                {row.fileName}
              </span>
              <span>{formatBytes(row.size ?? 0)}</span>
              <span>· {row.downloads} downloads</span>
              <span className="inline-flex items-center gap-1 text-[var(--neon-2)]">
                <AlarmClock className="size-3" />
                {left > 0 ? `purge in ${hours}h ${mins}m` : "purging…"}
              </span>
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
        {row.kind === "file" && row.storagePath && (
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