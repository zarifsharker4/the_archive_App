import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  FileType2,
  Music4,
  Presentation,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export function formatBytes(bytes: number, digits = 1): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}

export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const s = Math.floor(diff / 1000);
  if (s < 45) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export type FileKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "doc"
  | "sheet"
  | "slides"
  | "archive"
  | "code"
  | "other";

export function kindOf(mime: string, fileName = ""): FileKind {
  const m = (mime || "").toLowerCase();
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (m.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "heic"].includes(ext)) return "image";
  if (m.startsWith("video/") || ["mp4", "webm", "mov", "mkv", "avi"].includes(ext)) return "video";
  if (m.startsWith("audio/") || ["mp3", "wav", "ogg", "flac", "m4a"].includes(ext)) return "audio";
  if (m === "application/pdf" || ext === "pdf") return "pdf";
  if (["ppt", "pptx", "odp", "key"].includes(ext) || m.includes("presentation")) return "slides";
  if (["xls", "xlsx", "csv", "ods"].includes(ext) || m.includes("spreadsheet") || m.includes("excel")) return "sheet";
  if (["doc", "docx", "txt", "rtf", "odt", "md"].includes(ext) || m.includes("word") || m.startsWith("text/")) return "doc";
  if (["zip", "rar", "7z", "tar", "gz", "bz2"].includes(ext) || m.includes("zip") || m.includes("rar") || m.includes("compressed")) return "archive";
  if (["js", "ts", "tsx", "jsx", "py", "json", "html", "css", "c", "cpp", "java", "sh", "rs", "go"].includes(ext)) return "code";
  return "other";
}

export const KIND_META: Record<FileKind, { icon: LucideIcon; from: string; to: string; label: string }> = {
  image: { icon: FileImage, from: "#00F0FF", to: "#0066FF", label: "Image" },
  video: { icon: FileVideo, from: "#FF007A", to: "#7C5CFF", label: "Video" },
  audio: { icon: Music4, from: "#FF007A", to: "#FF6B00", label: "Audio" },
  pdf: { icon: FileText, from: "#FF3355", to: "#7C5CFF", label: "PDF" },
  doc: { icon: FileText, from: "#00F0FF", to: "#7C5CFF", label: "Document" },
  sheet: { icon: FileSpreadsheet, from: "#00FFA3", to: "#00B3FF", label: "Spreadsheet" },
  slides: { icon: Presentation, from: "#FFB800", to: "#FF007A", label: "Slides" },
  archive: { icon: FileArchive, from: "#7C8DA6", to: "#33415C", label: "Archive" },
  code: { icon: FileCode, from: "#00F0FF", to: "#00FFA3", label: "Code" },
  other: { icon: File, from: "#7C5CFF", to: "#33415C", label: "File" },
};

export function kindIconOf(mime: string, fileName: string): LucideIcon {
  return KIND_META[kindOf(mime, fileName)].icon ?? FileType2;
}

export function savingsPercent(original: number, compressed: number): number {
  if (original <= 0) return 0;
  const pct = Math.max(0, Math.round((1 - compressed / original) * 100));
  return Math.min(100, pct);
}
