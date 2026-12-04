import {
  BookOpenCheck,
  Bot,
  Brain,
  Check,
  ChessKnight,
  Coins,
  Loader2,
  Lock,
  MessageSquare,
  Milestone,
  Radio,
  RefreshCw,
  Send,
  Sparkles,
  Trophy,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { useAiStream } from "@/hooks/use-ai-stream";
import {
  applyMove,
  describeMove,
  gameStatus,
  legalMoves,
  materialBalance,
  pickAiMove,
  pieceCount,
  pieceLetter,
  squareName,
  startBoard,
  type Board,
  type Color,
  type Move,
} from "@/lib/chess";
import {
  CHESS_LESSONS,
  MILESTONES,
  MORSE_LESSONS,
  getLearnProgress,
  localChessLesson,
  localMorseReply,
  recordChessGame,
  recordChessLesson,
  recordChessMove,
  recordCoachMessage,
  recordMorseDrill,
  recordMorseMessage,
  subscribeLearn,
  summarize,
  type LearnProgress,
} from "@/lib/learn";
import {
  LEARN_PASS_PRICE,
  dayKey,
  getAccount,
  subscribeEconomy,
  unlockLearnPass,
} from "@/lib/economy";
import { fromMorse, looksLikeMorse, toMorse } from "@/lib/morse";
import { cn } from "@/lib/utils";

/**
 * Workspace → Learn.
 *
 * A 20-coin daily pass opens two courses and one coach:
 *   • Morse code — six lessons with scored drills, a two-way translator and a
 *     Morse chat the coach answers in code and plain text;
 *   • Chess — six pre-game lessons, a playable board against a local engine,
 *     and a coach that explains the idea behind each move and asks how the
 *     learner plans to win;
 *   • Progress — permanent per-account stats and milestones.
 *
 * Progress is stored by `src/lib/learn.ts` and never resets when a day pass
 * lapses: only access is daily, the learning itself is forever.
 */

const GLYPHS: Record<string, string> = {
  wK: "♔",
  wQ: "♕",
  wR: "♖",
  wB: "♗",
  wN: "♘",
  wP: "♙",
  bK: "♚",
  bQ: "♛",
  bR: "♜",
  bB: "♝",
  bN: "♞",
  bP: "♟",
};

function glyph(board: Board, index: number): string {
  const piece = board[index];
  return piece ? GLYPHS[`${piece.c}${piece.t.toUpperCase()}`] ?? "" : "";
}

function randomSymbols(symbols: string[], count: number): string[] {
  const pool = [...symbols];
  const out: string[] = [];
  while (out.length < count && pool.length > 0) {
    const index = Math.floor(Math.random() * pool.length);
    out.push(pool.splice(index, 1)[0]);
  }
  while (out.length < count) out.push(symbols[Math.floor(Math.random() * symbols.length)]);
  return out;
}

const cardClass = "glass rounded-2xl p-4 sm:p-5";

export function LearnHub() {
  const { user } = useAuth();
  const tag = user?.tag ?? null;
  const account = useSyncExternalStore(
    subscribeEconomy,
    () => getAccount(tag),
    () => getAccount(tag),
  );
  const progress = useSyncExternalStore<LearnProgress>(
    subscribeLearn,
    () => getLearnProgress(tag),
    () => getLearnProgress(tag),
  );
  const [tab, setTab] = useState<"morse" | "chess" | "progress">("morse");
  const passActive = account.dailyCharges.learn === dayKey();
  const summary = summarize(progress);

  const buyPass = () => {
    const result = unlockLearnPass(tag);
    if (!result.ok) {
      toast.error(result.reason ?? "The Learn pass is not available right now");
      return;
    }
    toast.success(
      result.already
        ? "Today's Learn pass is already active"
        : `Learn unlocked for today${result.charged > 0 ? ` · −${result.charged} coins` : " · free"}`,
    );
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 pb-10">
      <header className="flex flex-wrap items-start gap-3">
        <span className="grid size-11 place-items-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <Brain className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-black tracking-tight">Learn</h1>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Morse code and chess with an AI coach. {LEARN_PASS_PRICE} Archive
            Coins open the pass for today — every lesson score, game and
            milestone stays saved forever.
          </p>
        </div>
        <span
          className={cn(
            "rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider",
            passActive
              ? "border-emerald-400/50 text-emerald-300"
              : "border-border text-muted-foreground",
          )}
        >
          {passActive ? "pass active today" : "pass locked"}
        </span>
      </header>

      {!passActive ? (
        <section className={cardClass}>
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-amber-400/40 bg-amber-400/10 text-amber-300">
              <Lock className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">Unlock today's Learn pass</h2>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {LEARN_PASS_PRICE} Archive Coins unlock Morse and Chess until
                midnight. Your saved progress — {summary.morseDone}/
                {summary.morseTotal} Morse lessons, {summary.chessDone}/
                {summary.chessTotal} chess lessons, {summary.milestones}/
                {summary.totalMilestones} milestones — is untouched while the
                pass is closed and returns the moment you unlock again.
              </p>
              <p className="mt-2 font-mono text-[11px] text-muted-foreground">
                balance · {account.balance} coins
              </p>
              <button
                type="button"
                onClick={buyPass}
                className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 text-xs font-bold text-primary transition-colors hover:bg-primary/20"
              >
                <Coins className="size-3.5" /> Unlock Learn · {LEARN_PASS_PRICE} coins
              </button>
            </div>
          </div>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Learn sections">
            {(
              [
                ["morse", "Morse code", Radio],
                ["chess", "Chess", ChessKnight],
                ["progress", "Progress", Milestone],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors",
                  tab === id
                    ? "border-primary/70 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/40",
                )}
              >
                <Icon className="size-3.5" /> {label}
              </button>
            ))}
          </div>

          {tab === "morse" && <MorseCourse tag={tag} progress={progress} />}
          {tab === "chess" && <ChessCourse tag={tag} progress={progress} />}
          {tab === "progress" && <ProgressReport progress={progress} summary={summary} />}
        </>
      )}
    </div>
  );
}

