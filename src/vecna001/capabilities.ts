/**
 * Vecna001 capability surface — the full OpenUltron tool set, permission-gated.
 *
 * The OpenUltron agent reached mail through `ultron.connectors.gmail`, kept
 * notes in its memory store, and exposed the tools listed in `./tools.ts`. All
 * of it is preserved here, but every capability is gated by an explicit
 * permission grant: nothing runs, and nothing touches the network or a device
 * API, until the host app (web, APK or desktop) records the grant.
 *
 * This module is ISOLATED. The Master Controls test bench is the only caller.
 */

import type { Vecna001Permissions, Vecna001Scope } from "./config";
import { VECNA001_PERMISSION_LABELS } from "./config";
import { findVecna001Tool, type Vecna001ToolSpec } from "./tools";

/** A mail message as the host mail connector returns it. */
export interface Vecna001MailMessage {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  receivedAt: number;
}

/** A note as the host notes connector returns it. */
export interface Vecna001Note {
  id: string;
  title: string;
  body: string;
  updatedAt: number;
}

/** Host-provided adapters. Leave a hook out to disable that capability. */
export interface Vecna001Host {
  mail?: {
    search(query: string, limit: number): Promise<Vecna001MailMessage[]>;
    archive?(messageId: string): Promise<boolean>;
    delete?(messageId: string): Promise<boolean>;
  };
  notes?: {
    list(limit: number): Promise<Vecna001Note[]>;
    write?(title: string, body: string): Promise<Vecna001Note>;
  };
}

export class Vecna001PermissionError extends Error {
  readonly scope: Vecna001Scope;

  constructor(scope: Vecna001Scope) {
    super(
      `Vecna needs your explicit permission to use ${VECNA001_PERMISSION_LABELS[scope]}. Nothing was read or changed.`,
    );
    this.name = "Vecna001PermissionError";
    this.scope = scope;
  }
}

export class Vecna001ParkedError extends Error {
  constructor() {
    super(
      "Vecna001 only runs from the Master Controls test bench. It is not mounted in any user flow.",
    );
    this.name = "Vecna001ParkedError";
  }
}

/**
 * The permission-gated capability surface used by a host app.
 *
 * `permissions` is the single source of truth: granting one scope never grants
 * another, and a revoked scope takes effect on the next call.
 */
export class Vecna001Capabilities {
  private permissions: Vecna001Permissions;
  private readonly host: Vecna001Host;

  constructor(host: Vecna001Host, permissions: Vecna001Permissions) {
    this.host = host;
    this.permissions = { ...permissions };
  }

  /** Current grants, safe to show in a settings screen. */
  grants(): Vecna001Permissions {
    return { ...this.permissions };
  }

  /** Grant one scope after the user agreed. */
  grant(scope: Vecna001Scope): void {
    this.permissions = { ...this.permissions, [scope]: true };
  }

  /** Remove one scope. The next call that needs it fails closed. */
  revoke(scope: Vecna001Scope): void {
    this.permissions = { ...this.permissions, [scope]: false };
  }

  /** True when a scope is granted and, for connector scopes, its adapter exists. */
  can(scope: Vecna001Scope): boolean {
    if (!this.permissions[scope]) return false;
    if (scope === "mail") return Boolean(this.host.mail);
    if (scope === "notes") return Boolean(this.host.notes);
    return true;
  }

  /** Search mail. Throws until the user grants `mail`. */
  async searchMail(
    query: string,
    limit = 10,
  ): Promise<Vecna001MailMessage[]> {
    if (!this.permissions.mail) throw new Vecna001PermissionError("mail");
    if (!this.host.mail) return [];
    return this.host.mail.search(query, Math.min(limit, 50));
  }

  /** Archive one message. Kept from OpenUltron's `email_archive` action. */
  async archiveMail(messageId: string): Promise<boolean> {
    if (!this.permissions.mail) throw new Vecna001PermissionError("mail");
    if (!this.host.mail?.archive) return false;
    return this.host.mail.archive(messageId);
  }

  /** List notes. Throws until the user grants `notes`. */
  async listNotes(limit = 20): Promise<Vecna001Note[]> {
    if (!this.permissions.notes) throw new Vecna001PermissionError("notes");
    if (!this.host.notes) return [];
    return this.host.notes.list(Math.min(limit, 100));
  }

