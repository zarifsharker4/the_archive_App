import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatBytes, kindIconOf } from "@/lib/format";
import { saveBlob } from "@/lib/zip";
import { cn } from "@/lib/utils";
import {
  availableAudioTargets,
  filesToZip,
  imagesToPdf,
  longImageToPdf,
  pdfToImages,
  pdfToLongImage,
  pdfToText,
  renderAudioVideo,
  textToPdf,
  videoToAudio,
  type AudioTargetId,
  type BackgroundKind,
  type SlideToPdfOptions,
} from "@/lib/convert";
import {
  ArrowUpDown,
  AudioLines,
  Ban,
  Download,
  FilePlus2,
  FileText,
  FileInput,
  Film,
  Image as ImageIcon,
  Images,
  Loader2,
  Music,
  Send,
  Trash2,
  Video,
  Wand2,
} from "lucide-react";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type Output = { name: string; blob: Blob };
type StudioTab = "converter" | "videoToAudio" | "audioToVideo";

const TEXT_ACCEPT = ".txt,.md,.markdown,text/plain";

interface Endpoint {
  label: string;
  accept: string;
  multiple: boolean;
  hint: string;
}

const PAIRS = [
  {
    id: "imagePdf",
    a: {
      label: "Images / Slides",
      accept: "image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp",
      multiple: true,
      hint: "PNG · JPG · WEBP · GIF — order preserved as pages",
    },
    b: {
      label: "PDF Document",
      accept: "application/pdf,.pdf",
      multiple: false,
      hint: "one PDF in → every page out",
    },
    icon: Images,
  },
  {
    id: "pdfLong",
    a: {
      label: "PDF Document",
      accept: "application/pdf,.pdf",
      multiple: false,
      hint: "one PDF in → one long strip out",
    },
    b: {
      label: "Long Image",
      accept: "image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp",
      multiple: false,
      hint: "one tall image in → A4 pages out",
    },
    icon: Film,
  },
  {
    id: "textPdf",
    a: {
      label: "Text / Document",
      accept: `${TEXT_ACCEPT},application/pdf,.pdf`,
      multiple: false,
      hint: ".txt / .md in → formatted PDF out",
    },
    b: {
      label: "PDF Document",
      accept: "application/pdf,.pdf",
      multiple: false,
      hint: "PDF in → .txt transcript out",
    },
    icon: FileText,
  },
] as const;

type Pair = (typeof PAIRS)[number];
type Direction = "aToB" | "bToA";

function ends(pair: Pair, direction: Direction): { from: Endpoint; to: Endpoint } {
  return direction === "aToB" ? { from: pair.a, to: pair.b } : { from: pair.b, to: pair.a };
}

// ── Shared bits ─────────────────────────────────────────────────────────────

function DropZone({
  accept,
  multiple,
  hint,
  onFiles,
  compact,
}: {
  accept: string;
  multiple: boolean;
  hint: string;
  onFiles: (files: File[]) => void;
  compact?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files));
      }}
      className={cn(
        "flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 text-center transition-colors hover:border-primary/50 hover:bg-muted/50",
        compact ? "gap-1 px-4 py-5" : "px-4 py-8",
      )}
    >
      <FilePlus2 className="size-6 text-muted-foreground" />
      <p className="text-sm font-medium">Choose files or drop them here</p>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
      <input
        ref={inputRef}
        type="file"
        multiple={multiple}
        accept={accept}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
    </div>
  );
}

