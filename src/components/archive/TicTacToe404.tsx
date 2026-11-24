import { BrainCircuit, RotateCcw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestGameMove } from "@/lib/game404-ai";
import {
  AI_MARK,
  HUMAN_MARK,
  applyMove,
  chooseEasyMove,
  chooseHardMove,
  describeCell,
  emptyBoard,
  isBoardFull,
  isOptimalMove,
  predictHumanMove,
  rollBehavior,
  winnerOf,
  type Board,
  type Difficulty,
  type MatchBehavior,
} from "@/lib/tictactoe";
import { cn } from "@/lib/utils";

/**
 * 404 — AI Tic-Tac-Toe.
 *
 * The human is X and always moves first; the opponent is O.
 *
 *   Random  rolls Easy or Hard once per match and shows which one it picked.
 *   Easy    never takes a win and never blocks yours — a human line is kept alive
 *           on purpose, so the user wins.
 *   Hard    full minimax plus the 404 Game model. The route to the model lives
 *           server-side (Convex `/ai/game-404`), which tracks every human move
 *           and predicts the next one; the local tactician validates the reply
 *           and answers instantly if the provider is slow, rate-limited or down.
 *           A rejected or unreachable model can never make Hard mode weaker.
 */

type Outcome = "playing" | "won" | "lost" | "draw";

const OUTCOME_COPY: Record<Outcome, string> = {
  playing: "",
  won: "You win. The 404 blinked.",
  lost: "404 wins. It read every move you made.",
  draw: "Draw. Perfect play meets perfect play.",
};

const DIFFICULTIES: { id: Difficulty; label: string; hint: string }[] = [
  { id: "random", label: "Random", hint: "flips Easy or Hard each match" },
  { id: "easy", label: "Easy", hint: "the AI lets you win" },
  { id: "hard", label: "Hard", hint: "AI reads ahead and blocks" },
];

