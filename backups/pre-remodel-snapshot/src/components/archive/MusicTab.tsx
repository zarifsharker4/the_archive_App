import {
  Check,
  Cloud,
  Download,
  HardDrive,
  Headphones,
  Loader2,
  Music4,
  Pause,
  Pen,
  Pencil,
  Play,
  Plus,
  Repeat,
  Repeat1,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAuth } from "@/hooks/use-auth";
import { useCloudMusicLibrary } from "@/hooks/use-cloud-music";
import { useMusicPlayer, useMusicProgress } from "@/hooks/use-music-player";
import { isOwnerTag } from "@/lib/owner";
import { useMutation } from "convex/react";
import { getFxEngine } from "@/lib/audio-fx";
import { getMusicPlayer, MUSIC_MAX_GAIN } from "@/lib/music-player";
import {
  downloadTrack,
  listDownloads,
  removeDownload,
  type DownloadProgress,
  type DownloadedTrack,
} from "@/lib/music-store";
import {
  allMusicTracks,
  customTrackList,
  registerCustomTracks,
  findTrack,
  formatBytes,
  formatRuntime,
  MUSIC_MOODS,
  totalTrackCount,
  type MusicMood,
  type MusicTrack,
} from "@/lib/music-vault";
import { cn } from "@/lib/utils";

type MoodFilter = MusicMood | "all";

interface MusicTabProps {
  /**
   * Optional `?track=<id>` deep link support. The parent passes the id so a
   * shortcut or share link can land directly on a track.
   */
  initialTrackId?: string | null;
}

/**
 * Music tab of the Themes, Music, UI & Scaling Presets module.
 *
 * 25 curated cloud tracks, each with a Download button that moves the full
 * file into this device's persistent vault (IndexedDB). Downloaded tracks are
 * played by the shell-level player singleton, so playback continues while the
 * user navigates anywhere else in the app — and keeps working offline.
 */
