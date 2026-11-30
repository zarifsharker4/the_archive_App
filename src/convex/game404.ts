import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import { modelsForOption, openRouterKeysForOption } from "./aiHandlerConfig";
import type { ApiHandlerConfig } from "../lib/api-handler-meta";
import {
  buildGamePrompt,
  chooseHardMove,
  describeCell,
  isGameOver,
  parseModelMove,
  predictHumanMove,
  type Board,
  type Mark,
} from "../lib/tictactoe";
import { resolveEndpoint } from "./apiHandler";

/**
 * `POST /ai/game-404` — the 404 page's model-driven tic-tac-toe opponent.
 *
 * The browser never holds a key. It sends the board, and this endpoint:
 *
 *   1. validates the board and whose turn it is (a forged or stale board is
 *      rejected, never reasoned about);
 *   2. tries the 404 Game option's keys and models first, then System-Wide AI;
 *   3. validates the model's answer against the board and, if the model is
 *      slow, rate-limited, out of credit or simply wrong, answers with the
 *      local minimax tactician instead.
 *
 * So a provider outage can cost the player a little latency, never a move, and
 * Hard mode stays unbeatable.
 */

const OPENROUTER_URL = resolveEndpoint("openrouter");
/** Per-model timeout. The board shows a "thinking" state while this runs. */
const MODEL_TIMEOUT_MS = 4500;
/** Whole-request budget; after this the local tactician answers immediately. */
const TOTAL_BUDGET_MS = 8000;
/** Anonymous sessions can play, so the endpoint is throttled per client IP. */
const GAME_LIMIT = 120;
const GAME_WINDOW_MS = 60_000;

const SYSTEM_PROMPT =
  "You are the 404 Game AI for The Archive. You play perfect tic-tac-toe. " +
  "Track the human's moves, block their winning lines and their next move, " +
  "and build your own threats. Answer with a single JSON object and nothing else.";

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin ?? "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "origin",
  };
}

function json(
  payload: Record<string, unknown>,
  status: number,
  origin: string | null,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(origin) },
  });
}

export const gameMovePreflight = httpAction(async (_ctx, request) => {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(request.headers.get("Origin")),
  });
});

function parseBoard(value: unknown): Board | null {
  if (!Array.isArray(value) || value.length !== 9) return null;
  const board: Board = [];
  for (const cell of value) {
    if (cell === null) {
      board.push(null);
      continue;
    }
    if (cell !== "X" && cell !== "O") return null;
    board.push(cell);
  }
  return board;
}

function isMark(value: unknown): value is Mark {
  return value === "X" || value === "O";
}

interface AttemptKey {
  key: string;
  keyId?: string;
  option: "game404" | "system";
}

interface AttemptPlan {
  option: "game404" | "system";
  keys: AttemptKey[];
  models: string[];
  deadline: number;
}

/**
 * Resolve the ordered plans for one request: dedicated 404 Game credentials
 * first, System-Wide AI second. Keys from a handler carry an id so failures can
 * be recorded and the cursor rotated.
 *
 * Each plan carries **its own option's** models. When the request falls through
 * to System-Wide AI it runs on System-Wide AI's keys *and* System-Wide AI's
 * assigned models — never on the 404 Game model list, which may name slugs the
 * fallback key cannot serve (or that the owner deliberately kept apart).
 *
 * A plan is only created when its option actually has a usable key, so an
 * unkeyed option contributes no plan and fires no provider request.
 */
function buildPlans(config: ApiHandlerConfig): AttemptPlan[] {
  const plans: AttemptPlan[] = [];
  const ownKeys = openRouterKeysForOption("game404", config.game404);
  if (ownKeys.length > 0) {
    plans.push({
      option: "game404",
      keys: ownKeys.map((entry) => ({
        key: entry.key,
        ...(entry.keyId ? { keyId: entry.keyId } : {}),
        option: "game404" as const,
      })),
      models: modelsForOption("game404", config.game404),
      deadline: Date.now() + TOTAL_BUDGET_MS,
    });
  }

  const systemKeys = openRouterKeysForOption("system", config.system);
  if (systemKeys.length > 0) {
    plans.push({
      option: "system",
      keys: systemKeys.map((entry) => ({
        key: entry.key,
        ...(entry.keyId ? { keyId: entry.keyId } : {}),
        option: "system" as const,
      })),
      models: modelsForOption("system", config.system),
      deadline: Date.now() + TOTAL_BUDGET_MS,
    });
  }
  return plans;
}

interface ModelOutcome {
  move: number | null;
  model?: string;
  key: AttemptKey;
  status: number;
  error?: string;
}

