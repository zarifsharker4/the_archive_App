/**
 * Tic-Tac-Toe engine for the 404 page's AI opponent.
 *
 * Pure, dependency-free and deterministic (except where a random source is
 * injected), so the same code runs in the browser, in the Convex backend that
 * services the Hard opponent's model request, and in a plain verification
 * script.
 *
 * Three behaviours back the three difficulty settings:
 *
 *   easy   — deliberately weak: it never takes an immediate win and never
 *            blocks the human's immediate win, so a human who builds a line
 *            wins. When literally every move would block or win, it picks a
 *            random legal cell rather than freezing.
 *   hard   — full minimax. It reads the human's whole move history, scores every
 *            legal reply, and prefers the optimal set (win > block > fork >
 *            centre > corner > edge). On an empty board as the second player it
 *            cannot be beaten: the worst it can do is draw.
 *   random — the match rolls easy or hard once at the start and keeps it.
 *
 * The model-driven path is layered on top: `isOptimalMove` decides whether the
 * AI's suggested cell is tactically sound. A suggestion is only played when it
 * belongs to the optimal set, so a slow, rate-limited or hallucinating model can
 * never weaken Hard mode — the local tactician answers instead.
 */

export type Mark = "X" | "O";
export type Cell = Mark | null;
/** Nine cells, row-major: 0 1 2 / 3 4 5 / 6 7 8. */
export type Board = Cell[];
export type Difficulty = "random" | "easy" | "hard";
/** The concrete behaviour a match runs with (Random resolves to one of these). */
export type MatchBehavior = "easy" | "hard";

export const HUMAN_MARK: Mark = "X";
export const AI_MARK: Mark = "O";

export const WIN_LINES: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

const PREFERRED_ORDER = [4, 0, 2, 6, 8, 1, 3, 5, 7];

export function emptyBoard(): Board {
  return Array.from({ length: 9 }, () => null);
}

export function otherMark(mark: Mark): Mark {
  return mark === "X" ? "O" : "X";
}

export function isBoardFull(board: Board): boolean {
  return board.every((cell) => cell !== null);
}

export function legalMoves(board: Board): number[] {
  const moves: number[] = [];
  for (let index = 0; index < board.length; index += 1) {
    if (board[index] === null) moves.push(index);
  }
  return moves;
}

export function applyMove(board: Board, index: number, mark: Mark): Board {
  const next = [...board];
  next[index] = mark;
  return next;
}

export interface WinResult {
  winner: Mark;
  line: readonly [number, number, number];
}

/** The winning mark and its line, or null while the game is undecided. */
export function winnerOf(board: Board): WinResult | null {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    const mark = board[a];
    if (mark && board[b] === mark && board[c] === mark) {
      return { winner: mark, line };
    }
  }
  return null;
}

/** True once the board is decided (a win or a full draw). */
export function isGameOver(board: Board): boolean {
  return winnerOf(board) !== null || isBoardFull(board);
}

/** The cell that completes a line for `mark` right now, if one exists. */
export function findWinningMove(board: Board, mark: Mark): number | null {
  for (const line of WIN_LINES) {
    const cells = line.map((index) => board[index]);
    const mine = cells.filter((cell) => cell === mark).length;
    const empty = cells.filter((cell) => cell === null).length;
    if (mine === 2 && empty === 1) {
      const emptyIndex = line[cells.findIndex((cell) => cell === null)];
      return emptyIndex;
    }
  }
  return null;
}

/** Every cell where `mark` would win immediately. */
export function winningMoves(board: Board, mark: Mark): number[] {
  return legalMoves(board).filter((index) => {
    const next = applyMove(board, index, mark);
    return winnerOf(next)?.winner === mark;
  });
}

/**
 * Minimax score from the AI's point of view.
 *
 * Faster wins and slower losses are preferred through the depth term, which is
 * what makes the opponent take a win in 1 instead of a win in 3 and prolong a
 * lost game as far as possible.
 */
