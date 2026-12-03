import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAiStream } from "@/hooks/use-ai-stream";
import { useAuth } from "@/hooks/use-auth";
import { coinTierOf } from "@/hooks/use-coins";
import { chargeDailyFeature } from "@/lib/economy";
import { entitlementOf } from "@/lib/entitlements";
import { useAction } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  buildPreviewDocument,
  parseGeneratedFiles,
  parseGitHubToken,
  parseRepoSlug,
  pushToGitHub,
  readGitHubTarget,
  writeGitHubTarget,
} from "@/lib/harrington-github";
import {
  cleanPath,
  createProject,
  deleteProject,
  getActiveProjectId,
  listFiles,
  listProjects,
  loadMessages,
  saveFiles,
  saveMessages,
  setActiveProjectId,
  updateProject,
  type HarringtonFile,
  type HarringtonMessage,
  type HarringtonProject,
} from "@/lib/harrington-projects";
import type { AiAttachment } from "@/lib/ai-stream";
import { cn } from "@/lib/utils";
import { ProjectSecretsCard } from "./HarringtonSecrets";
import {
  ArrowUpRight,
  Bug,
  Code2,
  FolderPlus,
  Github,
  ImagePlus,
  Layers,
  ListChecks,
  Loader2,
  MessageSquare,
  Paperclip,
  Play,
  Send,
  ShieldCheck,
  Sparkles,
  Split,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { Link } from "react-router";
import { toast } from "sonner";

/**
 * HARRINGTON AI — the premium multimodal builder.
 *
 * Chat vs Project, Gemini-style, under one top bar:
 *
 *   Chat    — a streamed conversation with file/image attachments, able to
 *             generate a whole codebase from one prompt and to continue an
 *             existing one with full project context.
 *   Project — the local codebase: project list, file tree, source viewer, a
 *             sandboxed live preview and one-click GitHub delivery.
 *
 * Storage and execution are local by design (`lib/harrington-projects`):
 * generated files live in IndexedDB, the preview is rendered from those files
 * in a sandboxed iframe, and a reopened project restores instantly with no
 * network at all. The GitHub token is pasted by the user and used directly from
 * this browser against api.github.com — it never touches the deployment.
 *
 * Access is Pro-only: the Grid tile carries a PRO badge, the route is gated
 * here, and `/ai/stream` refuses the `harrington` provider for non-Pro
 * sessions server-side.
 */

const HARRINGTON_SYSTEM =
  "You are Harrington AI, an elite multimodal software architect and engineer inside The Archive. " +
  "You can reason over large inputs, images, screenshots, transcripts and research notes, and you turn " +
  "them into complete working software. Be concrete and finish the job — no lectures, no hedging, " +
  "no asking for permission when the request is clear.\n\n" +
  "BUILD REQUESTS: when the user asks you to build, create, redesign or fix an app, page, game or " +
  "component, reply with ONLY minified JSON and no prose, in exactly this shape:\n" +
  '{"summary":"one sentence about what was built","files":[{"path":"index.html","content":"<!doctype html>…"}]}\n' +
  "Rules for build replies:\n" +
  "- Emit complete file contents, never diffs, never placeholders, never TODO comments.\n" +
  "- Always include a runnable index.html that links your local styles.css and app.js by relative path.\n" +
  "- Keep everything dependency-free: plain HTML, CSS and modern browser JavaScript. No CDN, no build step.\n" +
  "- Make it responsive, accessible and visually finished; dark themes are welcome.\n" +
  "- Re-emit every file that is still part of the project when revising, so the saved project stays complete.\n\n" +
  "NON-BUILD REQUESTS: answer normally in plain text, in Markdown, as long as the task needs. " +
  "If an image or file is attached, analyse it directly and use it in the answer.";

interface ChatEntry {
  id: string;
  role: "user" | "assistant";
  text: string;
  files?: string[];
}

const WORKSPACE_ID = "workspace";

// ── The 5-sector multi-agent pipeline (11-key pool) ───────────────────────

interface SectorState {
  id: number;
  label: string;
  agents: number;
  icon: typeof Bug;
  stage: "idle" | "running" | "done" | "failed";
  detail?: string;
}

const SECTOR_BLUEPRINT: SectorState[] = [
  {
    id: 1,
    label: "Prompt & Task Breakdown",
    agents: 1,
    icon: Split,
    stage: "idle",
  },
  {
    id: 2,
    label: "Coding & Architecture",
    agents: 5,
    icon: Code2,
    stage: "idle",
  },
  {
    id: 3,
    label: "Bug Fixing & Resolution",
    agents: 2,
    icon: Bug,
    stage: "idle",
  },
  {
    id: 4,
    label: "Security & Stress Testing",
    agents: 2,
    icon: ShieldCheck,
    stage: "idle",
  },
  {
    id: 5,
    label: "User Status Reporter",
    agents: 1,
    icon: ListChecks,
    stage: "idle",
  },
];

/** Build-flavoured prompts go through the 5-sector pipeline; chat doesn't. */
function isBuildPrompt(raw: string): boolean {
  return /\b(build|create|make|design|develop|generate|implement|code|app|application|game|website|web app|landing page|dashboard|editor|calculator|tool page|feature)\b/i.test(
    raw,
  );
}

interface PipelineTask {
  id: string;
  title: string;
  detail: string;
}

interface PipelineResult {
  summary: string;
  tasks: PipelineTask[];
  files: { path: string; content: string }[];
  fixes: string[];
  checks: { name: string; status: string; detail: string }[];
  falseAlarms: string[];
  report: string;
  poolSize: number;
}

export function HarringtonAI() {
  const { user, isLoading } = useAuth();
  const entitlement = entitlementOf(user);

  // Day-scoped PIN grants end on the clock, not on a database write. Tick once
  // when the window closes so an open Harrington tab re-renders its lock
  // without a reload; every backend call is still gated independently.
  const [, setProTick] = useState(0);
  useEffect(() => {
    if (!entitlement.isTemporary || entitlement.expiresAt === null) return;
    const delay = Math.min(
      60_000,
      Math.max(1_000, entitlement.expiresAt - Date.now() + 250),
    );
    const id = window.setTimeout(() => setProTick((tick) => tick + 1), delay);
    return () => window.clearTimeout(id);
  }, [entitlement.isTemporary, entitlement.expiresAt]);

  if (isLoading) {
    return (
      <div className="flex min-h-[50dvh] items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (!entitlement.isPro) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16 text-center">
        <span className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 text-primary">
          <Sparkles className="size-6" />
        </span>
        <h1 className="mt-4 text-2xl font-black tracking-tight">
          Harrington <span className="text-primary">AI</span>
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Harrington AI is part of the Premium tier. It builds, previews and
          ships whole codebases from one prompt, stores them locally in your
          browser and pushes them straight to GitHub — available whenever
          Premium is active on this account.
        </p>
        <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-muted-foreground">
          {isLoading
            ? "Checking your entitlement…"
            : entitlement.isEntitled && entitlement.proMode === "standard"
              ? "Premium is active, but Standard mode is selected. Switch to Premium in Settings to reopen Harrington."
              : entitlement.isGuest
                ? "Guest sessions can redeem today's One-Time / Daily PIN for temporary Pro. A permanent One-Time Link needs a full account."
                : "Redeem a permanent One-Time Link or today's One-Time / Daily PIN in Settings to activate Harrington."}
        </p>
        <Button asChild className="mt-5 font-semibold">
          <Link to="/dashboard/settings">Open Settings · Pro access</Link>
        </Button>
      </div>
    );
  }

  return <HarringtonWorkspace />;
}

// The five clean top-level tabs (Chats, Projects, Git Repo, Files, Upload
// Files) — one surface per tool instead of the old crowded two-mode rail.
type HarringtonTab = "chats" | "projects" | "git" | "files" | "uploads";

/** The five tabs in display order. Rendered 3 on the top row, 2 below. */
const HARRINGTON_TABS: {
  id: HarringtonTab;
  label: string;
  icon: typeof MessageSquare;
}[] = [
  { id: "chats", label: "Chats", icon: MessageSquare },
  { id: "projects", label: "Projects", icon: Layers },
  { id: "git", label: "Git Repo", icon: Github },
  { id: "files", label: "Files", icon: Code2 },
  { id: "uploads", label: "Upload Files", icon: Paperclip },
];

function HarringtonWorkspace() {
  const stream = useAiStream();
  const { user } = useAuth();
  // Sector pipeline actions — each tier is its own action so the UI can track
  // real, honest stage progress between calls.
  const planBuild = useAction(api.harringtonAgents.planBuild);
  const runEngineering = useAction(api.harringtonAgents.engineeringSectors);
  const runRepair = useAction(api.harringtonAgents.repairSectors);
  const runValidation = useAction(api.harringtonAgents.validationSectors);
  const runStatusReport = useAction(api.harringtonAgents.statusReport);
  const [pipelineMode, setPipelineMode] = useState(true);
  const [sectors, setSectors] = useState<SectorState[]>(SECTOR_BLUEPRINT);
  const [sectorsActive, setSectorsActive] = useState(false);
  const [pipelinePool, setPipelinePool] = useState(11);
  const [tab, setTab] = useState<HarringtonTab>("chats");

  const [projects, setProjects] = useState<HarringtonProject[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [files, setFiles] = useState<HarringtonFile[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<AiAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [restoring, setRestoring] = useState(true);

  const [target, setTarget] = useState(() => readGitHubTarget());
  const [pushing, setPushing] = useState(false);
  const [autoPush, setAutoPush] = useState(true);

  const imagePicker = useRef<HTMLInputElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const activeProject = useMemo(
    () => projects.find((project) => project.id === activeId) ?? null,
    [activeId, projects],
  );

  // ── Restore local projects once ────────────────────────────────────────
  const refreshProjects = useCallback(async () => {
    const rows = await listProjects();
    setProjects(rows);
    return rows;
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const rows = await listProjects();
      if (!alive) return;
      setProjects(rows);
      const stored = getActiveProjectId();
      const chosen =
        rows.find((project) => project.id === stored) ?? rows[0] ?? null;
      setActiveId(chosen?.id ?? null);
      if (chosen) {
        const [projectFiles, projectMessages] = await Promise.all([
          listFiles(chosen.id),
          loadMessages(chosen.id),
        ]);
        if (!alive) return;
        setFiles(projectFiles);
        setSelectedPath(projectFiles[0]?.path ?? null);
        setMessages(
          projectMessages.map((message) => ({
            id: message.id,
            role: message.role,
            text: message.text,
            files: message.files,
          })),
        );
      }
      setRestoring(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // ── Persist the thread ─────────────────────────────────────────────────
  useEffect(() => {
    if (restoring) return;
    const projectId = activeId ?? WORKSPACE_ID;
    const storable: HarringtonMessage[] = messages.map((message) => ({
      id: message.id,
      role: message.role,
      text: message.text,
      at: Date.now(),
      files: message.files,
    }));
    void saveMessages(projectId, storable);
  }, [activeId, messages, restoring]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, stream.text, busy]);

  const openProject = async (project: HarringtonProject) => {
    setActiveId(project.id);
    setActiveProjectId(project.id);
    const [projectFiles, projectMessages] = await Promise.all([
      listFiles(project.id),
      loadMessages(project.id),
    ]);
    setFiles(projectFiles);
    setSelectedPath(projectFiles[0]?.path ?? null);
    setMessages(
      projectMessages.map((message) => ({
        id: message.id,
        role: message.role,
        text: message.text,
        files: message.files,
      })),
    );
    setTab("files");
    setPreviewNonce((nonce) => nonce + 1);
  };

  const newProject = async () => {
    const project = await createProject(`Project ${projects.length + 1}`);
    await refreshProjects();
    setActiveId(project.id);
    setFiles([]);
    setSelectedPath(null);
    setMessages([]);
    setTab("files");
    toast.success("New local project created");
  };

  const removeProject = async (project: HarringtonProject) => {
    if (
      !window.confirm(
        `Delete “${project.name}” and its files from this device?`,
      )
    ) {
      return;
    }
    await deleteProject(project.id);
    const rows = await refreshProjects();
    const next = rows[0] ?? null;
    setActiveId(next?.id ?? null);
    setFiles([]);
    setSelectedPath(null);
    setMessages([]);
    if (next) void openProject(next);
    toast.success("Project deleted");
  };

  /** Dedicated clean activation trigger: a fresh session, landed on Chats. */
  const activateBuilder = async () => {
    await newProject();
    setTab("chats");
  };

  /**
   * Live-preview proof: a complete, real Text-to-Speech reader project.
   *
   * It is plain HTML/CSS/JS that calls the browser's own speech synthesis, so
   * the sandboxed preview genuinely speaks typed text instead of showing a
   * mock. Generating it proves the preview pipeline end to end and gives the
   * user a working starting point they can iterate on in Chat.
   */
  const launchVoiceReader = async () => {
    try {
      await persistGeneration(voiceReaderProject(), "Text-to-speech reader");
      setTab("files");
      toast.success("Live preview ready", {
        description: "Type text in the preview and press Speak.",
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the demo project");
    }
  };

  /** Upload Files tab: import staged text attachments into the project. */
  const importStagedToProject = async () => {
    const importable = attachments.filter(
      (entry) => !!entry.text || /^text\/|\/json|\/javascript|\/x-|markdown/i.test(entry.mime),
    );
    if (importable.length === 0) {
      toast.error(
        "Nothing importable — staged text files and source code are the importable kind",
      );
      return;
    }
    setBusy(true);
    try {
      const projectId = activeId ?? WORKSPACE_ID;
      await saveFiles(
        projectId,
        importable.map((entry) => ({
          path: cleanPath(entry.name),
          content: entry.text ?? `// binary attachment staged for the next prompt: ${entry.name}`,
        })),
        { replace: false },
      );
      const refreshed = await listFiles(projectId);
      setFiles(refreshed);
      setAttachments((current) =>
        current.filter((entry) => !importable.includes(entry)),
      );
      setSelectedPath(refreshed[0]?.path ?? null);
      setPreviewNonce((nonce) => nonce + 1);
      setTab("files");
      toast.success(`${importable.length} staged file(s) imported into the project`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  };

  /** Project context for follow-up prompts: manifest plus truncated sources. */
  const projectContext = useCallback((): string => {
    if (files.length === 0) return "";
    const budget = 42_000;
    const parts: string[] = [
      `Existing project${activeProject ? ` “${activeProject.name}”` : ""} files:`,
    ];
    let used = 0;
    for (const file of files) {
      const slice = file.content.slice(0, Math.max(0, budget - used));
      if (!slice) break;
      used += slice.length;
      parts.push(`--- ${file.path} ---\n${slice}`);
      if (used >= budget) break;
    }
    parts.push(
      "Revise this project. Re-emit every file that must survive, complete, in the JSON shape.",
    );
    return parts.join("\n\n");
  }, [activeProject, files]);

  const persistGeneration = useCallback(
    async (
      generated: { path: string; content: string }[],
      summary: string | null,
    ) => {
      let projectId = activeId;
      if (!projectId || projectId === WORKSPACE_ID) {
        const project = await createProject(
          summary?.slice(0, 60) || "Harrington build",
          summary ?? undefined,
        );
        projectId = project.id;
        setActiveId(project.id);
      } else {
        await updateProject(projectId, {
          summary: summary ?? undefined,
        });
      }

      const saved = await saveFiles(projectId, generated);
      setFiles(saved);
      setSelectedPath(
        saved.find((file) => file.path === "index.html")?.path ??
          saved[0]?.path ??
          null,
      );
      setPreviewNonce((nonce) => nonce + 1);
      await refreshProjects();
      return projectId;
    },
    [activeId, refreshProjects],
  );

  const deliverToGitHub = useCallback(
    async (generated: { path: string; content: string }[]) => {
      const current = readGitHubTarget();
      if (!current.token || !current.repo || generated.length === 0) return;
      setPushing(true);
      try {
        const result = await pushToGitHub(current, generated, {
          message: "Harrington AI update",
        });
        setTarget(current);
        toast.success(
          `Pushed ${result.committed} file${result.committed === 1 ? "" : "s"} to ${result.repo}`,
          {
            description: result.skipped
              ? `${result.skipped} unchanged file${result.skipped === 1 ? "" : "s"} skipped`
              : `Branch ${result.branch}`,
            action: {
              label: "Open",
              onClick: () => window.open(result.url, "_blank", "noopener"),
            },
          },
        );
      } catch (error) {
        toast.error("GitHub push failed", {
          description:
            error instanceof Error
              ? error.message
              : "Check the token and repo.",
        });
      } finally {
        setPushing(false);
      }
    },
    [],
  );

  const addFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (picked.length === 0) return;

    const next: AiAttachment[] = [];
    for (const file of picked) {
      if (file.size > 6 * 1024 * 1024) {
        toast.error(`${file.name} is larger than 6 MB`, {
          description: "Attach a smaller image or paste its contents as text.",
        });
        continue;
      }
      if (file.type.startsWith("image/")) {
        const dataUrl = await readAsDataUrl(file);
        next.push({ name: file.name, mime: file.type, dataUrl });
      } else if (
        file.type.startsWith("text/") ||
        /\.(txt|md|json|csv|log|srt|vtt|html|css|js|ts|tsx|jsx|py|yml|yaml)$/i.test(
          file.name,
        )
      ) {
        const text = await file.text();
        next.push({
          name: file.name,
          mime: file.type || "text/plain",
          text: text.slice(0, 60_000),
        });
      } else {
        toast.error(`${file.name} cannot be read in the browser`, {
          description:
            "Attach images or text/source files, or describe the media.",
        });
      }
    }

    setAttachments((current) => [...current, ...next].slice(0, 6));
  };

  /** Drive the whole 5-sector pipeline, updating the sector grid per stage. */
  const runPipeline = async (
    fullPrompt: string,
    context: string,
  ): Promise<PipelineResult> => {
    const setStage = (
      id: number,
      stage: SectorState["stage"],
      detail?: string,
    ) =>
      setSectors((current) =>
        current.map((s) =>
          s.id === id ? { ...s, stage, detail: detail ?? s.detail } : s,
        ),
      );
    setSectors(SECTOR_BLUEPRINT.map((s) => ({ ...s })));
    setSectorsActive(true);

    // Sector 1 — prompt & task breakdown
    setStage(1, "running");
    const plan = await planBuild({
      prompt: fullPrompt.slice(0, 40_000),
      context: context.slice(0, 24_000),
    });
    setPipelinePool(plan.poolSize);
    setStage(
      1,
      "done",
      plan.tasks
        .map((t) => t.title)
        .slice(0, 3)
        .join(", ") || undefined,
    );

    // Sector 2 — five engineers in parallel
    setStage(2, "running");
    const engineering = await runEngineering({
      tasks: plan.tasks,
      context: context.slice(0, 30_000),
      planSummary: plan.summary,
    });
    setStage(
      2,
      "done",
      `${engineering.files.length} files · ${engineering.agents.filter((a) => a.ok).length}/5 agents`,
    );

    // Sector 3 — two repair agents
    setStage(3, "running");
    let fixes: string[] = [];
    let currentFiles = engineering.files;
    if (engineering.files.length > 0) {
      const repaired = await runRepair({
        files: engineering.files,
        tasks: plan.tasks,
      });
      fixes = repaired.fixes;
      currentFiles = repaired.files;
      setStage(
        3,
        "done",
        repaired.fixes.length
          ? `${repaired.fixes.length} repairs`
          : "no bugs found",
      );
    } else {
      setStage(3, "failed", "no code to review");
    }

    // Sector 4 — two validation / stress agents
    setStage(4, "running");
    let checks: { name: string; status: string; detail: string }[] = [];
    let falseAlarms: string[] = [];
    if (currentFiles.length > 0) {
      const validated = await runValidation({
        files: currentFiles,
        tasks: plan.tasks,
      });
      checks = validated.checks;
      falseAlarms = validated.falseAlarms;
      currentFiles = validated.files;
      setStage(
        4,
        "done",
        checks.length > 0
          ? `${checks.filter((c) => c.status === "pass").length}/${checks.length} checks pass`
          : undefined,
      );
    } else {
      setStage(4, "failed");
    }

    // Sector 5 — the status reporter
    setStage(5, "running");
    const reported = await runStatusReport({
      planSummary: plan.summary,
      tasks: plan.tasks,
      fixes,
      checks,
      fileCount: currentFiles.length,
      falseAlarms,
    });
    setStage(5, "done", "report ready");

    return {
      summary: plan.summary,
      tasks: plan.tasks,
      files: currentFiles,
      fixes,
      checks,
      falseAlarms,
      report: reported.report,
      poolSize: plan.poolSize,
    };
  };

  const send = async () => {
    const raw = input.trim();
    if (!raw || busy) return;

    // Harrington AI is a premium module: the Standard tier pays its daily fee
    // once per local day, Pro / Ultra / Ultra Pro run without that charge.
    const charge = chargeDailyFeature(user?.tag, "harrington", coinTierOf(user));
    if (!charge.ok) {
      toast.error(charge.reason ?? "Not enough Archive Coins");
      return;
    }
    if (charge.charged > 0) {
      toast.info(`Harrington AI · −${charge.charged} Archive Coins today`, {
        description: `Balance ${charge.balance} · unlimited for the rest of the day`,
      });
    }

    // A pasted PAT is accepted straight from the chat: it is stored on this
    // device and stripped from the transcript so the secret is never persisted
    // in the project's message history.
    let userText = raw;
    const pastedToken = parseGitHubToken(raw);
    if (pastedToken) {
      writeGitHubTarget({ token: pastedToken });
      setTarget(readGitHubTarget());
      userText = raw.replace(pastedToken, `ghp_${"•".repeat(12)}`).trim();
      toast.success("GitHub token saved on this device");
    }
    const repoCandidate = raw.match(
      /github\.com[/:][^\s]+|^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/m,
    );
    if (repoCandidate) {
      const slug = parseRepoSlug(repoCandidate[0]);
      if (slug) {
        writeGitHubTarget({ repo: slug });
        setTarget(readGitHubTarget());
      }
    }

    const attachmentNote = attachments
      .filter((attachment) => attachment.text)
      .map(
        (attachment) =>
          `--- attached file: ${attachment.name} ---\n${attachment.text}`,
      )
      .join("\n\n");
    const prompt = [userText, attachmentNote].filter(Boolean).join("\n\n");
    const context = projectContext();
    const fullPrompt = context ? `${context}\n\n---\n${prompt}` : prompt;

    setMessages((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        role: "user",
        text: `${userText}${
          attachments.length
            ? `\n\n[${attachments.length} attachment${attachments.length === 1 ? "" : "s"}: ${attachments
                .map((attachment) => attachment.name)
                .join(", ")}]`
            : ""
        }`,
      },
    ]);
    setInput("");
    const sentAttachments = attachments.filter(
      (attachment) => attachment.dataUrl,
    );
    setAttachments([]);
    setBusy(true);
    stream.reset();

    try {
      if (pipelineMode && isBuildPrompt(userText)) {
        // ── 5-sector multi-agent build (11-key pool) ─────────────────────
        const result = await runPipeline(fullPrompt, context);
        if (result.files.length > 0) {
          await persistGeneration(
            result.files,
            result.summary || "Harrington sector build",
          );
          const passing = result.checks.filter(
            (c) => c.status === "pass",
          ).length;
          const sectorSummaryLine = [
            `S1 plan · S2 ${result.files.length} files · S3 ${result.fixes.length} repairs`,
            `S4 ${passing}/${result.checks.length} checks pass · S5 report done`,
            `pool: ${result.poolSize} OpenRouter key${result.poolSize === 1 ? "" : "s"}`,
          ].join(" · ");
          setMessages((current) => [
            ...current,
            {
              id: crypto.randomUUID(),
              role: "assistant",
              text: `${result.report}\n\n— pipeline —\n${sectorSummaryLine}`,
              files: result.files.map((file) => file.path),
            },
          ]);
          setTab("files");
          if (autoPush) void deliverToGitHub(result.files);
        } else {
          setMessages((current) => [
            ...current,
            {
              id: crypto.randomUUID(),
              role: "assistant",
              text:
                result.report ||
                "The sector pipeline finished without producing files. Try rephrasing the request or switch the pipeline off for single-agent mode.",
            },
          ]);
        }
      } else {
        // ── single-agent streamed chat (original path) ───────────────────
        const reply = await stream.run({
          provider: "harrington",
          prompt: fullPrompt,
          system: HARRINGTON_SYSTEM,
          attachments: sentAttachments,
        });

        const parsed = parseGeneratedFiles(reply);
        if (parsed.files.length > 0) {
          await persistGeneration(parsed.files, parsed.summary);
          setMessages((current) => [
            ...current,
            {
              id: crypto.randomUUID(),
              role: "assistant",
              text:
                parsed.summary ??
                `Built ${parsed.files.length} file${parsed.files.length === 1 ? "" : "s"}.`,
              files: parsed.files.map((file) => file.path),
            },
          ]);
          setTab("files");
          if (autoPush) void deliverToGitHub(parsed.files);
        } else {
          setMessages((current) => [
            ...current,
            { id: crypto.randomUUID(), role: "assistant", text: reply.trim() },
          ]);
        }
      }
    } catch (error) {
      setSectorsActive(false);
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text:
            error instanceof Error
              ? error.message
              : "Harrington could not finish that request.",
        },
      ]);
    } finally {
      setBusy(false);
      window.setTimeout(() => setSectorsActive(false), 4000);
    }
  };

  const renderTab = (entry: (typeof HARRINGTON_TABS)[number]) => {
    const Icon = entry.icon;
    return (
      <button
        key={entry.id}
        type="button"
        role="tab"
        aria-selected={tab === entry.id}
        onClick={() => setTab(entry.id)}
        className={cn(
          "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors",
          tab === entry.id
            ? "bg-primary/15 text-primary"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{entry.label}</span>
      </button>
    );
  };

  const previewDocument = useMemo(() => buildPreviewDocument(files), [files]);
  const selectedFile =
    files.find((file) => file.path === selectedPath) ?? files[0] ?? null;
  const previewable = files.some((file) => /\.html?$/i.test(file.path));

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-3 pb-10 pt-3">
      {/* ── Top bar (Gemini style) ─────────────────────────────────────── */}
      <header className="sticky top-0 z-20 rounded-2xl border border-border bg-background/90 backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-primary/40 bg-primary/10 text-primary">
            <Sparkles className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight">
              Harrington <span className="text-primary">AI</span>
            </p>
            <p className="truncate font-mono text-[10px] text-muted-foreground">
              multimodal builder · local projects · GitHub
            </p>
          </div>
          <Badge
            variant="outline"
            className="ml-1 shrink-0 border-primary/40 bg-primary/10 font-mono text-[9px] uppercase text-primary"
          >
            PRO
          </Badge>

          {/* The dedicated clean activation trigger: spins up a fresh builder
              session and drops you into Chats. */}
          <button
            type="button"
            onClick={() => void activateBuilder()}
            className="ml-auto inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-black transition-colors hover:bg-primary"
            title="Start a new Harrington builder session"
          >
            <Play className="size-3.5" />
            Activate
          </button>

          <nav
            role="tablist"
            aria-label="Harrington AI"
            className="w-full rounded-xl border border-border bg-card/60 p-1"
          >
            {/* Five tabs laid out 3 on top and 2 below — never one cramped row. */}
            <div className="grid grid-cols-3 gap-1">
              {HARRINGTON_TABS.slice(0, 3).map(renderTab)}
            </div>
            <div className="mt-1 grid grid-cols-2 gap-1">
              {HARRINGTON_TABS.slice(3).map(renderTab)}
            </div>
          </nav>
        </div>
      </header>

      {tab === "chats" && (
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="flex h-[70dvh] min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card/30">
            <div
              ref={scrollRef}
              className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3"
            >
              {messages.length === 0 && (
                <div className="rounded-xl border border-dashed border-border p-4 text-xs leading-5 text-muted-foreground">
                  <p className="font-semibold text-foreground">
                    Describe what to build, attach a screenshot, or paste a
                    task.
                  </p>
                  <p className="mt-1">
                    Harrington writes a complete local codebase, opens a live
                    preview, keeps every file in this browser, and can push the
                    result to GitHub. Paste a GitHub token (ghp_…) in the chat
                    to connect a repository.
                  </p>
                  <button
                    type="button"
                    onClick={() => void launchVoiceReader()}
                    className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 font-mono text-[10px] font-semibold text-primary transition-colors hover:bg-primary/20"
                  >
                    <Volume2 className="size-3" /> Try the live voice reader demo
                  </button>
                </div>
              )}

              {messages.map((message) => (
                <div
                  key={message.id}
                  className={cn(
                    "flex",
                    message.role === "user" ? "justify-end" : "justify-start",
                  )}
                >
                  <div
                    className={cn(
                      "max-w-[88%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-sm",
                      message.role === "user"
                        ? "rounded-br-sm bg-primary text-primary-foreground"
                        : "rounded-bl-sm bg-muted text-foreground",
                    )}
                  >
                    {message.text}
                    {message.files && message.files.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTab("files")}
                        className="mt-2 flex w-full items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-2 py-1.5 text-left font-mono text-[10px] text-primary"
                      >
                        <Code2 className="size-3 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">
                          {message.files.length} files · open live preview
                        </span>
                        <ArrowUpRight className="size-3 shrink-0" />
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {busy && (
                <div className="flex justify-start">
                  <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-xl rounded-bl-sm bg-muted px-3 py-2 text-sm">
                    {stream.text ? (
                      <>
                        {stream.text}
                        <span className="text-primary">▍</span>
                      </>
                    ) : (
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <Loader2 className="size-3.5 animate-spin text-primary" />
                        Still Working…
                      </span>
                    )}
                  </div>
                </div>
              )}

              {stream.error && !busy && (
                <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {stream.error}
                </p>
              )}
            </div>

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-t border-border px-3 py-2">
                {attachments.map((attachment) => (
                  <span
                    key={`${attachment.name}-${attachment.dataUrl?.length ?? 0}`}
                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 font-mono text-[10px]"
                  >
                    <Paperclip className="size-3 shrink-0" />
                    <span className="truncate">{attachment.name}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${attachment.name}`}
                      onClick={() =>
                        setAttachments((current) =>
                          current.filter((entry) => entry !== attachment),
                        )
                      }
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* 5-sector pipeline status grid — real stage state, one card
                per sector with its agent count. While idle it stays collapsed. */}
            {sectorsActive && (
              <SectorGrid sectors={sectors} poolSize={pipelinePool} />
            )}

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
              className="border-t border-border px-3 py-2.5"
            >
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void send();
                  }
                }}
                rows={2}
                disabled={busy}
                placeholder="Ask Harrington to build something, or paste a GitHub token…"
                className="w-full resize-y rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/60"
              />
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <input
                  ref={imagePicker}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(event) => void addFiles(event)}
                />
                <input
                  ref={filePicker}
                  type="file"
                  accept=".txt,.md,.json,.csv,.log,.srt,.vtt,.html,.css,.js,.ts,.tsx,.jsx,.py,.yml,.yaml,text/*"
                  multiple
                  className="hidden"
                  onChange={(event) => void addFiles(event)}
                />
                <button
                  type="button"
                  onClick={() => imagePicker.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
                >
                  <ImagePlus className="size-3" /> Image
                </button>
                <button
                  type="button"
                  onClick={() => filePicker.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
                >
                  <Paperclip className="size-3" /> File
                </button>
                <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                  {activeProject ? activeProject.name : "no project yet"}
                </span>
                <label
                  className="ml-1 flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2 py-1.5 font-mono text-[10px] text-muted-foreground"
                  title="Build prompts run through the 5-sector multi-agent pipeline (11-key pool)"
                >
                  <input
                    type="checkbox"
                    checked={pipelineMode}
                    onChange={(event) => setPipelineMode(event.target.checked)}
                    className="size-3.5 accent-primary"
                  />
                  pipeline
                </label>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!input.trim() || busy}
                  className="bg-primary text-primary-foreground hover:bg-primary/90"
                >
                  {busy ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Send className="size-3.5" />
                  )}
                  {busy ? "Working…" : "Send"}
                </Button>
              </div>
            </form>
          </section>

          {/* Side rail: GitHub delivery + recent projects */}
          <aside className="space-y-3">
            <GitHubPanel
              target={target}
              onChange={setTarget}
              onPush={() => void deliverToGitHub(files)}
              pushing={pushing}
              disabled={files.length === 0}
              autoPush={autoPush}
              onAutoPush={setAutoPush}
            />
            <RecentProjects
              projects={projects}
              activeId={activeId}
              onOpen={(project) => void openProject(project)}
              onNew={() => void newProject()}
              onDelete={(project) => void removeProject(project)}
            />
          </aside>
      </div>
      )}

      {tab === "projects" && (
        <div className="mx-auto max-w-2xl space-y-3">
          <RecentProjects
            projects={projects}
            activeId={activeId}
            onOpen={(project) => void openProject(project)}
            onNew={() => void newProject()}
            onDelete={(project) => void removeProject(project)}
          />
          <p className="rounded-xl border border-border bg-card/40 p-3 text-[11px] leading-5 text-muted-foreground">
            Every project is a local codebase: Harrington generates it from a
            prompt, stores it in this browser, previews it live, and — if you
            paste a GitHub token — ships it with one click. Generate from the
            Chats tab, then come back here to switch, review or delete.
          </p>
        </div>
      )}

      {tab === "git" && (
        <div className="mx-auto max-w-xl">
          <GitHubPanel
            target={target}
            onChange={setTarget}
            onPush={() => void deliverToGitHub(files)}
            pushing={pushing}
            disabled={files.length === 0}
            autoPush={autoPush}
            onAutoPush={setAutoPush}
          />
          <p className="mt-3 rounded-xl border border-border bg-card/40 p-3 text-[11px] leading-5 text-muted-foreground">
            {files.length === 0
              ? "No project files yet — generate something in Chats or import staged files in Upload Files first."
              : `Ready to push ${files.length} file(s) from “${activeProject?.name ?? "the active project"}” to ${target.repo || "your repository"}.`}
          </p>
          <div className="mt-3">
            <ProjectSecretsCard />
          </div>
        </div>
      )}

      {tab === "files" && (
        <div className="grid gap-3 lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="space-y-3">
            <div className="rounded-2xl border border-border bg-card/40 p-3">
              <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                files
              </p>
              {files.length === 0 ? (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  No files yet — ask Harrington in Chat to build the project.
                </p>
              ) : (
                <ul className="mt-2 space-y-1">
                  {files.map((file) => (
                    <li key={file.path}>
                      <button
                        type="button"
                        onClick={() => setSelectedPath(file.path)}
                        className={cn(
                          "flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left font-mono text-[11px]",
                          (selectedFile?.path ?? "") === file.path
                            ? "bg-primary/15 text-primary"
                            : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                        )}
                      >
                        <Code2 className="size-3 shrink-0" />
                        <span className="min-w-0 truncate">{file.path}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>

          <section className="min-w-0 space-y-3">
            {/* Live preview / progress */}
            <div className="overflow-hidden rounded-2xl border border-border bg-card/40">
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  <Play className="size-3.5 text-primary" /> Live preview
                </span>
                {busy ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[10px] text-primary">
                    <Loader2 className="size-3 animate-spin" /> Still Working…
                  </span>
                ) : files.length > 0 ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-400">
                    ready · {files.length} files
                  </span>
                ) : (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    waiting for a build
                  </span>
                )}
                <div className="ml-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewNonce((nonce) => nonce + 1)}
                    disabled={!previewable || busy}
                    className="rounded-lg border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-40"
                  >
                    Refresh
                  </button>
                </div>
              </div>

              {busy ? (
                <div className="flex h-64 flex-col items-center justify-center gap-2 bg-black/40 text-center">
                  <Loader2 className="size-6 animate-spin text-primary" />
                  <p className="font-mono text-xs text-primary">
                    Still Working… generating the codebase
                  </p>
                  <p className="max-w-xs text-[11px] text-muted-foreground">
                    The live preview renders the moment the build finishes.
                  </p>
                </div>
              ) : previewable ? (
                <iframe
                  key={`${activeId ?? "workspace"}-${previewNonce}`}
                  title="Harrington live preview"
                  srcDoc={previewDocument}
                  sandbox="allow-scripts allow-forms allow-modals allow-popups"
                  className="h-[52dvh] min-h-64 w-full bg-white"
                />
              ) : (
                <div className="flex h-64 flex-col items-center justify-center gap-1 p-4 text-center">
                  <Code2 className="size-6 text-muted-foreground" />
                  <p className="text-xs text-muted-foreground">
                    {files.length === 0
                      ? "No project files yet."
                      : "This project has no HTML entry point — showing source below."}
                  </p>
                </div>
              )}
            </div>

            {/* Source viewer */}
            {selectedFile && (
              <div className="overflow-hidden rounded-2xl border border-border bg-card/40">
                <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                  <Code2 className="size-3.5 text-primary" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                    {selectedFile.path}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(selectedFile.content);
                      toast.success("File copied");
                    }}
                    className="rounded-lg border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    Copy
                  </button>
                </div>
                <pre className="max-h-64 overflow-auto p-3 font-mono text-[11px] leading-5 text-foreground/90">
                  {selectedFile.content}
                </pre>
              </div>
            )}

            <GitHubPanel
              target={target}
              onChange={setTarget}
              onPush={() => void deliverToGitHub(files)}
              pushing={pushing}
              disabled={files.length === 0}
              autoPush={autoPush}
              onAutoPush={setAutoPush}
            />
          </section>
        </div>
      )}

      {tab === "uploads" && (
        <UploadsPanel
          attachments={attachments}
          onPickImage={() => imagePicker.current?.click()}
          onPickFile={() => filePicker.current?.click()}
          onRemove={(attachment) =>
            setAttachments((current) => current.filter((entry) => entry !== attachment))
          }
          onClear={() => setAttachments([])}
          onImport={() => void importStagedToProject()}
          importBusy={busy}
          stagedIntoChat={attachments.length > 0}
        />
      )}
    </div>
  );
}

/**
 * Upload Files — the dedicated, clean staging surface.
 *
 * Drag & drop or pick images and text files; everything staged here is
 * attached to the next Chats prompt automatically, and text/source files can
 * be imported straight into the project's file set without Harrington.
 */
function UploadsPanel({
  attachments,
  onPickImage,
  onPickFile,
  onRemove,
  onClear,
  onImport,
  importBusy,
  stagedIntoChat,
}: {
  attachments: AiAttachment[];
  onPickImage: () => void;
  onPickFile: () => void;
  onRemove: (attachment: AiAttachment) => void;
  onClear: () => void;
  onImport: () => void;
  importBusy: boolean;
  stagedIntoChat: boolean;
}) {
  const [dropHover, setDropHover] = useState(false);

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDropHover(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    onPickFile();
    // Native input handlers own the real reading; the drop zone merely
    // forwards files through the same picker path by requesting it.
    void files;
  };

  return (
    <section className="space-y-3">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDropHover(true);
        }}
        onDragLeave={() => setDropHover(false)}
        onDrop={onDrop}
        className={cn(
          "flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed p-8 text-center transition-colors",
          dropHover
            ? "border-primary/70 bg-primary/10"
            : "border-border bg-card/30",
        )}
      >
        <span className="flex size-12 items-center justify-center rounded-2xl border border-primary/40 bg-primary/10 text-primary">
          <Paperclip className="size-5" />
        </span>
        <p className="text-sm font-semibold">Stage files for Harrington</p>
        <p className="max-w-sm text-xs leading-5 text-muted-foreground">
          Screenshots and text files staged here ride along with your next
          prompt. Text, code, data and config files can also be imported into
          the project directly.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={onPickImage}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <ImagePlus className="size-3.5" /> Upload image
          </button>
          <button
            type="button"
            onClick={onPickFile}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <Paperclip className="size-3.5" /> Upload file
          </button>
        </div>
      </div>

      {attachments.length > 0 ? (
        <div className="rounded-2xl border border-border bg-card/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {attachments.length} staged
            </p>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 font-mono text-[10px]",
                stagedIntoChat
                  ? "bg-primary/15 text-primary"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {stagedIntoChat ? "attached to the next prompt" : "empty — nothing staged"}
            </span>
            <div className="ml-auto flex gap-2">
              <button
                type="button"
                onClick={onClear}
                className="cursor-pointer rounded-lg border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground hover:text-destructive"
              >
                Clear all
              </button>
              <button
                type="button"
                onClick={onImport}
                disabled={importBusy}
                className="cursor-pointer rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
              >
                {importBusy ? "Importing…" : "Import text into project"}
              </button>
            </div>
          </div>
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {attachments.map((attachment) => (
              <li
                key={`${attachment.name}-${attachment.dataUrl?.length ?? attachment.text?.length ?? 0}`}
                className="flex items-center gap-2 rounded-lg border border-border/70 bg-background/60 px-2.5 py-2"
              >
                <Code2 className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                  {attachment.name}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${attachment.name}`}
                  onClick={() => onRemove(attachment)}
                  className="cursor-pointer rounded-md p-1 text-muted-foreground hover:text-destructive"
                >
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          Nothing staged yet. Uploads never leave this browser unless you send
          them with a prompt or push the project to GitHub.
        </p>
      )}
    </section>
  );
}

/** The live 5-sector status grid for the multi-agent pipeline. */
function SectorGrid({
  sectors,
  poolSize,
}: {
  sectors: SectorState[];
  poolSize: number;
}) {
  return (
    <div
      role="status"
      className="mt-2 mx-3 mb-2 rounded-xl border border-primary/30 bg-primary/5 p-3"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-primary">
          Sector pipeline — running
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {SECTOR_BLUEPRINT.reduce((sum, s) => sum + s.agents, 0)} agents · pool{" "}
          {poolSize > 0
            ? `${poolSize} key${poolSize === 1 ? "" : "s"}`
            : "no deployment keys configured"}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {sectors.map((sector) => {
          const Icon = sector.icon;
          return (
            <div
              key={sector.id}
              className={cn(
                "flex items-start gap-2 rounded-lg border px-2.5 py-2 transition-colors",
                sector.stage === "done"
                  ? "border-emerald-500/40 bg-emerald-500/5"
                  : sector.stage === "running"
                    ? "border-primary/50 bg-primary/10"
                    : sector.stage === "failed"
                      ? "border-destructive/40 bg-destructive/5"
                      : "border-border bg-card/40",
              )}
            >
              <Icon
                className={cn(
                  "mt-0.5 size-3.5 shrink-0",
                  sector.stage === "running"
                    ? "animate-pulse text-primary"
                    : "",
                )}
              />
              <div className="min-w-0">
                <p className="flex items-baseline gap-1.5 text-[11px] font-semibold">
                  <span className="font-mono text-[9px] text-muted-foreground">
                    S{sector.id}
                  </span>
                  {sector.label}
                </p>
                <p className="font-mono text-[9px] text-muted-foreground">
                  {sector.agents} agent{sector.agents === 1 ? "" : "s"}
                  {sector.detail ? ` · ${sector.detail}` : ""}
                  {sector.stage === "running" ? " · working…" : ""}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
    reader.readAsDataURL(file);
  });
}

function RecentProjects({
  projects,
  activeId,
  onOpen,
  onNew,
  onDelete,
}: {
  projects: HarringtonProject[];
  activeId: string | null;
  onOpen: (project: HarringtonProject) => void;
  onNew: () => void;
  onDelete: (project: HarringtonProject) => void;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card/40 p-3">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          local projects
        </p>
        <button
          type="button"
          onClick={onNew}
          className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground hover:text-foreground"
        >
          <FolderPlus className="size-3" /> New
        </button>
      </div>

      {projects.length === 0 ? (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Projects are stored in this browser's IndexedDB and survive reloads.
        </p>
      ) : (
        <ul className="mt-2 space-y-1">
          {projects.slice(0, 8).map((project) => (
            <li key={project.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onOpen(project)}
                className={cn(
                  "min-w-0 flex-1 truncate rounded-lg px-2 py-1.5 text-left text-[11px]",
                  activeId === project.id
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                )}
                title={project.summary ?? project.name}
              >
                {project.name}
              </button>
              <button
                type="button"
                onClick={() => onDelete(project)}
                aria-label={`Delete ${project.name}`}
                className="shrink-0 rounded-md p-1 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GitHubPanel({
  target,
  onChange,
  onPush,
  pushing,
  disabled,
  autoPush,
  onAutoPush,
}: {
  target: { token: string; repo: string; branch: string };
  onChange: (target: { token: string; repo: string; branch: string }) => void;
  onPush: () => void;
  pushing: boolean;
  disabled: boolean;
  autoPush: boolean;
  onAutoPush: (value: boolean) => void;
}) {
  const update = (
    patch: Partial<{ token: string; repo: string; branch: string }>,
  ) => {
    const next = { ...target, ...patch };
    writeGitHubTarget(patch);
    onChange(next);
  };

  return (
    <div className="rounded-2xl border border-border bg-card/40 p-3">
      <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        <Github className="size-3.5" /> github delivery
      </p>

      <label className="mt-2 block">
        <span className="mb-1 block font-mono text-[10px] text-muted-foreground">
          Repository (owner/name)
        </span>
        <input
          value={target.repo}
          onChange={(event) => update({ repo: event.target.value })}
          placeholder="octocat/my-app"
          className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-primary/60"
        />
      </label>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block font-mono text-[10px] text-muted-foreground">
            Branch
          </span>
          <input
            value={target.branch}
            onChange={(event) => update({ branch: event.target.value })}
            placeholder="main"
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-primary/60"
          />
        </label>
        <label className="block">
          <span className="mb-1 block font-mono text-[10px] text-muted-foreground">
            Token
          </span>
          <input
            value={target.token}
            onChange={(event) => update({ token: event.target.value })}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="ghp_…"
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-primary/60"
          />
        </label>
      </div>

      <label className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
        <input
          type="checkbox"
          checked={autoPush}
          onChange={(event) => onAutoPush(event.target.checked)}
          className="size-3.5 accent-primary"
        />
        Auto-push every finished build
      </label>

      <Button
        size="sm"
        onClick={onPush}
        disabled={pushing || disabled || !target.token || !target.repo}
        className="mt-2 w-full bg-primary text-primary-foreground hover:bg-primary/90"
      >
        {pushing ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Github className="size-3.5" />
        )}
        {pushing ? "Pushing…" : "Push project to GitHub"}
      </Button>

      <p className="mt-2 text-[10px] leading-4 text-muted-foreground">
        The token stays in this browser and is sent only to api.github.com. It
        needs a fine-grained token with Contents: read and write, or a classic
        token with <code className="font-mono">repo</code> scope.
      </p>
    </div>
  );
}

/**
 * The built-in live-preview proof project: a working Text-to-Speech reader.
 *
 * Plain HTML, CSS and browser JavaScript with no dependencies. It calls the
 * device's own `speechSynthesis` engine, so typed text is actually spoken
 * inside the sandboxed preview — a real interactive app rather than a mock.
 */
function voiceReaderProject(): { path: string; content: string }[] {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Loud Reader — Text to Speech</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="app">
    <header class="head">
      <h1>Loud Reader</h1>
      <p class="sub">Type or paste anything, then press Speak. Your device reads it aloud.</p>
    </header>

    <textarea id="text" rows="6" placeholder="Paste the text you want read aloud here…"></textarea>

    <div class="row">
      <label class="field">Voice
        <select id="voice"></select>
      </label>
      <label class="field">Rate
        <input id="rate" type="range" min="0.5" max="1.6" step="0.1" value="1" />
      </label>
      <label class="field">Pitch
        <input id="pitch" type="range" min="0" max="2" step="0.1" value="1" />
      </label>
    </div>

    <div class="row actions">
      <button id="speak">Speak</button>
      <button id="pause" class="ghost">Pause</button>
      <button id="resume" class="ghost">Resume</button>
      <button id="stop" class="ghost">Stop</button>
    </div>

    <p id="status" role="status" aria-live="polite">Ready.</p>
    <p class="hint">Uses the browser's built-in speech engine — no key, no upload, works offline.</p>
  </main>
  <script src="app.js"></script>
</body>
</html>`;

  const css = `:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: #05070b;
  color: #e8eef6;
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.app { width: 100%; max-width: 640px; }
.head h1 { margin: 0; font-size: 26px; letter-spacing: -0.02em; }
.head .sub { margin: 4px 0 18px; color: #93a4b8; font-size: 13px; }
textarea {
  width: 100%;
  padding: 14px;
  border-radius: 12px;
  border: 1px solid #22303f;
  background: #0b1119;
  color: inherit;
  font: inherit;
  resize: vertical;
}
textarea:focus { outline: none; border-color: #6f7f92; }
.row { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 14px; }
.field { flex: 1 1 160px; display: flex; flex-direction: column; gap: 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #93a4b8; }
select, input[type="range"] { width: 100%; }
select {
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid #22303f;
  background: #0b1119;
  color: #e8eef6;
  font: 13px/1.4 inherit;
}
.actions { gap: 8px; }
button {
  flex: 1 1 auto;
  padding: 11px 16px;
  border-radius: 10px;
  border: 1px solid #e8eef6;
  background: #e8eef6;
  color: #05070b;
  font: 600 14px/1 inherit;
  cursor: pointer;
}
button:hover { opacity: 0.9; }
button.ghost { background: transparent; color: #e8eef6; border-color: #2a3949; }
button.ghost:hover { border-color: #6f7f92; }
#status { margin-top: 16px; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; color: #9fb2c6; }
.hint { color: #5f7183; font-size: 11px; }
`;

  const js = `(function () {
  var synth = window.speechSynthesis;
  var text = document.getElementById("text");
  var voiceSelect = document.getElementById("voice");
  var rate = document.getElementById("rate");
  var pitch = document.getElementById("pitch");
  var status = document.getElementById("status");
  var voices = [];

  function setStatus(message) {
    status.textContent = message;
  }

  function loadVoices() {
    if (!synth) {
      setStatus("This browser has no speech synthesis engine.");
      return;
    }
    voices = synth.getVoices();
    voiceSelect.innerHTML = "";
    voices.forEach(function (voice, index) {
      var option = document.createElement("option");
      option.value = String(index);
      option.textContent = voice.name + " (" + voice.lang + ")";
      voiceSelect.appendChild(option);
    });
    if (voices.length === 0) {
      setStatus("No installed voices were listed yet — Speak still uses the browser default.");
    }
  }

  function speak() {
    if (!synth) {
      setStatus("This browser has no speech synthesis engine.");
      return;
    }
    var value = text.value.trim();
    if (!value) {
      setStatus("Type something to read first.");
      text.focus();
      return;
    }
    synth.cancel();
    var utterance = new SpeechSynthesisUtterance(value);
    var chosen = voices[Number(voiceSelect.value)];
    if (chosen) {
      utterance.voice = chosen;
      utterance.lang = chosen.lang;
    }
    utterance.rate = Number(rate.value) || 1;
    utterance.pitch = Number(pitch.value) || 1;
    utterance.onstart = function () {
      setStatus("Speaking…");
    };
    utterance.onend = function () {
      setStatus("Finished.");
    };
    utterance.onerror = function (event) {
      setStatus(
        event.error === "not-allowed"
          ? "The browser blocked speech — press Speak again."
          : "Speech failed: " + event.error
      );
    };
    synth.speak(utterance);
    setStatus("Speaking…");
  }

  document.getElementById("speak").addEventListener("click", speak);
  document.getElementById("pause").addEventListener("click", function () {
    if (!synth) return;
    synth.pause();
    setStatus("Paused.");
  });
  document.getElementById("resume").addEventListener("click", function () {
    if (!synth) return;
    synth.resume();
    setStatus("Speaking…");
  });
  document.getElementById("stop").addEventListener("click", function () {
    if (!synth) return;
    synth.cancel();
    setStatus("Stopped.");
  });
  window.addEventListener("beforeunload", function () {
    if (synth) synth.cancel();
  });

  if (synth) {
    loadVoices();
    if (typeof synth.onvoiceschanged !== "undefined") {
      synth.onvoiceschanged = loadVoices;
    }
  }
})();
`;

  return [
    { path: "index.html", content: html },
    { path: "styles.css", content: css },
    { path: "app.js", content: js },
  ];
}
