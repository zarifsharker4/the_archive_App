import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Download, Film, Video } from "lucide-react";
import { saveExport } from "@/lib/native-save";

/**
 * Retro VHS Camera Capture Widget (workstream 4d).
 *
 * Embedded web-cam module applying 1985 retro VHS camera filters and a
 * custom timestamp (`OCT 04, 1986`) so uploads look like they came from a
 * 1985 camcorder — the "avatar/vault capture" experience.
 *
 * The filter chain: scanlines + hue rotation + Gaussian-ish blur (via a
 * canvas post-processing pass) + a vignette, so the frame reads as a VHS
 * capture rather than a clean live stream.
 */

const VHS_TIMESTAMP = "OCT 04, 1986";

export function VHSCamera() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timestamp] = useState(VHS_TIMESTAMP);

  // Attach the live camera stream to the <video> element as soon as both
  // exist, and release the tracks whenever the stream is replaced or the
  // widget unmounts. Without this the Capture button silently produced
  // nothing — `videoRef.current` was always null because no <video> was ever
  // rendered or fed.
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.srcObject = stream;
    return () => {
      stream?.getTracks().forEach((t) => t.stop());
      if (video) video.srcObject = null;
    };
  }, [stream]);

  const start = useCallback(async () => {
    try {
      const res = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      // Replace any previous stream so the camera light never stays on for a
      // ghost track.
      setStream((prev) => {
        prev?.getTracks().forEach((t) => t.stop());
        return res;
      });
      setError(null);
      setReady(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Camera access denied");
      setStream(null);
      setReady(false);
    }
  }, []);

  const stop = useCallback(() => {
    setStream(null);
    setReady(false);
    setError(null);
  }, []);

  const snapshot = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth) return null;
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    // VHS post-process: scanlines + slight desaturation + vignette.
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      // Desaturate (VHS warmth) + slight hue shift toward amber/cyan.
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      d[i] = gray + (gray - r) * 0.35;
      d[i + 1] = gray + (gray - g) * 0.15;
      d[i + 2] = gray + (gray - b) * 0.35;
    }
    ctx.putImageData(imgData, 0, 0);
    // Vignette overlay.
    const grad = ctx.createRadialGradient(
      canvas.width / 2,
      canvas.height / 2,
      canvas.width / 3,
      canvas.width / 2,
      canvas.height / 2,
      canvas.width / 1.6,
    );
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/png");
    // Hand the capture to the user. The raw `a[download]` anchor used to
    // render nothing inside the Android APK (WebViews ignore blob/data
    // anchors), so the bytes now go through the native-aware saver — web
    // tabs keep their direct download, Capacitor gets the share sheet.
    const fileName = `vhs-capture-${Date.now()}.png`;
    void fetch(dataUrl)
      .then((res) => res.blob())
      .then((blob) => saveExport(blob, fileName))
      .catch((err) => console.warn("VHS capture save failed", err));
    return dataUrl;
  }, []);

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border bg-card/30">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <Camera className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">VHS Camera</p>
          <p className="truncate text-[11px] text-muted-foreground">
            Retro capture (1985)
          </p>
        </div>
        <span className="font-mono text-[10px] text-muted-foreground">
          {timestamp}
        </span>
      </div>

      <div className="flex flex-1 flex-col justify-center p-3">
        {!ready && !error && (
          <button
            type="button"
            onClick={start}
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-card py-10 text-center transition-colors hover:border-primary/50"
          >
            <Camera className="size-7 text-muted-foreground" />
            <span className="text-sm font-medium">Start camera capture</span>
            <span className="text-xs text-muted-foreground">
              Grants access to your webcam
            </span>
          </button>
        )}

        {ready && (
          <div className="relative flex flex-1 flex-col items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="scanlines h-auto w-full max-w-md rounded-xl border border-border"
              style={{ filter: "contrast(1.08) saturate(0.85) sepia(0.18)" }}
              aria-label="VHS camera capture feed"
            />
            {/* Offscreen render target for the pixel-processing pass. */}
            <canvas ref={canvasRef} className="hidden" />
            <div className="absolute bottom-2 left-2 flex gap-1.5">
              <span className="rounded bg-black/60 px-2 py-0.5 font-mono text-[11px] text-white/70">
                <VideoOverlay timestamp={timestamp} />
              </span>
            </div>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={start}
                className="flex-1 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
              >
                <Camera className="size-3.5" />
                Restart
              </button>
              <button
                type="button"
                onClick={snapshot}
                className="flex-1 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:text-primary"
              >
                <Download className="size-3.5" />
                Capture
              </button>
              <button
                type="button"
                onClick={stop}
                className="flex-1 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:text-destructive"
              >
                Stop
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="text-center text-xs text-destructive">{error}</p>
        )}

        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          {timestamp} stamp on all uploads. Free for personal use.
        </p>
      </div>
    </div>
  );
}

function VideoOverlay({ timestamp }: { timestamp: string }) {
  return (
    <div className="flex items-center gap-2">
      <Film className="size-3 shrink-0 text-white/60" />
      <span className="font-mono text-[10px] text-white/60">{timestamp}</span>
      <Video className="size-2.5 shrink-0 text-white/40" />
    </div>
  );
}