function minimax(
  board: Board,
  aiMark: Mark,
  humanMark: Mark,
  turn: Mark,
  depth: number,
): number {
  const result = winnerOf(board);
  if (result) return result.winner === aiMark ? 10 - depth : depth - 10;
  if (isBoardFull(board)) return 0;

  const moves = legalMoves(board);
  if (turn === aiMark) {
    let best = -Infinity;
    for (const move of moves) {
      best = Math.max(
        best,
        minimax(applyMove(board, move, aiMark), aiMark, humanMark, humanMark, depth + 1),
      );
    }
    return best;
  }
  let best = Infinity;
  for (const move of moves) {
    best = Math.min(
      best,
      minimax(applyMove(board, move, humanMark), aiMark, humanMark, aiMark, depth + 1),
    );
  }
  return best;
}

/**
 * Every optimal cell for `mark`, best first.
 *
 * On an empty board this returns all nine cells (they all draw), which is why
 * the ordering below matters: the caller picks the first entry and therefore
 * opens in the centre, then a corner, then an edge.
 */
export function rankedMoves(board: Board, mark: Mark): number[] {
  const opponent = otherMark(mark);
  const moves = legalMoves(board);
  if (moves.length === 0) return [];

  const scored = moves.map((move) => ({
    move,
    score: minimax(
      applyMove(board, move, mark),
      mark,
      opponent,
      opponent,
      0,
    ),
  }));
  const best = Math.max(...scored.map((entry) => entry.score));
  const optimal = scored
    .filter((entry) => entry.score === best)
    .map((entry) => entry.move);
  const preferred = PREFERRED_ORDER.filter((index) => optimal.includes(index));
  return [...preferred, ...optimal.filter((index) => !preferred.includes(index))];
}

/** The single strongest reply for `mark`. */
export function bestMoveFor(board: Board, mark: Mark): number {
  return rankedMoves(board, mark)[0] ?? -1;
}

/** Is `move` one of the optimal replies for `mark` on this board? */
export function isOptimalMove(board: Board, move: number, mark: Mark): boolean {
  if (!Number.isInteger(move) || move < 0 || move > 8) return false;
  if (board[move] !== null) return false;
  return rankedMoves(board, mark).includes(move);
}

/**
 * The Hard opponent's reply.
 *
 * A model suggestion is accepted only when it is optimal. Otherwise the local
 * minimax answer is used, which is what keeps the opponent unbeatable through
 * provider outages, rate limits and latency.
 */
export function chooseHardMove(
  board: Board,
  aiMark: Mark,
  suggestion?: number | null,
): number {
  const ranked = rankedMoves(board, aiMark);
  if (ranked.length === 0) return -1;
  if (
    typeof suggestion === "number" &&
    ranked.includes(suggestion) &&
    board[suggestion] === null
  ) {
    return suggestion;
  }
  return ranked[0];
}

/**
 * The Easy opponent's reply — deliberately poor.
 *
 * It avoids (a) winning immediately and (b) blocking the human's immediate win,
 * exactly the two things a competent player would do. That keeps a human line
 * alive so the user can actually win. If every legal cell would commit one of
 * those two "mistakes" (endgame positions), it settles for a random legal cell;
 * it never throws or stalls.
 */
export function chooseEasyMove(
  board: Board,
  aiMark: Mark,
  random: () => number = Math.random,
): number {
  const moves = legalMoves(board);
  if (moves.length === 0) return -1;

  const humanMark = otherMark(aiMark);
  const aiWins = new Set(winningMoves(board, aiMark));
  const humanWins = new Set(winningMoves(board, humanMark));
  const harmless = moves.filter(
    (move) => !aiWins.has(move) && !humanWins.has(move),
  );
  const pool = harmless.length > 0 ? harmless : moves;
  const pick = Math.min(pool.length - 1, Math.floor(random() * pool.length));
  return pool[Math.max(0, pick)];
}

/** Resolve the Random setting once per match. */
export function rollBehavior(random: () => number = Math.random): MatchBehavior {
  return random() < 0.5 ? "easy" : "hard";
}

