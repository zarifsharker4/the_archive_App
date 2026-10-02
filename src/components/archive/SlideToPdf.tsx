import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { slidesToPdf } from "@/lib/pdf";
import { formatBytes, kindIconOf } from "@/lib/format";
import { saveBlob } from "@/lib/zip";
import {
  ArrowDown,
  ArrowUp,
  FileOutput,
  FilePlus2,
  Loader2,
  Send,
  Trash2,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

export function SlideToPdf({
  onSendToFeed,
}: {
  onSendToFeed: (file: File) => void;
}) {
  const [slides, setSlides] = useState<File[]>([]);
  const [page, setPage] = useState<"auto" | "a4-portrait" | "a4-landscape">("auto");
  const [fit, setFit] = useState<"contain" | "cover">("contain");
  const [converting, setConverting] = useState(false);
  const [result, setResult] = useState<{ blob: Blob; fileName: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const add = (files: FileList | File[]) => {
    const imgs = Array.from(files).filter(
      (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name),
    );
    if (imgs.length === 0) {
      toast.error("Images only", {
        description: "Export slides as PNG/JPG first, then drop them here.",
      });
      return;
    }
    setSlides((s) => [...s, ...imgs]);
    setResult(null);
  };

  const move = (i: number, dir: -1 | 1) => {
    setSlides((s) => {
      const next = [...s];
      const j = i + dir;
      if (j < 0 || j >= next.length) return s;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  const convert = async (mode: "download" | "feed") => {
    if (slides.length === 0) return;
    setConverting(true);
    try {
      const out = await slidesToPdf(slides, { fit, page, margin: 8 });
      setResult(out);
      if (mode === "download") {
        saveBlob(out.blob, out.fileName);
        toast.success("PDF ready", {
          description: `${slides.length} page${slides.length > 1 ? "s" : ""} · ${formatBytes(out.blob.size)}`,
        });
      } else {
        const file = new File([out.blob], out.fileName, { type: "application/pdf" });
        onSendToFeed(file);
      }
    } catch (err) {
      toast.error("Conversion failed", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setConverting(false);
    }
  };

  return (
    <div className="px-4 py-6 sm:px-6">
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-xl font-black tracking-tight sm:text-2xl">
          Slide <span className="neon-cyan text-primary">→</span> PDF Studio
        </h1>
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
          combine slides / screenshots into one PDF · runs on-device
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        {/* Slides list */}
        <div>
          <div
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files.length) add(e.dataTransfer.files);
            }}
            className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-4 py-8 text-center transition-colors hover:border-primary/50 hover:bg-muted/50"
          >
            <FilePlus2 className="size-6 text-muted-foreground" />
            <p className="text-sm font-medium">Add slides / images</p>
            <p className="text-[11px] text-muted-foreground">
              PNG · JPG · WEBP — order preserved as pages
            </p>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) add(e.target.files);
                e.target.value = "";
              }}
            />
          </div>

          {slides.length > 0 && (
            <ul className="mt-3 space-y-2">
              {slides.map((s, i) => {
                const Icon = kindIconOf(s.type, s.name);
                return (
                  <li
                    key={`${s.name}-${i}`}
                    className="glass flex items-center gap-3 rounded-xl p-2.5"
                  >
                    <span className="w-7 shrink-0 text-center font-mono text-[11px] text-primary">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    {s.type.startsWith("image/") ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={URL.createObjectURL(s)}
                        alt=""
                        className="h-10 w-16 shrink-0 rounded-md object-cover"
                      />
                    ) : (
                      <Icon className="size-5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-xs">{s.name}</span>
                      <span className="block font-mono text-[10px] text-muted-foreground">
                        {formatBytes(s.size)}
                      </span>
                    </span>
                    <span className="flex shrink-0 gap-0.5">
                      <Button size="icon" variant="ghost" className="size-7" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
                        <ArrowUp className="size-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" className="size-7" onClick={() => move(i, 1)} disabled={i === slides.length - 1} aria-label="Move down">
                        <ArrowDown className="size-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-destructive"
                        onClick={() => setSlides((arr) => arr.filter((_, j) => j !== i))}
                        aria-label="Remove slide"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Options */}
        <aside className="glass h-fit rounded-2xl p-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-bold">
            <FileOutput className="size-4 text-primary" /> Page setup
          </h2>

          <label className="mb-1.5 block font-mono text-[11px] text-muted-foreground">PAGE</label>
          <Select value={page} onValueChange={(v) => setPage(v as typeof page)}>
            <SelectTrigger className="w-full bg-muted/40 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-popover">
              <SelectItem value="auto">Auto (slide aspect)</SelectItem>
              <SelectItem value="a4-portrait">A4 portrait</SelectItem>
              <SelectItem value="a4-landscape">A4 landscape</SelectItem>
            </SelectContent>
          </Select>

          <label className="mb-1.5 mt-4 block font-mono text-[11px] text-muted-foreground">
            FIT
          </label>
          <Select value={fit} onValueChange={(v) => setFit(v as typeof fit)}>
            <SelectTrigger className="w-full bg-muted/40 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-popover">
              <SelectItem value="contain">Contain (no crop)</SelectItem>
              <SelectItem value="cover">Cover (fill page)</SelectItem>
            </SelectContent>
          </Select>

          <div className="mt-5 space-y-2">
            <Button
              className="w-full font-semibold"
              disabled={slides.length === 0 || converting}
              onClick={() => void convert("download")}
            >
              {converting ? <Loader2 className="size-4 animate-spin" /> : <FileOutput className="size-4" />}
              Generate & download
            </Button>
            <Button
              variant="outline"
              className="w-full font-semibold"
              disabled={slides.length === 0 || converting}
              onClick={() => void convert("feed")}
            >
              <Send className="size-4" /> Drop to feed
            </Button>
          </div>

          {result && (
            <p className="mt-3 text-center font-mono text-[10px] text-muted-foreground">
              last output: {formatBytes(result.blob.size)}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}