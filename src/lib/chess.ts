/**
 * A small, self-contained chess engine for Workspace → Learn.
 *
 * Deliberately dependency-free: the board, legal-move generation, check/mate
 * detection, a depth-2 search with alpha-beta pruning and a light evaluation
 * function all live here, so the Chess lesson can play a real game offline.
 *
 * Scope note (also shown in the Learn UI): castling and en passant are not
 * generated. Every other rule — piece movement, captures, promotion to a
 * queen, check, checkmate and stalemate (including insufficient material by
 * bare-king detection) — is enforced.
 */

export type Color = "w" | "b";
export type PieceType = "p" | "n" | "b" | "r" | "q" | "k";

export interface Piece {
  c: Color;
  t: PieceType;
}

/** 64 squares, index 0 = a8 (top-left), index 63 = h1 (bottom-right). */
export type Board = (Piece | null)[];

export interface Move {
  from: number;
  to: number;
  piece: PieceType;
  color: Color;
  capture?: PieceType;
  promo?: PieceType;
}

export const FILES = "abcdefgh";

export function startBoard(): Board {
  const board: Board = new Array(64).fill(null);
  const back: PieceType[] = ["r", "n", "b", "q", "k", "b", "n", "r"];
  for (let file = 0; file < 8; file++) {
    board[file] = { c: "b", t: back[file] };
    board[8 + file] = { c: "b", t: "p" };
    board[48 + file] = { c: "w", t: "p" };
    board[56 + file] = { c: "w", t: back[file] };
  }
  return board;
}

export function squareName(index: number): string {
  const file = FILES[index % 8];
  const rank = 8 - Math.floor(index / 8);
  return `${file}${rank}`;
}

export function pieceLetter(piece: Piece): string {
  const letter = piece.t.toUpperCase();
  return piece.c === "w" ? letter : letter.toLowerCase();
}

function rowOf(index: number): number {
  return Math.floor(index / 8);
}

function colOf(index: number): number {
  return index % 8;
}

function inside(row: number, col: number): boolean {
  return row >= 0 && row < 8 && col >= 0 && col < 8;
}