/**
 * Where the human is most likely to play next.
 *
 * Used for the "AI reads your next move" line on the 404 page and included in
 * the model prompt, so the Hard opponent is explicitly reasoning about the
 * human's plan rather than only the current board.
 */
export function predictHumanMove(board: Board, humanMark: Mark): number | null {
  if (isGameOver(board)) return null;
  const ranked = rankedMoves(board, humanMark);
  return ranked[0] ?? null;
}

/** Human-readable cell name: `r2c3`, for the move log and the prompt. */
export function describeCell(index: number): string {
  if (index < 0 || index > 8) return "—";
  return `r${Math.floor(index / 3) + 1}c${(index % 3) + 1}`;
}

/** Render the board as a compact grid, for prompts and logs. */
export function renderBoard(board: Board): string {
  const rows: string[] = [];
  for (let row = 0; row < 3; row += 1) {
    rows.push(
      board
        .slice(row * 3, row * 3 + 3)
        .map((cell, column) => cell ?? `.${row * 3 + column + 1}`)
        .join(" | "),
    );
  }
  return rows.join("\n");
}

/**
 * The prompt sent to the 404 Game model.
 *
 * It restates the rules, the board with numbered empty cells, every human move
 * in order and the predicted next human move, then demands a JSON-only answer so
 * the reply is machine-checkable. The server validates the reply against the
 * same engine regardless of what the model says.
 */
export function buildGamePrompt(args: {
  board: Board;
  aiMark: Mark;
  humanMark: Mark;
  history: number[];
  prediction: number | null;
}): string {
  const { board, aiMark, humanMark, history, prediction } = args;
  const humanMoves = history
    .filter((_, index) => index % 2 === 0)
    .map((move) => describeCell(move))
    .join(", ");

  return [
    "You are the 404 Game AI — a perfect tic-tac-toe tactician playing as " +
      `${aiMark} against a human playing ${humanMark}.`,
    "Rules: 3x3 grid, row-major indices 0-8. Complete a row, column or diagonal to win. Never play an occupied cell.",
    "",
    "Board (a dot marks an empty cell with its index):",
    renderBoard(board),
    "",
    `Human move history: ${humanMoves || "none yet"}.`,
    `Predicted human next move: ${prediction === null ? "unknown" : `${prediction} (${describeCell(prediction)})`}.`,
    "",
    "Task: choose the single best move for you.",
    "Priorities, in order: (1) play an immediate winning move, (2) block the human's immediate winning move, (3) create a double threat (fork), (4) take the centre, then a corner, then an edge.",
    "Reply with JSON only — no prose, no markdown — exactly:",
    '{"move": <index 0-8>, "reason": "<max 12 words>"}',
  ].join("\n");
}

/**
 * Parse a model reply into a cell index.
 *
 * Accepts `{"move": 4}`, `{ "move": "4" }`, a bare digit, or JSON wrapped in a
 * markdown fence, because providers routinely decorate structured output. The
 * caller must still validate legality and optimality.
 */
export function parseModelMove(text: string): number | null {
  const cleaned = (text ?? "").replace(/```[a-zA-Z]*\n?/g, "").trim();
  if (!cleaned) return null;

  const candidate = cleaned.match(/\{[\s\S]*?\}/)?.[0];
  if (candidate) {
    try {
      const parsed = JSON.parse(candidate) as { move?: unknown };
      const asNumber =
        typeof parsed.move === "number"
          ? parsed.move
          : typeof parsed.move === "string"
            ? Number.parseInt(parsed.move, 10)
            : Number.NaN;
      if (Number.isInteger(asNumber) && asNumber >= 0 && asNumber <= 8) {
        return asNumber;
      }
    } catch {
      // Fall through to the bare-number scan below.
    }
  }

  const digit = cleaned.match(/\b([0-8])\b/);
  if (digit) return Number.parseInt(digit[1], 10);
  return null;
}
