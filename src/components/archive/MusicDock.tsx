import { Loader2, Music4, Pause, Play, SkipForward, X } from "lucide-react";
import { useMusicPlayer } from "@/hooks/use-music-player";
import { getMusicPlayer } from "@/lib/music-player";
import { findTrack } from "@/lib/music-vault";
import { cn } from "@/lib/utils";

/**
 * Compact "now playing" dock for the background player.
 *
 * Rendered once by the shell, outside the routed `<Outlet />`, so it survives
 * every navigation while a track keeps playing. The Music tab keeps the full
 * controls (seek + volume); this is the minimal remote.
 */
export function MusicDock({ hidden = false }: { hidden?: boolean }) {
  const player = getMusicPlayer();
  const { trackId, status, offline } = useMusicPlayer();
  const track = findTrack(trackId);

  if (hidden || !track) return null;

  const playing = status === "playing";
  const loading = status === "loading";

  return (
    <div
      role="region"
      aria-label="Background music player"
      className={cn(
        "fixed inset-x-3 bottom-20 z-40 mx-auto flex max-w-sm items-center gap-2 rounded-2xl border border-primary/30 bg-card/95 p-2 shadow-xl backdrop-blur-xl",
        "lg:inset-x-auto lg:right-4 lg:bottom-4 lg:mx-0 lg:w-80",
      )}
    >
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-xl border border-white/10 text-white"
        style={{
          background: `linear-gradient(135deg, ${track.palette[0]}, ${track.palette[1]})`,
        }}
      >
        <Music4 className="size-3.5" />
      </span>

      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-semibold">{track.title}</p>
        <p className="truncate text-[10px] text-muted-foreground">
          {track.artist}
          {offline ? " · offline" : ""}
        </p>
      </div>

      <button
        type="button"
        onClick={() => player.toggle()}
        aria-label={
          playing ? "Pause background music" : "Play background music"
        }
        className="grid size-8 shrink-0 place-items-center rounded-xl border border-primary/50 bg-primary/10 text-primary transition-colors hover:bg-primary/20"
      >
        {loading ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : playing ? (
          <Pause className="size-3.5" />
        ) : (
          <Play className="size-3.5" />
        )}
      </button>

      <button
        type="button"
        onClick={() => void player.next()}
        aria-label="Next track"
        className="grid size-8 shrink-0 place-items-center rounded-xl border border-border text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
      >
        <SkipForward className="size-3.5" />
      </button>

      <button
        type="button"
        onClick={() => player.stop()}
        aria-label="Stop background music"
        className="grid size-8 shrink-0 place-items-center rounded-xl text-muted-foreground transition-colors hover:text-destructive"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