export function TicTacToe404() {
  const [difficulty, setDifficulty] = useState<Difficulty>("hard");
  const [behavior, setBehavior] = useState<MatchBehavior>("hard");
  const [board, setBoard] = useState<Board>(emptyBoard);
  const [history, setHistory] = useState<number[]>([]);
  const [outcome, setOutcome] = useState<Outcome>("playing");
  const [thinking, setThinking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [prediction, setPrediction] = useState<number | null>(null);
  const [aiMove, setAiMove] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const startNew = useCallback((mode: Difficulty) => {
    abortRef.current?.abort();
    abortRef.current = null;
    const resolved: MatchBehavior = mode === "random" ? rollBehavior() : mode;
    setDifficulty(mode);
    setBehavior(resolved);
    setBoard(emptyBoard());
    setHistory([]);
    setOutcome("playing");
    setThinking(false);
    setNote(null);
    setPrediction(null);
    setAiMove(null);
  }, []);

  const aiTurn = useCallback(
    async (current: Board, moves: number[], mode: MatchBehavior) => {
      setThinking(true);
      const controller = new AbortController();
      abortRef.current = controller;

      let move = -1;
      let noteText = "";
      try {
        if (mode === "hard") {
          const reply = await requestGameMove(
            {
              board: current,
              aiMark: AI_MARK,
              humanMark: HUMAN_MARK,
              history: moves,
            },
            { timeoutMs: 6500, signal: controller.signal },
          );
          const suggestion = reply?.move ?? null;
          if (
            suggestion !== null &&
            isOptimalMove(current, suggestion, AI_MARK)
          ) {
            move = suggestion;
            noteText =
              reply?.source === "model"
                ? `Model ${reply.model ?? "reply"} · optimal move accepted`
                : "Tactician move · optimal";
          } else {
            move = chooseHardMove(current, AI_MARK);
            noteText =
              suggestion !== null
                ? "Model reply rejected · tactician answered"
                : reply === null
                  ? "Provider unreachable · tactician answered"
                  : "Tactician answered";
          }
        } else {
          move = chooseEasyMove(current, AI_MARK);
          noteText = "Easy mode · no blocks, no traps";
        }
      } catch {
        move = mode === "hard" ? chooseHardMove(current, AI_MARK) : chooseEasyMove(current, AI_MARK);
        noteText = "Fallback tactician answered";
      }

      if (!mountedRef.current || controller.signal.aborted) return;

      const next = move >= 0 ? applyMove(current, move, AI_MARK) : current;
      setBoard(next);
      setAiMove(move >= 0 ? move : null);
      setHistory(move >= 0 ? [...moves, move] : moves);
      setNote(noteText);

      const result = winnerOf(next);
      if (result) {
        setOutcome(result.winner === AI_MARK ? "lost" : "won");
        setPrediction(null);
      } else if (isBoardFull(next)) {
        setOutcome("draw");
        setPrediction(null);
      } else {
        setPrediction(predictHumanMove(next, HUMAN_MARK));
      }
      setThinking(false);
      abortRef.current = null;
    },
    [],
  );

  const playHuman = (index: number) => {
    if (thinking || outcome !== "playing" || board[index] !== null) return;
    const next = applyMove(board, index, HUMAN_MARK);
    const moves = [...history, index];
    setBoard(next);
    setHistory(moves);
    setAiMove(null);
    setNote(null);

    const result = winnerOf(next);
    if (result) {
      setOutcome(result.winner === HUMAN_MARK ? "won" : "lost");
      setPrediction(null);
      return;
    }
    if (isBoardFull(next)) {
      setOutcome("draw");
      setPrediction(null);
      return;
    }
    void aiTurn(next, moves, behavior);
  };

  const winLine = winnerOf(board)?.line ?? null;
  const humanMoves = history.filter((_, index) => index % 2 === 0);

  return (
    <section className="relative z-10 w-full rounded-2xl border border-rose-500/25 bg-black/40 p-4 text-left backdrop-blur-sm sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-lg border border-rose-400/40 bg-rose-500/10 text-rose-300">
          <BrainCircuit className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-bold tracking-tight">404 · AI Tic-Tac-Toe</h2>
          <p className="font-mono text-[9px] uppercase tracking-[0.24em] text-rose-300/70">
            you are X · the other side is O
          </p>
        </div>
        <button
          type="button"
          onClick={() => startNew(difficulty)}
          className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition-colors hover:border-rose-400/60 hover:text-rose-200"
        >
          <RotateCcw className="size-3" aria-hidden />
          New match
        </button>
      </div>

      <div
        role="group"
        aria-label="Difficulty"
        className="mt-3 flex flex-wrap gap-1.5"
      >
        {DIFFICULTIES.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={difficulty === option.id}
            title={option.hint}
            onClick={() => startNew(option.id)}
            className={cn(
              "cursor-pointer rounded-lg border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider transition-colors",
              difficulty === option.id
                ? "border-rose-400/60 bg-rose-500/15 text-rose-100"
                : "border-border text-muted-foreground hover:border-rose-400/40 hover:text-rose-200",
            )}
          >
            {option.label}
          </button>
        ))}
        {difficulty === "random" && outcome === "playing" && (
          <span className="self-center rounded-full bg-muted px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            rolled {behavior}
          </span>
        )}
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
        <div className="mx-auto grid w-full max-w-[16rem] grid-cols-3 gap-1.5">
          {board.map((cell, index) => {
            const winning = winLine?.includes(index) ?? false;
            const isLastAi = aiMove === index;
            return (
              <button
                key={index}
                type="button"
                onClick={() => playHuman(index)}
                disabled={cell !== null || thinking || outcome !== "playing"}
                aria-label={`Row ${Math.floor(index / 3) + 1}, column ${(index % 3) + 1}${
                  cell ? `, ${cell}` : ", empty"
                }`}
                className={cn(
                  "flex aspect-square items-center justify-center rounded-lg border font-mono text-2xl font-black transition-colors",
                  cell === null
                    ? "cursor-pointer border-rose-500/20 bg-white/[0.02] hover:border-rose-400/50 hover:bg-rose-500/5"
                    : "border-rose-500/30 bg-black/40",
                  winning && "border-rose-400/80 bg-rose-500/15",
                  isLastAi && !winning && "border-sky-400/40",
                  cell === "X" ? "text-foreground" : "text-rose-300",
                )}
              >
                {cell ?? ""}
              </button>
            );
          })}
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <p
            className={cn(
              "rounded-lg border px-3 py-2 text-[11px] leading-5",
              outcome === "won" && "border-emerald-400/40 bg-emerald-400/10 text-emerald-200",
              outcome === "lost" && "border-rose-400/40 bg-rose-500/10 text-rose-100",
              outcome === "draw" && "border-border bg-muted/40 text-muted-foreground",
              outcome === "playing" && "border-border bg-black/30 text-foreground",
            )}
            aria-live="polite"
          >
            {outcome !== "playing"
              ? OUTCOME_COPY[outcome]
              : thinking
                ? "404 is reading the board…"
                : "Your turn — place an X."}
          </p>

          {prediction !== null && outcome === "playing" && !thinking && (
            <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-sky-300/90">
              <Sparkles className="size-3" aria-hidden />
              AI predicts your next move: {describeCell(prediction)}
            </p>
          )}

          {note && (
            <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
              {note}
            </p>
          )}

          <div className="mt-auto rounded-lg border border-border/70 bg-black/20 px-2.5 py-2">
            <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
              your moves · tracked by the AI
            </p>
            <p className="mt-1 font-mono text-[10px] text-foreground/80">
              {humanMoves.length === 0
                ? "none yet"
                : humanMoves.map((move) => describeCell(move)).join(" · ")}
            </p>
          </div>
        </div>
      </div>

      <p className="mt-3 text-[10px] leading-4 text-muted-foreground">
        Hard mode runs the 404 Game key from the Master Owner API Handler, with
        System-Wide AI as its fallback. The local tactician validates every model
        answer, so a slow or rejected provider never weakens the opponent.
      </p>
    </section>
  );
}
