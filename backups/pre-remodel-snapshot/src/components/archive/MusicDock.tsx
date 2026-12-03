import { Link } from "react-router";
import { Loader2, Music4, Pause, Play, SkipForward, X } from "lucide-react";
import { useMusicPlayer } from "@/hooks/use-music-player";
import { getMusicPlayer } from "@/lib/music-player";
import { findTrack } from "@/lib/music-vault";
import { cn } from "@/lib/utils";

/**
 * Persistent background-music bubble.
 *
 * Rendered inside the shell's top header (the desktop menubar and the mobile
 * sticky header), never over the routed content. It used to be a bottom dock
 * that vanished on the Music tab and floated above the mobile tab bar; now it
 * lives permanently at the very top of the app as a compact pill, so playback
 * control is always one tap away and nothing covers the page underneath.
 *
 * Collapsed footprint is minimal on purpose: album chip + play/pause are always
 * visible, the track name appears when the header has room, and next/stop are
 * progressive. The chip links straight to the full Music transport.
 */
export function MusicDock() {
  const player = getMusicPlayer();
  const { trackId, status, offline } = useMusicPlayer();
  const track = findTrack(trackId);

  // No active track → no bubble at all. The header keeps its normal spacing.
  if (!track) return null;

  const playing = status === "playing";
  const loading = status === "loading";

  return (
    <div
      role="region"
      aria-label="Background music player"
      className={cn(
        "flex shrink-0 items-center gap-0.5 rounded-full border border-primary/40",
        "bg-card/90 py-0.5 pl-1 pr-0.5 backdrop-blur-xl",
      )}
    >
      <Link
        to="/dashboard/themes?tab=music"
        aria-label={`Now playing ${track.title} — open the Music vault`}
        title={`${track.title} · ${track.artist}`}
        className="grid size-7 shrink-0 place-items-center rounded-full border border-white/10 text-white transition-transform hover:scale-105"
        style={{
          background: `linear-gradient(135deg, ${track.palette[0]}, ${track.palette[1]})`,
        }}
      >
        <Music4 className="size-3" aria-hidden />
      </Link>

      <span className="hidden min-w-0 max-w-[7rem] truncate text-[10px] font-semibold leading-none text-foreground sm:inline">
        {track.title}
        {offline && (
          <span className="ml-1 font-mono text-[9px] font-normal text-muted-foreground">
            · off
          </span>
        )}
      </span>

      <button
        type="button"
        onClick={() => player.toggle()}
        aria-label={playing ? "Pause background music" : "Play background music"}
        title={playing ? "Pause" : "Play"}
        className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full border border-primary/50 bg-primary/10 text-primary transition-colors hover:bg-primary/20"
      >
        {loading ? (
          <Loader2 className="size-3 animate-spin" aria-hidden />
        ) : playing ? (
          <Pause className="size-3" aria-hidden />
        ) : (
          <Play className="size-3" aria-hidden />
        )}
      </button>

      <button
        type="button"
        onClick={() => void player.next()}
        aria-label="Next track"
        title="Next track"
        className="hidden size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground sm:grid"
      >
        <SkipForward className="size-3" aria-hidden />
      </button>

      <button
        type="button"
        onClick={() => player.stop()}
        aria-label="Stop background music"
        title="Stop"
        className="hidden size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:text-destructive sm:grid"
      >
        <X className="size-3" aria-hidden />
      </button>
    </div>
  );
}
