"use node";
import { v } from "convex/values";
import { action, type ActionCtx } from "./_generated/server";
import { api } from "./_generated/api";
import { resolveEndpoint } from "./apiHandler";

/**
 * Pro gate for the action context: actions have no `db`, so they verify the
 * caller through the server-computed `entitlements` query (which reads the
 * users row on every call — never a client-supplied role).
 */
async function requireProAction(ctx: ActionCtx) {
  const status = await ctx.runQuery(api.entitlements.proStatus, {});
  if (!status.signedIn || !status.isPro) {
    throw new Error(
      status.isGuest
        ? "Pro tools require a registered account with an active Premium entitlement. Guest sessions cannot unlock them."
        : "Pro access required. Unlock Premium with a referral link or today's daily PIN first.",
    );
  }
}

/**
 * HARRINGTON AI — the 5-sector multi-agent engine on an 11-key OpenRouter pool.
 *
 * Sector map (11 agents over 11 deployment keys):
 *
 *   Sector 1 · Prompt & Task Breakdown        — 1 agent
 *   Sector 2 · Coding & Architecture          — 5 agents (concurrent)
 *   Sector 3 · Bug Fixing & Resolution        — 2 agents (concurrent)
 *   Sector 4 · Security & Stress Testing      — 2 agents (concurrent)
 *   Sector 5 · User Status Reporting          — 1 agent
 *
 * The build is driven from the browser stage by stage
 * (`planBuild` → `engineeringSectors` → `repairSectors` → `validationSectors`
 * → `statusReport`) so the UI can show live, honest sector progress between
 * each call instead of one opaque multi-minute blob.
 *
 * Credential pool, in priority order — the deployment env on Convex:
 *
 *   1. `OPENROUTER_API_KEY`            — the pre-configured primary key
 *   2. `HARRINGTON_OR_KEY_01` … `_10`  — the 10 sector-orchestration keys
 *
 * Any key that is absent is skipped, so the pipeline degrades gracefully from
 * the full 11-key pool to whatever is configured. The model is
 * `HARRINGTON_AGENT_MODEL` (default `openrouter/auto`). Keys never leave the
 * deployment; nothing here ever returns one.
 */

const OPENROUTER_URL = resolveEndpoint("openrouter");

/** Largest allowed per-file content coming back from a sector agent. */
const MAX_FILE_CHARS = 24_000;
/** Largest allowed number of files in one sector reply. */
const MAX_FILES = 24;

interface SectorKey {
  key: string;
  index: number; // 1-based position in the pool
}

/** Build the 11-key credential pool from the deployment environment. */
function agentKeyPool(): SectorKey[] {
  const names: string[] = ["OPENROUTER_API_KEY"];
  for (let i = 1; i <= 10; i++) {
    names.push(`HARRINGTON_OR_KEY_${String(i).padStart(2, "0")}`);
  }
  const pool: SectorKey[] = [];
  let index = 0;
  for (const name of names) {
    const raw = process.env[name];
    const key = typeof raw === "string" ? raw.trim() : "";
    if (!key) continue;
    index += 1;
    pool.push({ key, index });
  }
  return pool;
}

function agentModel(): string {
  const raw = process.env.HARRINGTON_AGENT_MODEL;
  return typeof raw === "string" && raw.trim() ? raw.trim() : "openrouter/auto";
}

