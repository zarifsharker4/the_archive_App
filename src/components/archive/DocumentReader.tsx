import { Capacitor } from "@capacitor/core";
import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  Loader2,
  Lock,
  MoreVertical,
  PencilLine,
  PenLine,
  Save,
  ShieldCheck,
  Sparkles,
  Type as TypeIcon,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  bytesToBlob,
  documentKind,
  DOCUMENT_KIND_LABEL,
  isOfficeKind,
  isTextKind,
  parseDelimited,
  prettyJson,
  readDocument,
  takeReaderDocument,
  textToBlob,
  wordCount,
  type DocumentKind,
  type ReaderDocument,
} from "@/lib/doc-reader";
import {
  appendSignatureToText,
  pdfText,
  renderTypedSignature,
  signedFileName,
  signedPdf,
  signedTextToPdf,
  SIGNATURE_STYLES,
  signatureCss,
  type SignatureCorner,
  type SignatureState,
  type SignatureStyle,
} from "@/lib/doc-sign";
import { saveExport } from "@/lib/native-save";
import { textToPdf } from "@/lib/pdf";
import { cn } from "@/lib/utils";
import { saveBlob } from "@/lib/zip";
import { unwrapLegacyFile } from "@/lib/archive-unwrap";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

type Tab = "read" | "edit" | "sign";

const TABS: Array<{ id: Tab; label: string; icon: typeof FileText }> = [
  { id: "read", label: "Read", icon: FileText },
  { id: "edit", label: "Edit", icon: PencilLine },
  { id: "sign", label: "Sign", icon: PenLine },
];

const CORNERS: Array<{ id: SignatureCorner; label: string }> = [
  { id: "bottom-right", label: "Bottom right" },
  { id: "bottom-left", label: "Bottom left" },
  { id: "bottom-center", label: "Bottom centre" },
  { id: "top-right", label: "Top right" },
];

function editableExtension(kind: DocumentKind, name: string): string {
  if (kind === "word" || kind === "sheet" || kind === "slides" || kind === "epub") return "txt";
  if (kind === "markdown") return "md";
  if (kind === "json") return "json";
  if (kind === "csv") return "csv";
  if (kind === "html") return "html";
  const ext = /\.([^.\\/]+)$/.exec(name)?.[1];
  return ext ? ext.toLowerCase() : "txt";
}

// ── Signature pad ──────────────────────────────────────────────────────────

function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111111";
  }, []);

  const pointOf = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  return (
    <canvas
      ref={canvasRef}
      width={900}
      height={300}
      data-testid="reader-signature-pad"
      aria-label="Draw your signature"
      className="h-36 w-full cursor-crosshair touch-none rounded-xl border border-border bg-white"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        drawing.current = true;
        last.current = pointOf(event);
      }}
      onPointerMove={(event) => {
        if (!drawing.current) return;
        const canvas = event.currentTarget;
        const ctx = canvas.getContext("2d");
        const from = last.current;
        if (!ctx || !from) return;
        const to = pointOf(event);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        last.current = to;
      }}
      onPointerUp={(event) => {
        drawing.current = false;
        last.current = null;
        const canvas = event.currentTarget;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let ink = false;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] < 240) {
            ink = true;
            break;
          }
        }
        onChange(ink ? canvas.toDataURL("image/png") : null);
      }}
      onPointerLeave={() => {
        drawing.current = false;
        last.current = null;
      }}
    />
  );
}

// ── PDF page pane ──────────────────────────────────────────────────────────

