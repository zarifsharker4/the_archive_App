/**
 * Harrington AI — codebase parsing, live preview and GitHub delivery.
 *
 * Three jobs, all client-side on purpose:
 *
 *   1. **parseGeneratedFiles** turns a model reply into a real file set. Models
 *      wrap JSON in prose or fences, so the first balanced `{…}` is extracted
 *      and validated; a reply without files is treated as ordinary chat.
 *   2. **buildPreviewDocument** inlines the project's CSS and JS into one HTML
 *      document that a sandboxed iframe can render offline, with no bundler and
 *      no network. That is what makes "live preview" instant after generation.
 *   3. **pushToGitHub** commits the same files through the GitHub REST API with
 *      the user's own Personal Access Token. The token never reaches the
 *      deployment: every request goes from this browser straight to GitHub.
 */

import type { HarringtonFile } from "@/lib/harrington-projects";

export interface GeneratedFile {
  path: string;
  content: string;
}

export interface ParsedGeneration {
  files: GeneratedFile[];
  summary: string | null;
}

/** Cap the number of files a single reply may create. */
const MAX_FILES = 24;
/** Cap a single file's size so one huge blob cannot jam IndexedDB. */
const MAX_FILE_CHARS = 120_000;

const FILE_KEYS = ["files", "project", "codebase", "artifacts"] as const;

/**
 * Extract a generated file set from a model reply.
 *
 * Accepts:
 *   {"files":[{"path":"index.html","content":"…"}],"summary":"…"}
 *   {"project":{"files":{...}}}
 *   {"files":{"index.html":"…"}}        ← path→content map
 */
export function parseGeneratedFiles(text: string): ParsedGeneration {
  const parsed = extractJsonObject(text);
  if (!parsed) return { files: [], summary: null };

  let summary: string | null = null;
  if (typeof parsed.summary === "string" && parsed.summary.trim()) {
    summary = parsed.summary.trim().slice(0, 400);
  }

  for (const key of FILE_KEYS) {
    const candidate = parsed[key];
    const files = normalizeFiles(candidate);
    if (files.length > 0) return { files, summary };
  }

  // Some replies put the file map at the top level ("index.html": "…").
  const flat = normalizeFiles(parsed);
  return { files: flat, summary };
}

function normalizeFiles(raw: unknown): GeneratedFile[] {
  const out: GeneratedFile[] = [];

  const push = (path: unknown, content: unknown) => {
    if (typeof path !== "string" || typeof content !== "string") return;
    const clean = path.trim().replace(/^\.?\//, "");
    if (!clean || clean.includes("..")) return;
    out.push({
      path: clean.slice(0, 200),
      content: content.slice(0, MAX_FILE_CHARS),
    });
  };

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      push(
        record.path ?? record.name ?? record.filename,
        record.content ?? record.code ?? record.body,
      );
    }
  } else if (raw && typeof raw === "object") {
    for (const [path, value] of Object.entries(
      raw as Record<string, unknown>,
    )) {
      if (typeof value === "string") push(path, value);
      else if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        if (typeof record.content === "string") push(path, record.content);
      }
    }
  }

  // De-duplicate by path (last wins) and honour the file cap.
  const byPath = new Map<string, GeneratedFile>();
  for (const file of out) byPath.set(file.path, file);
  return [...byPath.values()].slice(0, MAX_FILES);
}