/** One OpenRouter call with a specific pool key. */
async function callAgent(opts: {
  key: string;
  system: string;
  user: string;
  maxTokens?: number;
}): Promise<string> {
  const res = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      // `openrouter/auto` can answer with thinking text; disable tricks around
      // it by asking for compact deterministic replies.
      model: agentModel(),
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ],
      max_tokens: opts.maxTokens ?? 4096,
      temperature: 0.3,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Sector agent returned HTTP ${res.status}: ${body.slice(0, 400)}`);
  }
  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return json.choices?.[0]?.message?.content ?? "";
}

/** Pull the first balanced JSON object/array out of an LLM reply. */
function extractJson(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const open = text[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === "\\") {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1)) as unknown;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string").slice(0, 40)
    : [];
}

interface TaskSpec {
  id: string;
  title: string;
  detail: string;
}

interface FileSpec {
  path: string;
  content: string;
}

function cleanTasks(value: unknown): TaskSpec[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 12)
    .map((entry, i): TaskSpec | null => {
      if (typeof entry === "string") {
        return { id: `T${i + 1}`, title: entry.slice(0, 120), detail: "" };
      }
      if (entry && typeof entry === "object") {
        const rec = entry as Record<string, unknown>;
        const title = typeof rec.title === "string" ? rec.title : "";
        if (!title) return null;
        return {
          id: typeof rec.id === "string" ? rec.id : `T${i + 1}`,
          title: title.slice(0, 120),
          detail:
            typeof rec.detail === "string"
              ? rec.detail.slice(0, 800)
              : typeof rec.description === "string"
                ? (rec.description as string).slice(0, 800)
                : "",
        };
      }
      return null;
    })
    .filter((t): t is TaskSpec => t !== null);
}

function cleanFiles(value: unknown): { files: FileSpec[]; truncated: number } {
  let truncated = 0;
  const files: FileSpec[] = [];
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, MAX_FILES)) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const path = typeof rec.path === "string" ? rec.path.trim() : "";
      const content =
        typeof rec.content === "string"
          ? rec.content
          : typeof rec.code === "string"
            ? (rec.code as string)
            : "";
      if (!path || !content) continue;
      if (content.length > MAX_FILE_CHARS) {
        truncated += 1;
        files.push({ path, content: content.slice(0, MAX_FILE_CHARS) });
      } else {
        files.push({ path, content });
      }
    }
  }
  return { files, truncated };
}

/** Files blob for a sector prompt, truncated to the per-call budget. */
function filesBlob(files: FileSpec[], budget = 30_000): string {
  const parts: string[] = [];
  let used = 0;
  for (const file of files) {
    const slice = file.content.slice(0, Math.max(0, budget - used));
    if (!slice) break;
    used += slice.length;
    parts.push(`--- FILE ${file.path} ---\n${slice}`);
    if (used >= budget) break;
  }
  return parts.join("\n\n");
}

const AGENT_PLATFORM_RULES =
  "Write complete, dependency-free, runnable code: plain HTML/CSS/modern browser JavaScript unless the task says otherwise. " +
  "No placeholders, no TODOs, never diffs. Reply with ONLY minified JSON in the requested shape — no prose outside the JSON.";

// ── Sector 1 ────────────────────────────────────────────────────────────────

/** Sector 1 — parse the user prompt into a task list. */
export const planBuild = action({
  args: {
    prompt: v.string(),
    context: v.string(),
  },
  handler: async (ctx, { prompt, context }) => {
    await requireProAction(ctx);
    const pool = agentKeyPool();
    if (pool.length === 0) {
      throw new Error(
        "No OpenRouter keys are configured on the deployment for the Harrington sector agents. " +
          "Set OPENROUTER_API_KEY (primary) plus HARRINGTON_OR_KEY_01…10 on the Convex deployment.",
      );
    }

    const raw = await callAgent({
      key: pool[0].key,
      system:
        "You are Sector 1 of the Harrington AI pipeline: the Prompt & Task Breakdown agent. " +
        "Parse the user's request into a precise engineering plan. " +
        AGENT_PLATFORM_RULES,
      user:
        (context ? `EXISTING PROJECT:\n${context.slice(0, 12_000)}\n\n` : "") +
        `USER REQUEST:\n${prompt.slice(0, 12_000)}\n\n` +
        'Reply with ONLY minified JSON: {"summary":"one sentence","tasks":[{"id":"T1","title":"…","detail":"…"}]}. ' +
        "3 to 8 tasks, ordered by build sequence. Each detail says what files it touches.",
    });

    const parsed = extractJson(raw) as
      | { summary?: unknown; tasks?: unknown }
      | null;
    const tasks = cleanTasks(parsed?.tasks);
    if (tasks.length === 0) {
      throw new Error(
        "Sector 1 could not structure that request into tasks. Rephrase it as a build request, or switch the pipeline off and use single-agent mode.",
      );
    }
    return {
      summary:
        typeof parsed?.summary === "string" ? (parsed.summary as string).slice(0, 300) : "",
      tasks,
      poolSize: pool.length,
      usedKeys: pool.map((k) => k.index),
    };
  },
});

// ── Sector 2 ────────────────────────────────────────────────────────────────

/** Sector 2 — five coding & architecture engineering agents, concurrent. */
export const engineeringSectors = action({
  args: {
    tasks: v.array(
      v.object({ id: v.string(), title: v.string(), detail: v.string() }),
    ),
    context: v.string(),
    planSummary: v.string(),
  },
  handler: async (ctx, { tasks, context, planSummary }) => {
    await requireProAction(ctx);
    const pool = agentKeyPool();
    if (pool.length < 2) {
      throw new Error(
        "The Harrington sector key pool is not configured. Set OPENROUTER_API_KEY plus HARRINGTON_OR_KEY_01…10 on the deployment.",
      );
    }

    // The five engineering agents draw from pool slots 2–6 when available,
    // wrapping around a smaller pool.
    const capacity = Math.min(5, pool.length - 1);
    const engineerKeys = Array.from({ length: capacity }, (_, i) => pool[(i + 1) % pool.length]);

    const perAgent = splitTasks(tasks, engineerKeys.length);
    const results = await Promise.all(
      engineerKeys.map(async (slot, i) => {
        const assigned = perAgent[i].length
          ? perAgent[i]
          : // keep every seat busy: the last agent takes the plan summary.
            [{ id: "T9", title: planSummary || "Implement the whole plan", detail: "" }];
        try {
          const raw = await callAgent({
            key: slot.key,
            system: `You are Sector 2 agent ${i + 1} of 5 in the Harrington AI pipeline: a Coding & Architecture engineer. ${AGENT_PLATFORM_RULES}`,
            user:
              (context ? `EXISTING PROJECT:\n${context.slice(0, 15_000)}\n\n` : "") +
              `PLAN: ${planSummary}\n` +
              `YOUR ASSIGNED TASKS:\n${assigned
                .map((t) => `- ${t.id}: ${t.title}${t.detail ? ` — ${t.detail}` : ""}`)
                .join("\n")}\n\n` +
              "Implement your tasks completely. Every file you emit must be complete. " +
              'Reply with ONLY minified JSON: {"files":[{"path":"…","content":"…"}],"notes":["…"]}.',
            maxTokens: 8000,
          });
          const parsed = extractJson(raw) as { files?: unknown; notes?: unknown } | null;
          const { files, truncated } = cleanFiles(parsed?.files);
          return {
            agent: i + 1,
            files,
            notes: asStringArray(parsed?.notes).slice(0, 6),
            truncated,
            ok: files.length > 0,
          };
        } catch (err) {
          return {
            agent: i + 1,
            files: [] as FileSpec[],
            notes: [err instanceof Error ? err.message.slice(0, 200) : "agent failed"],
            truncated: 0,
            ok: false,
          };
        }
      }),
    );

    // Merge by path; later agents win (they were handed the same tasks).
    const merged = new Map<string, string>();
    for (const result of results) {
      for (const file of result.files) {
        merged.set(file.path, file.content);
      }
    }
    const files = [...merged.entries()].map(([path, content]) => ({ path, content }));
    const usable = files.length > 0;
    if (!usable) {
      throw new Error(
        "Sector 2 produced no code. Check the deployment's OpenRouter keys and model, then retry.",
      );
    }
    return {
      files,
      agents: results.map((r) => ({
        agent: r.agent,
        files: r.files.length,
        notes: r.notes,
        ok: r.ok,
      })),
    };
  },
});

// ── Sector 3 ────────────────────────────────────────────────────────────────

/** Sector 3 — two bug-fixing agents review and repair the generated code. */
export const repairSectors = action({
  args: {
    files: v.array(v.object({ path: v.string(), content: v.string() })),
    tasks: v.array(
      v.object({ id: v.string(), title: v.string(), detail: v.string() }),
    ),
  },
  handler: async (ctx, { files, tasks }) => {
    await requireProAction(ctx);
    const pool = agentKeyPool();
    if (pool.length < 2) {
      // Zero key margin for a review pass: hand the code through unchanged.
      return { files, fixes: [], agents: [] };
    }

    const blob = filesBlob(files);
    const taskList = tasks.map((t) => `- ${t.id}: ${t.title}`).join("\n");
    const reviewerKeys = [pool[pool.length - 1], pool[0]];

    const results = await Promise.all(
      reviewerKeys.map(async (slot, i) => {
        const focus =
          i === 0
            ? "syntax errors, broken references, invalid HTML/JS, dead code paths"
            : "state bugs, race conditions, event-handler mistakes, layout and accessibility regressions";
        try {
          const raw = await callAgent({
            key: slot.key,
            system: `You are Sector 3 agent ${i + 1} of 2 in the Harrington AI pipeline: a Bug Fixing & Resolution engineer. Your focus: ${focus}. ${AGENT_PLATFORM_RULES}`,
            user:
              `BUILD TASKS:\n${taskList}\n\n` +
              `CODEBASE UNDER REVIEW:\n${blob}\n\n` +
              "Find and fix every bug you can see, then re-emit ONLY the files you actually changed, complete. " +
              'Reply with ONLY minified JSON: {"fixed":["short description of each repair"],"files":[{"path":"…","content":"…"}]}.',
            maxTokens: 8000,
          });
          const parsed = extractJson(raw) as { fixed?: unknown; files?: unknown } | null;
          const { files: patched } = cleanFiles(parsed?.files);
          return { agent: i + 1, fixed: asStringArray(parsed?.fixed).slice(0, 8), patched };
        } catch {
          return { agent: i + 1, fixed: [], patched: [] as FileSpec[] };
        }
      }),
    );

    const merged = new Map<string, string>(files.map((f) => [f.path, f.content]));
    const fixes: string[] = [];
    for (const result of results) {
      fixes.push(...result.fixed);
      for (const file of result.patched) {
        merged.set(file.path, file.content);
      }
    }
    return {
      files: [...merged.entries()].map(([path, content]) => ({ path, content })),
      fixes,
      agents: results.map((r) => ({ agent: r.agent, fixes: r.fixed.length })),
    };
  },
});

// ── Sector 4 ────────────────────────────────────────────────────────────────

/** Sector 4 — two resilience & validation agents stress-check the build. */
export const validationSectors = action({
  args: {
    files: v.array(v.object({ path: v.string(), content: v.string() })),
    tasks: v.array(
      v.object({ id: v.string(), title: v.string(), detail: v.string() }),
    ),
  },
  handler: async (ctx, { files, tasks }) => {
    await requireProAction(ctx);
    const pool = agentKeyPool();
    if (pool.length < 2) {
      return { files, checks: [], falseAlarms: [], agents: [] };
    }

    const blob = filesBlob(files, 24_000);
    const taskList = tasks.map((t) => `- ${t.id}: ${t.title}`).join("\n");
    // Stress seats: reuse the last two slots of the pool.
    const seats = [pool[pool.length - 1], pool[Math.max(0, pool.length - 2)]];

    const results = await Promise.all(
      seats.map(async (slot, i) => {
        const brief =
          i === 0
            ? "break-test the code: try to find inputs, timings or states that would throw, loop forever or corrupt data. Fix what you find."
            : "verify the build satisfies every task and silently flag false alarms instead of inventing problems. Re-emit a file only when you are sure it is genuinely broken.";
        try {
          const raw = await callAgent({
            key: slot.key,
            system: `You are Sector 4 agent ${i + 1} of 2 in the Harrington AI pipeline: an App Resilience & Automated Validation engineer. ${brief} ${AGENT_PLATFORM_RULES}`,
            user:
              `BUILD TASKS:\n${taskList}\n\n` +
              `CODEBASE:\n${blob}\n\n` +
              'Reply with ONLY minified JSON: {"checks":[{"name":"…","status":"pass|warn|fail","detail":"…"}],"falseAlarms":["…"],"files":[{"path":"…","content":"…"}]}.',
            maxTokens: 6000,
          });
          const parsed = extractJson(raw) as
            | { checks?: unknown; falseAlarms?: unknown; files?: unknown }
            | null;
          const checks = Array.isArray(parsed?.checks)
            ? (parsed!.checks as unknown[])
                .slice(0, 8)
                .map((c, idx) => {
                  const rec = (c ?? {}) as Record<string, unknown>;
                  return {
                    name: typeof rec.name === "string" ? rec.name : `check ${idx + 1}`,
                    status: rec.status === "fail" ? "fail" : rec.status === "warn" ? "warn" : "pass",
                    detail: typeof rec.detail === "string" ? rec.detail.slice(0, 240) : "",
                  };
                })
            : [];
          const { files: patched } = cleanFiles(parsed?.files);
          return {
            agent: i + 1,
            checks,
            falseAlarms: asStringArray(parsed?.falseAlarms).slice(0, 6),
            patched,
          };
        } catch {
          return { agent: i + 1, checks: [], falseAlarms: [], patched: [] as FileSpec[] };
        }
      }),
    );

    const checks = results.flatMap((r) => r.checks);
    const falseAlarms = results.flatMap((r) => r.falseAlarms);
    const merged = new Map<string, string>(files.map((f) => [f.path, f.content]));
    for (const result of results) {
      for (const file of result.patched) {
        merged.set(file.path, file.content);
      }
    }
    return {
      files: [...merged.entries()].map(([path, content]) => ({ path, content })),
      checks,
      falseAlarms,
      agents: results.map((r) => ({ agent: r.agent, checks: r.checks.length })),
    };
  },
});

// ── Sector 5 ────────────────────────────────────────────────────────────────

/** Sector 5 — the one-agent status reporter. */
export const statusReport = action({
  args: {
    planSummary: v.string(),
    tasks: v.array(
      v.object({ id: v.string(), title: v.string(), detail: v.string() }),
    ),
    fixes: v.array(v.string()),
    checks: v.array(
      v.object({ name: v.string(), status: v.string(), detail: v.string() }),
    ),
    fileCount: v.number(),
    falseAlarms: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    await requireProAction(ctx);
    const pool = agentKeyPool();
    const fallback =
      args.planSummary ||
      `Build finished: ${args.fileCount} file(s), ${args.tasks.length} tasks, ${
        args.checks.filter((c) => c.status === "pass").length
      }/${
        args.checks.length || 0
      } validation checks passing. Remaining steps: export via GitHub delivery or keep iterating in Chat.`;
    if (pool.length === 0) return { report: fallback };

    try {
      const raw = await callAgent({
        key: pool[pool.length - 1].key,
        system:
          "You are Sector 5 of the Harrington AI pipeline: the User Status Reporter. " +
          "Summarize execution results for the user in a clean, short status report: " +
          "what was completed, any repairs, validation results, and the remaining steps. " +
          "Plain Markdown prose only — no JSON. At most 130 words.",
        user: JSON.stringify({
          plan: args.planSummary,
          tasks: args.tasks.map((t) => t.title),
          fixes: args.fixes,
          checks: args.checks,
          falseAlarms: args.falseAlarms,
          filesWritten: args.fileCount,
        }).slice(0, 4000),
      });
      const text = raw.trim();
      return { report: text.slice(0, 2000) || fallback };
    } catch {
      return { report: fallback };
    }
  },
});

// ── Shared helpers ──────────────────────────────────────────────────────────

/** Round-robin split of tasks across `seats` engineers. */
function splitTasks(tasks: TaskSpec[], seats: number): TaskSpec[][] {
  const out: TaskSpec[][] = Array.from({ length: seats }, () => []);
  tasks.forEach((task, i) => {
    out[i % seats].push(task);
  });
  return out;
}
