/**
 * Workspace → Learn: lesson content and permanent progress.
 *
 * The Learn experience costs 20 Archive Coins for a day pass
 * (`unlockLearnPass` in `src/lib/economy.ts`), but the progress recorded here is
 * **permanent**: it is a device-local, per-account record that survives a gap
 * between passes. Unlocking today, skipping tomorrow and unlocking again later
 * finds every lesson score, game count and milestone exactly as it was left.
 *
 * Nothing in this file touches the network; the AI coach lives in the UI and
 * degrades to the local notes here when no provider is reachable.
 */

import { toMorse } from "./morse";

export const LEARN_PASS_PRICE = 20;

export interface MorseLesson {
  id: string;
  title: string;
  note: string;
  /** Characters drilled by this lesson. */
  symbols: string[];
}

export const MORSE_LESSONS: MorseLesson[] = [
  {
    id: "morse-1",
    title: "Lesson 1 · The rhythm of dot and dash",
    note: "E is a single dot, T a single dash. Every other letter is built from these two notes.",
    symbols: ["E", "T", "A", "N"],
  },
  {
    id: "morse-2",
    title: "Lesson 2 · The first four",
    note: "I M S O complete the vowels and the two-tone family. Read them as music, not letters.",
    symbols: ["I", "M", "S", "O"],
  },
  {
    id: "morse-3",
    title: "Lesson 3 · Letters you already use",
    note: "R K D W G — five shapes worth memorising before punctuation.",
    symbols: ["R", "K", "D", "W", "G"],
  },
  {
    id: "morse-4",
    title: "Lesson 4 · The rest of the alphabet",
    note: "U F H V L P J B X C Y Z — the tail of the alphabet, best drilled in pairs.",
    symbols: ["U", "F", "H", "V", "L", "P", "J", "B", "X", "C", "Y", "Z"],
  },
  {
    id: "morse-5",
    title: "Lesson 5 · Numbers",
    note: "Numbers are five beats each: count the dashes from one ( .---- ) to five ( ..... ).",
    symbols: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  },
  {
    id: "morse-6",
    title: "Lesson 6 · SOS and real traffic",
    note: "SOS is three dots, three dashes, three dots. Send it clean, then send a full sentence.",
    symbols: ["S", "O", "S"],
  },
];

export interface ChessLesson {
  id: string;
  title: string;
  idea: string;
  /** The question the coach asks before the game starts. */
  question: string;
}

export const CHESS_LESSONS: ChessLesson[] = [
  {
    id: "chess-1",
    title: "Lesson 1 · Control the centre",
    idea: "e4, d4, e5 and d5 are the four centre squares. A piece on the centre reaches more squares, so the side that owns the centre usually gets to attack first.",
    question: "Which centre square will you claim on move one, and with which pawn?",
  },
  {
    id: "chess-2",
    title: "Lesson 2 · Develop before you attack",
    idea: "Knights and bishops should leave the back rank early. A knight on f3 or c3 already fights for the centre, while a knight on g1 does nothing.",
    question: "Which two pieces can you develop in your first four moves?",
  },
  {
    id: "chess-3",
    title: "Lesson 3 · King safety",
    idea: "A king in the centre is a target. Once your minor pieces are out, the king belongs behind pawns — and moving pawns in front of it is a decision, not a reflex.",
    question: "What is your plan for king safety if the centre opens up?",
  },
  {
    id: "chess-4",
    title: "Lesson 4 · Count the material",
    idea: "Pawn = 1, knight and bishop = 3, rook = 5, queen = 9. Trading a knight for a rook wins two points; trading a rook for a bishop loses two.",
    question: "If you could win one exchange this game, which piece would you trade for which?",
  },
  {
    id: "chess-5",
    title: "Lesson 5 · Every check has an answer",
    idea: "Before playing a check, list the three replies: move the king, block the line, capture the checker. If two of them look good for the opponent, the check is not a plan.",
    question: "What will you check for before every move you play?",
  },
  {
    id: "chess-6",
    title: "Lesson 6 · Win the endgame you enter",
    idea: "Simplify when you are ahead in material and keep pieces on when you are behind. A queen and king mate a bare king; a rook and king do too, if the king is driven to the edge.",
    question: "If the game reaches an endgame, what is your winning idea?",
  },
];

export interface MorseLessonProgress {
  done: boolean;
  attempts: number;
  correct: number;
  best: number;
  at: number;
}

