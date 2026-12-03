import { CONVEX_HTTP_URL } from "./convex-url";
import { parseModelMove, type Board, type Mark } from "./tictactoe";

/**
 * Client half of the 404 Game's model opponent.
 *
 * The key lives on the Convex deployment, so the browser never holds it. This
 * module only asks the deployment for a move and gives up quickly: the game has
 * a perfect local tactician, so a slow or failing provider must never stall a
 * match. Every failure resolves to `null` — never an exception.
 */

const GAME_ENDPOINT = `${CONVEX_HTTP_URL}/ai/game-404`;

export interface GameMoveRequest {
  board: Board;
  aiMark: Mark;
  humanMark: Mark;
  /** Every move played so far, in order (the AI's read of the human). */
  history: number[];
}

export interface GameMoveResponse {
  move: number | null;
  source: "model" | "fallback" | "none";
  model?: string;
  reason?: string;
}

/**
 * Ask the deployment for the Hard opponent's move.
 *
 * `timeoutMs` keeps a dead provider from freezing the board; on timeout the
 * controller aborts the request and the caller plays the local minimax move.
 */
export async function requestGameMove(
  request: GameMoveRequest,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<GameMoveResponse | null> {
  const { timeoutMs = 6000, signal } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener("abort", forwardAbort);

  try {
    const response = await fetch(GAME_ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        board: request.board,
        aiMark: request.aiMark,
        humanMark: request.humanMark,
        history: request.history.slice(-9),
      }),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      move?: unknown;
      source?: unknown;
      model?: unknown;
      reason?: unknown;
      reply?: unknown;
    };
    const rawMove =
      typeof payload.move === "number"
        ? payload.move
        : typeof payload.reply === "string"
          ? parseModelMove(payload.reply)
          : null;
    const move =
      typeof rawMove === "number" && Number.isInteger(rawMove) && rawMove >= 0 && rawMove <= 8
        ? rawMove
        : null;
    return {
      move,
      source:
        payload.source === "model" || payload.source === "fallback"
          ? payload.source
          : move === null
            ? "none"
            : "model",
      model: typeof payload.model === "string" ? payload.model : undefined,
      reason: typeof payload.reason === "string" ? payload.reason : undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
  }
}