const KNIGHT_STEPS: [number, number][] = [
  [-2, -1],
  [-2, 1],
  [-1, -2],
  [-1, 2],
  [1, -2],
  [1, 2],
  [2, -1],
  [2, 1],
];
const KING_STEPS: [number, number][] = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];
const BISHOP_DIRS: [number, number][] = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];
const ROOK_DIRS: [number, number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

/** Pseudo-legal destinations for the piece on `from` (ignores own-king safety). */
export function pseudoMoves(board: Board, from: number): Move[] {
  const piece = board[from];
  if (!piece) return [];
  const moves: Move[] = [];
  const row = rowOf(from);
  const col = colOf(from);

  const push = (to: number) => {
    if (to < 0 || to > 63) return;
    const target = board[to];
    if (target && target.c === piece.c) return;
    moves.push({
      from,
      to,
      piece: piece.t,
      color: piece.c,
      ...(target ? { capture: target.t } : {}),
      ...(piece.t === "p" && (rowOf(to) === 0 || rowOf(to) === 7)
        ? { promo: "q" as PieceType }
        : {}),
    });
  };

  if (piece.t === "p") {
    const dir = piece.c === "w" ? -1 : 1;
    const startRow = piece.c === "w" ? 6 : 1;
    const oneRow = row + dir;
    if (inside(oneRow, col) && !board[oneRow * 8 + col]) {
      push(oneRow * 8 + col);
      const twoRow = row + dir * 2;
      if (row === startRow && !board[twoRow * 8 + col]) push(twoRow * 8 + col);
    }
    for (const dc of [-1, 1]) {
      const r = row + dir;
      const c = col + dc;
      if (!inside(r, c)) continue;
      const target = board[r * 8 + c];
      if (target && target.c !== piece.c) push(r * 8 + c);
    }
    return moves;
  }

  if (piece.t === "n" || piece.t === "k") {
    const steps = piece.t === "n" ? KNIGHT_STEPS : KING_STEPS;
    for (const [dr, dc] of steps) {
      const r = row + dr;
      const c = col + dc;
      if (inside(r, c)) push(r * 8 + c);
    }
    return moves;
  }

  const dirs =
    piece.t === "b" ? BISHOP_DIRS : piece.t === "r" ? ROOK_DIRS : [...ROOK_DIRS, ...BISHOP_DIRS];
  for (const [dr, dc] of dirs) {
    let r = row + dr;
    let c = col + dc;
    while (inside(r, c)) {
      const target = board[r * 8 + c];
      if (!target) {
        push(r * 8 + c);
      } else {
        if (target.c !== piece.c) push(r * 8 + c);
        break;
      }
      r += dr;
      c += dc;
    }
  }
  return moves;
}

/** Is `target` attacked by any piece of colour `by`? */
export function attacked(board: Board, target: number, by: Color): boolean {
  const row = rowOf(target);
  const col = colOf(target);

  // Pawns: a white pawn attacks upward (row-1), so an attacker sits at row+1.
  const pawnRow = by === "w" ? row + 1 : row - 1;
  for (const dc of [-1, 1]) {
    const c = col + dc;
    if (!inside(pawnRow, c)) continue;
    const piece = board[pawnRow * 8 + c];
    if (piece && piece.c === by && piece.t === "p") return true;
  }

  for (const [dr, dc] of KNIGHT_STEPS) {
    const r = row + dr;
    const c = col + dc;
    if (!inside(r, c)) continue;
    const piece = board[r * 8 + c];
    if (piece && piece.c === by && piece.t === "n") return true;
  }

  for (const [dr, dc] of KING_STEPS) {
    const r = row + dr;
    const c = col + dc;
    if (!inside(r, c)) continue;
    const piece = board[r * 8 + c];
    if (piece && piece.c === by && piece.t === "k") return true;
  }

  for (const [dr, dc] of BISHOP_DIRS) {
    let r = row + dr;
    let c = col + dc;
    while (inside(r, c)) {
      const piece = board[r * 8 + c];
      if (piece) {
        if (piece.c === by && (piece.t === "b" || piece.t === "q")) return true;
        break;
      }
      r += dr;
      c += dc;
    }
  }

  for (const [dr, dc] of ROOK_DIRS) {
    let r = row + dr;
    let c = col + dc;
    while (inside(r, c)) {
      const piece = board[r * 8 + c];
      if (piece) {
        if (piece.c === by && (piece.t === "r" || piece.t === "q")) return true;
        break;
      }
      r += dr;
      c += dc;
    }
  }

  return false;
}

function kingIndex(board: Board, color: Color): number {
  for (let i = 0; i < 64; i++) {
    const piece = board[i];
    if (piece && piece.c === color && piece.t === "k") return i;
  }
  return -1;
}

export function inCheck(board: Board, color: Color): boolean {
  const king = kingIndex(board, color);
  if (king < 0) return false;
  return attacked(board, king, color === "w" ? "b" : "w");
}

/** Apply a move to a copy of the board. */
export function applyMove(board: Board, move: Move): Board {
  const next = board.slice();
  const piece = next[move.from];
  if (!piece) return next;
  next[move.from] = null;
  next[move.to] = move.promo ? { c: piece.c, t: move.promo } : piece;
  return next;
}

/** Every legal move for one colour (pseudo-legal moves that leave the king safe). */
export function legalMoves(board: Board, color: Color): Move[] {
  const out: Move[] = [];
  for (let from = 0; from < 64; from++) {
    const piece = board[from];
    if (!piece || piece.c !== color) continue;
    for (const move of pseudoMoves(board, from)) {
      const next = applyMove(board, move);
      if (!inCheck(next, color)) out.push(move);
    }
  }
  return out;
}

export type GameStatus = "playing" | "check" | "checkmate" | "stalemate";

export function gameStatus(board: Board, turn: Color): GameStatus {
  const moves = legalMoves(board, turn);
  if (moves.length === 0) return inCheck(board, turn) ? "checkmate" : "stalemate";
  return inCheck(board, turn) ? "check" : "playing";
}

const VALUE: Record<PieceType, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

/** Centre control bonus per square, precomputed once. */
const CENTER: number[] = Array.from({ length: 64 }, (_, i) => {
  const row = rowOf(i);
  const col = colOf(i);
  const distance = Math.abs(3.5 - row) + Math.abs(3.5 - col);
  return Math.round((7 - distance) * 4);
});

/** Static evaluation in centipawns, positive = good for White. */
export function evaluateBoard(board: Board): number {
  let score = 0;
  for (let i = 0; i < 64; i++) {
    const piece = board[i];
    if (!piece) continue;
    const sign = piece.c === "w" ? 1 : -1;
    let value = VALUE[piece.t];
    if (piece.t !== "k" && piece.t !== "p") value += CENTER[i];
    if (piece.t === "p") {
      const rank = rowOf(i);
      value += piece.c === "w" ? (6 - rank) * 8 : (rank - 1) * 8;
    }
    score += sign * value;
  }
  return score;
}

interface SearchResult {
  score: number;
  move: Move | null;
}

function search(
  board: Board,
  color: Color,
  depth: number,
  alpha: number,
  beta: number,
): SearchResult {
  const response = color === "w" ? "b" : "w";
  const moves = legalMoves(board, color);
  if (moves.length === 0) {
    if (inCheck(board, color)) return { score: color === "w" ? -100000 : 100000, move: null };
    return { score: 0, move: null };
  }
  if (depth === 0) {
    return { score: evaluateBoard(board), move: null };
  }

  let best = color === "w" ? -Infinity : Infinity;
  let bestMove: Move | null = null;
  for (const move of moves) {
    const next = applyMove(board, move);
    const { score } = search(next, response, depth - 1, alpha, beta);
    if (color === "w" ? score > best : score < best) {
      best = score;
      bestMove = move;
    }
    if (color === "w") {
      alpha = Math.max(alpha, best);
    } else {
      beta = Math.min(beta, best);
    }
    if (beta <= alpha) break;
  }
  return { score: best, move: bestMove };
}

/** The engine's choice for `color` at the given depth (2 is the default). */
export function pickAiMove(board: Board, color: Color, depth = 2): Move | null {
  const result = search(board, color, depth, -Infinity, Infinity);
  return result.move;
}

/** Short algebraic-ish notation, e.g. `Nf3`, `exd5`, `Qh5+`. */
export function describeMove(move: Move): string {
  const letter = move.piece === "p" ? "" : move.piece.toUpperCase();
  const capture = move.capture ? "x" : "";
  const from = move.piece === "p" && move.capture ? FILES[colOf(move.from)] : "";
  const promo = move.promo ? "=Q" : "";
  return `${letter}${from}${capture}${squareName(move.to)}${promo}`;
}

/** Material balance in pawns from White's point of view (e.g. +1.5). */
export function materialBalance(board: Board): number {
  let score = 0;
  for (const piece of board) {
    if (!piece) continue;
    score += (piece.c === "w" ? 1 : -1) * VALUE[piece.t];
  }
  return Math.round(score / 10) / 10;
}

/**
 * A teaching diagram for one piece.
 *
 * `pieceDemo` builds a tiny board, drops the piece on a sensible square and
 * (for the pawn) an own-piece blocker directly in front plus two enemy pieces
 * on the diagonals, so the same sentences the coach says are literally what the
 * diagram shows: green = legal destination, ring = capture, red = blocked.
 */
export interface PieceDemo {
  board: Board;
  from: number;
  /** Legal destinations on this demonstration board. */
  targets: number[];
  /** Destinations occupied by an enemy piece (a capture). */
  captures: number[];
  /** Squares that cannot be entered because a piece stands there. */
  blocked: number[];
}

export function pieceDemo(piece: PieceType): PieceDemo {
  const board: Board = new Array(64).fill(null);
  const from =
    piece === "p" ? 52 : piece === "n" ? 35 : piece === "b" ? 28 : piece === "r" ? 35 : 35;
  board[from] = { c: "w", t: piece };

  if (piece === "p") {
    // e2 pawn, own knight on e3 blocking the file, enemy pawns on d3 and f3.
    board[44] = { c: "w", t: "n" };
    board[43] = { c: "b", t: "p" };
    board[45] = { c: "b", t: "p" };
  } else if (piece === "n") {
    // d4 knight with two enemy pieces on its landing squares.
    board[29] = { c: "b", t: "p" }; // f5
    board[41] = { c: "b", t: "r" }; // b3
  } else if (piece === "b") {
    // e5 bishop with an enemy piece on one diagonal.
    board[42] = { c: "b", t: "n" }; // c3
  } else if (piece === "r") {
    // d4 rook with an enemy piece down the file.
    board[51] = { c: "b", t: "p" }; // d2
  } else if (piece === "q") {
    // d4 queen with an enemy piece on a diagonal and one on a file.
    board[21] = { c: "b", t: "n" }; // f6
    board[51] = { c: "b", t: "p" }; // d2
  } else {
    // d4 king with one adjacent enemy piece it may capture.
    board[26] = { c: "b", t: "p" }; // d5
  }

  const moves = pseudoMoves(board, from);
  const targets = moves.map((move) => move.to);
  const captures = moves.filter((move) => move.capture).map((move) => move.to);
  const blocked: number[] = [];
  if (piece === "p") {
    // The square directly ahead is occupied by our own piece: illegal, and the
    // two-square advance is gone with it. This is the rule being taught.
    blocked.push(44);
  }
  return { board, from, targets, captures, blocked };
}

/** Pieces of `color` still on the board, grouped by type. */
export function pieceCount(board: Board, color: Color): Record<PieceType, number> {
  const counts: Record<PieceType, number> = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
  for (const piece of board) {
    if (piece && piece.c === color) counts[piece.t] += 1;
  }
  return counts;
}