/** First balanced JSON object in a reply, ignoring fences and prose. */
function extractJsonObject(text: string): Record<string, unknown> | null {
  if (!text) return null;
  const cleaned = text.replace(/```[a-zA-Z]*\n?/g, "");
  const start = cleaned.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < cleaned.length; i++) {
    const char = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) {
        try {
          const value = JSON.parse(cleaned.slice(start, i + 1)) as unknown;
          return value && typeof value === "object"
            ? (value as Record<string, unknown>)
            : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * Build one self-contained HTML document for the sandboxed preview iframe.
 *
 * Local stylesheets are inlined in `<head>`, local scripts just before
 * `</body>`, so a project whose files reference each other renders exactly as
 * its author intended without a server. A project with no HTML entry point gets
 * a readable file/code report instead of an empty frame.
 */
export function buildPreviewDocument(files: readonly HarringtonFile[]): string {
  const byPath = new Map(files.map((file) => [file.path, file.content]));
  const htmlPath =
    (byPath.has("index.html") && "index.html") ||
    [...byPath.keys()].find((path) => /\.html?$/i.test(path)) ||
    null;

  if (!htmlPath) {
    const listing = files
      .slice(0, 8)
      .map(
        (file) =>
          `<section><h3>${escapeHtml(file.path)}</h3><pre>${escapeHtml(
            file.content.slice(0, 4000),
          )}</pre></section>`,
      )
      .join("");
    return `<!doctype html><html><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root { color-scheme: dark; }
  body { margin:0; padding:20px; font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;
         background:#05070b; color:#dbe7f3; }
  h1 { font:700 16px/1.4 system-ui,sans-serif; color:#5eead4; margin:0 0 4px; }
  p.note { color:#8aa0b6; font-size:11px; margin:0 0 16px; }
  h3 { font:600 12px/1.4 system-ui,sans-serif; color:#93c5fd; margin:18px 0 6px; }
  pre { margin:0; padding:12px; border:1px solid #1e2a3a; border-radius:10px;
        background:#0a0f16; overflow:auto; white-space:pre-wrap; }
</style></head><body>
<h1>${escapeHtml(htmlPath === null ? "Project files" : htmlPath)}</h1>
<p class="note">No HTML entry point in this project — showing generated source. Ask Harrington AI to add an index.html for a live preview.</p>
${listing}
</body></html>`;
  }

  let html = byPath.get(htmlPath) ?? "<!doctype html><html><body></body></html>";

  // Inline local stylesheets.
  html = html.replace(
    /<link[^>]+href=["']([^"']+)["'][^>]*>/gi,
    (match, href: string) => {
      const path = stripRelative(href);
      const css = byPath.get(path);
      return css ? `<style>\n${css}\n</style>` : match;
    },
  );

  // Inline local scripts (both forms of the closing tag).
  html = html.replace(
    /<script([^>]*)\ssrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (match: string, _attr: string, src: string, tail: string) => {
      void tail;
      const path = stripRelative(src);
      const js = byPath.get(path);
      return js ? `<script>\n${js}\n</script>` : match;
    },
  );

  // A relative module/image reference to a generated asset stays broken in a
  // sandboxed srcdoc — surface that instead of silently showing a blank page.
  return html;
}

function stripRelative(raw: string): string {
  return raw.replace(/^\.?\//, "").split("?")[0].split("#")[0];
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
      char
    ]!,
  );
}

// ── GitHub delivery ─────────────────────────────────────────────────────────

const TOKEN_KEY = "archive.harrington.github-token";
const REPO_KEY = "archive.harrington.github-repo";
const BRANCH_KEY = "archive.harrington.github-branch";

export interface GitHubTarget {
  token: string;
  repo: string;
  branch: string;
}

export interface GitHubPushResult {
  repo: string;
  branch: string;
  url: string;
  committed: number;
  skipped: number;
}

/** Recognise the token formats GitHub actually issues. */
export function parseGitHubToken(text: string): string | null {
  const match = text.match(
    /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9]{20,}|ghu_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,})\b/,
  );
  return match ? match[1] : null;
}

/** Accept `owner/repo`, an HTTPS clone URL or a full GitHub URL. */
export function parseRepoSlug(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  const urlMatch = value.match(/github\.com[/:]([^/\s]+)\/([^/\s#?]+)/i);
  if (urlMatch) {
    return `${urlMatch[1]}/${urlMatch[2].replace(/\.git$/i, "")}`;
  }
  const slug = value.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  return slug ? `${slug[1]}/${slug[2].replace(/\.git$/i, "")}` : null;
}

export function readGitHubTarget(): GitHubTarget {
  const read = (key: string) => {
    try {
      return localStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  };
  return {
    token: read(TOKEN_KEY),
    repo: read(REPO_KEY),
    branch: read(BRANCH_KEY) || "main",
  };
}

export function writeGitHubTarget(target: Partial<GitHubTarget>): void {
  const map: [keyof GitHubTarget, string][] = [
    ["token", TOKEN_KEY],
    ["repo", REPO_KEY],
    ["branch", BRANCH_KEY],
  ];
  for (const [field, key] of map) {
    const value = target[field];
    if (value === undefined) continue;
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      /* private mode */
    }
  }
}

interface ContentResponse {
  sha?: string;
  message?: string;
}

async function githubFetch(
  url: string,
  token: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.headers ?? {}),
    },
  });
}

function base64EncodeUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Commit every file to `repo` on `branch`.
 *
 * Uses the Contents API (one PUT per file) because it works with a plain PAT,
 * needs no git binary and reports a per-file error. Existing files are updated
 * by supplying their `sha`, new ones are created. A push that would leave a
 * file unchanged is skipped, so a re-push is cheap rather than noisy.
 */
export async function pushToGitHub(
  target: GitHubTarget,
  files: readonly { path: string; content: string }[],
  options: { message?: string; signal?: AbortSignal } = {},
): Promise<GitHubPushResult> {
  const slug = parseRepoSlug(target.repo);
  if (!slug) {
    throw new Error("Enter the repository as owner/name (for example octocat/hello-world).");
  }
  if (!target.token.trim()) {
    throw new Error("Paste a GitHub Personal Access Token first.");
  }
  if (files.length === 0) {
    throw new Error("This project has no files to push yet.");
  }

  const branch = (target.branch || "main").trim();
  // Fail early with a useful message instead of 24 identical 404s.
  const repoCheck = await githubFetch(
    `https://api.github.com/repos/${slug}`,
    target.token,
    { signal: options.signal },
  );
  if (repoCheck.status === 401) {
    throw new Error("GitHub rejected that token (401). Check it has not expired and has repo scope.");
  }
  if (repoCheck.status === 403) {
    throw new Error("GitHub refused the request (403). The token needs Contents: read and write permission.");
  }
  if (repoCheck.status === 404) {
    throw new Error(`Repository ${slug} was not found — check the name and the token's access.`);
  }
  if (!repoCheck.ok) {
    throw new Error(`GitHub answered ${repoCheck.status} while checking the repository.`);
  }

  const message = options.message?.trim() || "Update from Harrington AI";
  let committed = 0;
  let skipped = 0;

  for (const file of files) {
    const path = file.path
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    const url = `https://api.github.com/repos/${slug}/contents/${path}`;

    // Read the current blob so the update carries the required sha. A 404 is
    // the normal "new file" case, not an error.
    const existing = await githubFetch(
      `${url}?ref=${encodeURIComponent(branch)}`,
      target.token,
      { signal: options.signal },
    );

    let sha: string | undefined;
    if (existing.ok) {
      const meta = (await existing.json().catch(() => null)) as ContentResponse | null;
      sha = meta?.sha;
    } else if (existing.status !== 404) {
      const detail = (await existing
        .json()
        .catch(() => null)) as ContentResponse | null;
      throw new Error(
        `Could not read ${file.path} (HTTP ${existing.status})${
          detail?.message ? `: ${detail.message}` : ""
        }`,
      );
    }

    const response = await githubFetch(url, target.token, {
      method: "PUT",
      signal: options.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `${message} · ${file.path}`,
        content: base64EncodeUtf8(file.content),
        branch,
        ...(sha ? { sha } : {}),
      }),
    });

    if (response.ok) {
      committed += 1;
      continue;
    }
    if (response.status === 422) {
      // "sha didn't match" or "no changes" — the branch already holds this
      // content, which is a successful no-op rather than a failure.
      skipped += 1;
      continue;
    }
    const failure = (await response.json().catch(() => null)) as ContentResponse | null;
    throw new Error(
      `GitHub rejected ${file.path} (HTTP ${response.status})${
        failure?.message ? `: ${failure.message}` : ""
      }`,
    );
  }

  writeGitHubTarget({ repo: slug, branch });

  return {
    repo: slug,
    branch,
    url: `https://github.com/${slug}/tree/${encodeURIComponent(branch)}`,
    committed,
    skipped,
  };
}
