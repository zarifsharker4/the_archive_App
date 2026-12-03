import { useComposer } from "@/components/archive/composer-context";
import { formatBytes } from "@/lib/format";
import { saveExport } from "@/lib/native-save";
import { embedPayload, extractPayload } from "@/lib/steganography";
import {
  CloudUpload,
  Download,
  Eye,
  Image as ImageIcon,
  Loader2,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

/**
 * Steganography Image Shield.
 *
 * Hide any secret file inside a standard PNG image (LSB, zero-knowledge,
 * fully in-browser) and reveal shielded files again. Shielded images can be
 * handed to the universal cloud-storage pipeline so any device can retrieve it.
 */

function ShieldPanel({
  mode,
}: {
  mode: "hide" | "reveal";
}) {
  const { openComposer } = useComposer();
  const carrierRef = useRef<HTMLInputElement>(null);
  const payloadRef = useRef<HTMLInputElement>(null);
  const [carrier, setCarrier] = useState<File | null>(null);
  const [payload, setPayload] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<
    | { kind: "hidden"; blob: Blob; name: string; capacityBytes: number; payloadBytes: number }
    | { kind: "revealed"; name: string; url: string; size: number }
    | null
  >(null);

  const run = async () => {
    if (!carrier) {
      toast.error("Pick a carrier image first");
      return;
    }
    if (mode === "hide" && !payload) {
      toast.error("Pick the secret file to hide");
      return;
    }
    setBusy(true);
    try {
      if (mode === "hide" && payload) {
        const res = await embedPayload(carrier, payload);
        setResult({
          kind: "hidden",
          blob: res.blob,
          capacityBytes: res.capacityBytes,
          payloadBytes: res.payloadBytes,
          name: payload.name,
        });
        toast.success("File shielded inside the image");
      } else {
        const res = await extractPayload(carrier);
        const url = URL.createObjectURL(res.data);
        setResult({ kind: "revealed", name: res.name, url, size: res.data.size });
        toast.success("Hidden file recovered");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Shield operation failed");
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    if (!result) return;
    // Native-aware saver — a raw `a[download]` anchor is a silent no-op
    // inside the Capacitor APK's WebView.
    void (async () => {
      if (result.kind === "hidden") {
        await saveExport(result.blob, carrierNameOut(result.name));
      } else {
        const blob = await (await fetch(result.url)).blob();
        await saveExport(blob, result.name);
      }
    })().catch((err) => console.warn("Stego download failed", err));
  };

  /**
   * Hand the shielded artifact to the universal drop pipeline.
   *
   * The bytes go straight to Convex Cloud Storage, so the file is retrievable
   * from any browser, device or guest session — there is no device-local vault
   * for them to be stranded in.
   */
  const pushToCloud = async () => {
    if (!result) return;
    try {
      const name =
        result.kind === "hidden" ? carrierNameOut(result.name) : result.name;
      const blob =
        result.kind === "hidden"
          ? result.blob
          : await (await fetch(result.url)).blob();
      openComposer({
        file: new File([blob], name, {
          type: blob.type || "application/octet-stream",
        }),
      });
    } catch {
      toast.error("Could not prepare that file");
    }
  };

  return (
    <div className="glass rounded-2xl p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {mode === "hide" ? <ShieldCheck className="size-4" /> : <Eye className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">
            {mode === "hide" ? "Hide a file in an image" : "Reveal a shielded file"}
          </p>
          <p className="font-mono text-[10px] text-muted-foreground">
            {mode === "hide"
              ? "LSB steganography · PNG output · zero-knowledge"
              : "reads Archive shields (ASTG header)"}
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        <button
          type="button"
          onClick={() => carrierRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-3 py-3 text-xs text-muted-foreground transition-colors hover:border-primary/50"
        >
          <ImageIcon className="size-3.5" />
          {carrier ? carrier.name : "Carrier image (PNG / JPEG)"}
        </button>
        <input
          ref={carrierRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) setCarrier(f);
            e.target.value = "";
          }}
        />

        {mode === "hide" && (
          <>
            <button
              type="button"
              onClick={() => payloadRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-3 py-3 text-xs text-muted-foreground transition-colors hover:border-primary/50"
            >
              <Upload className="size-3.5" />
              {payload ? `${payload.name} (${formatBytes(payload.size)})` : "Secret file to hide"}
            </button>
            <input
              ref={payloadRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setPayload(f);
                e.target.value = "";
              }}
            />
          </>
        )}

        <button
          type="button"
          disabled={busy || !carrier || (mode === "hide" && !payload)}
          onClick={() => void run()}
          className="glow-cyan flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
          {mode === "hide" ? "Shield it" : "Reveal it"}
        </button>
      </div>

      {result && (
        <div className="mt-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
          {result.kind === "hidden" ? (
            <p className="font-mono text-[11px] text-muted-foreground">
              <span className="text-primary">Shielded {result.name}</span> · used{" "}
              {formatBytes(result.payloadBytes)} of {formatBytes(result.capacityBytes)} capacity ·
              output is a lossless PNG
            </p>
          ) : (
            <p className="font-mono text-[11px] text-muted-foreground">
              <span className="text-primary">Recovered {result.name}</span> ·{" "}
              {formatBytes(result.size)}
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={download}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-[11px] font-medium hover:border-primary/50"
            >
              <Download className="size-3" /> Download
            </button>
            <button
              type="button"
              onClick={() => void pushToCloud()}
              className="flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-[11px] font-medium text-primary"
            >
              <CloudUpload className="size-3" /> Send to cloud
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function carrierNameOut(payloadName: string): string {
  const base = payloadName.replace(/\.[^.]+$/, "").slice(0, 40) || "shielded";
  return `${base}.shielded.png`;
}

export function StegoShield() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-xl font-black tracking-tight sm:text-2xl">
          <ShieldCheck className="size-5 text-primary" /> Image Shield
        </h1>
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
          zero-knowledge steganography · shielded in-browser, then sent to cloud storage
        </p>
      </header>
      <div className="grid gap-4 sm:grid-cols-2">
        <ShieldPanel mode="hide" />
        <ShieldPanel mode="reveal" />
      </div>
    </div>
  );
}