export interface ChessLessonProgress {
  done: boolean;
  at: number;
}

export interface LearnProgress {
  version: 1;
  morseLessons: Record<string, MorseLessonProgress>;
  morseChat: { messages: number; lastAt: number | null };
  /** How many letters of A–Z have been taught, 0–26. */
  morseAlphabet: number;
  /** Exam mode record: every question asked and answered. */
  morseExam: {
    attempts: number;
    correct: number;
    streak: number;
    bestStreak: number;
    runs: number;
  };
  chessLessons: Record<string, ChessLessonProgress>;
  chessGames: { played: number; wins: number; draws: number; losses: number };
  chessMoves: number;
  coachMessages: number;
  milestones: string[];
  lastActiveAt: number | null;
}

export const MILESTONES: { id: string; label: string; hint: string }[] = [
  { id: "morse-first", label: "First Morse lesson", hint: "Complete any Morse lesson" },
  { id: "morse-all", label: "Morse alphabet", hint: "Complete every Morse lesson" },
  { id: "morse-chat", label: "First Morse message", hint: "Send a message in Morse to the coach" },
  { id: "morse-az", label: "A to Z taught", hint: "Work through all 26 letters with the guide" },
  { id: "morse-exam", label: "Exam passed", hint: "Answer five exam questions correctly in a row" },
  { id: "chess-first", label: "First chess lesson", hint: "Read the pre-game lesson" },
  { id: "chess-game", label: "First game played", hint: "Finish a game against the AI" },
  { id: "chess-win", label: "First win", hint: "Checkmate the AI" },
  { id: "chess-coach", label: "Coaching conversation", hint: "Ask the coach about a position" },
];

function emptyProgress(): LearnProgress {
  return {
    version: 1,
    morseLessons: {},
    morseChat: { messages: 0, lastAt: null },
    morseAlphabet: 0,
    morseExam: { attempts: 0, correct: 0, streak: 0, bestStreak: 0, runs: 0 },
    chessLessons: {},
    chessGames: { played: 0, wins: 0, draws: 0, losses: 0 },
    chessMoves: 0,
    coachMessages: 0,
    milestones: [],
    lastActiveAt: null,
  };
}

function accountKey(tag: string | null | undefined): string {
  const clean = (tag ?? "").trim().replace(/^@+/, "").toLowerCase();
  return clean || "local";
}

function storageKey(tag: string | null | undefined): string {
  return `archive.learn.v1.${accountKey(tag)}`;
}

const listeners = new Set<() => void>();
const cache = new Map<string, LearnProgress>();

