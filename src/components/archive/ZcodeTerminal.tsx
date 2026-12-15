import { useAction, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { unzipSync, zipSync } from "fflate";
import {
  ArrowLeft,
  Check,
  Code2,
  Download,
  Eye,
  FileCode2,
  FileArchive,
  KeyRound,
  Loader2,
  Play,
  RotateCcw,
  Settings,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  ZCODE_PROVIDERS,
  clearZcodeApiKey,
  maskKey,
  readZcodeSettings,
  saveZcodeApiKey,
  saveZcodeProvider,
  type ZcodeProvider,
  type ZcodeSettings,
} from "@/lib/zcode-settings";
import { ZCODE_AI_HIDDEN } from "@/lib/module-visibility";

/**
 * `Zcode terminal` — the free code editor inside The Grid.
 *
 * Two ways to run code:
 *   1. Paste a document (HTML, HTML+CSS+JS, plain CSS or plain JS) into the
 *      editor and the live preview renders it.
 *   2. Import a whole .zip project. The ZIP is unzipped in the browser with
 *      fflate and run from a sandboxed iframe: pages, CSS, JS, images and
 *      fonts resolve from the files kept in memory.
 *
 * The editor is free for every account. AI parts (settings / API key block)
 * are hidden by `ZCODE_AI_HIDDEN` in `src/lib/module-visibility.ts`.
 */

const STARTER = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        font-family: ui-sans-serif, system-ui, sans-serif;
        background: var(--zcode-bg);
        color: var(--zcode-fg);
      }
      h1 { font-size: 28px; letter-spacing: -0.02em; margin: 0 0 6px; }
      p  { color: var(--zcode-muted); margin: 0; font-size: 13px; }
      button {
        margin-top: 18px; padding: 9px 16px; border-radius: 10px;
        border: 1px solid var(--zcode-accent);
        background: color-mix(in srgb, var(--zcode-accent) 14%, transparent);
        color: var(--zcode-accent); font-weight: 700; cursor: pointer;
      }
    </style>
  </head>
  <body>
    <main style="text-align:center">
      <h1>Zcode terminal</h1>
      <p>Edit this document and press Run.</p>
      <button onclick="document.querySelector('h1').textContent='It runs.'">
        Try it
      </button>
    </main>
  </body>
</html>`;

function themeVars(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    "--zcode-bg": read("--background", "#000000"),
    "--zcode-fg": read("--foreground", "#f5f5f5"),
    "--zcode-muted": read("--muted-foreground", "#a1a1aa"),
    "--zcode-accent": read("--primary", "#22d3ee"),
  };
}

// ── Single-document preview ────────────────────────────────────────────────

function wrapCss(css: string): string {
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><style>${css}</style></head>
  <body></body>
</html>`;
}