function ProgressBar({ pct, note }: { pct: number; note?: string }) {
  return (
    <div className="mt-3">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${Math.max(4, pct)}%` }}
        />
      </div>
      <p className="mt-1 text-center font-mono text-[10px] text-muted-foreground">
        {pct}%{note ? ` · ${note}` : ""}
      </p>
    </div>
  );
}

function OutputCard({
  output,
  busy,
  onSendToFeed,
  previewUrl,
}: {
  output: Output;
  busy: boolean;
  onSendToFeed?: (file: File) => void;
  previewUrl?: string | null;
}) {
  // kindIconOf resolves a Lucide component from metadata at render time;
  // createElement keeps that a value evaluation, not a component definition.
  const Icon = createElement(kindIconOf(output.blob.type, output.name), {
    className: "size-6 shrink-0 text-primary",
  });
  return (
    <div className="glass flex items-center gap-3 rounded-xl p-3">
      {previewUrl ? (
        <img src={previewUrl} alt="" className="h-12 w-20 shrink-0 rounded-md object-cover" />
      ) : (
        Icon
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-xs font-semibold">{output.name}</p>
        <p className="font-mono text-[10px] text-muted-foreground">
          {formatBytes(output.blob.size)}
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="h-8 shrink-0 gap-1.5 text-[11px]"
        disabled={busy}
        onClick={() => {
          saveBlob(output.blob, output.name);
          toast.success("Saved", { description: output.name });
        }}
      >
        <Download className="size-3.5" /> Save
      </Button>
      {onSendToFeed && (
        <Button
          size="sm"
          variant="outline"
          className="h-8 shrink-0 gap-1.5 text-[11px]"
          disabled={busy}
          onClick={() => {
            const file = new File([output.blob], output.name, { type: output.blob.type });
            onSendToFeed(file);
          }}
        >
          <Send className="size-3.5" /> Feed
        </Button>
      )}
    </div>
  );
}

// ── Tab 1 · Universal File Converter ────────────────────────────────────────

function UniversalConverter({ onSendToFeed }: { onSendToFeed?: (file: File) => void }) {
  const [pairIdx, setPairIdx] = useState(0);
  const [direction, setDirection] = useState<Direction>("aToB");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [outputs, setOutputs] = useState<Output[]>([]);

  // Image → PDF page setup (carried from the classic studio).
  const [page, setPage] = useState<SlideToPdfOptions["page"]>("auto");
  const [fit, setFit] = useState<SlideToPdfOptions["fit"]>("contain");

  const pair = PAIRS[pairIdx];
  const { from, to } = ends(pair, direction);

  const reset = () => {
    setFiles([]);
    setOutputs([]);
    setPct(0);
  };

  const pickPair = (idx: number) => {
    setPairIdx(idx);
    reset();
  };

  const flip = () => {
    setDirection((d) => (d === "aToB" ? "bToA" : "aToB"));
    reset();
    toast.info(`Direction flipped — ${ends(pair, direction === "aToB" ? "bToA" : "aToB").from.label} → ${ends(pair, direction === "aToB" ? "bToA" : "aToB").to.label}`);
  };

  const add = (incoming: File[]) => {
    setFiles((prev) => (from.multiple ? [...prev, ...incoming] : incoming.slice(-1)));
    setOutputs([]);
  };

  const convert = async () => {
    if (files.length === 0 || busy) return;
    setBusy(true);
    setPct(0);
    try {
      const key = `${pair.id}:${direction}`;
      if (key === "imagePdf:aToB") {
        const out = await imagesToPdf(files, { fit, page, margin: 8 });
        setOutputs([{ name: out.fileName, blob: out.blob }]);
      } else if (key === "imagePdf:bToA") {
        const all: Output[] = [];
        for (const file of files) {
          const images = await pdfToImages(file, (d, t) =>
            setPct(Math.round((d / t) * 100)),
          );
          if (images.length === 1) all.push({ name: images[0].fileName, blob: images[0].blob });
          else {
            const zip = await filesToZip(images, `${file.name.replace(/\.[^.]*$/, "")}-pages`);
            all.push({ name: zip.fileName, blob: zip.blob });
          }
        }
        setOutputs(all);
      } else if (key === "pdfLong:aToB") {
        const all: Output[] = [];
        for (const file of files) {
          const out = await pdfToLongImage(file, (d, t) =>
            setPct(Math.round((d / t) * 100)),
          );
          all.push({ name: out.fileName, blob: out.blob });
        }
        setOutputs(all);
      } else if (key === "pdfLong:bToA") {
        const all: Output[] = [];
        for (const file of files) {
          const out = await longImageToPdf(file, (d, t) => setPct(Math.round((d / t) * 100)));
          all.push({ name: out.fileName, blob: out.blob });
        }
        setOutputs(all);
      } else if (key === "textPdf:aToB") {
        const all: Output[] = [];
        for (const file of files) {
          const body = await file.text();
          const title = file.name.replace(/\.[^.]*$/, "") || "Document";
          const out = await textToPdf(title, body, { subtitle: "The Archive · Archive Studio" });
          all.push({ name: out.fileName, blob: out.blob });
        }
        setOutputs(all);
      } else if (key === "textPdf:bToA") {
        const all: Output[] = [];
        for (const file of files) {
          const text = await pdfToText(file, (d, t) => setPct(Math.round((d / t) * 100)));
          const name = `${file.name.replace(/\.[^.]*$/, "") || "extract"}-${Date.now()}.txt`;
          all.push({ name, blob: new Blob([text], { type: "text/plain;charset=utf-8" }) });
        }
        setOutputs(all);
      }
    } catch (err) {
      toast.error("Conversion failed", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
      setPct(100);
    }
  };

  const canConvert = files.length > 0 && !busy;

  return (
    <div className="space-y-4">
      {/* Conversion pair picker */}
      <div className="flex flex-wrap gap-1.5">
        {PAIRS.map((p, i) => {
          const Icon = p.icon;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => pickPair(i)}
              className={cn(
                "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-left font-mono text-[11px] leading-tight whitespace-normal transition-colors",
                i === pairIdx
                  ? "border-primary/60 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                {p.a.label} ↔ {p.b.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* From ⇄ To */}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center">
        <div className="glass rounded-2xl p-4">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            from
          </p>
          <p className="mt-1 flex items-center gap-2 text-sm font-bold">
            <FileInput className="size-4 shrink-0 text-primary" /> {from.label}
          </p>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">{from.hint}</p>
        </div>

        {/* Interactive flip control — swaps direction instantly */}
        <button
          type="button"
          onClick={flip}
          aria-label="Reverse conversion direction"
          className="mx-auto flex size-11 items-center justify-center rounded-full border border-primary/50 bg-primary/10 text-primary transition-transform hover:rotate-180 hover:bg-primary/20 active:scale-95"
        >
          <ArrowUpDown className="size-4" />
        </button>

        <div className="glass rounded-2xl p-4">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            to
          </p>
          <p className="mt-1 flex items-center gap-2 text-sm font-bold">
            <Wand2 className="size-4 shrink-0 text-primary" /> {to.label}
          </p>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">{to.hint}</p>
        </div>
      </div>

      <DropZone accept={from.accept} multiple={from.multiple} hint={from.hint} onFiles={add} />

      {files.length > 0 && (
        <ul className="space-y-2">
          {files.map((f, i) => {
            const Icon = kindIconOf(f.type, f.name);
            return (
              <li key={`${f.name}-${i}`} className="glass flex items-center gap-3 rounded-xl p-2.5">
                {f.type.startsWith("image/") ? (
                  <img
                    src={URL.createObjectURL(f)}
                    alt=""
                    className="h-10 w-16 shrink-0 rounded-md object-cover"
                  />
                ) : (
                  <Icon className="size-5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-xs">{f.name}</span>
                  <span className="block font-mono text-[10px] text-muted-foreground">
                    {formatBytes(f.size)}
                  </span>
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7 shrink-0 text-destructive"
                  onClick={() => setFiles((arr) => arr.filter((_, j) => j !== i))}
                  aria-label={`Remove ${f.name}`}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Page setup only applies to the images/slides → PDF direction. */}
      {pair.id === "imagePdf" && direction === "aToB" && (
        <div className="glass flex min-w-0 flex-wrap items-end gap-3 rounded-2xl p-4">
          <div className="min-w-[9rem] flex-1">
            <label className="mb-1.5 block font-mono text-[11px] text-muted-foreground">
              PAGE
            </label>
            <Select value={page} onValueChange={(v) => setPage(v as typeof page)}>
              <SelectTrigger className="w-full bg-muted/40 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-popover">
                <SelectItem value="auto">Auto (image aspect)</SelectItem>
                <SelectItem value="a4-portrait">A4 portrait</SelectItem>
                <SelectItem value="a4-landscape">A4 landscape</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-[9rem] flex-1">
            <label className="mb-1.5 block font-mono text-[11px] text-muted-foreground">FIT</label>
            <Select value={fit} onValueChange={(v) => setFit(v as typeof fit)}>
              <SelectTrigger className="w-full bg-muted/40 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-popover">
                <SelectItem value="contain">Contain (no crop)</SelectItem>
                <SelectItem value="cover">Cover (fill page)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {busy && <ProgressBar pct={pct} note="converting on-device" />}

      <div className="flex gap-2">
        <Button className="flex-1 font-semibold" disabled={!canConvert} onClick={() => void convert()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}
          Convert {from.label} → {to.label}
        </Button>
        <Button
          variant="ghost"
          className="shrink-0"
          disabled={busy || files.length === 0}
          onClick={reset}
          aria-label="Clear files"
        >
          <Trash2 className="size-4" />
        </Button>
      </div>

      {outputs.length > 0 && (
        <div className="space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            output · {outputs.length} file{outputs.length === 1 ? "" : "s"}
          </p>
          {outputs.slice(0, 6).map((o) => (
            <OutputCard
              key={o.name}
              output={o}
              busy={busy}
              onSendToFeed={onSendToFeed}
              previewUrl={
                o.blob.type.startsWith("image/") ? URL.createObjectURL(o.blob) : undefined
              }
            />
          ))}
          {outputs.length > 6 && (
            <p className="font-mono text-[10px] text-muted-foreground">
              +{outputs.length - 6} more in the zip
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ── Tab 2 · Video → Audio ───────────────────────────────────────────────────

function VideoToAudioConverter({ onSendToFeed }: { onSendToFeed?: (file: File) => void }) {
  const targets = availableAudioTargets();
  const [video, setVideo] = useState<File | null>(null);
  const [target, setTarget] = useState<AudioTargetId>("mp3");
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [output, setOutput] = useState<Output | null>(null);
  const cancelRef = useRef({ aborted: false });

  const convert = async () => {
    if (!video || busy) return;
    setBusy(true);
    setPct(0);
    setOutput(null);
    cancelRef.current = { aborted: false };
    try {
      const result = await videoToAudio(video, target, (p) => setPct(p), cancelRef.current);
      setOutput({ name: result.fileName, blob: result.blob });
      toast.success("Audio extracted", {
        description: `${result.usedTarget.toUpperCase()} · ${formatBytes(result.blob.size)}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not extract audio";
      if (msg === "cancelled") toast.info("Extraction cancelled");
      else toast.error("Extraction failed", { description: msg });
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    cancelRef.current.aborted = true;
  };

  return (
    <div className="space-y-4">
      <DropZone
        accept="video/*,.mp4,.webm,.mov,.mkv,.m4v,.avi"
        multiple={false}
        hint="MP4 · WebM · MOV · MKV — the audio track is decoded on-device"
        compact={!!video}
        onFiles={(files) => {
          setVideo(files[0] ?? null);
          setOutput(null);
        }}
      />

      {video && (
        <div className="glass flex items-center gap-3 rounded-xl p-3">
          <Video className="size-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-mono text-xs font-semibold">{video.name}</p>
            <p className="font-mono text-[10px] text-muted-foreground">{formatBytes(video.size)}</p>
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 text-destructive"
            onClick={() => {
              setVideo(null);
              setOutput(null);
            }}
            aria-label="Remove video"
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      )}

      <div>
        <label className="mb-1.5 block font-mono text-[11px] text-muted-foreground">
          OUTPUT FORMAT
        </label>
        <div className="flex flex-wrap gap-1.5">
          {targets.map((t) => (
            <button
              key={t.id}
              type="button"
              disabled={!t.available}
              onClick={() => setTarget(t.id)}
              title={t.available ? undefined : `${t.label} encoding is not supported in this browser`}
              className={cn(
                "min-h-9 max-w-full rounded-full border px-4 py-1.5 text-left font-mono text-xs leading-tight whitespace-normal transition-colors",
                !t.available && "cursor-not-allowed opacity-35",
                t.available
                  ? target === t.id
                    ? "border-primary/60 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:text-foreground"
                  : "border-border text-muted-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {busy && <ProgressBar pct={pct} note="extracting audio" />}

      <div className="flex gap-2">
        <Button className="flex-1 font-semibold" disabled={!video || busy} onClick={() => void convert()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <AudioLines className="size-4" />}
          Extract {targets.find((t) => t.id === target)?.label}
        </Button>
        {busy && (
          <Button variant="outline" className="shrink-0 gap-1.5" onClick={cancel}>
            <Ban className="size-4" /> Cancel
          </Button>
        )}
      </div>

      {output && (
        <div className="space-y-2">
          <OutputCard output={output} busy={busy} onSendToFeed={onSendToFeed} />
          <audio controls src={URL.createObjectURL(output.blob)} className="w-full" />
        </div>
      )}
    </div>
  );
}

// ── Tab 3 · Audio → Video ───────────────────────────────────────────────────

function AudioToVideoCreator({ onSendToFeed }: { onSendToFeed?: (file: File) => void }) {
  const [audio, setAudio] = useState<File | null>(null);
  const [kind, setKind] = useState<BackgroundKind>("image");
  const [background, setBackground] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [output, setOutput] = useState<Output | null>(null);
  const cancelRef = useRef({ aborted: false });
  // Object URLs are derived values, not state: derive with useMemo and revoke
  // on change/unmount, so no effect has to setState synchronously.
  const bgUrl = useMemo(
    () => (background ? URL.createObjectURL(background) : null),
    [background],
  );
  useEffect(() => {
    return () => {
      if (bgUrl) URL.revokeObjectURL(bgUrl);
    };
  }, [bgUrl]);
  const audioUrl = useRef<string | null>(null);
  useEffect(() => {
    if (!audio) {
      if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
      audioUrl.current = null;
      return;
    }
    if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    audioUrl.current = URL.createObjectURL(audio);
  }, [audio]);

  const ready = !!audio && !!background && !busy;

  const render = async () => {
    if (!audio || !background || busy) return;
    setBusy(true);
    setPct(0);
    setOutput(null);
    cancelRef.current = { aborted: false };
    try {
      const result = await renderAudioVideo({
        audio,
        background,
        kind,
        onProgress: (p) => setPct(p),
        cancel: cancelRef.current,
      });
      setOutput({ name: result.fileName, blob: result.blob });
      toast.success("Video rendered", {
        description: `${formatBytes(result.blob.size)} · saved & ready`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Render failed";
      if (msg === "cancelled") toast.info("Render cancelled");
      else toast.error("Render failed", { description: msg });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {/* Soundtrack */}
        <div className="glass rounded-2xl p-4">
          <p className="mb-2 flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            <Music className="size-3.5 text-primary" /> soundtrack
          </p>
          <DropZone
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus"
            multiple={false}
            hint="MP3 · WAV · M4A · OGG · FLAC"
            compact={!!audio}
            onFiles={(files) => {
              setAudio(files[0] ?? null);
              setOutput(null);
            }}
          />
          {audio && (
            <div className="mt-2 flex items-center gap-2 rounded-lg border border-border bg-card/50 px-2.5 py-1.5">
              <Music className="size-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-[11px]">{audio.name}</p>
              </div>
              <button
                type="button"
                aria-label="Remove audio"
                className="shrink-0 text-muted-foreground hover:text-destructive"
                onClick={() => setAudio(null)}
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Background */}
        <div className="glass rounded-2xl p-4">
          <p className="mb-2 flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            <ImageIcon className="size-3.5 text-primary" /> background
          </p>
          <div className="mb-2 flex gap-1.5">
            {(
              [
                { id: "image", label: "Image", icon: ImageIcon },
                { id: "video", label: "Video", icon: Film },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setKind(opt.id);
                  setBackground(null);
                }}
                className={cn(
                  "h-8 rounded-full border px-3 font-mono text-[11px] transition-colors",
                  kind === opt.id
                    ? "border-primary/60 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <DropZone
            accept={kind === "image" ? "image/*" : "video/*,.mp4,.webm,.mov"}
            multiple={false}
            hint={kind === "image" ? "A still image, cover-fitted" : "A looped video background"}
            compact={!!background}
            onFiles={(files) => {
              setBackground(files[0] ?? null);
              setOutput(null);
            }}
          />
          {background && (
            <div className="mt-2 flex items-center gap-2 rounded-lg border border-border bg-card/50 px-2.5 py-1.5">
              {bgUrl ? (
                kind === "image" ? (
                  <img src={bgUrl} alt="" className="h-7 w-10 shrink-0 rounded object-cover" />
                ) : (
                  <video src={bgUrl} muted className="h-7 w-10 shrink-0 rounded object-cover" />
                )
              ) : null}
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-[11px]">{background.name}</p>
              </div>
              <button
                type="button"
                aria-label="Remove background"
                className="shrink-0 text-muted-foreground hover:text-destructive"
                onClick={() => setBackground(null)}
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {busy && <ProgressBar pct={pct} note="rendering in real time" />}

      <div className="flex gap-2">
        <Button
          className="flex-1 font-semibold"
          disabled={!ready}
          onClick={() => void render()}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Film className="size-4" />}
          Render video
        </Button>
        {busy && (
          <Button variant="outline" className="shrink-0 gap-1.5" onClick={() => (cancelRef.current.aborted = true)}>
            <Ban className="size-4" /> Cancel
          </Button>
        )}
      </div>
      <p className="text-center font-mono text-[10px] text-muted-foreground">
        renders on-device in real time — a 3-minute track takes about 3 minutes
      </p>

      {output && (
        <div className="space-y-2">
          <OutputCard output={output} busy={busy} onSendToFeed={onSendToFeed} />
          <video controls src={URL.createObjectURL(output.blob)} className="w-full rounded-xl" />
        </div>
      )}
    </div>
  );
}

// ── Hub shell ───────────────────────────────────────────────────────────────

const TABS: Array<{ id: StudioTab; label: string; icon: typeof Wand2 }> = [
  { id: "converter", label: "Universal Converter", icon: Wand2 },
  { id: "videoToAudio", label: "Video → Audio", icon: AudioLines },
  { id: "audioToVideo", label: "Audio → Video", icon: Film },
];

export function ArchiveStudio({ onSendToFeed }: { onSendToFeed?: (file: File) => void } = {}) {
  const [tab, setTab] = useState<StudioTab>("converter");

  return (
    <div className="px-4 py-6 sm:px-6">
      <header className="mb-5 min-w-0">
        <h1 className="flex items-center gap-2 text-xl font-black tracking-tight sm:text-2xl">
          Archive <span className="neon-cyan text-primary">Studio</span>
        </h1>
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
          universal converters · images, PDFs, video & audio · runs entirely on-device
        </p>
      </header>

      <nav
        className="mb-5 flex flex-wrap gap-1.5"
        aria-label="Archive Studio tools"
      >
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id}
              className={cn(
                "inline-flex h-9 min-w-0 max-w-full shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors",
                tab === t.id
                  ? "border-primary/60 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </nav>

      {tab === "converter" && <UniversalConverter onSendToFeed={onSendToFeed} />}
      {tab === "videoToAudio" && <VideoToAudioConverter onSendToFeed={onSendToFeed} />}
      {tab === "audioToVideo" && <AudioToVideoCreator onSendToFeed={onSendToFeed} />}
    </div>
  );
}