export function MusicTab({ initialTrackId = null }: MusicTabProps) {
  const player = getMusicPlayer();
  const { trackId, status, error } = useMusicPlayer();
  const [filter, setFilter] = useState<MoodFilter>("all");
  const [downloads, setDownloads] = useState<Record<string, DownloadedTrack>>(
    {},
  );
  const [busy, setBusy] = useState<
    Record<string, DownloadProgress | undefined>
  >({});
  const [ready, setReady] = useState(false);
  const controllers = useRef(new Map<string, AbortController>());

  // Cloud masters: the deployment's Convex Storage is now the primary source, so
  // the card badge can say whether the *real* track is in the cloud or whether
  // this build is still falling back to the packaged stem.
  const cloudLibrary = useCloudMusicLibrary();
  // Owner-added tracks register before anything computes a track list: the
  // module map is consulted by the player and MediaSession outside React, so
  // it must be current even when nothing re-renders.
  if (cloudLibrary) registerCustomTracks(cloudLibrary);
  const cloudById = useMemo(
    () => new Map((cloudLibrary ?? []).map((row) => [row.trackId, row])),
    [cloudLibrary],
  );
  const cloudCount = cloudById.size;

  // `allMusicTracks()` (not the raw catalogue) applies the Master's edits and
  // drops the tracks they deleted. It rebuilds on every render, which is cheap
  // for a few dozen rows and makes a rename or deletion show up immediately —
  // the cloud list and the overrides arrive as separate reactive queries.
  const allTracks = allMusicTracks();
  const totalTracks = totalTrackCount();
  const curatedCount = totalTracks - customTrackList().length;
  const totalRuntime = allTracks.reduce((sum, t) => sum + t.durationSec, 0);

  const { user } = useAuth();
  const isMaster = isOwnerTag(user?.tag);
  const requestUploadUrl = useMutation(api.music.uploadUrl);
  const requestCustomUploadUrl = useMutation(api.music.uploadCustomUrl);
  const attachMaster = useMutation(api.music.attach);
  const attachCustomMaster = useMutation(api.music.attachCustom);
  const updateTrackMeta = useMutation(api.music.updateMeta);
  const deleteTrack = useMutation(api.music.deleteTrack);
  const filePicker = useRef<HTMLInputElement>(null);
  const [uploadTarget, setUploadTarget] = useState<MusicTrack | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);

  /**
   * Upload an owned master into Convex Storage and bind it to its catalogue id.
   *
   * Three steps, all server-authorised: ask for a one-shot upload URL, PUT the
   * bytes to it, then attach the resulting storage id to the track. Only the
   * Dungeon Master can do this (`convex/music.ts`), and the file's size and MIME
   * are re-checked from Convex's own metadata on attach.
   */
  const handleUpload = async (track: MusicTrack, file: File) => {
    setUploading(track.id);
    try {
      const target = await requestUploadUrl({ trackId: track.id });
      const response = await fetch(target, {
        method: "POST",
        headers: { "Content-Type": file.type || "audio/mpeg" },
        body: file,
      });
      if (!response.ok) throw new Error(`Upload failed (${response.status})`);
      const { storageId } = (await response.json()) as {
        storageId: Id<"_storage">;
      };
      const saved = await attachMaster({ trackId: track.id, storageId });
      toast.success("Cloud master uploaded", {
        description: `${track.title} · ${formatBytes(saved.bytes)}`,
      });
    } catch (caught) {
      toast.error("Upload failed", {
        description:
          caught instanceof Error ? caught.message : "Try a smaller audio file.",
      });
    } finally {
      setUploading(null);
      setUploadTarget(null);
    }
  };

  /**
   * Permanently delete a track from the vault.
   *
   * Curated tracks get a `removed` override (plus their master bytes, when one
   * was uploaded); owner-added tracks lose their row and bytes outright. Every
   * client sees the grid shrink immediately, and playback stops if the deleted
   * track is the one playing.
   */
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const handleDelete = async (track: MusicTrack) => {
    if (deletingId) return;
    const confirmed = window.confirm(
      track.id.startsWith("custom-")
        ? `Permanently delete “${track.title}” and its uploaded audio? This cannot be undone.`
        : `Permanently remove “${track.title}” from the vault for every user? Its uploaded master, if any, is deleted too. This cannot be undone.`,
    );
    if (!confirmed) return;
    setDeletingId(track.id);
    try {
      await deleteTrack({ trackId: track.id });
      if (trackId === track.id) player.stop();
      toast.success("Track deleted from the vault", { description: track.title });
    } catch (caught) {
      toast.error("Could not delete that track", {
        description: caught instanceof Error ? caught.message : "Try again.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  // ── Edit Track (Dungeon Master only) ──────────────────────────────────────
  const [editTarget, setEditTarget] = useState<MusicTrack | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);
  const [editForm, setEditForm] = useState({
    title: "",
    artist: "",
    info: "",
    mood: "ambient" as MusicMood,
    bpm: "",
    durationSec: "",
  });

  const openEdit = (track: MusicTrack) => {
    setEditForm({
      title: track.title,
      artist: track.artist,
      info: track.info ?? "",
      mood: track.mood,
      bpm: String(track.bpm ?? ""),
      durationSec: String(track.durationSec ?? ""),
    });
    setEditTarget(track);
  };

  /**
   * Save the Master's edits.
   *
   * The change is stored as an override (see `music.updateMeta`), so the
   * curated catalogue entry and the uploaded master keep their original bytes
   * and are never rewritten by an edit.
   */
  const handleSaveMeta = async () => {
    if (!editTarget || savingMeta) return;
    const title = editForm.title.trim();
    if (!title) {
      toast.error("Give the track a title");
      return;
    }
    const bpm = Number(editForm.bpm);
    const durationSec = Number(editForm.durationSec);
    setSavingMeta(true);
    try {
      await updateTrackMeta({
        trackId: editTarget.id,
        title,
        artist: editForm.artist.trim() || undefined,
        info: editForm.info.trim() || undefined,
        mood: editForm.mood,
        bpm: Number.isFinite(bpm) && bpm > 0 ? bpm : undefined,
        durationSec:
          Number.isFinite(durationSec) && durationSec > 0
            ? durationSec
            : undefined,
      });
      toast.success("Track details updated", { description: title });
      setEditTarget(null);
    } catch (caught) {
      toast.error("Could not save those details", {
        description: caught instanceof Error ? caught.message : "Try again.",
      });
    } finally {
      setSavingMeta(false);
    }
  };

  // ── Add Music (Dungeon Master only) ──────────────────────────────────────
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({
    title: "",
    artist: "",
    mood: "ambient" as MusicMood,
    bpm: "90",
    durationSec: "",
  });
  const [addFile, setAddFile] = useState<File | null>(null);

  /** Read the runtime straight from the file's audio metadata. */
  const detectDuration = (file: File) => {
    const url = URL.createObjectURL(file);
    const probe = new Audio();
    const done = () => URL.revokeObjectURL(url);
    probe.onloadedmetadata = () => {
      if (Number.isFinite(probe.duration) && probe.duration > 0) {
        setForm((f) => ({ ...f, durationSec: String(Math.round(probe.duration)) }));
      }
      done();
    };
    probe.onerror = done;
    probe.src = url;
  };

  const slugOf = (title: string): string =>
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "track";

  const handleAddMusic = async () => {
    if (adding) return;
    const title = form.title.trim();
    if (!title) {
      toast.error("Give the track a title");
      return;
    }
    if (!addFile) {
      toast.error("Pick an audio file first");
      return;
    }
    const durationSec = Number(form.durationSec);
    if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 3600) {
      toast.error("Set a duration under one hour", {
        description: "It fills in automatically from the file's metadata.",
      });
      return;
    }
    // A unique stable id; a title shared with an existing track gets a
    // numeric suffix instead of overwriting someone's row.
    const base = `custom-${slugOf(title)}`;
    let trackId = base;
    for (let n = 2; allTracks.some((t) => t.id === trackId); n++) {
      trackId = `${base}-${n}`;
    }

    setAdding(true);
    try {
      const target = await requestCustomUploadUrl({});
      const response = await fetch(target, {
        method: "POST",
        headers: { "Content-Type": addFile.type || "audio/mpeg" },
        body: addFile,
      });
      if (!response.ok) throw new Error(`Upload failed (${response.status})`);
      const { storageId } = (await response.json()) as {
        storageId: Id<"_storage">;
      };
      const bpm = Number(form.bpm) || undefined;
      const saved = await attachCustomMaster({
        trackId,
        storageId,
        title,
        artist: form.artist.trim(),
        mood: form.mood,
        bpm,
        durationSec: Math.round(durationSec),
      });
      toast.success("Track added to the vault", {
        description: `${title} · ${formatBytes(saved.bytes)}`,
      });
      setAddOpen(false);
      setForm({ title: "", artist: "", mood: "ambient", bpm: "90", durationSec: "" });
      setAddFile(null);
    } catch (caught) {
      toast.error("Could not add the track", {
        description: caught instanceof Error ? caught.message : "Try again.",
      });
    } finally {
      setAdding(false);
    }
  };

  useEffect(() => {
    let alive = true;
    const inFlight = controllers.current;
    void listDownloads().then((rows) => {
      if (!alive) return;
      setDownloads(Object.fromEntries(rows.map((row) => [row.id, row])));
      setReady(true);
    });
    return () => {
      alive = false;
      inFlight.forEach((controller) => controller.abort());
      inFlight.clear();
    };
  }, []);

  // `?track=` deep link: start that track exactly once, after the vault
  // listing has loaded (so playback picks the saved copy when one exists).
  const deepLinkHandled = useRef(false);
  useEffect(() => {
    if (!ready || !initialTrackId || deepLinkHandled.current) return;
    deepLinkHandled.current = true;
    const track = findTrack(initialTrackId);
    if (track) void player.play(track);
  }, [ready, initialTrackId, player]);

  const visible =
    filter === "all"
      ? allTracks
      : allTracks.filter((track) => track.mood === filter);

  const downloadedCount = Object.keys(downloads).length;
  const downloadedBytes = Object.values(downloads).reduce(
    (sum, entry) => sum + entry.bytes,
    0,
  );

  const startPlayback = (track: MusicTrack) => {
    getFxEngine().play("switch");
    void player.play(track);
  };

  const handleDownload = async (track: MusicTrack) => {
    if (busy[track.id]) return;
    const controller = new AbortController();
    controllers.current.set(track.id, controller);
    setBusy((prev) => ({
      ...prev,
      [track.id]: { phase: "fetching", loaded: 0, total: null },
    }));
    try {
      const meta = await downloadTrack(track, {
        signal: controller.signal,
        onProgress: (progress) => {
          setBusy((prev) => ({ ...prev, [track.id]: progress }));
        },
      });
      setDownloads((prev) => ({ ...prev, [track.id]: meta }));
      toast.success("Saved for offline playback", {
        description: `${track.title} · ${formatBytes(meta.bytes)}`,
      });
      getFxEngine().play("switch");
    } catch (caught) {
      if (!controller.signal.aborted) {
        toast.error("Download failed", {
          description:
            caught instanceof Error
              ? caught.message
              : "The vault is unreachable",
        });
      }
    } finally {
      controllers.current.delete(track.id);
      setBusy((prev) => {
        const next = { ...prev };
        delete next[track.id];
        return next;
      });
    }
  };

  const handleRemove = async (track: MusicTrack) => {
    try {
      await removeDownload(track.id);
      setDownloads((prev) => {
        const next = { ...prev };
        delete next[track.id];
        return next;
      });
      toast.success("Removed from this device", { description: track.title });
    } catch {
      toast.error("Could not remove the offline copy");
    }
  };

  return (
    <div className="space-y-5 pt-1">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <Headphones className="size-5 text-primary" />
            Music Vault
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {totalTracks} tracks · {curatedCount} curated +{" "}
            {totalTracks - curatedCount} yours ·{" "}
            {formatRuntime(totalRuntime)} ·{" "}
            {cloudCount > 0
              ? `${cloudCount}/${totalTracks} streamed from the cloud`
              : "cloud library empty — bundled loops play until masters are uploaded"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isMaster && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 font-mono text-[11px] font-semibold text-primary transition-colors hover:bg-primary/20"
              aria-label="Add a music track to the vault"
            >
              <Plus className="size-3.5" />
              Add Music
            </button>
          )}
          <div className="flex items-center gap-2 rounded-xl border border-border bg-card/60 px-3 py-2 font-mono text-[10px] text-muted-foreground">
            <HardDrive className="size-3.5 text-primary" />
            <span>
              {downloadedCount}/{totalTracks} offline
            </span>
            <span className="opacity-40">·</span>
            <span>{formatBytes(downloadedBytes)}</span>
          </div>
        </div>
      </header>

      <NowPlayingPanel />

      {/* ── Mood filters ────────────────────────────────────────────────── */}
      <div
        role="tablist"
        aria-label="Filter tracks"
        className="flex flex-wrap gap-1.5"
      >
        <FilterChip
          active={filter === "all"}
          label="All"
          count={allTracks.length}
          onClick={() => setFilter("all")}
        />
        {MUSIC_MOODS.map((mood) => (
          <FilterChip
            key={mood.id}
            active={filter === mood.id}
            label={mood.label}
            count={
              allTracks.filter((track) => track.mood === mood.id).length
            }
            onClick={() => setFilter(mood.id)}
          />
        ))}
      </div>

      {/* ── Track cards ─────────────────────────────────────────────────── */}
      <section
        aria-label="Cloud audio vault"
        className="grid grid-cols-1 gap-2.5 md:grid-cols-2"
      >
        {visible.map((track) => {
          const downloaded = downloads[track.id];
          const progress = busy[track.id];
          const active = trackId === track.id;
          const playing = active && status === "playing";
          const loading = active && status === "loading";
          return (
            <article
              key={track.id}
              aria-current={active ? "true" : undefined}
              className={cn(
                "flex flex-col gap-2.5 rounded-2xl border p-3 transition-colors",
                active
                  ? "border-primary/70 bg-primary/5"
                  : "border-border bg-card/50 hover:border-primary/40",
              )}
            >
              <div className="flex items-start gap-3">
                <button
                  type="button"
                  onClick={() => startPlayback(track)}
                  aria-label={
                    playing ? `Pause ${track.title}` : `Play ${track.title}`
                  }
                  aria-pressed={playing}
                  className="relative size-12 shrink-0 overflow-hidden rounded-xl border border-white/10 transition-transform active:scale-95"
                  style={{
                    background: `linear-gradient(135deg, ${track.palette[0]}, ${track.palette[1]})`,
                  }}
                >
                  <span className="absolute inset-0 grid place-items-center bg-black/30 text-white">
                    {loading ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : playing ? (
                      <Pause className="size-4" />
                    ) : (
                      <Play className="size-4" />
                    )}
                  </span>
                  <span className="absolute left-1 top-1 font-mono text-[9px] font-bold text-white/80">
                    {String(track.seed - 100).padStart(2, "0")}
                  </span>
                </button>

                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-semibold leading-tight">
                    {track.title}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {track.artist}
                  </p>
                  {track.info && (
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground/80">
                      {track.info}
                    </p>
                  )}
                  <p className="mt-1 flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                    <span>
                      {formatRuntime(
                        downloaded ? downloaded.durationSec : track.durationSec,
                      )}
                    </span>
                    <span className="opacity-40">·</span>
                    <span className="capitalize">{track.mood}</span>
                    <span className="opacity-40">·</span>
                    <span>{track.bpm} BPM</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px]",
                    downloaded
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                      : "border-border text-muted-foreground",
                  )}
                  title={
                    downloaded
                      ? downloaded.origin === "bucket"
                        ? "Downloaded from the cloud bucket"
                        : "Rendered locally for offline playback"
                      : "Streams from the Archive audio bucket"
                  }
                >
                  {downloaded ? (
                    <Check className="size-3" />
                  ) : (
                    <Cloud className="size-3" />
                  )}
                  {downloaded ? "Offline" : "Cloud"}
                </span>

                {cloudById.has(track.id) && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[10px] text-primary"
                    title="The real master for this track is stored in Convex Storage"
                  >
                    <Cloud className="size-3" />
                    Master
                  </span>
                )}

                {/* Dungeon Master controls. Curated tracks keep their Upload /
                    Replace action (attaching a new master swaps the bytes and
                    deletes only the previous blob for THAT track); Edit writes
                    metadata as an override, and Delete removes the track from
                    every user's vault. */}
                {isMaster && !track.id.startsWith("custom-") && (
                  <button
                    type="button"
                    disabled={uploading === track.id}
                    onClick={() => {
                      setUploadTarget(track);
                      filePicker.current?.click();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-50"
                    aria-label={`Upload the master audio for ${track.title}`}
                  >
                    {uploading === track.id ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Upload className="size-3" />
                    )}
                    {cloudById.has(track.id) ? "Replace" : "Upload"}
                  </button>
                )}

                {isMaster && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEdit(track)}
                      className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
                      aria-label={`Edit the details for ${track.title}`}
                    >
                      <Pencil className="size-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === track.id}
                      onClick={() => void handleDelete(track)}
                      className="inline-flex items-center gap-1 rounded-lg border border-destructive/40 bg-destructive/5 px-2 py-1 font-mono text-[10px] text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
                      aria-label={`Delete ${track.title} from the vault`}
                    >
                      {deletingId === track.id ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <Trash2 className="size-3" />
                      )}
                      Delete
                    </button>
                  </>
                )}

                {downloaded ? (
                  <button
                    type="button"
                    onClick={() => void handleRemove(track)}
                    data-fx="danger"
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive"
                    aria-label={`Remove ${track.title} from this device`}
                  >
                    <Trash2 className="size-3" />
                    Remove
                  </button>
                ) : progress ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-2 py-1 font-mono text-[10px] text-primary">
                    <Loader2 className="size-3 animate-spin" />
                    {progressLabel(progress)}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleDownload(track)}
                    disabled={!ready}
                    className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2 py-1 font-mono text-[10px] font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
                    aria-label={`Download ${track.title} for offline playback`}
                  >
                    <Download className="size-3" />
                    Download
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </section>

      {visible.length === 0 && (
        <p className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
          No tracks in this mood yet.
        </p>
      )}

      {/* One hidden picker for the whole list: the card sets the target, the
          change handler uploads to Convex Storage. */}
      {isMaster && (
        <input
          ref={filePicker}
          type="file"
          accept="audio/*,.mp3,.m4a,.ogg,.wav"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            const track = uploadTarget;
            event.target.value = "";
            if (file && track) void handleUpload(track, file);
          }}
        />
      )}

      {/* ── Edit Track (Dungeon Master only) ────────────────────────────────── */}
      {isMaster && (
        <Dialog
          open={editTarget !== null}
          onOpenChange={(open) => {
            if (!open && !savingMeta) setEditTarget(null);
          }}
        >
          <DialogContent className="max-w-md rounded-2xl p-5">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-bold">
                <Pencil className="size-4 text-primary" /> Edit Track Details
              </DialogTitle>
              <DialogDescription>
                Rename the track, correct the artist, or write a short note. The
                change reaches every user's vault instantly and never rewrites
                the stored audio file.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <label className="block">
                <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  Song title *
                </span>
                <input
                  value={editForm.title}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, title: e.target.value }))
                  }
                  maxLength={80}
                  autoFocus
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </label>

              <label className="block">
                <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  Artist
                </span>
                <input
                  value={editForm.artist}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, artist: e.target.value }))
                  }
                  maxLength={60}
                  placeholder="Artist or source"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </label>

              <label className="block">
                <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  Information
                </span>
                <textarea
                  value={editForm.info}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, info: e.target.value }))
                  }
                  rows={3}
                  maxLength={400}
                  placeholder="Liner notes shown under the track on every device"
                  className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </label>

              <div>
                <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  Category
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {MUSIC_MOODS.map((mood) => (
                    <FilterChip
                      key={mood.id}
                      active={editForm.mood === mood.id}
                      label={mood.label}
                      count={0}
                      onClick={() => setEditForm((f) => ({ ...f, mood: mood.id }))}
                    />
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    Duration (s)
                  </span>
                  <input
                    value={editForm.durationSec}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        durationSec: e.target.value.replace(/\D/g, ""),
                      }))
                    }
                    inputMode="numeric"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    BPM
                  </span>
                  <input
                    value={editForm.bpm}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        bpm: e.target.value.replace(/\D/g, ""),
                      }))
                    }
                    inputMode="numeric"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                </label>
              </div>
            </div>

            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={savingMeta}
                onClick={() => void handleSaveMeta()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {savingMeta ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Check className="size-4" />
                )}
                {savingMeta ? "Saving…" : "Save details"}
              </button>
              <button
                type="button"
                disabled={savingMeta}
                onClick={() => setEditTarget(null)}
                className="rounded-lg border border-border px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* ── Add Music form (Dungeon Master only) ────────────────────────────── */}
      {isMaster && (
        <Dialog open={addOpen} onOpenChange={setAddOpen}>
          <DialogContent className="max-w-md rounded-2xl p-5">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-bold">
                <Plus className="size-4 text-primary" /> Add Music to the Vault
              </DialogTitle>
              <DialogDescription>
                The track uploads to Convex Storage and appears in every user's
                vault immediately. Exclusive for Dungeon Master.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <label className="block">
                <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  Title *
                </span>
                <input
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  maxLength={80}
                  placeholder="Track name"
                  autoFocus
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </label>

              <label className="block">
                <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  Artist
                </span>
                <input
                  value={form.artist}
                  onChange={(e) => setForm((f) => ({ ...f, artist: e.target.value }))}
                  maxLength={60}
                  placeholder="Artist or source"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </label>

              <div>
                <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  Category
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {MUSIC_MOODS.map((mood) => (
                    <FilterChip
                      key={mood.id}
                      active={form.mood === mood.id}
                      label={mood.label}
                      count={0}
                      onClick={() => setForm((f) => ({ ...f, mood: mood.id }))}
                    />
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    Duration (s)
                  </span>
                  <input
                    value={form.durationSec}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, durationSec: e.target.value.replace(/\D/g, "") }))
                    }
                    inputMode="numeric"
                    placeholder="auto"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    BPM (optional)
                  </span>
                  <input
                    value={form.bpm}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, bpm: e.target.value.replace(/\D/g, "") }))
                    }
                    inputMode="numeric"
                    placeholder="90"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  Audio file *
                </span>
                <input
                  type="file"
                  accept="audio/*,.mp3,.m4a,.ogg,.wav"
                  onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    const file = event.target.files?.[0] ?? null;
                    setAddFile(file);
                    if (file) detectDuration(file);
                  }}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary/10 file:px-2 file:py-1 file:font-mono file:text-[11px] file:text-primary outline-none focus:border-primary"
                />
                <span className="mt-1 block text-[10px] text-muted-foreground">
                  MP3 / M4A / OGG / WAV · up to 40 MB
                </span>
              </label>
            </div>

            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={adding}
                onClick={() => void handleAddMusic()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {adding ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                {adding ? "Uploading…" : "Add to vault"}
              </button>
              <button
                type="button"
                disabled={adding}
                onClick={() => setAddOpen(false)}
                className="rounded-lg border border-border px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      <p className="flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground">
        <Music4 className="mt-0.5 size-3.5 shrink-0" />
        Masters are streamed from Convex cloud storage, so the right track plays
        on every device. {isMaster
          ? "You are the Dungeon Master: Upload publishes a master for a catalogue track, Edit renames or re-describes any track, Add Music publishes an entirely new one, and Delete removes it from every user's vault for good."
          : "If a master is missing on this build, Download writes a freshly rendered stem to this device instead — either way the saved file plays offline, anywhere in the app."}
      </p>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}

function FilterChip({
  active,
  label,
  count,
  onClick,
}: {
  active: boolean;
  label: string;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
        active
          ? "border-primary/70 bg-primary/15 text-foreground"
          : "border-border text-muted-foreground hover:border-primary/40",
      )}
    >
      {label}
      {count > 0 && <span className="ml-1.5 opacity-60">{count}</span>}
    </button>
  );
}

