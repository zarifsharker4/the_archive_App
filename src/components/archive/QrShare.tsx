import { Download, QrCode, X } from "lucide-react";
import { useEffect, useState } from "react";
import { getFxEngine } from "@/lib/audio-fx";
import { saveExport } from "@/lib/native-save";
import { buildShareUrl, qrDataUrl, type QrOptions } from "@/lib/qr";
import { cn } from "@/lib/utils";

/**
 * QR share (Section 4).
 *
 * Auto-generates a scannable code for a profile (`/u/:tag`) or a shared drop
 * (`/dashboard/drop/:id`). Renders into a plain <img> from a data URL, so it
 * works fully offline in the installed PWA.
 */
export function QrShare({
  path,
  label,
  className,
  size = 220,
  dark,
  light,
}: {
  /** App-relative path, e.g. "/u/@sarker". */
  path: string;
  label: string;
  className?: string;
  size?: number;
  dark?: string;
  light?: string;
}) {
  const [open, setOpen] = useState(false);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const href = buildShareUrl(path);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const opts: QrOptions = { size: size * 2, dark, light };
    qrDataUrl(href, opts)
      .then((url) => {
        if (!cancelled) {
          setError(null);
          setDataUrl(url);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not build QR code");
      });
    return () => {
      cancelled = true;
    };
  }, [open, href, size, dark, light]);

  const download = () => {
    if (!dataUrl) return;
    // Routed through the native-aware saver: a raw `a[download]` anchor is
    // silently ignored inside the Capacitor APK's WebView.
    void (async () => {
      const blob = await (await fetch(dataUrl)).blob();
      await saveExport(
        blob,
        `archive-qr-${path.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}.png`,
      );
    })();
    getFxEngine().play("click");
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(href);
      getFxEngine().play("switch");
    } catch {
      setError("Clipboard unavailable");
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          getFxEngine().play("click");
        }}
        className={cn(
          "flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm transition-colors",
          "hover:border-primary/50 hover:text-foreground",
          className,
        )}
      >
        <QrCode className="size-4" aria-hidden />
        {label}
      </button>
    );
  }

  return (
    <div className={cn("glass rounded-2xl p-4", className)}>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-semibold">{label}</p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close QR code"
          className="text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : dataUrl ? (
        <img
          src={dataUrl}
          alt={`QR code for ${label}`}
          width={size}
          height={size}
          className="mx-auto rounded-lg border border-border bg-white"
        />
      ) : (
        <div
          className="mx-auto animate-pulse rounded-lg bg-muted"
          style={{ width: size, height: size }}
          aria-hidden
        />
      )}

      <p className="mt-3 break-all text-center font-mono text-[11px] text-muted-foreground">
        {href}
      </p>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={copy}
          className="flex-1 rounded-lg border border-border px-3 py-2 text-xs transition-colors hover:border-primary/50"
        >
          Copy link
        </button>
        <button
          type="button"
          onClick={download}
          disabled={!dataUrl}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs transition-colors hover:border-primary/50 disabled:opacity-40"
        >
          <Download className="size-3.5" aria-hidden />
          PNG
        </button>
      </div>
    </div>
  );
}