export function subscribeLearn(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

function num(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sanitize(raw: unknown): LearnProgress {
  const base = emptyProgress();
  if (!raw || typeof raw !== "object") return base;
  const src = raw as Partial<LearnProgress>;

  const morseLessons: Record<string, MorseLessonProgress> = {};
  if (src.morseLessons && typeof src.morseLessons === "object") {
    for (const [id, value] of Object.entries(src.morseLessons)) {
      const row = value as Partial<MorseLessonProgress> | undefined;
      if (!row || typeof row !== "object") continue;
      morseLessons[id] = {
        done: row.done === true,
        attempts: Math.max(0, Math.round(num(row.attempts))),
        correct: Math.max(0, Math.round(num(row.correct))),
        best: Math.max(0, Math.round(num(row.best))),
        at: num(row.at),
      };
    }
  }

  const chessLessons: Record<string, ChessLessonProgress> = {};
  if (src.chessLessons && typeof src.chessLessons === "object") {
    for (const [id, value] of Object.entries(src.chessLessons)) {
      const row = value as Partial<ChessLessonProgress> | undefined;
      if (!row || typeof row !== "object") continue;
      chessLessons[id] = { done: row.done === true, at: num(row.at) };
    }
  }

  return {
    version: 1,
    morseLessons,
    morseChat: {
      messages: Math.max(0, Math.round(num(src.morseChat?.messages))),
      lastAt:
        typeof src.morseChat?.lastAt === "number" ? src.morseChat.lastAt : null,
    },
    morseAlphabet: Math.min(26, Math.max(0, Math.round(num(src.morseAlphabet)))),
    morseExam: {
      attempts: Math.max(0, Math.round(num(src.morseExam?.attempts))),
      correct: Math.max(0, Math.round(num(src.morseExam?.correct))),
      streak: Math.max(0, Math.round(num(src.morseExam?.streak))),
      bestStreak: Math.max(0, Math.round(num(src.morseExam?.bestStreak))),
      runs: Math.max(0, Math.round(num(src.morseExam?.runs))),
    },
    chessLessons,
    chessGames: {
      played: Math.max(0, Math.round(num(src.chessGames?.played))),
      wins: Math.max(0, Math.round(num(src.chessGames?.wins))),
      draws: Math.max(0, Math.round(num(src.chessGames?.draws))),
      losses: Math.max(0, Math.round(num(src.chessGames?.losses))),
    },
    chessMoves: Math.max(0, Math.round(num(src.chessMoves))),
    coachMessages: Math.max(0, Math.round(num(src.coachMessages))),
    milestones: Array.isArray(src.milestones)
      ? src.milestones.filter((id): id is string => typeof id === "string")
      : [],
    lastActiveAt: typeof src.lastActiveAt === "number" ? src.lastActiveAt : null,
  };
}

/** The stored progress for one account, sanitised and memoised. */
export function getLearnProgress(tag: string | null | undefined): LearnProgress {
  const key = storageKey(tag);
  const cached = cache.get(key);
  if (cached) return cached;
  let value = emptyProgress();
  try {
    const raw = localStorage.getItem(key);
    if (raw) value = sanitize(JSON.parse(raw));
  } catch {
    value = emptyProgress();
  }
  cache.set(key, value);
  return value;
}

function write(tag: string | null | undefined, next: LearnProgress) {
  const key = storageKey(tag);
  cache.set(key, next);
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* private mode / quota — the in-memory record keeps the session usable */
  }
  emit();
}

function award(progress: LearnProgress, id: string): LearnProgress {
  if (progress.milestones.includes(id)) return progress;
  return { ...progress, milestones: [...progress.milestones, id] };
}

function touch(progress: LearnProgress): LearnProgress {
  return { ...progress, lastActiveAt: Date.now() };
}

/** Record one drill result inside a Morse lesson. */
export function recordMorseDrill(
  tag: string | null | undefined,
  lessonId: string,
  rounds: { attempts: number; correct: number; total: number },
): LearnProgress {
  const current = getLearnProgress(tag);
  const previous = current.morseLessons[lessonId];
  const row: MorseLessonProgress = {
    done: rounds.correct >= rounds.total,
    attempts: (previous?.attempts ?? 0) + rounds.attempts,
    correct: (previous?.correct ?? 0) + rounds.correct,
    best: Math.max(previous?.best ?? 0, rounds.correct),
    at: Date.now(),
  };
  let next: LearnProgress = {
    ...current,
    morseLessons: { ...current.morseLessons, [lessonId]: row },
  };
  if (row.done) next = award(next, "morse-first");
  const everyDone = Object.values(next.morseLessons).filter((entry) => entry.done)
    .length;
  if (everyDone >= MORSE_LESSONS.length) next = award(next, "morse-all");
  write(tag, touch(next));
  return next;
}

/** Record a Morse chat message sent to the coach. */
export function recordMorseMessage(tag: string | null | undefined): LearnProgress {
  const current = getLearnProgress(tag);
  const next = award(
    {
      ...current,
      morseChat: {
        messages: current.morseChat.messages + 1,
        lastAt: Date.now(),
      },
    },
    "morse-chat",
  );
  write(tag, touch(next));
  return next;
}

/** Record the pre-game chess lesson being read. */
export function recordChessLesson(
  tag: string | null | undefined,
  lessonId: string,
): LearnProgress {
  const current = getLearnProgress(tag);
  const next = award(
    {
      ...current,
      chessLessons: {
        ...current.chessLessons,
        [lessonId]: { done: true, at: Date.now() },
      },
    },
    "chess-first",
  );
  write(tag, touch(next));
  return next;
}

/** Count one move played by the learner. */
export function recordChessMove(tag: string | null | undefined): LearnProgress {
  const current = getLearnProgress(tag);
  const next = { ...current, chessMoves: current.chessMoves + 1, lastActiveAt: Date.now() };
  write(tag, next);
  return next;
}

/** Record a finished game. `result` is from the learner's point of view. */
export function recordChessGame(
  tag: string | null | undefined,
  result: "win" | "draw" | "loss",
): LearnProgress {
  const current = getLearnProgress(tag);
  const games = current.chessGames;
  let next: LearnProgress = {
    ...current,
    chessGames: {
      played: games.played + 1,
      wins: games.wins + (result === "win" ? 1 : 0),
      draws: games.draws + (result === "draw" ? 1 : 0),
      losses: games.losses + (result === "loss" ? 1 : 0),
    },
  };
  next = award(next, "chess-game");
  if (result === "win") next = award(next, "chess-win");
  write(tag, touch(next));
  return next;
}

/** Count a coaching message the learner sent. */
export function recordCoachMessage(tag: string | null | undefined): LearnProgress {
  const current = getLearnProgress(tag);
  const next = award(
    { ...current, coachMessages: current.coachMessages + 1 },
    "chess-coach",
  );
  write(tag, touch(next));
  return next;
}

export interface LearnSummary {
  morseDone: number;
  morseTotal: number;
  chessDone: number;
  chessTotal: number;
  milestones: number;
  totalMilestones: number;
  accuracy: number;
  /** Letters of A–Z taught so far. */
  alphabet: number;
  /** Exam answers correct / attempts. */
  examAccuracy: number;
  examAttempts: number;
}

export function summarize(progress: LearnProgress): LearnSummary {
  const morseDone = Object.values(progress.morseLessons).filter((l) => l.done).length;
  const chessDone = Object.values(progress.chessLessons).filter((l) => l.done).length;
  const attempts = Object.values(progress.morseLessons).reduce(
    (sum, l) => sum + l.attempts,
    0,
  );
  const correct = Object.values(progress.morseLessons).reduce(
    (sum, l) => sum + l.correct,
    0,
  );
  return {
    morseDone,
    morseTotal: MORSE_LESSONS.length,
    chessDone,
    chessTotal: CHESS_LESSONS.length,
    milestones: progress.milestones.length,
    totalMilestones: MILESTONES.length,
    accuracy: attempts > 0 ? Math.round((correct / attempts) * 100) : 0,
    alphabet: progress.morseAlphabet,
    examAccuracy:
      progress.morseExam.attempts > 0
        ? Math.round((progress.morseExam.correct / progress.morseExam.attempts) * 100)
        : 0,
    examAttempts: progress.morseExam.attempts,
  };
}

/**
 * A deterministic local coach reply, used when the AI provider is unreachable
 * or the learner has not sent anything yet. Keeps Morse and chess usable with
 * no network at all.
 */
export function localMorseReply(english: string): string {
  const text = english.trim();
  if (!text) return "Send me a word and I will answer in Morse.";
  const morse = toMorse(text);
  return `I read “${text}”. Encoded: ${morse}. Now send it back to me without looking.`;
}

/** Pre-game coach text when the AI is unavailable. */
export function localChessLesson(lesson: ChessLesson): string {
  return `${lesson.title}. ${lesson.idea} Before we start: ${lesson.question}`;
}

// ── Morse A–Z teaching ────────────────────────────────────────────────────

/** The alphabet in teaching order: A → Z, the order the guide walks. */
export const MORSE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

/**
 * One line of A–Z tuition.
 *
 * `count` is how many letters have now been taught (1–26), so the caller can
 * say “A is dot dash” and immediately quiz it back.
 */
export function morseLetterLine(count: number): string {
  const index = Math.min(Math.max(count, 1), MORSE_ALPHABET.length) - 1;
  const letter = MORSE_ALPHABET[index];
  const pattern = toMorse(letter);
  const spoken = pattern
    .split("")
    .map((char) => (char === "." ? "dot" : "dash"))
    .join(" ");
  return `${letter} is ${spoken} (${pattern}). Say it back to me, or send “next” for the following letter.`;
}

/**
 * Record how far the learner has worked through A–Z.
 *
 * Only ever moves forward: replaying letter C after reaching M must not erase
 * the letters already taught. Reaching 26 awards the A–Z milestone.
 */
export function recordMorseLetter(
  tag: string | null | undefined,
  count: number,
): LearnProgress {
  const current = getLearnProgress(tag);
  const nextCount = Math.min(26, Math.max(current.morseAlphabet, Math.round(count)));
  let next: LearnProgress = { ...current, morseAlphabet: nextCount };
  if (nextCount >= 26) next = award(next, "morse-az");
  write(tag, touch(next));
  return next;
}

/**
 * Record one exam answer.
 *
 * A wrong answer resets the current streak but keeps the best one, and five
 * correct in a row awards the exam milestone.
 */
export function recordMorseExamAnswer(
  tag: string | null | undefined,
  correct: boolean,
): LearnProgress {
  const current = getLearnProgress(tag);
  const exam = current.morseExam;
  const streak = correct ? exam.streak + 1 : 0;
  let next: LearnProgress = {
    ...current,
    morseExam: {
      attempts: exam.attempts + 1,
      correct: exam.correct + (correct ? 1 : 0),
      streak,
      bestStreak: Math.max(exam.bestStreak, streak),
      runs: exam.runs,
    },
  };
  if (streak >= 5) next = award(next, "morse-exam");
  write(tag, touch(next));
  return next;
}

/** Count one exam run started (shown on the progress tab). */
export function recordMorseExamStart(tag: string | null | undefined): LearnProgress {
  const current = getLearnProgress(tag);
  const next: LearnProgress = {
    ...current,
    morseExam: { ...current.morseExam, runs: current.morseExam.runs + 1 },
  };
  write(tag, touch(next));
  return next;
}

// ── Exam mode (bidirectional) ─────────────────────────────────────────────

export type ExamKind =
  | "morse-to-letter"
  | "letter-to-morse"
  | "morse-to-word"
  | "word-to-morse";

export interface ExamQuestion {
  kind: ExamKind;
  /** What the learner reads on screen. */
  prompt: string;
  /** The expected answer, exactly as it is compared. */
  answer: string;
  /** Extra guidance shown under the prompt. */
  hint: string;
  /** What the guide says aloud when the question appears. */
  spoken: string;
}

const EXAM_WORDS = [
  "SOS",
  "HELP",
  "MORSE",
  "COACH",
  "SIGNAL",
  "ARCHIVE",
  "RADIO",
  "CODE",
  "THE ARCHIVE",
  "LEARN",
];

function patternToWords(pattern: string): string {
  return pattern
    .split("")
    .map((char) => (char === "." ? "dot" : char === "-" ? "dash" : char === "/" ? "slash" : " "))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Build the next exam challenge, rotating through both directions.
 *
 * Morse → letter, letter → Morse, Morse → word, word → Morse. The learner
 * therefore reads and writes code and English in the same run, which is the
 * skill the exam is meant to prove.
 */
export function buildExamQuestion(round = 0): ExamQuestion {
  const kind: ExamKind = ([
    "morse-to-letter",
    "letter-to-morse",
    "morse-to-word",
    "word-to-morse",
  ] as const)[round % 4];
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

  if (kind === "morse-to-letter") {
    const letter = pick(MORSE_ALPHABET);
    const pattern = toMorse(letter);
    return {
      kind,
      prompt: pattern,
      answer: letter,
      hint: "Which letter is this?",
      spoken: `${patternToWords(pattern)}. Which letter is that?`,
    };
  }
  if (kind === "letter-to-morse") {
    const letter = pick(MORSE_ALPHABET);
    return {
      kind,
      prompt: letter,
      answer: toMorse(letter),
      hint: "Write this letter in Morse — dots and dashes, no spaces.",
      spoken: `Letter ${letter}. Write it in Morse code.`,
    };
  }
  if (kind === "morse-to-word") {
    const word = pick(EXAM_WORDS);
    const pattern = toMorse(word);
    return {
      kind,
      prompt: pattern,
      answer: word,
      hint: "Decode this word into English.",
      spoken: `${patternToWords(pattern)}. Which word is that?`,
    };
  }
  const word = pick(EXAM_WORDS);
  return {
    kind,
    prompt: word,
    answer: toMorse(word),
    hint: "Write this in Morse — one space between letters, a slash between words.",
    spoken: `${word}. Write that in Morse code.`,
  };
}

/**
 * Compare an exam answer.
 *
 * Forgiving where it should be: dots and dashes may be typed as `·`/`–`, and
 * letter spacing inside a Morse answer is ignored (the pattern is what matters,
 * not the whitespace). Case is ignored for English answers.
 */
export function examAnswerMatches(input: string, answer: string): boolean {
  const normalise = (value: string) =>
    value
      .trim()
      .toUpperCase()
      .replace(/[·•]/g, ".")
      .replace(/[–—−]/g, "-")
      .replace(/[|]/g, "/")
      .replace(/\s+/g, "");
  return normalise(input) === normalise(answer);
}

/** Human label for the exam direction. */
export const EXAM_KIND_LABEL: Record<ExamKind, string> = {
  "morse-to-letter": "Morse → letter",
  "letter-to-morse": "Letter → Morse",
  "morse-to-word": "Morse → English",
  "word-to-morse": "English → Morse",
};

// ── Chess piece guides ────────────────────────────────────────────────────

export interface PieceGuide {
  label: string;
  /** How the piece moves, in one plainly spoken sentence. */
  move: string;
  /** The blocking rule, where the piece has one worth stating. */
  blocking?: string;
  /** How it captures. */
  capture: string;
}

/**
 * Conversational piece explanations.
 *
 * The pair `move` + `blocking` + `capture` is read aloud and printed by the
 * coach, while `pieceDemo()` in `src/lib/chess.ts` lights up the squares the
 * same sentence is describing — so the words and the diagram always agree.
 */
export const PIECE_GUIDES: Record<"p" | "n" | "b" | "r" | "q" | "k", PieceGuide> = {
  p: {
    label: "Pawn",
    move: "A pawn moves one square forward, and twice from its starting square if the path is clear.",
    blocking:
      "A pawn can never move forward through a piece. If your own piece or the opponent's sits directly in front of it, that square is blocked and the pawn also cannot take the two-square step — it stays where it is until the square clears. Pawns only move straight ahead; they never capture forward.",
    capture:
      "It captures one square diagonally forward. On the diagram, the blocked square ahead is the red square, and the two diagonal green squares are where this pawn could capture.",
  },
  n: {
    label: "Knight",
    move: "A knight moves in an L: two squares one way and one square sideways. It is the only piece that jumps — nothing blocks it.",
    capture:
      "It captures whatever stands on the square it lands on. The diagram shows every square a knight on d4 can reach: eight of them, and the ringed ones hold enemy pieces it could take.",
  },
  b: {
    label: "Bishop",
    move: "A bishop moves any number of squares diagonally, in a straight line, and stays on one colour of square all game.",
    blocking:
      "A bishop cannot jump. It stops before any piece in its path, and if that piece is its own, it cannot pass it.",
    capture:
      "It captures the first enemy piece on a diagonal. The diagram shows the four diagonals from e5; the ringed square is a capture.",
  },
  r: {
    label: "Rook",
    move: "A rook moves any number of squares along its rank or file — straight up, down, left or right.",
    blocking:
      "A rook cannot jump either: the first piece in a direction stops it, so a blocker shortens the rook's reach for the rest of that line.",
    capture:
      "It captures the first enemy piece along a line. The diagram shows the four lines from d4 and one enemy piece it could take.",
  },
  q: {
    label: "Queen",
    move: "The queen combines the rook and the bishop: any number of squares straight or diagonally, in eight directions.",
    blocking:
      "Powerful does not mean unstoppable — the queen stops at the first piece in each of the eight directions, exactly like a rook or bishop.",
    capture:
      "It captures the first enemy piece in any direction. The diagram shows all eight rays; the ringed square is a capture.",
  },
  k: {
    label: "King",
    move: "The king moves exactly one square in any direction: straight or diagonal.",
    blocking:
      "It can never step onto a square an enemy piece attacks, and it cannot move next to the enemy king — those squares are illegal, not just unwise.",
    capture:
      "It captures an undefended piece standing on one of those eight squares. The diagram shows the eight squares around the king.",
  },
};

/** Read a piece guide aloud in one flowing paragraph. */
export function pieceGuideSpeech(id: "p" | "n" | "b" | "r" | "q" | "k"): string {
  const guide = PIECE_GUIDES[id];
  return [guide.move, guide.blocking, guide.capture].filter(Boolean).join(" ");
}

/** Does this question ask how a piece moves? Returns the piece, if so. */
export function detectPieceQuestion(text: string): "p" | "n" | "b" | "r" | "q" | "k" | null {
  const value = text.toLowerCase();
  const mentionsMove = /move|moves|moving|goes|capture|block|jump|diagonal|straight/.test(value);
  if (!mentionsMove) return null;
  if (/pawn/.test(value)) return "p";
  if (/knight|horse/.test(value)) return "n";
  if (/bishop/.test(value)) return "b";
  if (/rook|castle/.test(value)) return "r";
  if (/queen/.test(value)) return "q";
  if (/king/.test(value)) return "k";
  return null;
}