/** One non-streaming chat-completions call with a hard timeout. */
async function askModel(
  plan: AttemptPlan,
  key: AttemptKey,
  model: string,
  prompt: string,
  board: Board,
): Promise<ModelOutcome> {
  const remaining = plan.deadline - Date.now();
  if (remaining <= 250) {
    return { move: null, key, status: 0, error: "Request budget exhausted." };
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.min(MODEL_TIMEOUT_MS, remaining),
  );

  try {
    const response = await fetch(OPENROUTER_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${key.key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://thearchive.app",
        "X-Title": "The Archive — 404 Game",
      },
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0.2,
        max_tokens: 80,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
      }),
    });

    if (!response.ok) {
      const detail = await response
        .text()
        .catch(() => "")
        .then((text) => text.slice(0, 300));
      return {
        move: null,
        key,
        model,
        status: response.status,
        error: detail || `HTTP ${response.status}`,
      };
    }

    const payload = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const text = payload.choices?.[0]?.message?.content ?? "";
    const move = parseModelMove(text);
    if (move === null || board[move] !== null) {
      return {
        move: null,
        key,
        model,
        status: 200,
        error: "The model returned no legal move.",
      };
    }
    return { move, key, model, status: 200 };
  } catch (error) {
    return {
      move: null,
      key,
      model,
      status: 0,
      error:
        error instanceof Error && error.name === "AbortError"
          ? "The model request timed out."
          : "The model request could not be completed.",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Record the outcome of one attempt. Best-effort: a failed bookkeeping write
 * must never turn a playable move into an error for the player.
 */
async function recordAttempt(
  ctx: ActionCtx,
  plan: AttemptPlan,
  key: AttemptKey,
  outcome: ModelOutcome,
): Promise<void> {
  if (!key.keyId) return;
  try {
    await ctx.runMutation(internal.aiApiHandler.markKeyResult, {
      option: plan.option,
      keyId: key.keyId,
      ok: outcome.move !== null,
      ...(outcome.status ? { status: outcome.status } : {}),
      ...(outcome.error ? { error: outcome.error } : {}),
    });
  } catch {
    /* bookkeeping only */
  }
}

export const gameMove = httpAction(async (ctx, request) => {
  const origin = request.headers.get("Origin");

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Malformed request body." }, 400, origin);
  }

  const board = parseBoard(body.board);
  const aiMark = isMark(body.aiMark) ? body.aiMark : null;
  const humanMark = isMark(body.humanMark) ? body.humanMark : null;
  if (!board || !aiMark || !humanMark || aiMark === humanMark) {
    return json({ error: "Invalid board or marks." }, 400, origin);
  }
  if (isGameOver(board)) {
    return json({ error: "The game is already over." }, 400, origin);
  }

  // Turn integrity: the AI may only move when it is actually its turn.
  const xCount = board.filter((cell) => cell === "X").length;
  const oCount = board.filter((cell) => cell === "O").length;
  const aiToMove =
    aiMark === "X" ? xCount === oCount : xCount === oCount + 1;
  if (!aiToMove) {
    return json({ error: "It is not the AI's turn." }, 400, origin);
  }

  const history = Array.isArray(body.history)
    ? body.history
        .filter(
          (move): move is number =>
            typeof move === "number" &&
            Number.isInteger(move) &&
            move >= 0 &&
            move <= 8,
        )
        .slice(-9)
    : [];

  // Throttle by client IP. Anonymous players are welcome, but the endpoint must
  // not become a free proxy for the owner's key.
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "anonymous";
  try {
    const limited = await ctx.runMutation(internal.rateLimit.consume, {
      key: `game-404:${ip}`,
      limit: GAME_LIMIT,
      windowMs: GAME_WINDOW_MS,
    });
    if (!limited.allowed) {
      return json(
        {
          error: "Too many moves at once.",
          move: chooseHardMove(board, aiMark),
          source: "fallback",
        },
        429,
        origin,
      );
    }
  } catch {
    /* fail open — the limiter must never break the game */
  }

  // Ensure the system-wide pool exists before reading a plan. The 404 Game is
  // public, so this is often the very first AI request on a new deployment.
  await ctx
    .runMutation(internal.aiPool.ensureSeeded, {})
    .catch(() => undefined);

  let config: ApiHandlerConfig;
  try {
    config = await ctx.runQuery(
      internal.aiApiHandler.readHandlerConfigInternal,
      {},
    );
  } catch {
    return json(
      { move: chooseHardMove(board, aiMark), source: "fallback" },
      200,
      origin,
    );
  }

  const plans = buildPlans(config);

  // Unkeyed bypass: with no usable key on the 404 Game option and none on
  // System-Wide AI there is nothing to authenticate a provider call with, so no
  // request is attempted and no key error is produced. The local tactician
  // answers at once. Keys added later in Master Controls → API Handler start
  // being used on the very next move, because the plans are rebuilt from the
  // stored configuration on every request.
  if (plans.length === 0) {
    return json(
      { move: chooseHardMove(board, aiMark), source: "fallback" },
      200,
      origin,
    );
  }

  const prediction = predictHumanMove(board, humanMark);
  const prompt = buildGamePrompt({ board, aiMark, humanMark, history, prediction });

  for (const plan of plans) {
    for (const key of plan.keys) {
      if (Date.now() >= plan.deadline) break;
      for (const model of plan.models) {
        if (Date.now() >= plan.deadline) break;
        const outcome = await askModel(plan, key, model, prompt, board);
        await recordAttempt(ctx, plan, key, outcome);
        if (outcome.move !== null) {
          return json(
            {
              move: outcome.move,
              source: "model",
              model: outcome.model,
              cell: describeCell(outcome.move),
            },
            200,
            origin,
          );
        }
        // A rejected credential would reject every model — advance to the next
        // key instead of burning the rest of the model list.
        if (outcome.status === 401 || outcome.status === 403) break;
        if (outcome.status === 402) break;
      }
    }
  }

  // Rescue path: no key configured, provider outage, rate limit, garbage reply.
  // The local tactician answers instantly and plays the optimal move.
  return json(
    { move: chooseHardMove(board, aiMark), source: "fallback" },
    200,
    origin,
  );
});
