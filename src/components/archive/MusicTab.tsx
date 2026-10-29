import {
  Check,
  Cloud,
  Download,
  HardDrive,
  Headphones,
  Loader2,
  Music4,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Slider } from "@/components/ui/slider";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAuth } from "@/hooks/use-auth";
import { useCloudMusicLibrary } from "@/hooks/use-cloud-music";
import { useMusicPlayer, useMusicProgress } from "@/hooks/use-music-player";
import { isOwnerTag } from "@/lib/owner";
import { useMutation } from "convex/react";
import { getFxEngine } from "@/lib/audio-fx";
import { getMusicPlayer } from "@/lib/music-player";
import {
  downloadTrack,
  listDownloads,
  removeDownload,
  type DownloadProgress,
  type DownloadedTrack,
} from "@/lib/music-store";
import {
  formatBytes,
  formatRuntime,
  MUSIC_MOODS,
  MUSIC_TOTAL_RUNTIME,
  MUSIC_TRACKS,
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
 * Music tab of the Theme & Background Music module.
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
  const cloudById = useMemo(
    () => new Map((cloudLibrary ?? []).map((row) => [row.trackId, row])),
    [cloudLibrary],
  );
  const cloudCount = cloudById.size;

  const { user } = useAuth();
  const isMaster = isOwnerTag(user?.tag);
  const requestUploadUrl = useMutation(api.music.uploadUrl);
  const attachMaster = useMutation(api.music.attach);
  const detachMaster = useMutation(api.music.detach);
  const filePicker = useRef<HTMLInputElement>(null);
  const [uploadTarget, setUploadTarget] = useState<MusicTrack | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);

  /**
   * Upload an owned master into Convex Storage and bind it to its catalogue id.
   *
   * Three steps, all server-authorised: ask for a one-shot upload URL, PUT the
   * bytes to it, then attach the resulting storage id to the track. Only the
   * Master Owner can do this (`convex/music.ts`), and the file's size and MIME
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

  const handleDetach = async (track: MusicTrack) => {
    try {
      await detachMaster({ trackId: track.id });
      toast.success("Removed from the cloud library");
    } catch (caught) {
      toast.error(
        caught instanceof Error ? caught.message : "Could not remove that master.",
      );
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
    const track = MUSIC_TRACKS.find((entry) => entry.id === initialTrackId);
    if (track) void player.play(track);
  }, [ready, initialTrackId, player]);

  const visible = useMemo(
    () =>
      filter === "all"
        ? MUSIC_TRACKS
        : MUSIC_TRACKS.filter((track) => track.mood === filter),
    [filter],
  );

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
            {MUSIC_TRACKS.length} curated tracks ·{" "}
            {formatRuntime(MUSIC_TOTAL_RUNTIME)} of background music ·{" "}
            {cloudCount > 0
              ? `${cloudCount} master${cloudCount === 1 ? "" : "s"} in Convex cloud storage`
              : "cloud library empty — bundled loops play until masters are uploaded"}
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-border bg-card/60 px-3 py-2 font-mono text-[10px] text-muted-foreground">
          <HardDrive className="size-3.5 text-primary" />
          <span>
            {downloadedCount}/{MUSIC_TRACKS.length} offline
          </span>
          <span className="opacity-40">·</span>
          <span>{formatBytes(downloadedBytes)}</span>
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
          count={MUSIC_TRACKS.length}
          onClick={() => setFilter("all")}
        />
        {MUSIC_MOODS.map((mood) => (
          <FilterChip
            key={mood.id}
            active={filter === mood.id}
            label={mood.label}
            count={
              MUSIC_TRACKS.filter((track) => track.mood === mood.id).length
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

              <div className="flex items-center justify-between gap-2">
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

                {isMaster &&
                  (cloudById.has(track.id) ? (
                    <button
                      type="button"
                      onClick={() => void handleDetach(track)}
                      className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive"
                      aria-label={`Remove the cloud master for ${track.title}`}
                    >
                      <Trash2 className="size-3" />
                      Master
                    </button>
                  ) : (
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
                      Upload
                    </button>
                  ))}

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

      <p className="flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground">
        <Music4 className="mt-0.5 size-3.5 shrink-0" />
        Masters are streamed from Convex cloud storage, so the right track plays
        on every device. {isMaster
          ? "You are the Master Owner: use Upload on a track to store the real audio file in the cloud library."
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
      <span className="ml-1.5 opacity-60">{count}</span>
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
  const { trackId, status, duration, volume, offline } = useMusicPlayer();
  const position = useMusicProgress();
  const track = trackId
    ? MUSIC_TRACKS.find((entry) => entry.id === trackId)
    : null;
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
          aria-label="Volume"
          min={0}
          max={1}
          step={0.01}
          value={[volume]}
          onValueChange={(next) => player.setVolume(next[0] ?? 0)}
          className="max-w-40 flex-1"
        />
        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
          {Math.round(volume * 100)}%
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