function progressLabel(progress: DownloadProgress): string {
  if (progress.phase === "fetching" && progress.total && progress.total > 0) {
    const percent = Math.min(
      99,
      Math.round((progress.loaded / progress.total) * 100),
    );
    return `Downloading ${percent}%`;
  }
  if (progress.phase === "fetching") return "Downloading…";
  if (progress.phase === "rendering") return "Rendering…";
  if (progress.phase === "encoding") return "Encoding…";
  return "Saving…";
}

/** Full player panel for the Music tab (the dock covers the rest of the app). */
function NowPlayingPanel() {
  const player = getMusicPlayer();
  const { trackId, status, duration, volume, boost, offline, loopMode, autoNext } =
    useMusicPlayer();
  const position = useMusicProgress();
  const track = trackId ? findTrack(trackId) : null;
  const total = duration > 0 ? duration : (track?.durationSec ?? 0);
  const playing = status === "playing";

  if (!track) {
    return (
      <div className="glass flex items-center gap-3 rounded-2xl p-3.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <Music4 className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">Background player is idle</p>
          <p className="text-xs text-muted-foreground">
            Start any track — it keeps playing while you browse the rest of the
            app, even with the network off.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="glass space-y-3 rounded-2xl p-3.5">
      <div className="flex items-center gap-3">
        <span
          className="grid size-11 shrink-0 place-items-center rounded-xl border border-white/10 text-white"
          style={{
            background: `linear-gradient(135deg, ${track.palette[0]}, ${track.palette[1]})`,
          }}
        >
          <Music4 className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{track.title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {track.artist}
            {offline && " · offline copy"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <PlayerButton
            label="Previous track"
            onClick={() => void player.previous()}
          >
            <SkipBack className="size-4" />
          </PlayerButton>
          <PlayerButton
            label={playing ? "Pause" : "Play"}
            primary
            onClick={() => player.toggle()}
          >
            {playing ? (
              <Pause className="size-4" />
            ) : (
              <Play className="size-4" />
            )}
          </PlayerButton>
          <PlayerButton label="Next track" onClick={() => void player.next()}>
            <SkipForward className="size-4" />
          </PlayerButton>
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        <span className="w-9 shrink-0 text-right font-mono text-[10px] text-muted-foreground">
          {formatRuntime(Math.min(position, total))}
        </span>
        <Slider
          aria-label="Seek"
          min={0}
          max={Math.max(1, Math.round(total))}
          step={1}
          value={[
            Math.min(Math.round(position), Math.max(1, Math.round(total))),
          ]}
          onValueChange={(next) => player.seek(next[0] ?? 0)}
          className="flex-1"
        />
        <span className="w-9 shrink-0 font-mono text-[10px] text-muted-foreground">
          {formatRuntime(total)}
        </span>
      </div>

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => player.setVolume(volume > 0 ? 0 : 0.8)}
          className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
          aria-label={
            volume > 0 ? "Mute background music" : "Unmute background music"
          }
        >
          {volume > 0 ? (
            <Volume2 className="size-4" />
          ) : (
            <VolumeX className="size-4" />
          )}
        </button>
        <Slider
          aria-label={boost ? "Volume (10× boost range)" : "Volume"}
          min={0}
          // The extended range is the same slider, not a second control: the
          // pen doubles its travel to 1000% and the GainNode follows it.
          max={boost ? MUSIC_MAX_GAIN : 1}
          step={0.01}
          value={[volume]}
          onValueChange={(next) => player.setVolume(next[0] ?? 0)}
          className="max-w-40 flex-1"
        />
        <button
          type="button"
          onClick={() => {
            if (boost) {
              // setBoost clamps the value synchronously before this renders.
              player.setBoost(false);
              if (volume > 1) {
                toast("Boost off — volume clamped to 100%");
              }
              return;
            }
            if (!player.setBoost(true)) {
              toast.error("This browser cannot boost audio (no Web Audio)");
            }
          }}
          aria-pressed={boost}
          aria-label={
            boost
              ? "Disable 10× boost and clamp volume to 100%"
              : "Enable 10× boost (volume up to 1000%)"
          }
          title={
            boost
              ? "10× boost on — tap to clamp back to 100%"
              : "Standard range — tap for up to 1000%"
          }
          className={cn(
            "grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border transition-colors",
            boost
              ? "border-amber-500/60 bg-amber-500/10 text-amber-400"
              : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground",
          )}
        >
          <Pen className="size-3.5" aria-hidden />
        </button>
        <span
          title={
            boost
              ? "Extended gain · limiter engaged above 100%"
              : "Standard gain · capped at 100%"
          }
          className={cn(
            "ml-auto shrink-0 font-mono text-[10px]",
            boost && volume > 1
              ? "text-amber-400"
              : "text-muted-foreground",
          )}
        >
          {Math.round(volume * 100)}%
          {boost && volume > 1 && <span className="ml-0.5">10×</span>}
        </span>
      </div>

      {/* ── Loop / repeat / auto-advance ────────────────────────────────
          Repeat One replays the current track in place; Repeat All keeps
          walking the whole vault (curated + uploaded) forever; auto-play
          next advances once at the end of a track. All three persist. */}
      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
        <button
          type="button"
          onClick={() => player.cycleLoopMode()}
          aria-pressed={loopMode !== "off"}
          aria-label={`Repeat mode: ${loopMode}. Tap to change.`}
          title="Repeat — off → all → one"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[10px] transition-colors",
            loopMode !== "off"
              ? "border-primary/60 bg-primary/10 text-primary"
              : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          {loopMode === "one" ? (
            <Repeat1 className="size-3.5" />
          ) : (
            <Repeat className="size-3.5" />
          )}
          {loopMode === "one"
            ? "Loop one"
            : loopMode === "all"
              ? "Loop all"
              : "Loop off"}
        </button>

        <button
          type="button"
          onClick={() => player.setAutoNext(!autoNext)}
          aria-pressed={autoNext}
          aria-label={`Auto-play next track: ${autoNext ? "on" : "off"}`}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[10px] transition-colors",
            autoNext
              ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-400"
              : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          <SkipForward className="size-3.5" />
          Auto-next {autoNext ? "on" : "off"}
        </button>

        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
          {offline ? "offline copy" : "streaming from cloud"}
        </span>
      </div>
    </div>
  );
}

function PlayerButton({
  label,
  primary = false,
  onClick,
  children,
}: {
  label: string;
  primary?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "grid place-items-center rounded-xl border transition-colors",
        primary
          ? "size-9 border-primary/60 bg-primary text-primary-foreground hover:bg-primary/90"
          : "size-8 border-border text-muted-foreground hover:border-primary/50 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}