  /** Write a note. Kept from OpenUltron's notes capability. */
  async writeNote(
    title: string,
    body: string,
  ): Promise<Vecna001Note | null> {
    if (!this.permissions.notes) throw new Vecna001PermissionError("notes");
    if (!this.host.notes?.write) return null;
    return this.host.notes.write(title, body);
  }
}

/** Outcome the test bench shows for one capability. */
export interface Vecna001TestResult {
  tool: string;
  label: string;
  scope: Vecna001Scope;
  status: "ok" | "blocked" | "error";
  mode: "simulated" | "live";
  startedAt: number;
  durationMs: number;
  /** Human line for the result panel. */
  message: string;
  /** Structured payload, printed as-is in the test bench. */
  output: Record<string, unknown>;
  /** Which pooled key answered, when the tool made a live call. */
  keyLabel?: string;
  /** Failed attempts before the answering key, when the tool made a live call. */
  attempts?: { keyLabel: string; ok: boolean; detail: string }[];
}

/**
 * Evaluate a plain arithmetic expression without `eval`.
 *
 * Only digits, `+ - * /` and parentheses reach this function (the caller
 * filters the input first), so a shunting-yard pass is enough. Returns `null`
 * for anything it cannot parse.
 */
function evaluateArithmetic(expression: string): number | null {
  const text = expression.replace(/\s+/g, "");
  if (!text) return null;
  let index = 0;
  const peek = () => text[index];

  const parseNumber = (): number | null => {
    const start = index;
    while (index < text.length && /[0-9.]/.test(text[index])) index += 1;
    if (start === index) return null;
    const value = Number(text.slice(start, index));
    return Number.isFinite(value) ? value : null;
  };

  const parseFactor = (): number | null => {
    if (peek() === "+" || peek() === "-") {
      const sign = peek() === "-" ? -1 : 1;
      index += 1;
      const value = parseFactor();
      return value === null ? null : sign * value;
    }
    if (peek() === "(") {
      index += 1;
      const value = parseExpression();
      if (peek() === ")") index += 1;
      return value;
    }
    return parseNumber();
  };

  const parseTerm = (): number | null => {
    let value = parseFactor();
    if (value === null) return null;
    while (peek() === "*" || peek() === "/") {
      const operator = peek();
      index += 1;
      const right = parseFactor();
      if (right === null) return null;
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  };

  const parseExpression = (): number | null => {
    let value = parseTerm();
    if (value === null) return null;
    while (peek() === "+" || peek() === "-") {
      const operator = peek();
      index += 1;
      const right = parseTerm();
      if (right === null) return null;
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };

  const result = parseExpression();
  if (index !== text.length || result === null || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

/**
 * Deterministic, side-effect-free output for one tool.
 *
 * The test bench runs inside a browser (or an APK WebView) and must never
 * touch a real shell, file system, inbox or channel just to prove a capability
 * exists. This function therefore returns a shape that matches what the real
 * tool returns, marked `simulated: true`, so the owner can see the contract and
 * the permission gate. `llm` is the one exception and is handled live by the
 * server action.
 */
export function simulateVecna001Tool(
  tool: Vecna001ToolSpec,
  rawInput: string,
): Record<string, unknown> {
  const input = rawInput.trim();
  const base = {
    tool: tool.id,
    simulated: true,
    source: tool.source,
    input: input || "(none)",
  };

  switch (tool.id) {
    case "calculator": {
      const expression = input.replace(/[^0-9+\-*/(). %]/g, "");
      return {
        ...base,
        expression: expression || "0",
        result: evaluateArithmetic(expression),
      };
    }
    case "check_permission":
      return {
        ...base,
        scope: input || "files",
        granted: false,
        note: "The test bench prints the real grant for the selected scope.",
      };
    case "mail_search":
      return {
        ...base,
        query: input,
        messages: [
          {
            id: "msg_1042",
            from: "billing@example.com",
            subject: "Your invoice is ready",
            snippet: "Invoice 2026-12 is attached.",
            receivedAt: 1765500000000,
          },
        ],
        count: 1,
      };
    case "mail_archive":
      return { ...base, messageId: input || "msg_1042", archived: true };
    case "notes_list":
      return {
        ...base,
        notes: [
          {
            id: "note_1",
            title: "Hawkins grid check",
            body: "Node 3 is stable.",
            updatedAt: 1765500000000,
          },
        ],
        count: 1,
      };
    case "notes_write": {
      const [title, ...rest] = input.split("\n");
      return {
        ...base,
        note: {
          id: "note_new",
          title: (title ?? "").replace(/^Title:\s*/i, "") || "Untitled",
          body: rest.join("\n").replace(/^Body:\s*/i, "") || "",
          updatedAt: Date.now(),
        },
      };
    }
    case "file_read":
      return {
        ...base,
        path: input,
        bytes: 148,
        text: "Node 3 is stable.\nGate is closed.\n",
      };
    case "file_write":
      return { ...base, path: input.split("\n")[0], bytes: 12, written: true };
    case "apply_patch":
      return { ...base, filesChanged: 1, hunks: 2, applied: true };
    case "pdf_extract":
      return { ...base, pages: 5, characters: 8210, text: "…" };
    case "scan_chunks":
      return { ...base, chunks: 11, size: 800 };
    case "browser_navigate":
      return { ...base, url: input, status: 200, title: "The Archive" };
    case "browser_click":
      return { ...base, selector: input, clicked: true };
    case "browser_type":
      return { ...base, typed: input.split("::").slice(1).join("::").trim() || input };
    case "browser_extract":
      return { ...base, selector: input || "body", characters: 1240, text: "…" };
    case "browser_screenshot":
      return { ...base, width: 1280, height: 800, format: "png", bytes: 84211 };
    case "browser_axtree":
      return { ...base, nodes: 42, depth: 3 };
    case "http_request": {
      const [method, ...url] = input.split(/\s+/);
      return {
        ...base,
        method: (method || "GET").toUpperCase(),
        url: url.join(" ") || input,
        status: 200,
        contentType: "text/html",
      };
    }
    case "shell_exec":
      return {
        ...base,
        exitCode: 0,
        stdout: "Linux archive 6.8.0-android #1 SMP aarch64 GNU/Linux\n",
        stderr: "",
      };
    case "docker_shell_exec":
      return { ...base, exitCode: 0, stdout: "Python 3.12.6\n" };
    case "db_query":
      return { ...base, rows: [{ count: 12 }], rowCount: 1 };
    case "repl":
      return { ...base, expression: input || "2 + 2", result: 4 };
    case "code_interpreter":
      return { ...base, exitCode: 0, stdout: "10\n" };
    case "code_interpreter_docker":
      return { ...base, exitCode: 0, stdout: "isolated\n" };
    case "get_pending_actions":
      return {
        ...base,
        actions: [{ id: "act_1", label: "restart relay", state: "pending" }],
        count: 1,
      };
    case "execute_pending_actions":
      return { ...base, executed: 1, failed: 0 };
    case "queue_action":
      return { ...base, actionId: "act_2", label: input, state: "pending" };
    case "web_search":
      return {
        ...base,
        query: input,
        results: [
          {
            title: "Hawkins National Laboratory",
            url: "https://example.com/hawkins",
            snippet: "A sealed research facility.",
          },
        ],
        count: 1,
      };
    case "get_weather":
      return { ...base, place: input, condition: "Overcast", temperatureC: 11 };
    case "knowledge_search":
      return { ...base, hits: [{ id: "doc_2", score: 0.83, title: "Gate protocol" }], count: 1 };
    case "knowledge_sql":
      return { ...base, rows: [{ id: "ent_1", name: "Eleven" }], rowCount: 1 };
    case "memory_store":
      return { ...base, memoryId: "mem_8", stored: true };
    case "memory_search":
      return { ...base, hits: [{ id: "mem_7", text: "The owner prefers short answers." }], count: 1 };
    case "memory_retrieve":
      return { ...base, memory: { id: input || "mem_7", text: "The owner prefers short answers." } };
    case "memory_index":
      return { ...base, indexed: 7 };
    case "memory_manage":
      return { ...base, pruned: 2 };
    case "kg_add_entity":
      return { ...base, entityId: "kg_11", name: input.split("·")[0].trim() };
    case "kg_add_relation":
      return { ...base, relationId: "rel_4", subject: "Eleven", predicate: "knows", object: "Mike" };
    case "kg_query":
      return { ...base, matches: [{ subject: "Eleven", predicate: "knows", object: "Mike" }] };
    case "kg_neighbors":
      return { ...base, node: input.split(/\s+/)[0], neighbors: ["Mike", "Hopper", "Joyce"] };
    case "retrieval":
      return { ...base, documents: 3, chunks: 9, topScore: 0.79 };
    case "think":
      return {
        ...base,
        steps: ["Read the request.", "Check the data sources.", "Draft a short answer."],
        conclusion: "A briefing can be produced from the connected sources.",
      };
    case "image_generate":
      return { ...base, prompt: input, width: 1024, height: 1024, format: "png" };
    case "audio_transcribe":
      return { ...base, file: input, seconds: 12.4, text: "Reminder: check the relay." };
    case "text_to_speech":
      return { ...base, characters: input.length, seconds: 3.1, format: "wav" };
    case "agent_spawn":
      return { ...base, agentId: "agent_1", task: input, state: "running" };
    case "agent_send":
      return { ...base, agentId: input.split("::")[0].trim(), delivered: true };
    case "agent_list":
      return { ...base, agents: [{ id: "agent_1", state: "running", task: "Summarise the inbox" }] };
    case "agent_kill":
      return { ...base, agentId: input || "agent_1", state: "stopped" };
    case "channel_list":
      return { ...base, channels: [{ id: "discord", state: "connected" }] };
    case "channel_send":
      return { ...base, channel: input.split("::")[0].trim(), sent: true };
    case "channel_status":
      return { ...base, channel: input || "discord", state: "connected", latencyMs: 42 };
    case "schedule_task":
      return { ...base, taskId: "task_3", cron: input.split("::")[0].trim(), state: "scheduled" };
    case "list_scheduled_tasks":
      return { ...base, tasks: [{ id: "task_3", cron: "0 8 * * *", state: "scheduled" }] };
    case "pause_scheduled_task":
      return { ...base, taskId: input || "task_3", state: "paused" };
    case "resume_scheduled_task":
      return { ...base, taskId: input || "task_3", state: "scheduled" };
    case "cancel_scheduled_task":
      return { ...base, taskId: input || "task_3", state: "cancelled" };
    case "digest_collect":
      return { ...base, window: input || "today", items: 6 };
    case "record_decision":
      return { ...base, decisionId: "dec_1", text: input };
    case "skill_manage":
      return { ...base, action: input || "list", skills: ["briefing", "inbox-triage"] };
    case "user_profile_manage":
      return { ...base, updated: true, field: input || "honorific=Sir" };
    case "fx_macro_data":
      return { ...base, series: input || "DGS10", points: [{ date: "2026-12-11", value: 4.12 }] };
    case "calendar_search":
      return { ...base, range: input, events: [{ title: "Standup", start: "2026-12-14T09:00:00Z" }] };
    case "calendar_upcoming":
      return { ...base, events: [{ title: "Standup", start: "2026-12-14T09:00:00Z" }] };
    case "git_status":
      return { ...base, branch: "main", clean: true, changed: 0 };
    case "git_diff":
      return { ...base, files: 0, insertions: 0, deletions: 0 };
    case "git_log":
      return { ...base, commits: [{ sha: "89fd641", subject: "Merge remote main" }] };
    case "git_commit":
      return { ...base, sha: "a1b2c3d", message: input || "Update" };
    default:
      return { ...base, note: "This tool has no custom sample output." };
  }
}

/**
 * Run one capability under the current grants.
 *
 * A missing grant returns a `blocked` result instead of throwing, so the test
 * bench can show a calm permission-required state. Nothing is executed when the
 * scope is off.
 */
export function runSimulatedToolTest(
  toolId: string,
  input: string,
  permissions: Vecna001Permissions,
): Vecna001TestResult {
  const startedAt = Date.now();
  const tool = findVecna001Tool(toolId);
  if (!tool) {
    return {
      tool: toolId,
      label: toolId,
      scope: "knowledge",
      status: "error",
      mode: "simulated",
      startedAt,
      durationMs: 0,
      message: "Unknown capability. Nothing ran.",
      output: { error: "unknown-tool" },
    };
  }

  if (permissions[tool.scope] !== true) {
    return {
      tool: tool.id,
      label: tool.label,
      scope: tool.scope,
      status: "blocked",
      mode: "simulated",
      startedAt,
      durationMs: 0,
      message: `Permission required: grant ${VECNA001_PERMISSION_LABELS[tool.scope]} to test this capability. Nothing ran.`,
      output: {
        blocked: true,
        reason: "permission-required",
        scope: tool.scope,
        tool: tool.id,
      },
    };
  }

  return {
    tool: tool.id,
    label: tool.label,
    scope: tool.scope,
    status: "ok",
    mode: "simulated",
    startedAt,
    durationMs: Date.now() - startedAt,
    message: `${tool.label} ran in simulated mode.`,
    output: simulateVecna001Tool(tool, input),
  };
}