function wrapJs(js: string): string {
  const safe = js.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /></head>
  <body><script>${safe}</script></body>
</html>`;
}

function buildSingleDoc(source: string, vars: Record<string, string>): string {
  const trimmed = source.trim();

  const looksHtml = /<\/?[a-z][\w-]*[\s>]/i.test(trimmed);
  const looksCss =
    !looksHtml &&
    /[^{}]+\{[^{}]*:[^{}]*;?[^{}]*\}/.test(trimmed);
  const looksJs =
    !looksHtml &&
    !looksCss &&
    /\b(function|const|let|var|console\.|document\.|window\.|setTimeout|addEventListener|=>|class)\b/.test(
      trimmed,
    );

  if (looksCss) return wrapCss(source);
  if (looksJs) return wrapJs(source);

  // HTML source (a full document or a fragment). Only documents that use the
  // `--zcode-*` variables get the Archive theme variables injected; a real
  // project's own CSS is never overwritten.
  if (!Object.keys(vars).length || !/var\(--zcode-/.test(source)) {
    return source;
  }
  const root = Object.entries(vars)
    .map(([key, value]) => `${key}:${value};`)
    .join("");
  const styleTag = `<style>:root{${root}}</style>`;
  if (/<head[^>]*>/i.test(source)) {
    return source.replace(/<head([^>]*)>/i, `<head$1>${styleTag}`);
  }
  return styleTag + source;
}

// ── ZIP project helpers ────────────────────────────────────────────────────

const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_PERSIST_BYTES = 1_500_000;
const PROJECT_KEY = "archive.zcode.project.v1";

type Project = {
  name: string;
  files: Record<string, Uint8Array>;
  entry: string | null;
  totalSize: number;
};

const MIME: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  webm: "video/webm",
  txt: "text/plain",
  xml: "application/xml",
  wasm: "application/wasm",
};

function extOf(path: string): string {
  const clean = path.split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
}

function mimeFor(path: string): string {
  return MIME[extOf(path)] ?? "application/octet-stream";
}

function isTextFile(path: string): boolean {
  return /^(html|htm|css|js|mjs|json|txt|md|xml|svg|csv|yml|yaml)$/.test(extOf(path));
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

function resolvePath(fromPath: string, ref: string): string {
  const cleanRef = ref.split("#")[0]?.split("?")[0] ?? "";
  let decoded = cleanRef;
  try {
    decoded = decodeURIComponent(cleanRef);
  } catch {
    /* keep the raw spelling */
  }
  if (decoded.startsWith("/")) return normalizePath(decoded);
  const baseParts = normalizePath(fromPath).split("/").slice(0, -1);
  const parts = [...baseParts, ...decoded.split("/")];
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function findFile(files: Record<string, Uint8Array>, path: string): string | null {
  if (files[path]) return path;
  const lower = path.toLowerCase();
  for (const key of Object.keys(files)) {
    if (key.toLowerCase() === lower) return key;
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function dataUrlFor(path: string, bytes: Uint8Array): string {
  return `data:${mimeFor(path)};base64,${bytesToBase64(bytes)}`;
}

function isExternalRef(ref: string): boolean {
  const clean = ref.trim();
  return (
    !clean ||
    clean.startsWith("#") ||
    /^(https?:|data:|blob:|mailto:|tel:|javascript:|\/\/)/i.test(clean)
  );
}

function rewriteCss(css: string, cssPath: string, files: Record<string, Uint8Array>): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, _q, ref: string) => {
    if (isExternalRef(ref)) return match;
    const resolved = resolvePath(cssPath, ref.trim());
    const hit = findFile(files, resolved);
    if (!hit) return match;
    return `url("${dataUrlFor(hit, files[hit])}")`;
  });
}

const BRIDGE_SCRIPT = `<script>(function(){
  document.addEventListener('click', function(event){
    var target = event.target;
    var anchor = target && target.closest ? target.closest('a[data-zcode-page]') : null;
    if (!anchor) return;
    event.preventDefault();
    parent.postMessage({ __zcode: 'navigate', path: anchor.getAttribute('data-zcode-page') }, '*');
  }, true);
})();</script>`;

function rewriteHtml(
  html: string,
  pagePath: string,
  files: Record<string, Uint8Array>,
): string {
  let out = html.replace(/<base\b[^>]*>/gi, "");

  // <link rel="stylesheet" href="..."> → inline <style>
  out = out.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/rel\s*=\s*["'][^"']*stylesheet/i.test(tag)) return tag;
    const href = tag.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || isExternalRef(href)) return tag;
    const hit = findFile(files, resolvePath(pagePath, href));
    if (!hit) return tag;
    const css = rewriteCss(bytesToText(files[hit]), hit, files);
    return `<style data-from="${hit}">${css}</style>`;
  });

  // <script src="..."></script> → inline script
  out = out.replace(
    /<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (tag, before: string, src: string, after: string) => {
      if (isExternalRef(src)) return tag;
      const hit = findFile(files, resolvePath(pagePath, src));
      if (!hit) return tag;
      const js = bytesToText(files[hit]).replace(/<\/script/gi, "<\\/script");
      return `<script${before}${after}>${js}</script>`;
    },
  );

  // src="..." on common assets → data URL
  out = out.replace(
    /\b(src|poster)\s*=\s*["']([^"']+)["']/gi,
    (match, attr: string, ref: string) => {
      if (isExternalRef(ref)) return match;
      const hit = findFile(files, resolvePath(pagePath, ref));
      if (!hit) return match;
      return `${attr}="${dataUrlFor(hit, files[hit])}"`;
    },
  );

  // <a href="page.html"> → a bridge link handled by the parent
  out = out.replace(
    /<a\b([^>]*?)\bhref\s*=\s*["']([^"']+)["']([^>]*)>/gi,
    (tag, before: string, href: string, after: string) => {
      if (isExternalRef(href)) return tag;
      const hit = findFile(files, resolvePath(pagePath, href));
      if (!hit) return tag;
      if (!/\.(html?|htm)$/i.test(hit)) return tag;
      const attrs = `${before} ${after}`.replace(/\sdata-zcode-page\s*=\s*["'][^"']*["']/gi, "");
      return `<a${attrs} href="#" data-zcode-page="${hit}">`;
    },
  );

  // Inline <style> blocks: rewrite url(...) against the page folder
  out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (match, attrs: string, css: string) => {
    if (/data-from=/.test(attrs)) return match;
    return `<style${attrs}>${rewriteCss(css, pagePath, files)}</style>`;
  });

  // Bridge script last, so it never gets rewritten.
  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `${BRIDGE_SCRIPT}</head>`);
  } else {
    out = BRIDGE_SCRIPT + out;
  }
  return out;
}

function detectEntry(files: Record<string, Uint8Array>): string | null {
  const keys = Object.keys(files);
  // 1. index.html at the ZIP root
  const rootIndex = findFile(files, "index.html");
  if (rootIndex && !rootIndex.includes("/")) return rootIndex;

  // 2. index.html inside a single top-level folder
  const topFolders = new Set(keys.map((key) => key.split("/")[0]));
  if (topFolders.size === 1 && keys.every((key) => key.includes("/"))) {
    const folder = [...topFolders][0];
    const nested = findFile(files, `${folder}/index.html`);
    if (nested) return nested;
  }

  // 3. first .html file found
  const html = keys
    .filter((key) => /\.html?$/i.test(key))
    .sort((a, b) => a.localeCompare(b));
  return html[0] ?? null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function projectBaseName(name: string): string {
  return name.replace(/\.zip$/i, "") || "project";
}

function saveProjectToStorage(project: Project): string | null {
  // Returns a notice when only the name could be saved.
  try {
    if (project.totalSize <= MAX_PERSIST_BYTES) {
      const files: Record<string, string> = {};
      for (const [path, data] of Object.entries(project.files)) {
        files[path] = bytesToBase64(data);
      }
      localStorage.setItem(
        PROJECT_KEY,
        JSON.stringify({
          name: project.name,
          entry: project.entry,
          files,
          totalSize: project.totalSize,
        }),
      );
      return null;
    }
  } catch {
    /* quota / private mode — fall through to name-only */
  }
  try {
    localStorage.setItem(
      PROJECT_KEY,
      JSON.stringify({ name: project.name, tooBig: true }),
    );
  } catch {
    /* private mode — nothing can be stored */
  }
  return "This project is too big to keep after refresh. Only its name is saved.";
}

function loadProjectFromStorage(): { project: Project | null; notice: string | null } {
  try {
    const raw = localStorage.getItem(PROJECT_KEY);
    if (!raw) return { project: null, notice: null };
    const parsed = JSON.parse(raw) as {
      name?: string;
      entry?: string | null;
      files?: Record<string, string>;
      totalSize?: number;
      tooBig?: boolean;
    };
    if (parsed.tooBig || !parsed.files) {
      const name = parsed.name ?? "project";
      return {
        project: null,
        notice: `This project is too big to keep after refresh. Only its name is saved: ${name}.`,
      };
    }
    const files: Record<string, Uint8Array> = {};
    let total = 0;
    for (const [path, value] of Object.entries(parsed.files)) {
      const bytes = base64ToBytes(value);
      files[path] = bytes;
      total += bytes.length;
    }
    if (Object.keys(files).length === 0) return { project: null, notice: null };
    const entry = parsed.entry && files[parsed.entry] ? parsed.entry : detectEntry(files);
    return {
      project: {
        name: parsed.name ?? "project",
        files,
        entry,
        totalSize: parsed.totalSize ?? total,
      },
      notice: null,
    };
  } catch {
    return { project: null, notice: null };
  }
}

function ZcodeAiSettings() {
  const [settings, setSettings] = useState<ZcodeSettings>(() => readZcodeSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");

  const savedKey = settings.apiKeys[settings.provider] ?? "";
  const providerHint =
    ZCODE_PROVIDERS.find((option) => option.id === settings.provider)?.hint ?? "";

  return (
    <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label="Z Code settings"
          title="Z Code settings — config code and API keys"
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          <Settings className="size-3.5" />
          <span className="hidden sm:inline">Settings</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings className="size-4 text-primary" /> Z Code settings
          </DialogTitle>
          <DialogDescription>
            Connect your own provider key. Everything stays on this device.
          </DialogDescription>
        </DialogHeader>

        <section className="rounded-xl border border-border bg-card/40 p-3">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <KeyRound className="size-3.5 text-primary" /> Provider API key
          </h3>
          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
            Pick a provider and save your own key. The key is masked after saving
            and never leaves this device.
          </p>
          <label className="mt-2 block font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Provider
          </label>
          <select
            value={settings.provider}
            onChange={(event) => {
              const provider = event.target.value as ZcodeProvider;
              const next = saveZcodeProvider(provider);
              setSettings(next);
              setKeyDraft("");
            }}
            aria-label="API provider"
            className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-border bg-background px-2 text-sm outline-none focus:border-primary"
          >
            {ZCODE_PROVIDERS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">
            {providerHint}
          </p>

          <label className="mt-2 block font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            API key
          </label>
          <input
            type="password"
            value={keyDraft}
            onChange={(event) => setKeyDraft(event.target.value)}
            placeholder={savedKey ? maskKey(savedKey) : "Paste your API key"}
            aria-label="Provider API key"
            autoComplete="off"
            className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2 font-mono text-xs outline-none focus:border-primary"
          />
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (keyDraft.trim().length < 8) {
                  toast.error("Enter the full API key before saving.");
                  return;
                }
                const next = saveZcodeApiKey(settings.provider, keyDraft);
                setSettings(next);
                setKeyDraft("");
                toast.success(
                  `API key saved for ${
                    ZCODE_PROVIDERS.find((o) => o.id === next.provider)?.label ?? next.provider
                  }`,
                );
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-primary"
            >
              <Check className="size-3.5" /> Save key
            </button>
            {savedKey && (
              <button
                type="button"
                onClick={() => {
                  const next = clearZcodeApiKey(settings.provider);
                  setSettings(next);
                  setKeyDraft("");
                  toast.success("API key removed");
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
              >
                <Trash2 className="size-3.5" /> Remove
              </button>
            )}
            <span className="ml-auto font-mono text-[10px] text-muted-foreground">
              {savedKey ? `Saved · ${maskKey(savedKey)}` : "No key saved"}
            </span>
          </div>
          <p className="mt-2 font-mono text-[10px] text-muted-foreground">
            {Object.keys(settings.apiKeys).length} of {ZCODE_PROVIDERS.length}{" "}
            providers configured
          </p>
        </section>
      </DialogContent>
    </Dialog>
  );
}

export function ZcodeTerminal() {
  const status = useQuery(api.monetization.planStatus);
  // Kept for the hidden AI block; it does nothing while ZCODE_AI_HIDDEN is on.
  useAction(api.chat.send);

  const initial = useMemo(() => loadProjectFromStorage(), []);
  const [code, setCode] = useState(STARTER);
  const [preview, setPreview] = useState(STARTER);
  const [vars, setVars] = useState<Record<string, string>>({});
  const [previewKey, setPreviewKey] = useState(0);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const [project, setProject] = useState<Project | null>(initial.project);
  const [page, setPage] = useState<string>(initial.project?.entry ?? "");
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [persistNote, setPersistNote] = useState<string | null>(initial.notice);
  const [dragOver, setDragOver] = useState(false);
  const zipInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setVars(themeVars());
  }, []);

  // Debounced live preview for the single document.
  useEffect(() => {
    const timer = window.setTimeout(() => setPreview(code), 500);
    return () => window.clearTimeout(timer);
  }, [code]);

  // Page links tapped inside the ZIP preview post a message back here.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { __zcode?: string; path?: string } | null;
      if (!data || data.__zcode !== "navigate" || typeof data.path !== "string") return;
      const hit = findFile(project?.files ?? {}, data.path);
      if (hit) {
        setPage(hit);
        setSelectedFile(null);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [project]);

  const doc = useMemo(() => buildSingleDoc(preview, vars), [preview, vars]);

  const projectDoc = useMemo(() => {
    if (!project || !page) return null;
    const hit = findFile(project.files, page);
    if (!hit) return null;
    return rewriteHtml(bytesToText(project.files[hit]), hit, project.files);
  }, [project, page]);

  const importZip = useCallback(async (file: File) => {
    setNotice(null);
    if (file.size > MAX_ZIP_BYTES) {
      setNotice("This ZIP is larger than 25 MB.");
      return;
    }
    let unzipped: Record<string, Uint8Array>;
    try {
      const buffer = new Uint8Array(await file.arrayBuffer());
      unzipped = unzipSync(buffer);
    } catch {
      setNotice("This ZIP could not be opened.");
      return;
    }
    const files: Record<string, Uint8Array> = {};
    let total = 0;
    for (const [rawName, data] of Object.entries(unzipped)) {
      if (rawName.endsWith("/") || rawName.includes("__MACOSX/")) continue;
      const name = normalizePath(rawName);
      if (!name || name.split("/").some((part) => part.startsWith("."))) continue;
      files[name] = data;
      total += data.length;
    }
    if (Object.keys(files).length === 0) {
      setNotice("This ZIP could not be opened.");
      return;
    }
    const entry = detectEntry(files);
    const next: Project = {
      name: file.name || "project.zip",
      files,
      entry,
      totalSize: total,
    };
    setProject(next);
    setPage(entry ?? "");
    setSelectedFile(null);
    setPersistNote(saveProjectToStorage(next));
    if (!entry) setNotice("This ZIP has no HTML page to show.");
  }, []);

  const downloadZip = () => {
    if (!project) return;
    try {
      const zipped = zipSync(
        Object.fromEntries(
          Object.entries(project.files).map(([path, data]) => [path, [data, { level: 6 as const }]]),
        ),
      );
      const blob = new Blob([zipped as BlobPart], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${projectBaseName(project.name)}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch {
      toast.error("Could not build the ZIP.");
    }
  };

  const resetEditor = () => {
    if (project) {
      if (!window.confirm("Close the imported project and clear it from storage?")) return;
      setProject(null);
      setPage("");
      setSelectedFile(null);
      setNotice(null);
      setPersistNote(null);
      try {
        localStorage.removeItem(PROJECT_KEY);
      } catch {
        /* private mode */
      }
      setCode(STARTER);
      setPreview(STARTER);
      return;
    }
    if (!window.confirm("Replace the document with the starter?")) return;
    setCode(STARTER);
    setPreview(STARTER);
  };

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    if (/\.zip$/i.test(file.name)) {
      void importZip(file);
      return;
    }
    if (isTextFile(file.name) || file.type.startsWith("text/")) {
      void file.text().then((text) => {
        setProject(null);
        setPage("");
        setSelectedFile(null);
        setNotice(null);
        setPersistNote(null);
        setCode(text);
        setPreview(text);
      });
    }
  };

  const fileTree = useMemo(() => {
    if (!project) return [];
    return Object.keys(project.files)
      .sort((a, b) => a.localeCompare(b))
      .map((path) => ({ path, size: project.files[path].length }));
  }, [project]);

  const editorValue = selectedFile
    ? project?.files[selectedFile]
      ? isTextFile(selectedFile)
        ? bytesToText(project.files[selectedFile])
        : `Binary file (${formatBytes(project.files[selectedFile].length)})`
      : ""
    : project
      ? `Project: ${project.name}\n${
          project.entry ? `Entry: ${project.entry}` : "No HTML page in this project."
        }\n\nPick a file in the tree to read it.`
      : code;

  if (status === undefined) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-16 text-center">
        <Loader2 className="mx-auto size-5 animate-spin text-primary" />
        <p className="mt-2 font-mono text-xs text-muted-foreground">
          Checking your plan…
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-3 pb-10 pt-4">
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Terminal className="size-5 text-primary" /> Zcode terminal
        </h1>
        <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
          free editor · {status.label}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {!ZCODE_AI_HIDDEN && <ZcodeAiSettings />}
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3" /> The Grid
          </Link>
        </div>
      </header>

      <div className="grid gap-3 lg:grid-cols-[1fr_1fr]">
        {/* Editor column */}
        <section
          className={cn(
            "glass flex min-h-[420px] flex-col rounded-2xl p-3 transition-colors",
            dragOver && "border-primary/70 ring-1 ring-primary/50",
          )}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes("Files")) {
              event.preventDefault();
              setDragOver(true);
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <span className="grid size-8 place-items-center rounded-lg border border-primary/40 bg-primary/10 text-primary">
              <Code2 className="size-4" />
            </span>
            <p className="text-sm font-semibold">
              {selectedFile ? selectedFile : project ? "Project" : "Document"}
            </p>
            <div className="ml-auto flex items-center gap-1">
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void importZip(file);
                }}
              />
              <button
                type="button"
                title="Import project (.zip)"
                aria-label="Import project (.zip)"
                onClick={() => zipInputRef.current?.click()}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-2 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
              >
                <Upload className="size-3.5" />
                <span className="hidden sm:inline">Import project (.zip)</span>
              </button>
              {selectedFile && (
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-primary/50 bg-primary/10 px-2 font-mono text-[10px] text-primary"
                >
                  <Eye className="size-3.5" /> Site
                </button>
              )}
              <button
                type="button"
                title="Run"
                aria-label="Run the document"
                onClick={() => {
                  setPreview(code);
                  setPreviewKey((n) => n + 1);
                  setSelectedFile(null);
                }}
                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-emerald-400/50 bg-emerald-400/10 text-emerald-300 transition-colors hover:bg-emerald-400/20"
              >
                <Play className="size-4" />
              </button>
              <button
                type="button"
                title="Reset to starter"
                aria-label="Reset to the starter document"
                onClick={resetEditor}
                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground"
              >
                <RotateCcw className="size-4" />
              </button>
            </div>
          </div>

          <textarea
            ref={editorRef}
            value={editorValue}
            readOnly={!!project}
            onChange={(event) => setCode(event.target.value)}
            spellCheck={false}
            aria-label="Zcode document editor"
            className="min-h-[320px] flex-1 resize-y rounded-xl border border-border bg-background/80 p-3 font-mono text-[12px] leading-5 outline-none focus:border-primary read-only:opacity-90"
          />

          {/* Project summary + file tree */}
          {project && (
            <div className="mt-2 rounded-xl border border-border bg-background/60 p-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <FileArchive className="size-3.5 shrink-0 text-primary" />
                <p className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                  {project.name} · {fileTree.length} file{fileTree.length === 1 ? "" : "s"} ·{" "}
                  {formatBytes(project.totalSize)}
                </p>
                <button
                  type="button"
                  onClick={downloadZip}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-primary/50 bg-primary/10 px-2 py-1 font-mono text-[10px] font-semibold text-primary"
                >
                  <Download className="size-3" /> Download ZIP
                </button>
              </div>
              <ul className="mt-2 max-h-40 space-y-0.5 overflow-y-auto">
                {fileTree.map(({ path, size }) => (
                  <li key={path}>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(path)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left font-mono text-[11px] transition-colors",
                        selectedFile === path
                          ? "bg-primary/15 text-primary"
                          : "text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                      )}
                    >
                      <FileCode2 className="size-3 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{path}</span>
                      <span className="shrink-0 text-[10px] opacity-70">
                        {formatBytes(size)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {persistNote && (
            <p className="mt-2 font-mono text-[10px] text-amber-300">{persistNote}</p>
          )}
        </section>

        {/* Preview column */}
        <section className="glass flex min-h-[420px] flex-col rounded-2xl p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-muted/40 text-muted-foreground">
              <Eye className="size-4" />
            </span>
            <p className="text-sm font-semibold">Live preview</p>
            {project && page && (
              <span className="min-w-0 truncate font-mono text-[10px] text-muted-foreground">
                /{page}
              </span>
            )}
            <span className="ml-auto font-mono text-[10px] text-muted-foreground">
              {status.plan.toUpperCase()}
            </span>
          </div>

          {project ? (
            projectDoc ? (
              <iframe
                key={`${project.name}-${page}-${previewKey}`}
                title="Zcode live preview"
                sandbox="allow-scripts allow-forms allow-modals allow-popups"
                srcDoc={projectDoc}
                className="min-h-[340px] w-full flex-1 rounded-xl border border-border bg-white"
              />
            ) : (
              <div className="flex min-h-[340px] flex-1 items-center justify-center rounded-xl border border-dashed border-border px-4 text-center">
                <p className="text-sm text-muted-foreground">
                  This ZIP has no HTML page to show.
                </p>
              </div>
            )
          ) : (
            <iframe
              key={previewKey}
              title="Zcode live preview"
              sandbox="allow-scripts allow-forms allow-modals"
              srcDoc={doc}
              className="min-h-[340px] w-full flex-1 rounded-xl border border-border bg-white"
            />
          )}

          {notice && (
            <p
              role="status"
              className="mt-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 font-mono text-[11px] text-amber-200"
            >
              {notice}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