// ── Morse ─────────────────────────────────────────────────────────────────

function MorseCourse({ tag, progress }: { tag: string | null; progress: LearnProgress }) {
  const [lessonId, setLessonId] = useState(MORSE_LESSONS[0].id);
  const lesson = MORSE_LESSONS.find((entry) => entry.id === lessonId) ?? MORSE_LESSONS[0];
  const [drill, setDrill] = useState<{ symbols: string[]; index: number; correct: number; attempts: number; answer: string; checked: boolean }>({
    symbols: randomSymbols(lesson.symbols, 6),
    index: 0,
    correct: 0,
    attempts: 0,
    answer: "",
    checked: false,
  });

  const restart = (nextLessonId = lessonId) => {
    const target = MORSE_LESSONS.find((entry) => entry.id === nextLessonId) ?? MORSE_LESSONS[0];
    setDrill({
      symbols: randomSymbols(target.symbols, 6),
      index: 0,
      correct: 0,
      attempts: 0,
      answer: "",
      checked: false,
    });
  };

  const current = drill.symbols[drill.index] ?? "E";
  const done = drill.index >= drill.symbols.length;

  const check = () => {
    if (drill.checked || done) return;
    const ok = drill.answer.trim().toUpperCase() === current.toUpperCase();
    const next = {
      ...drill,
      attempts: drill.attempts + 1,
      correct: drill.correct + (ok ? 1 : 0),
      checked: true,
    };
    setDrill(next);
    if (!ok) toast.error(`Not quite — ${current.toUpperCase()} is ${toMorse(current)}`);
  };

  const advance = () => {
    const nextIndex = drill.index + 1;
    if (nextIndex >= drill.symbols.length) {
      const finished = { ...drill, index: nextIndex };
      setDrill(finished);
      recordMorseDrill(tag, lesson.id, {
        attempts: finished.attempts,
        correct: finished.correct,
        total: finished.symbols.length,
      });
      toast.success(`Drill finished · ${finished.correct}/${finished.symbols.length} correct`);
      return;
    }
    setDrill({ ...drill, index: nextIndex, answer: "", checked: false });
  };

  return (
    <div className="space-y-3">
      <section className={cardClass}>
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Radio className="size-4 text-primary" /> Morse lessons
        </h2>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {MORSE_LESSONS.map((entry) => {
            const row = progress.morseLessons[entry.id];
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  setLessonId(entry.id);
                  restart(entry.id);
                }}
                className={cn(
                  "cursor-pointer rounded-lg border px-2.5 py-2 text-left transition-colors",
                  entry.id === lessonId
                    ? "border-primary/60 bg-primary/10"
                    : "border-border hover:border-primary/40",
                )}
              >
                <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  {entry.title}
                  {row?.done && <Check className="size-3 text-emerald-400" />}
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                  {entry.symbols.join(" ")}
                </span>
                <span className="mt-0.5 block font-mono text-[10px] text-primary">
                  best {row?.best ?? 0}/6
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className={cardClass}>
        <h2 className="text-sm font-semibold">{lesson.title}</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{lesson.note}</p>

        {done ? (
          <div className="mt-3 rounded-lg border border-emerald-400/40 bg-emerald-400/10 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
              <Check className="size-3.5" /> Drill complete · {drill.correct}/{drill.symbols.length}
            </p>
            <button
              type="button"
              onClick={() => restart()}
              className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground hover:border-primary/40 hover:text-primary"
            >
              <RefreshCw className="size-3" /> Drill again
            </button>
          </div>
        ) : (
          <div className="mt-3 rounded-lg border border-border bg-background/60 p-3">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              round {drill.index + 1} / {drill.symbols.length}
            </p>
            <p className="mt-1 font-mono text-3xl font-black tracking-[0.25em] text-primary">
              {toMorse(current)}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <input
                value={drill.answer}
                onChange={(event) => setDrill({ ...drill, answer: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    if (drill.checked) advance();
                    else check();
                  }
                }}
                maxLength={4}
                aria-label="Decoded character"
                placeholder="?"
                className="w-20 rounded-lg border border-border bg-background px-2 py-1.5 text-center font-mono text-sm outline-none focus:border-primary"
              />
              {drill.checked ? (
                <button
                  type="button"
                  onClick={advance}
                  className="cursor-pointer rounded-lg border border-primary/60 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary"
                >
                  Next
                </button>
              ) : (
                <button
                  type="button"
                  onClick={check}
                  className="cursor-pointer rounded-lg border border-primary/60 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary"
                >
                  Check
                </button>
              )}
              <span className="font-mono text-[10px] text-muted-foreground">
                {drill.correct}/{drill.attempts} correct
              </span>
            </div>
          </div>
        )}
      </section>

      <MorseTranslator />

      <MorseChat tag={tag} />
    </div>
  );
}

function MorseTranslator() {
  const [text, setText] = useState("the archive");
  const morse = useMemo(() => toMorse(text), [text]);
  return (
    <section className={cardClass}>
      <h2 className="text-sm font-semibold">Translator</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Letters split by a space, words by a slash. Paste Morse back in and it
        decodes automatically.
      </p>
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={2}
        aria-label="Text or Morse to translate"
        className="mt-2 w-full rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-xs outline-none focus:border-primary"
      />
      <p className="mt-2 break-words rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-2 font-mono text-xs text-primary">
        {looksLikeMorse(text) ? fromMorse(text) || "—" : morse || "—"}
      </p>
    </section>
  );
}

function MorseChat({ tag }: { tag: string | null }) {
  const { run, streaming } = useAiStream();
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<{ role: "you" | "coach"; text: string; morse?: string }[]>([
    {
      role: "coach",
      text: "Send me any word. I will answer in Morse and in plain text.",
    },
  ]);

  const send = async () => {
    const raw = input.trim();
    if (!raw || streaming) return;
    const english = looksLikeMorse(raw) ? fromMorse(raw) : raw;
    if (!english) {
      toast.error("That Morse did not decode to anything — check the spacing");
      return;
    }
    setInput("");
    setMessages((prev) => [
      ...prev,
      { role: "you", text: english, morse: toMorse(english) },
    ]);
    recordMorseMessage(tag);

    try {
      const reply = await run({
        provider: "henderson",
        system:
          "You are the Morse-code coach inside The Archive's Learn module. " +
          "Answer in at most three short sentences of plain English, then add " +
          "one practice line starting with 'Practice:'. Never use markdown.",
        prompt: `The learner sent this Morse-code message: "${english}". Acknowledge it, correct the encoding only if it was malformed, and give the next drill step.`,
      });
      const text = (reply || "").trim() || localMorseReply(english);
      setMessages((prev) => [...prev, { role: "coach", text, morse: toMorse(text) }]);
    } catch {
      const text = localMorseReply(english);
      setMessages((prev) => [...prev, { role: "coach", text, morse: toMorse(text) }]);
    }
  };

  return (
    <section className={cardClass}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <MessageSquare className="size-4 text-primary" /> Morse chat with the coach
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Type English or Morse — both work. Every reply arrives as plain text
        plus its Morse translation.
      </p>
      <div className="mt-2 max-h-64 space-y-2 overflow-y-auto rounded-lg border border-border bg-background/60 p-2">
        {messages.map((message, index) => (
          <div key={index} className="rounded-lg border border-border/70 bg-card/50 p-2">
            <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              {message.role === "you" ? "you" : "coach"}
            </p>
            <p className="mt-0.5 text-xs leading-5">{message.text}</p>
            {message.morse && (
              <p className="mt-1 break-words font-mono text-[10px] text-primary">
                {message.morse.slice(0, 400)}
              </p>
            )}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1.5">
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void send();
          }}
          placeholder="hello coach · or  .... . .-.. .-.. ---"
          aria-label="Morse chat message"
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-2 text-xs outline-none focus:border-primary"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={streaming}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-2.5 py-2 text-xs font-semibold text-primary disabled:opacity-40"
        >
          {streaming ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
          Send
        </button>
      </div>
    </section>
  );
}

// ── Chess ─────────────────────────────────────────────────────────────────

function ChessCourse({ tag, progress }: { tag: string | null; progress: LearnProgress }) {
  const lessonIndex = Object.keys(progress.chessLessons).length % CHESS_LESSONS.length;
  const lesson = CHESS_LESSONS[lessonIndex];
  const [board, setBoard] = useState<Board>(() => startBoard());
  const [turn, setTurn] = useState<Color>("w");
  const [selected, setSelected] = useState<number | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [started, setStarted] = useState(false);
  const [coach, setCoach] = useState<string[]>([
    "Ask me anything about the position — or press Start game for today's lesson.",
  ]);
  const [question, setQuestion] = useState("");
  const [thinking, setThinking] = useState(false);
  const { run, streaming } = useAiStream();
  const finished = useRef(false);

  const status = gameStatus(board, turn);
  const legal = useMemo(() => (selected === null ? [] : legalMoves(board, turn).filter((m) => m.from === selected)), [board, selected, turn]);

  useEffect(() => {
    if (!started || finished.current) return;
    if (status !== "checkmate" && status !== "stalemate") return;
    finished.current = true;
    const result = status === "stalemate" ? "draw" : turn === "w" ? "loss" : "win";
    recordChessGame(tag, result);
    setCoach((prev) => [
      ...prev,
      status === "checkmate"
        ? turn === "w"
          ? "Checkmate — the AI won. Review the move where your king lost cover, then start a new game."
          : "Checkmate — you won. That is the plan working: pieces active, king safe, material converted."
        : "Stalemate — a draw. When you are ahead, always check whether the opponent still has a legal move.",
    ]);
  }, [board, status, tag, turn, started]);

  const startGame = async () => {
    recordChessLesson(tag, lesson.id);
    setStarted(true);
    setBoard(startBoard());
    setTurn("w");
    setSelected(null);
    setHistory([]);
    finished.current = false;
    const opening = localChessLesson(lesson);
    setCoach([opening]);
    try {
      const reply = await run({
        provider: "henderson",
        system:
          "You are a concise chess coach inside The Archive's Learn module. " +
          "Reply in at most four short sentences of plain English. No markdown.",
        prompt: `Give the pre-game lesson for a beginner. Topic: ${lesson.title}. ${lesson.idea} Ask the learner: ${lesson.question}`,
      });
      if (reply?.trim()) setCoach([reply.trim()]);
    } catch {
      /* the local lesson stays on screen */
    }
  };

  const coachAboutMove = async (move: Move, nextBoard: Board, nextTurn: Color) => {
    const balance = materialBalance(nextBoard);
    const local = `You played ${describeMove(move)}. Material now ${balance > 0 ? "+" : ""}${balance} for White (${
      balance > 0 ? "your favour" : balance < 0 ? "the AI's favour" : "level"
    }).`;
    const prompt = `The learner played ${describeMove(move)} on a simplified board. Material balance: ${balance}. It is now ${nextTurn === "w" ? "White" : "Black"} to move. Explain in two sentences why that move helps or hurts the plan to win, then ask one question about how they intend to win next.`;
    setCoach((prev) => [...prev, local]);
    try {
      const reply = await run({
        provider: "henderson",
        system:
          "You are a concise chess coach inside The Archive's Learn module. Two short sentences, then exactly one question. Plain English, no markdown.",
        prompt,
      });
      if (reply?.trim()) setCoach((prev) => [...prev, reply.trim()]);
    } catch {
      /* local line already explains the move */
    }
  };

  const aiReply = (nextBoard: Board) => {
    setThinking(true);
    window.setTimeout(() => {
      const move = pickAiMove(nextBoard, "b", 2);
      if (!move) {
        setThinking(false);
        return;
      }
      setBoard(applyMove(nextBoard, move));
      setHistory((prev) => [...prev, describeMove(move)]);
      setTurn("w");
      setThinking(false);
      setCoach((prev) => [...prev, `AI replies ${describeMove(move)}. Your move — what is the idea?`]);
    }, 320);
  };

  const play = (index: number) => {
    if (!started || thinking || turn !== "w" || status === "checkmate" || status === "stalemate") return;
    if (selected === null) {
      const piece = board[index];
      if (piece && piece.c === "w") setSelected(index);
      return;
    }
    if (selected === index) {
      setSelected(null);
      return;
    }
    const move = legal.find((entry) => entry.to === index);
    if (!move) {
      const piece = board[index];
      setSelected(piece && piece.c === "w" ? index : null);
      return;
    }
    const nextBoard = applyMove(board, move);
    setBoard(nextBoard);
    setSelected(null);
    setTurn("b");
    setHistory((prev) => [...prev, describeMove(move)]);
    recordChessMove(tag);
    void coachAboutMove(move, nextBoard, "b");
    aiReply(nextBoard);
  };

  const askCoach = async () => {
    const text = question.trim();
    if (!text || streaming) return;
    setQuestion("");
    recordCoachMessage(tag);
    setCoach((prev) => [...prev, `You: ${text}`]);
    try {
      const reply = await run({
        provider: "henderson",
        system:
          "You are a chess coach inside The Archive's Learn module. Answer in at most three short sentences of plain English, then ask one guiding question. No markdown.",
        prompt: `Position question: ${text}. Material balance ${materialBalance(board)} (positive favours White). Last moves: ${history.slice(-6).join(", ") || "none yet"}.`,
      });
      setCoach((prev) => [...prev, reply?.trim() || "I could not reach the AI coach — the local notes above still apply."]);
    } catch {
      setCoach((prev) => [
        ...prev,
        `Coach (offline): count material (${materialBalance(board)}), check every piece is defended, and look for a check or a capture before moving.`,
      ]);
    }
  };

  return (
    <div className="space-y-3">
      <section className={cardClass}>
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <BookOpenCheck className="size-4 text-primary" /> Pre-game lesson
        </h2>
        <p className="mt-1 text-xs font-semibold">{lesson.title}</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{lesson.idea}</p>
        <p className="mt-2 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-2 text-xs text-primary">
          {lesson.question}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void startGame()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary"
          >
            <ChessKnight className="size-3.5" /> {started ? "Restart with this lesson" : "Start game"}
          </button>
          <span className="font-mono text-[10px] text-muted-foreground">
            {progress.chessLessons[lesson.id]?.done ? "lesson saved" : "lesson not saved yet"}
          </span>
        </div>
      </section>

      <section className={cardClass}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="size-4 text-primary" /> Board
          </h2>
          <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
            {status}
          </span>
          <span className="ml-auto font-mono text-[10px] text-muted-foreground">
            material {materialBalance(board) > 0 ? "+" : ""}
            {materialBalance(board)}
          </span>
        </div>

        <div className="mt-2 mx-auto grid w-full max-w-sm grid-cols-8 overflow-hidden rounded-lg border border-border">
          {Array.from({ length: 64 }, (_, index) => {
            const row = Math.floor(index / 8);
            const col = index % 8;
            const dark = (row + col) % 2 === 1;
            const isSelected = selected === index;
            const target = legal.some((entry) => entry.to === index);
            return (
              <button
                key={index}
                type="button"
                onClick={() => play(index)}
                aria-label={`${squareName(index)} ${glyph(board, index) || "empty"}`}
                className={cn(
                  "relative grid aspect-square place-items-center text-2xl leading-none transition-colors",
                  dark ? "bg-muted" : "bg-background",
                  isSelected && "ring-2 ring-inset ring-primary",
                  target && "bg-primary/20",
                  started && "cursor-pointer",
                )}
              >
                {glyph(board, index)}
                {target && (
                  <span className="pointer-events-none absolute size-1.5 rounded-full bg-primary" />
                )}
              </button>
            );
          })}
        </div>

        <p className="mt-2 text-center font-mono text-[10px] text-muted-foreground">
          {thinking
            ? "the AI is thinking…"
            : started
              ? turn === "w"
                ? "your move — tap a white piece, then its destination"
                : "the AI moved"
              : "press Start game for the lesson, then play White"}
        </p>
        <p className="mt-1 text-center font-mono text-[9px] text-muted-foreground">
          simplified board · castling and en passant are not offered
        </p>
        {history.length > 0 && (
          <p className="mt-2 break-words rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 font-mono text-[10px] text-muted-foreground">
            {history.join("  ")}
          </p>
        )}
      </section>

      <section className={cardClass}>
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Bot className="size-4 text-primary" /> Coach
        </h2>
        <div className="mt-2 max-h-64 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-background/60 p-2">
          {coach.map((line, index) => (
            <p key={index} className="text-xs leading-5 text-muted-foreground">
              {line}
            </p>
          ))}
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <input
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void askCoach();
            }}
            placeholder="how do I win from here?"
            aria-label="Ask the chess coach"
            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-2 text-xs outline-none focus:border-primary"
          />
          <button
            type="button"
            onClick={() => void askCoach()}
            disabled={streaming}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-2.5 py-2 text-xs font-semibold text-primary disabled:opacity-40"
          >
            {streaming ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
            Ask
          </button>
        </div>
      </section>
    </div>
  );
}

// ── Progress ──────────────────────────────────────────────────────────────

function ProgressReport({
  progress,
  summary,
}: {
  progress: LearnProgress;
  summary: ReturnType<typeof summarize>;
}) {
  const stats = [
    { label: "Morse lessons", value: `${summary.morseDone}/${summary.morseTotal}` },
    { label: "Chess lessons", value: `${summary.chessDone}/${summary.chessTotal}` },
    { label: "Drill accuracy", value: `${summary.accuracy}%` },
    { label: "Games played", value: String(progress.chessGames.played) },
    { label: "Wins", value: String(progress.chessGames.wins) },
    { label: "Morse messages", value: String(progress.morseChat.messages) },
  ];

  return (
    <div className="space-y-3">
      <section className={cardClass}>
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Trophy className="size-4 text-primary" /> Your record
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Saved on this device for this account. A closed daily pass never
          deletes it — reopen Learn on any later day and this is what you return
          to.
        </p>
        <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {stats.map((stat) => (
            <div key={stat.label} className="rounded-lg border border-border bg-background/60 p-2">
              <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                {stat.label}
              </p>
              <p className="mt-0.5 text-lg font-black text-primary">{stat.value}</p>
            </div>
          ))}
        </div>
      </section>

      <section className={cardClass}>
        <h2 className="text-sm font-semibold">Milestones</h2>
        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {MILESTONES.map((milestone) => {
            const earned = progress.milestones.includes(milestone.id);
            return (
              <li
                key={milestone.id}
                className={cn(
                  "rounded-lg border px-2.5 py-2",
                  earned ? "border-emerald-400/40 bg-emerald-400/10" : "border-border",
                )}
              >
                <p className="flex items-center gap-1.5 text-xs font-semibold">
                  {earned ? (
                    <Check className="size-3.5 text-emerald-300" />
                  ) : (
                    <Milestone className="size-3.5 text-muted-foreground" />
                  )}
                  {milestone.label}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{milestone.hint}</p>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 font-mono text-[10px] text-muted-foreground">
          {progress.lastActiveAt
            ? `last active ${new Date(progress.lastActiveAt).toLocaleString()}`
            : "no activity recorded yet"}
        </p>
      </section>
    </div>
  );
}
