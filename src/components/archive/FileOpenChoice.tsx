import { Download, ExternalLink, FileSearch, X } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { stageReaderDocument } from "@/lib/doc-reader";
import {
  archiveReadsIt,
  openFileExternally,
  saveFileCopy,
  type OpenableFile,
} from "@/lib/file-open";
import { cn } from "@/lib/utils";

/**
 * FILE OPEN CHOICE — the two-door menu every shared file gets.
 *
 * "Archive Documents" opens the built-in reader (read · edit · sign · inspect);
 * "Open externally" hands the exact bytes to the phone or computer. Neither
 * costs a coin, and neither uploads anything.
 */
export function FileOpenMenu({
  file,
  label = "Open",
  className,
}: {
  file: OpenableFile;
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const bytesOrFetch = async (): Promise<ArrayBuffer | null> => {
    if (file.bytes) return file.bytes;
    if (!file.url) return null;
    try {
      const response = await fetch(file.url);
      if (!response.ok) return null;
      return await response.arrayBuffer();
    } catch {
      return null;
    }
  };

  const openInArchiveDocuments = async () => {
    setBusy(true);
    try {
      const bytes = await bytesOrFetch();
      if (!bytes) {
        toast.error("That file could not be read", {
          description: "Use Open externally, or download a copy and open it again.",
        });
        return;
      }
      stageReaderDocument({
        name: file.name,
        mime: file.mime ?? "",
        bytes,
        source: "The Feed",
      });
      setOpen(false);
      navigate("/dashboard/reader");
    } finally {
      setBusy(false);
    }
  };

  const openExternally = async () => {
    setBusy(true);
    try {
      const result = await openFileExternally(file);
      if (result === "download") {
        toast.success("Saved a copy", {
          description: "Your browser blocked the new tab, so the file was downloaded instead.",
        });
      } else if (result === "none") {
        toast.error("There are no bytes to hand over.");
      } else {
        toast.success("Handed to your device", {
          description: "Your system's own app or reader now holds the file.",
        });
      }
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const saveCopy = () => {
    if (saveFileCopy(file)) {
      toast.success("Saved a copy");
      setOpen(false);
    } else {
      toast.error("There are no bytes to save.");
    }
  };

  const readable = archiveReadsIt(file.name, file.mime ?? "");

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary",
          className,
        )}
      >
        <FileSearch className="size-3" aria-hidden /> {label}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Open ${file.name}`}
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-3 sm:items-center"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-4 shadow-2xl">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-primary/80">
                  open file
                </p>
                <p className="truncate text-sm font-bold">{file.name}</p>
                <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
                  {readable
                    ? "Archive Documents reads, edits and signs this type on-device."
                    : "Archive Documents inspects packages and archives; editing stays off."}{" "}
                  Open externally hands it to your phone or computer.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="cursor-pointer rounded-md p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-4 grid gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void openInArchiveDocuments()}
                className="flex cursor-pointer items-center gap-3 rounded-xl border border-primary/50 bg-primary/10 p-3 text-left transition-colors hover:bg-primary/15 disabled:opacity-50"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-primary/40 bg-primary/15 text-primary">
                  <FileSearch className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-bold">Archive Documents</span>
                  <span className="block text-[11px] text-muted-foreground">
                    Built-in reader · edit · sign · free
                  </span>
                </span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void openExternally()}
                className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3 text-left transition-colors hover:border-primary/40 hover:bg-muted/40 disabled:opacity-50"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-muted/40 text-muted-foreground">
                  <ExternalLink className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-bold">Open externally</span>
                  <span className="block text-[11px] text-muted-foreground">
                    Your device's own app or reader
                  </span>
                </span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={saveCopy}
                className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
              >
                <Download className="size-3" aria-hidden /> Save a copy
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
