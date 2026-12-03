import { useMutation, useQuery } from "convex/react";
import { Check, Loader2, RotateCcw, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppLogo } from "@/components/AppLogo";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { DEFAULT_APP_LOGO } from "@/hooks/use-app-logo";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const ACCEPT = "image/png,image/jpeg,image/webp,image/avif,image/svg+xml,image/gif";
/** Mirrors MAX_LOGO_BYTES in convex/branding.ts, which enforces it server-side. */
const MAX_LOGO_BYTES = 4 * 1024 * 1024;

function humanSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Master Controls → App logo.
 *
 * One click: pick a file, press "Apply logo". The image goes straight to Convex
 * storage, `branding.setLogo` publishes it, and every surface reading
 * `useAppLogo` re-renders on the spot — sidebar, menubar, drawer, landing,
 * public tag page, sign-in card and the browser-tab icon.
 */
export function LogoManager() {
  const logo = useQuery(api.branding.getLogo);
  const generateUploadUrl = useMutation(api.branding.generateLogoUploadUrl);
  const setLogo = useMutation(api.branding.setLogo);
  const resetLogo = useMutation(api.branding.resetLogo);

  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Object URL for the pending pick; derived, so discarding the file clears it.
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const pick = (next: File | null | undefined) => {
    setError(null);
    setNotice(null);
    if (!next) return;
    if (!next.type.startsWith("image/")) {
      setError("That file is not an image. Use a PNG, JPG, WebP or SVG.");
      return;
    }
    if (next.size > MAX_LOGO_BYTES) {
      setError(`That image is ${humanSize(next.size)}. Keep the logo under 4 MB.`);
      return;
    }
    setFile(next);
  };

  const apply = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const uploadUrl = await generateUploadUrl();
      const response = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!response.ok) throw new Error(`Upload failed (${response.status}). Try again.`);
      const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
      await setLogo({ storageId, fileName: file.name, contentType: file.type });
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      setNotice("Logo published — it is now live everywhere in the app.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not publish that logo. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await resetLogo();
      setNotice("Reverted to the bundled logo.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reset the logo. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const custom = Boolean(logo?.url);

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">App logo</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Dungeon Master only · replaces the mark in headers, the sidebar, the sign-in card,
            the landing page and the browser tab at once.
          </p>
        </div>
        <span
          className={cn(
            "rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
            custom
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              : "border-border text-muted-foreground",
          )}
        >
          {custom ? "Custom" : "Bundled"}
        </span>
      </header>

      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <div className="rounded-xl border border-white/15 bg-black/40 p-1">
            <AppLogo className="size-14 rounded-lg" />
          </div>
          <div className="text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Current logo</p>
            {custom ? (
              <p className="truncate">
                {logo?.fileName ?? "uploaded image"}
                {logo?.updatedAt ? ` · ${timeAgo(logo.updatedAt)}` : ""}
                {logo?.updatedBy ? ` by ${logo.updatedBy}` : ""}
              </p>
            ) : (
              <p>Bundled default (the-archive-logo.svg)</p>
            )}
          </div>
        </div>
      </div>

      <label
        htmlFor="app-logo-file"
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          pick(event.dataTransfer.files?.[0]);
        }}
        className={cn(
          "mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-5 text-center transition-colors",
          dragging ? "border-primary bg-primary/10" : "border-border hover:border-primary/60",
        )}
      >
        <input
          ref={inputRef}
          id="app-logo-file"
          type="file"
          accept={ACCEPT}
          className="sr-only"
          onChange={(event) => pick(event.target.files?.[0])}
        />
        <Upload className="size-5 text-muted-foreground" />
        <span className="text-sm font-medium">Drop an image here, or click to choose one</span>
        <span className="text-[11px] text-muted-foreground">
          PNG, JPG, WebP or SVG · square works best · under 4 MB
        </span>
      </label>

      {preview && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-border bg-background/40 p-2.5">
          <img src={preview} alt="" className="size-12 rounded-lg object-cover" />
          <div className="min-w-0 flex-1 text-xs">
            <p className="truncate font-medium">{file?.name}</p>
            <p className="text-muted-foreground">{file ? humanSize(file.size) : ""} · ready to publish</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            onClick={() => {
              setFile(null);
              if (inputRef.current) inputRef.current.value = "";
            }}
            disabled={busy}
            aria-label="Discard selected file"
          >
            <X className="size-4" />
          </Button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button onClick={apply} disabled={!file || busy} className="gap-2">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          {busy ? "Publishing…" : "Apply logo"}
        </Button>
        {custom && (
          <Button variant="outline" onClick={reset} disabled={busy} className="gap-2">
            <RotateCcw className="size-4" />
            Reset to bundled
          </Button>
        )}
        <a
          href={DEFAULT_APP_LOGO}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          View bundled logo
        </a>
      </div>

      {error && (
        <p className="mt-3 rounded-lg border border-rose-900/50 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}
      {notice && (
        <p className="mt-3 rounded-lg border border-emerald-900/50 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
          {notice}
        </p>
      )}

      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
        The uploaded image is used live in the app and for its tab icon. Icons baked into an
        already-installed PWA, App Store or Play listing update on the next packaged build.
      </p>
    </section>
  );
}