function PdfPane({ doc }: { doc: ReaderDocument }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    pdfRef.current = null;
    void (async () => {
      try {
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(doc.bytes.slice(0)) }).promise;
        if (cancelled) {
          void pdf.loadingTask.destroy();
          return;
        }
        pdfRef.current = pdf;
        setCount(pdf.numPages);
        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
      const pdf = pdfRef.current;
      pdfRef.current = null;
      if (pdf) void pdf.loadingTask.destroy();
    };
  }, [doc]);

  useEffect(() => {
    const pdf = pdfRef.current;
    const canvas = canvasRef.current;
    if (status !== "ready" || !pdf || !canvas) return;
    let cancelled = false;
    void (async () => {
      try {
        const pdfPage = await pdf.getPage(page);
        if (cancelled) return;
        const viewport = pdfPage.getViewport({ scale: 1.35 * zoom });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await pdfPage.render({ canvas, canvasContext: ctx, viewport }).promise;
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [page, zoom, status]);

  if (status === "error") {
    return (
      <div className="rounded-2xl border border-border bg-card/50 p-6 text-center">
        <p className="text-sm font-bold">This PDF could not be rendered here</p>
        <p className="mx-auto mt-1 max-w-sm text-[11px] leading-5 text-muted-foreground">
          The file may be encrypted or damaged. The ⋮ menu can download it or hand
          it to your device's own PDF reader.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-border bg-card/60 p-1">
          <button
            type="button"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
            className="cursor-pointer rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-30"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span
            data-testid="reader-pdf-page"
            className="min-w-16 text-center font-mono text-[11px] text-muted-foreground"
          >
            {count === 0 ? "…" : `${page} / ${count}`}
          </span>
          <button
            type="button"
            aria-label="Next page"
            disabled={count === 0 || page >= count}
            onClick={() => setPage((value) => Math.min(count || 1, value + 1))}
            className="cursor-pointer rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-30"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-border bg-card/60 p-1">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setZoom((value) => Math.max(0.6, Number((value - 0.2).toFixed(2))))}
            className="cursor-pointer rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            <ZoomOut className="size-4" />
          </button>
          <span className="min-w-10 text-center font-mono text-[11px] text-muted-foreground">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setZoom((value) => Math.min(2.4, Number((value + 0.2).toFixed(2))))}
            className="cursor-pointer rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            <ZoomIn className="size-4" />
          </button>
        </div>
        {status === "loading" && (
          <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> opening
          </span>
        )}
      </div>

      <div className="overflow-auto rounded-2xl border border-border bg-muted/30 p-2">
        <canvas
          ref={canvasRef}
          data-testid="reader-pdf-canvas"
          className="mx-auto block h-auto max-w-full rounded-lg bg-white shadow-sm"
        />
      </div>
    </div>
  );
}

// ── Reader page ────────────────────────────────────────────────────────────

export function DocumentReader() {
  const staged = useMemo(() => takeReaderDocument(), []);
  const [doc, setDoc] = useState<ReaderDocument | null>(staged);
  const [kind, setKind] = useState<DocumentKind | null>(
    staged ? documentKind(staged.name, staged.mime) : null,
  );
  const [tab, setTab] = useState<Tab>("read");
  // The action menu is placed against the viewport, from the button's own
  // rectangle, so it can never hang off the left edge of a phone screen.
  const [menuAt, setMenuAt] = useState<{ top: number; left: number; width: number } | null>(
    null,
  );
  const [text, setText] = useState<string | null>(null);
  const [textNote, setTextNote] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [external, setExternal] = useState<"tab" | "device" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // One object URL per opened image (revoked when the document changes), so
  // the image is not re-fetched on every render.
  const imageUrl = useMemo(
    () => (doc && kind === "image" ? URL.createObjectURL(bytesToBlob(doc.bytes, doc.mime)) : null),
    [doc, kind],
  );
  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [imageUrl]);

  // Signature state
  const [sigMode, setSigMode] = useState<"typed" | "drawn">("typed");
  const [sigName, setSigName] = useState("");
  const [sigStyle, setSigStyle] = useState<SignatureStyle>("script");
  const [drawn, setDrawn] = useState<string | null>(null);
  const [corner, setCorner] = useState<SignatureCorner>("bottom-right");
  const [applied, setApplied] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  // Bumped to remount (and so clear) the drawing pad.
  const [padKey, setPadKey] = useState(0);

  // Load readable text whenever the document changes. `openFile` clears the
  // previous text, so this effect only ever publishes a result.
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    void (async () => {
      const result = await readDocument(doc);
      if (cancelled) return;
      setText(result.text);
      setTextNote(result.note ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [doc]);

  // A viewport-anchored menu would drift away from its button on scroll, so
  // any scroll or resize simply closes it (the backdrop also closes on tap).
  useEffect(() => {
    if (!menuAt) return;
    const close = () => setMenuAt(null);
    window.addEventListener("scroll", close, { passive: true, capture: true });
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("resize", close);
    };
  }, [menuAt]);

  const openFile = async (file: File) => {
    try {
      const raw = await file.arrayBuffer();
      const unwrapped = await unwrapLegacyFile(file.name || "document", file.type, raw);
      const next: ReaderDocument = {
        name: unwrapped.name || "document",
        mime: unwrapped.mime,
        bytes: unwrapped.bytes,
        source: "This device",
      };
      setDoc(next);
      setKind(documentKind(next.name, next.mime));
      setText(null);
      setTextNote(null);
      setTab("read");
      setApplied(null);
      setDraft("");
      setExternal(null);
    } catch {
      toast.error("That file could not be read");
    }
  };

  const buildSignature = (): SignatureState => ({
    mode: sigMode,
    text: sigName,
    style: sigStyle,
    dataUrl: drawn,
    date: new Date().toISOString().slice(0, 10),
  });

  const applySignature = () => {
    const image =
      sigMode === "drawn" ? drawn : renderTypedSignature(sigName, sigStyle);
    if (!image) {
      toast.error(
        sigMode === "drawn" ? "Draw your signature first" : "Type your name first",
      );
      return;
    }
    setApplied(image);
    toast.success("Signature placed", {
      description: "Download the signed copy whenever you are ready.",
    });
  };

  const downloadOriginal = () => {
    if (!doc) return;
    saveBlob(bytesToBlob(doc.bytes, doc.mime), doc.name);
    setMenuAt(null);
    toast.success("Saved a copy", { description: doc.name });
  };

  const openInSystemReader = async () => {
    if (!doc) return;
    setMenuAt(null);
    const blob = bytesToBlob(doc.bytes, doc.mime);
    if (Capacitor.isNativePlatform()) {
      try {
        await saveExport(blob, doc.name);
        setExternal("device");
        toast.success("Handed to your device", {
          description: "Pick your document reader or save it from the share sheet.",
        });
      } catch {
        toast.error("The device could not open that file");
      }
      return;
    }
    const url = URL.createObjectURL(blob);
    const win = window.open(url, "_blank");
    setExternal("tab");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (!win) {
      saveBlob(blob, doc.name);
      toast.info("A new tab was blocked", {
        description: "The document was downloaded instead — open it from your files.",
      });
      return;
    }
    toast.success("Opened in your device's reader", {
      description: "The system viewer handles the file from here.",
    });
  };

  const copyText = async () => {
    if (!doc) return;
    setMenuAt(null);
    try {
      let value = text;
      if (!value && kind === "pdf") value = await pdfText(doc.bytes);
      if (!value) {
        toast.info("This document has no text to copy");
        return;
      }
      await navigator.clipboard.writeText(value);
      toast.success("Document text copied");
    } catch {
      toast.error("This browser blocked clipboard access");
    }
  };

  const saveEdited = (asPdf: boolean) => {
    if (!doc) return;
    const base = doc.name.replace(/\.[^./\\]+$/, "") || "document";
    if (asPdf) {
      setBusy("pdf");
      void textToPdf(base, draft, { subtitle: "The Archive · Document Reader" })
        .then((out) => {
          saveBlob(out.blob, out.fileName);
          toast.success("PDF saved", { description: out.fileName });
        })
        .catch(() => toast.error("That PDF could not be built"))
        .finally(() => setBusy(null));
      return;
    }
    const ext = kind ? editableExtension(kind, doc.name) : "txt";
    saveBlob(textToBlob(draft), `${base}-edited.${ext}`);
    toast.success("Edited copy saved", { description: `${base}-edited.${ext}` });
  };

  const downloadSigned = async (asText: boolean) => {
    if (!doc) return;
    const sig = buildSignature();
    if (!signatureImageReady(sig, applied)) {
      toast.error("Apply a signature first");
      return;
    }
    const source = sigMode === "drawn" ? { ...sig, dataUrl: applied } : sig;
    if (asText) {
      const body = text ?? (draft || "");
      saveBlob(textToBlob(appendSignatureToText(body, source)), signedFileName(doc.name, "txt"));
      toast.success("Signed copy saved", { description: signedFileName(doc.name, "txt") });
      return;
    }
    setBusy("sign");
    try {
      let blob: Blob;
      if (kind === "pdf") {
        setProgress("Signing page 1…");
        blob = await signedPdf(doc.bytes, source, {
          corner,
          onProgress: (done, total) => setProgress(`Signing page ${done} of ${total}…`),
        });
      } else {
        const body = draft || text || "";
        if (!body.trim()) {
          toast.error("This document has no text to sign", {
            description: "PDFs, text, Office and code documents can be signed.",
          });
          return;
        }
        setProgress("Typesetting the signed copy…");
        blob = signedTextToPdf(doc.name.replace(/\.[^./\\]+$/, ""), body, source);
      }
      const name = signedFileName(doc.name, "pdf");
      saveBlob(blob, name);
      toast.success("Signed copy saved", { description: name });
    } catch {
      toast.error("Signing failed", {
        description: "The original document is untouched — try again or use the OS reader.",
      });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const canSign = kind === "pdf" || !!text || isOfficeKind(kind ?? "binary");

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-3 pb-12 pt-4">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
              All-documents reader · free
            </p>
            <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
              <FileText className="size-5 text-primary" aria-hidden />
              Document Reader
            </h1>
            <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
              Read, edit and sign PDFs, Word, spreadsheets, markdown, code and
              text on this device. No coins, no add-ons — every byte stays here.
            </p>
          </div>
          {doc && (
            <div className="relative flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card/60 px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground transition-colors hover:text-foreground"
              >
                <FilePlus2 className="size-3.5" /> Open
              </button>
              <div>
                <button
                  type="button"
                  data-testid="reader-3dot"
                  aria-label="Document actions"
                  aria-haspopup="menu"
                  aria-expanded={menuAt !== null}
                  onClick={(event) => {
                    if (menuAt) {
                      setMenuAt(null);
                      return;
                    }
                    const rect = event.currentTarget.getBoundingClientRect();
                    const width = Math.min(264, window.innerWidth - 16);
                    setMenuAt({
                      top: rect.bottom + 6,
                      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
                      width,
                    });
                  }}
                  className={cn(
                    "grid size-9 cursor-pointer place-items-center rounded-lg border transition-colors",
                    menuAt
                      ? "border-primary/60 bg-primary/10 text-primary"
                      : "border-border bg-card/60 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <MoreVertical className="size-4" />
                </button>
                {menuAt && (
                  <>
                    <button
                      type="button"
                      aria-label="Close menu"
                      tabIndex={-1}
                      onClick={() => setMenuAt(null)}
                      className="fixed inset-0 z-30 cursor-default bg-transparent"
                    />
                    <div
                      role="menu"
                      data-testid="reader-menu"
                      style={{
                        position: "fixed",
                        top: menuAt.top,
                        left: menuAt.left,
                        width: menuAt.width,
                        maxHeight: "calc(100dvh - 96px)",
                      }}
                      className="z-40 overflow-y-auto rounded-xl border border-border bg-popover shadow-xl"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="reader-external"
                        onClick={() => void openInSystemReader()}
                        className="flex w-full cursor-pointer items-start gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-muted/60"
                      >
                        <ExternalLink className="mt-0.5 size-4 shrink-0 text-primary" />
                        <span>
                          <span className="block text-xs font-bold">
                            Open in system reader
                          </span>
                          <span className="block text-[10px] leading-4 text-muted-foreground">
                            Hand the file to your phone / OS document app
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="reader-download"
                        onClick={downloadOriginal}
                        className="flex w-full cursor-pointer items-start gap-2.5 border-t border-border/60 px-3 py-2.5 text-left transition-colors hover:bg-muted/60"
                      >
                        <Download className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <span>
                          <span className="block text-xs font-bold">Download a copy</span>
                          <span className="block text-[10px] leading-4 text-muted-foreground">
                            Saved unchanged, at its original size
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="reader-copy"
                        onClick={() => void copyText()}
                        className="flex w-full cursor-pointer items-start gap-2.5 border-t border-border/60 px-3 py-2.5 text-left transition-colors hover:bg-muted/60"
                      >
                        <Copy className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <span>
                          <span className="block text-xs font-bold">Copy document text</span>
                          <span className="block text-[10px] leading-4 text-muted-foreground">
                            Put the plain text on your clipboard
                          </span>
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {doc && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/40 px-3 py-2">
            <span className="truncate text-sm font-bold">{doc.name}</span>
            <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-primary">
              {DOCUMENT_KIND_LABEL[kind ?? "binary"]}
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">
              {formatSize(doc.bytes.byteLength)}
              {doc.source ? ` · ${doc.source}` : ""}
            </span>
            <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-emerald-400">
              <ShieldCheck className="size-3" /> free · on-device
            </span>
          </div>
        )}

        {doc && (
          <nav className="flex gap-1.5" aria-label="Reader tabs">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`reader-tab-${item.id}`}
                aria-current={tab === item.id}
                onClick={() => {
                  setTab(item.id);
                  if (item.id === "edit") setDraft(text ?? "");
                }}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors",
                  tab === item.id
                    ? "border-primary/60 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                <item.icon className="size-3.5" /> {item.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      <input
        ref={fileRef}
        type="file"
        data-testid="reader-file-input"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void openFile(file);
          event.target.value = "";
        }}
      />

      {external && (
        <div
          data-testid="reader-external-status"
          className="flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/5 px-3 py-2"
        >
          <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-emerald-400" />
          <p className="text-[11px] leading-5 text-muted-foreground">
            {external === "device"
              ? "The file was passed to your device's share sheet — choose your document reader there."
              : "The file was opened in a new tab so your system's reader can take over."}{" "}
            If nothing appeared,{" "}
            <button
              type="button"
              onClick={downloadOriginal}
              className="cursor-pointer font-semibold text-primary underline"
            >
              download it instead
            </button>
            .
          </p>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setExternal(null)}
            className="ml-auto cursor-pointer text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {!doc ? (
        <EmptyState onPick={() => fileRef.current?.click()} onFile={openFile} />
      ) : tab === "read" ? (
        <section aria-label="Document" className="space-y-3">
          {kind === "pdf" && (
            <PdfPane key={`${doc.name}:${doc.bytes.byteLength}`} doc={doc} />
          )}
          {kind === "image" && (
            <div className="rounded-2xl border border-border bg-muted/30 p-3">
              <img
                src={imageUrl ?? undefined}
                alt={doc.name}
                className="mx-auto max-h-[70dvh] rounded-lg object-contain"
              />
            </div>
          )}
          {kind !== "pdf" && kind !== "image" && text !== null && (
            <DocumentText kind={kind ?? "text"} text={text} />
          )}
          {(text === null || textNote) && kind !== "pdf" && kind !== "image" && (
            <div className="rounded-2xl border border-border bg-card/50 p-5 text-center">
              <p className="flex items-center justify-center gap-2 text-sm font-bold">
                <Lock className="size-4 text-muted-foreground" />
                {DOCUMENT_KIND_LABEL[kind ?? "binary"]} · no text layer to display
              </p>
              <p className="mx-auto mt-1.5 max-w-md text-[11px] leading-5 text-muted-foreground">
                {textNote ??
                  "This document opens in your device's own reader. The ⋮ menu downloads it or hands it over."}
              </p>
              <button
                type="button"
                onClick={() => void openInSystemReader()}
                className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-primary transition-colors hover:bg-primary/20"
              >
                <ExternalLink className="size-3" /> Open in system reader
              </button>
            </div>
          )}
          {text !== null && (
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {wordCount(text)} words · {text.length.toLocaleString()} characters
            </p>
          )}
        </section>
      ) : tab === "edit" ? (
        <section aria-label="Edit document" className="space-y-3">
          {text === null ? (
            <div className="rounded-2xl border border-border bg-card/50 p-5 text-center">
              <p className="text-sm font-bold">Editing needs a text layer</p>
              <p className="mx-auto mt-1.5 max-w-md text-[11px] leading-5 text-muted-foreground">
                PDFs keep their original page layout, so they are signed rather
                than retyped. Text, Markdown, code, HTML, JSON, CSV and Office
                documents open as editable text right here.
              </p>
              <button
                type="button"
                onClick={() => setTab("sign")}
                className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-primary transition-colors hover:bg-primary/20"
              >
                <PenLine className="size-3" /> Sign this document
              </button>
            </div>
          ) : (
            <>
              <textarea
                value={draft}
                data-testid="reader-editor"
                onChange={(event) => setDraft(event.target.value)}
                spellCheck={false}
                className="h-[55dvh] w-full resize-y rounded-2xl border border-border bg-card/60 p-4 font-mono text-[12px] leading-6 outline-none focus:border-primary/60"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="reader-save-copy"
                  onClick={() => saveEdited(false)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <Save className="size-3.5" /> Save edited copy
                </button>
                <button
                  type="button"
                  onClick={() => saveEdited(true)}
                  disabled={busy === "pdf"}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold transition-colors hover:border-primary/50 disabled:opacity-50"
                >
                  {busy === "pdf" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Download className="size-3.5" />
                  )}
                  Save as PDF
                </button>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {draft.length.toLocaleString()} characters · nothing uploaded
                </span>
              </div>
            </>
          )}
        </section>
      ) : (
        <section aria-label="Sign document" className="grid gap-3 lg:grid-cols-[1.15fr_1fr]">
          <div className="space-y-3 rounded-2xl border border-border bg-card/40 p-4">
            <h2 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
              <PenLine className="size-3" /> your signature
            </h2>
            <div className="flex gap-1.5">
              {(
                [
                  { id: "typed" as const, label: "Type", icon: TypeIcon },
                  { id: "drawn" as const, label: "Draw", icon: PenLine },
                ] as const
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setSigMode(option.id)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors",
                    sigMode === option.id
                      ? "border-primary/60 bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  <option.icon className="size-3" /> {option.label}
                </button>
              ))}
            </div>

            {sigMode === "typed" ? (
              <div className="space-y-2">
                <input
                  value={sigName}
                  data-testid="reader-signature-name"
                  onChange={(event) => setSigName(event.target.value.slice(0, 60))}
                  placeholder="Type your name"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
                />
                <div className="flex gap-1.5">
                  {SIGNATURE_STYLES.map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => setSigStyle(style.id)}
                      className={cn(
                        "flex-1 cursor-pointer rounded-lg border px-2 py-1.5 text-[11px] transition-colors",
                        sigStyle === style.id
                          ? "border-primary/60 bg-primary/10 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {style.label}
                    </button>
                  ))}
                </div>
                <div
                  data-testid="reader-signature-preview"
                  className="flex h-20 items-center justify-center overflow-hidden rounded-xl border border-border bg-white px-3"
                >
                  <span
                    className="truncate text-3xl text-neutral-900"
                    style={{ fontFamily: signatureCss(sigStyle) }}
                  >
                    {sigName.trim() || "Your name"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <SignaturePad key={padKey} onChange={setDrawn} />
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-[10px] text-muted-foreground">
                    draw with a finger, pen or mouse
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawn(null);
                      setApplied(null);
                      setPadKey((value) => value + 1);
                    }}
                    className="cursor-pointer font-mono text-[10px] uppercase tracking-widest text-muted-foreground underline hover:text-foreground"
                  >
                    clear
                  </button>
                </div>
              </div>
            )}

            <label className="block space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                place on
              </span>
              <select
                value={corner}
                onChange={(event) => setCorner(event.target.value as SignatureCorner)}
                className="w-full cursor-pointer rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
              >
                {CORNERS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                    {kind === "pdf" ? " · last page" : ""}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              data-testid="reader-sign-apply"
              onClick={applySignature}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 text-xs font-bold text-primary transition-colors hover:bg-primary/20"
            >
              <Sparkles className="size-3.5" /> Apply signature
            </button>
          </div>

          <div className="space-y-3 rounded-2xl border border-border bg-card/40 p-4">
            <h2 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
              <ShieldCheck className="size-3" /> signed copy
            </h2>
            <div
              data-testid="reader-signature-applied"
              className="grid min-h-24 place-items-center rounded-xl border border-dashed border-border bg-white/95 p-3"
            >
              {applied ? (
                <img src={applied} alt="Applied signature" className="max-h-24 object-contain" />
              ) : (
                <p className="text-center text-[11px] leading-5 text-muted-foreground">
                  Apply a signature to preview it here.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <p className="text-[11px] leading-5 text-muted-foreground">
                {kind === "pdf"
                  ? "Every page keeps its original size; the signature is flattened onto the last page."
                  : "The document is typeset into an A4 PDF with the signature block at the end."}{" "}
                Free, on-device, with no watermark.
              </p>
              <button
                type="button"
                data-testid="reader-sign-download"
                disabled={busy === "sign" || !canSign}
                onClick={() => void downloadSigned(false)}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === "sign" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Download className="size-3.5" />
                )}
                Download signed PDF
              </button>
              {isTextKind(kind ?? "binary") && (
                <button
                  type="button"
                  data-testid="reader-sign-download-txt"
                  onClick={() => void downloadSigned(true)}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-[11px] font-semibold transition-colors hover:border-primary/50"
                >
                  <Download className="size-3" /> Signed text copy
                </button>
              )}
              {progress && (
                <p className="text-center font-mono text-[10px] text-muted-foreground">
                  {progress}
                </p>
              )}
              {!canSign && (
                <p className="text-center text-[10px] text-muted-foreground">
                  Signing works for PDFs, text, Office and code documents.
                </p>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function signatureImageReady(sig: SignatureState, applied: string | null): boolean {
  return Boolean(applied ?? (sig.mode === "drawn" ? sig.dataUrl : sig.text.trim()));
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ── Read bodies ────────────────────────────────────────────────────────────

function DocumentText({ kind, text }: { kind: DocumentKind; text: string }) {
  const rows = useMemo(() => (kind === "csv" ? parseDelimited(text) : null), [kind, text]);
  const pretty = useMemo(() => (kind === "json" ? prettyJson(text) : text), [kind, text]);

  if (kind === "csv" && rows) {
    const width = Math.max(...rows.map((row) => row.length), 0);
    return (
      <div
        data-testid="reader-table"
        className="overflow-auto rounded-2xl border border-border bg-card/50"
      >
        <table className="w-full border-collapse text-left text-[11px]">
          <thead>
            <tr className="bg-muted/50">
              {(rows[0] ?? []).map((cell, index) => (
                <th
                  key={index}
                  className="whitespace-nowrap border-b border-border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
                >
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(1).map((row, rowIndex) => (
              <tr key={rowIndex} className="border-b border-border/50 last:border-0">
                {Array.from({ length: width }).map((_, cellIndex) => (
                  <td key={cellIndex} className="px-2.5 py-1.5 align-top">
                    {row[cellIndex] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (kind === "html") {
    return (
      <iframe
        title="Document preview"
        data-testid="reader-html-frame"
        sandbox=""
        srcDoc={text}
        className="h-[65dvh] w-full rounded-2xl border border-border bg-white"
      />
    );
  }

  if (kind === "markdown") {
    return (
      <article
        data-testid="reader-text"
        className="rounded-2xl border border-border bg-card/40 px-4 py-5"
      >
        <div className="whitespace-pre-wrap text-[13.5px] leading-7 text-foreground/90">
          {text}
        </div>
      </article>
    );
  }

  const monospace = kind === "json" || kind === "code";

  return (
    <pre
      data-testid="reader-text"
      className={cn(
        "max-h-[68dvh] overflow-auto rounded-2xl border border-border bg-card/40 px-4 py-4 whitespace-pre-wrap break-words",
        monospace ? "font-mono text-[11.5px] leading-6" : "text-[13px] leading-6",
      )}
    >
      {pretty}
    </pre>
  );
}

// ── Empty state ────────────────────────────────────────────────────────────

function EmptyState({
  onPick,
  onFile,
}: {
  onPick: () => void;
  onFile: (file: File) => Promise<void>;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <div className="space-y-3">
      <div
        role="button"
        tabIndex={0}
        data-testid="reader-dropzone"
        onClick={onPick}
        onKeyDown={(event) => event.key === "Enter" && onPick()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files?.[0];
          if (file) void onFile(file);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-3 rounded-3xl border border-dashed px-4 py-14 text-center transition-colors",
          dragging
            ? "border-primary/70 bg-primary/5"
            : "border-border bg-card/30 hover:border-primary/50 hover:bg-card/50",
        )}
      >
        <span className="grid size-14 place-items-center rounded-2xl border border-primary/40 bg-primary/10 text-primary">
          <Upload className="size-6" />
        </span>
        <div>
          <p className="text-base font-black tracking-tight">Open a document</p>
          <p className="mx-auto mt-1 max-w-sm text-[11px] leading-5 text-muted-foreground">
            Drop a file here or tap to browse. PDF, Word, Excel, PowerPoint,
            Markdown, code, HTML, JSON, CSV, images and plain text all open free.
          </p>
        </div>
        <span className="rounded-full border border-border px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          anything else → clean download fallback
        </span>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {[
          {
            icon: FileText,
            title: "Read",
            body: "Page through PDFs, tables and text with a readable layout.",
          },
          {
            icon: PencilLine,
            title: "Edit",
            body: "Retype and save an edited copy, or export it as a fresh PDF.",
          },
          {
            icon: PenLine,
            title: "Sign",
            body: "Type or draw a signature, place it, download the signed PDF.",
          },
        ].map((feature) => (
          <div
            key={feature.title}
            className="rounded-2xl border border-border bg-card/40 p-3.5"
          >
            <p className="flex items-center gap-1.5 text-xs font-bold">
              <feature.icon className="size-3.5 text-primary" /> {feature.title}
            </p>
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
              {feature.body}
            </p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card/30 px-3.5 py-3">
        <p className="text-[11px] leading-5 text-muted-foreground">
          Reading a book from the library? Hawkins Archive opens it here directly.
        </p>
        <Link
          to="/dashboard/hawkins"
          className="inline-flex items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-primary transition-colors hover:bg-primary/20"
        >
          <FileText className="size-3" /> Hawkins Archive
        </Link>
      </div>
    </div>
  );
}
