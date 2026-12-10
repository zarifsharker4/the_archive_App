import {
  BookOpen,
  Check,
  Copy,
  Dices,
  FileQuestion,
  Link2,
  Plus,
  RotateCcw,
  ScrollText,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * THE TABLE — a real tabletop D&D board on The Grid.
 *
 * This is a faithful copy of the pen-and-paper game, not a generated adventure:
 * ability scores with computed modifiers, saving throws, skills, AC, HP, a turn
 * order with rounds and action economy, a free-form encounter/scene log, and a
 * full polyhedral dice roller that writes every result into the session log.
 *
 * Strictly no AI. There is no model call anywhere in this file: every score,
 * roll, turn and note comes from the people at the table.
 *
 * Everything is device-local (localStorage). The invite link carries a snapshot
 * of the session in its own fragment, so a friend can open it, type a name and
 * join without an account.
 */

type AbilityKey = "str" | "dex" | "con" | "int" | "wis" | "cha";

const ABILITIES: { key: AbilityKey; label: string; short: string }[] = [
  { key: "str", label: "Strength", short: "STR" },
  { key: "dex", label: "Dexterity", short: "DEX" },
  { key: "con", label: "Constitution", short: "CON" },
  { key: "int", label: "Intelligence", short: "INT" },
  { key: "wis", label: "Wisdom", short: "WIS" },
  { key: "cha", label: "Charisma", short: "CHA" },
];

const SKILLS: { key: string; label: string; ability: AbilityKey }[] = [
  { key: "acrobatics", label: "Acrobatics", ability: "dex" },
  { key: "animal", label: "Animal Handling", ability: "wis" },
  { key: "arcana", label: "Arcana", ability: "int" },
  { key: "athletics", label: "Athletics", ability: "str" },
  { key: "deception", label: "Deception", ability: "cha" },
  { key: "history", label: "History", ability: "int" },
  { key: "insight", label: "Insight", ability: "wis" },
  { key: "intimidation", label: "Intimidation", ability: "cha" },
  { key: "investigation", label: "Investigation", ability: "int" },
  { key: "medicine", label: "Medicine", ability: "wis" },
  { key: "nature", label: "Nature", ability: "int" },
  { key: "perception", label: "Perception", ability: "wis" },
  { key: "performance", label: "Performance", ability: "cha" },
  { key: "persuasion", label: "Persuasion", ability: "cha" },
  { key: "religion", label: "Religion", ability: "int" },
  { key: "sleight", label: "Sleight of Hand", ability: "dex" },
  { key: "stealth", label: "Stealth", ability: "dex" },
  { key: "survival", label: "Survival", ability: "wis" },
];

type DieFace = 4 | 6 | 8 | 10 | 12 | 20 | 100;
const DICE: DieFace[] = [4, 6, 8, 10, 12, 20, 100];

interface Character {
  name: string;
  klass: string;
  level: number;
  role: "Player" | "DM";
  abilities: Record<AbilityKey, number>;
  profBonus: number;
  ac: number;
  hpMax: number;
  hpCurrent: number;
  hpTemp: number;
  speed: number;
  initiativeBonus: number;
  conditions: string;
  notes: string;
  inventory: string;
  saves: Partial<Record<AbilityKey, boolean>>;
  skills: Record<string, boolean>;
}

interface TablePlayer {
  id: string;
  name: string;
  initiative: number;
  isDm: boolean;
}

interface LogEntry {
  id: string;
  at: number;
  kind: "roll" | "action" | "system";
  text: string;
}

interface Session {
  version: 1;
  code: string;
  campaign: string;
  scene: string;
  round: number;
  turnIndex: number;
  players: TablePlayer[];
  log: LogEntry[];
  character: Character;
  actionsUsed: { action: boolean; bonus: boolean; reaction: boolean; movement: boolean };
  seenNotes: boolean;
}

const STORAGE_PREFIX = "archive.dnd.v1:";
const NOTE_KEY = "archive.dnd.notes.v1:";

function newId(prefix: string): string {
  try {
    return `${prefix}_${crypto.randomUUID()}`;
  } catch {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

function emptyCharacter(): Character {
  return {
    name: "",
    klass: "",
    level: 1,
    role: "Player",
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    profBonus: 2,
    ac: 10,
    hpMax: 10,
    hpCurrent: 10,
    hpTemp: 0,
    speed: 30,
    initiativeBonus: 0,
    conditions: "",
    notes: "",
    inventory: "",
    saves: {},
    skills: {},
  };
}

function emptySession(code = "local"): Session {
  return {
    version: 1,
    code,
    campaign: "",
    scene: "",
    round: 1,
    turnIndex: 0,
    players: [],
    log: [],
    character: emptyCharacter(),
    actionsUsed: { action: false, bonus: false, reaction: false, movement: false },
    seenNotes: false,
  };
}

function modifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

function signed(value: number): string {
  return value >= 0 ? `+${value}` : `${value}`;
}

function sanitize(raw: unknown): Session | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<Session>;
  const base = emptySession(typeof row.code === "string" ? row.code : "local");
  const character = { ...base.character, ...(row.character ?? {}) } as Character;
  character.abilities = {
    ...base.character.abilities,
    ...((row.character?.abilities ?? {}) as Record<AbilityKey, number>),
  };
  return {
    ...base,
    campaign: String(row.campaign ?? "").slice(0, 80),
    scene: String(row.scene ?? "").slice(0, 4000),
    round: Number.isFinite(row.round) ? Math.max(1, Number(row.round)) : 1,
    turnIndex: Number.isFinite(row.turnIndex) ? Math.max(0, Number(row.turnIndex)) : 0,
    players: Array.isArray(row.players)
      ? row.players
          .filter((p): p is TablePlayer => !!p && typeof p === "object")
          .slice(0, 24)
          .map((p) => ({
            id: String(p.id ?? newId("p")),
            name: String(p.name ?? "Player").slice(0, 40),
            initiative: Number.isFinite(p.initiative) ? Number(p.initiative) : 0,
            isDm: p.isDm === true,
          }))
      : [],
    log: Array.isArray(row.log)
      ? row.log
          .filter((l): l is LogEntry => !!l && typeof l === "object")
          .slice(-200)
          .map((l) => ({
            id: String(l.id ?? newId("log")),
            at: Number.isFinite(l.at) ? Number(l.at) : Date.now(),
            kind: l.kind === "roll" || l.kind === "action" ? l.kind : "system",
            text: String(l.text ?? "").slice(0, 400),
          }))
      : [],
    character,
    actionsUsed: {
      action: row.actionsUsed?.action === true,
      bonus: row.actionsUsed?.bonus === true,
      reaction: row.actionsUsed?.reaction === true,
      movement: row.actionsUsed?.movement === true,
    },
    seenNotes: row.seenNotes === true,
  };
}

function sessionKey(code: string): string {
  return STORAGE_PREFIX + (code.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40) || "local");
}

function readSession(code: string): Session {
  try {
    const raw = localStorage.getItem(sessionKey(code));
    if (!raw) return emptySession(code);
    return sanitize(JSON.parse(raw)) ?? emptySession(code);
  } catch {
    return emptySession(code);
  }
}

function writeSession(session: Session): void {
  try {
    localStorage.setItem(sessionKey(session.code), JSON.stringify(session));
  } catch {
    /* storage blocked: the session still works in memory */
  }
}

function encodeSession(session: Session): string {
  const json = JSON.stringify({ ...session, seenNotes: true });
  return btoa(unescape(encodeURIComponent(json)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decodeSession(value: string): Session | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(escape(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4))));
    return sanitize(JSON.parse(json));
  } catch {
    return null;
  }
}

/** Every reading of the rules lives in this one panel. */
const RULES: { title: string; lines: string[] }[] = [
  {
    title: "The table",
    lines: [
      "One person is the Dungeon Master (DM). Everyone else runs one character.",
      "The DM describes the scene, the players say what they try, and the dice decide when the result is uncertain.",
      "No AI is involved anywhere: there is no automatic DM, no bot player and no generated text.",
    ],
  },
  {
    title: "Ability scores & modifiers",
    lines: [
      "Six abilities: STR, DEX, CON, INT, WIS, CHA. Scores usually sit between 8 and 18.",
      "Modifier = floor((score − 10) / 2). A 10–11 is +0, a 16 is +3, an 8 is −1.",
      "Proficiency bonus starts at +2 and rises with level: +3 at 5, +4 at 9, +5 at 13, +6 at 17.",
    ],
  },
  {
    title: "Checks, saves and attacks",
    lines: [
      "Roll d20 + ability modifier (+ proficiency if trained). Meet or beat the DC to succeed.",
      "Typical DCs: 10 easy, 15 medium, 20 hard, 25 very hard, 30 nearly impossible.",
      "Saving throws work the same way; tick the save box for the two your class grants.",
      "Attack: d20 + modifier + proficiency against Armor Class. Advantage rolls two d20 and keeps the higher.",
    ],
  },
  {
    title: "Your turn",
    lines: [
      "Each turn gives one Action, one Bonus Action, one Reaction (any time before your next turn) and movement up to your speed.",
      "Use the action economy row to tick what you spent — it resets when you press Next turn.",
      "Initiative: roll d20 + DEX modifier at the start of combat. Highest goes first and the order repeats each round.",
    ],
  },
  {
    title: "Hit points",
    lines: [
      "Hit Points show current / maximum, plus temporary HP that is spent first.",
      "At 0 HP a character falls unconscious and starts death saving throws: 3 successes stabilise, 3 failures mean death.",
      "A short rest spends Hit Dice; a long rest restores HP and half your Hit Dice.",
    ],
  },
  {
    title: "Dice",
    lines: [
      "d4, d6, d8, d10, d12, d20 for attacks and saves, d100 for percentile rolls.",
      "Add a modifier for ability, proficiency or a spell. Every roll is written into the session log.",
      "Advantage and disadvantage roll two d20 and keep the higher or lower result.",
    ],
  },
  {
    title: "Invite your table",
    lines: [
      "Press Share invite to copy a link. Paste it into any chat or social app.",
      "A friend opens the link, types a player name and joins — no account is needed.",
      "The link carries a snapshot of the board, so the recipient sees the same campaign, scene and turn order.",
    ],
  },
];

function RulesSheet({ onClose }: { onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="D&D notes and rules"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-2 sm:items-center sm:p-6"
    >
      <div className="archive-scroll max-h-[90dvh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border border-primary/40 bg-[#0a0407] p-4 text-[#f6e9ea] shadow-xl sm:p-6">
        <div className="flex items-start gap-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
            <BookOpen className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-black tracking-tight">Notes · How to play</h2>
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-primary/80">
              pen & paper rules · human table only
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notes"
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {RULES.map((block) => (
            <section key={block.title} className="rounded-xl border border-border/70 bg-background/40 p-3">
              <h3 className="font-mono text-[10px] uppercase tracking-[0.24em] text-primary">
                {block.title}
              </h3>
              <ul className="mt-1.5 space-y-1">
                {block.lines.map((line) => (
                  <li key={line} className="text-[12px] leading-5 text-[#d9c6c9]">
                    • {line}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90"
        >
          Got it — to the table
        </button>
      </div>
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min = 0,
  max = 999,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="block">
      <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
        {label}
      </span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={(event) => {
          const next = Number(event.target.value);
          onChange(Number.isFinite(next) ? Math.min(max, Math.max(min, next)) : min);
        }}
        className="mt-0.5 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-center font-mono text-sm outline-none focus:border-primary/70"
      />
    </label>
  );
}

export function DnDTable({ publicJoin = false }: { publicJoin?: boolean }) {
  const [session, setSession] = useState<Session>(() => emptySession());
  const [hydrated, setHydrated] = useState(false);
  const [tab, setTab] = useState<"sheet" | "table" | "dice" | "log">("sheet");
  const [notesOpen, setNotesOpen] = useState(false);
  const [joinName, setJoinName] = useState("");
  const [joinCode, setJoinCode] = useState<string | null>(null);
  const [die, setDie] = useState<DieFace>(20);
  const [count, setCount] = useState(1);
  const [bonus, setBonus] = useState(0);
  const [mode, setMode] = useState<"normal" | "advantage" | "disadvantage">("normal");
  const [rollResult, setRollResult] = useState<string | null>(null);
  const [playerName, setPlayerName] = useState("");
  const [playerInit, setPlayerInit] = useState(10);
  const [sceneDraft, setSceneDraft] = useState("");
  const copyRef = useRef<HTMLButtonElement>(null);

  // Load the local session, or import a snapshot carried by an invite link.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const snapshot = params.get("s");
    const code = params.get("code") ?? "local";
    if (snapshot) {
      const imported = decodeSession(snapshot);
      if (imported) {
        const next: Session = { ...imported, code };
        setSession(next);
        writeSession(next);
        setJoinCode(code);
        setHydrated(true);
        return;
      }
    }
    const stored = readSession(code);
    setSession(stored);
    setSceneDraft(stored.scene);
    setHydrated(true);
  }, []);

  // First visit → the notes panel opens by itself, once per device.
  useEffect(() => {
    if (!hydrated) return;
    try {
      if (localStorage.getItem(NOTE_KEY) !== "1") setNotesOpen(true);
    } catch {
      setNotesOpen(true);
    }
  }, [hydrated]);

  const persist = (next: Session) => {
    setSession(next);
    writeSession(next);
  };

  const patch = (change: Partial<Session>) => persist({ ...session, ...change });
  const patchCharacter = (change: Partial<Character>) =>
    persist({ ...session, character: { ...session.character, ...change } });

  const log = (kind: LogEntry["kind"], text: string) =>
    ({
      id: newId("log"),
      at: Date.now(),
      kind,
      text,
    }) satisfies LogEntry;

  const closeNotes = () => {
    setNotesOpen(false);
    try {
      localStorage.setItem(NOTE_KEY, "1");
    } catch {
      /* ignore */
    }
    if (!session.seenNotes) patch({ seenNotes: true });
  };

  const roll = () => {
    const rolls: number[] = [];
    const times = mode === "normal" ? count : count * 2;
    for (let index = 0; index < times; index += 1) {
      rolls.push(1 + Math.floor(Math.random() * die));
    }
    let kept = rolls;
    if (mode !== "normal") {
      // A pair of d20s per roll: keep the higher (advantage) or lower.
      kept = [];
      for (let index = 0; index < rolls.length; index += 2) {
        const a = rolls[index];
        const b = rolls[index + 1] ?? a;
        kept.push(mode === "advantage" ? Math.max(a, b) : Math.min(a, b));
      }
    }
    const total = kept.reduce((sum, value) => sum + value, 0) + bonus;
    const label =
      `${count}d${die}${bonus ? signed(bonus) : ""}` +
      (mode === "normal" ? "" : ` ${mode}`) +
      ` → ${kept.join(" + ")}${bonus ? signed(bonus) : ""} = ${total}`;
    setRollResult(label);
    patch({
      log: [...session.log, log("roll", `${session.character.name || "Someone"} rolled ${label}`)].slice(-200),
    });
  };

  const sortedPlayers = useMemo(
    () => [...session.players].sort((a, b) => b.initiative - a.initiative),
    [session.players],
  );
  const activePlayer = sortedPlayers[session.turnIndex] ?? null;

  const nextTurn = () => {
    if (sortedPlayers.length === 0) return;
    const nextIndex = (session.turnIndex + 1) % sortedPlayers.length;
    const round = nextIndex === 0 ? session.round + 1 : session.round;
    patch({
      turnIndex: nextIndex,
      round,
      actionsUsed: { action: false, bonus: false, reaction: false, movement: false },
      log: [
        ...session.log,
        log(
          "system",
          `Round ${round} · ${sortedPlayers[nextIndex]?.name ?? "next"} is up`,
        ),
      ].slice(-200),
    });
  };

  const shareInvite = async () => {
    const url = new URL(window.location.origin + "/dnd");
    url.searchParams.set("code", session.code);
    url.searchParams.set("s", encodeSession(session));
    const link = url.toString();
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Invite link copied", {
        description: "Paste it into any chat or social app. No account is needed to join.",
      });
    } catch {
      window.prompt("Copy this invite link:", link);
    }
    patch({
      log: [...session.log, log("system", "Invite link generated for the table")].slice(-200),
    });
  };

  const join = () => {
    const name = joinName.trim().slice(0, 40);
    if (!name) {
      toast.error("Enter your player or guest name to join.");
      return;
    }
    const player: TablePlayer = {
      id: newId("p"),
      name,
      initiative: 10 + modifier(session.character.abilities.dex),
      isDm: false,
    };
    patch({
      players: [...session.players, player],
      log: [...session.log, log("system", `${name} joined the table as a guest`)].slice(-200),
    });
    setJoinCode(null);
    setJoinName("");
    setTab("table");
    toast.success(`Welcome to the table, ${name}`);
  };

  const addPlayer = () => {
    const name = playerName.trim().slice(0, 40);
    if (!name) return;
    patch({
      players: [...session.players, { id: newId("p"), name, initiative: playerInit, isDm: false }],
      log: [...session.log, log("system", `${name} joined the turn order at ${playerInit}`)].slice(-200),
    });
    setPlayerName("");
  };

  const character = session.character;
  const dexMod = modifier(character.abilities.dex);
  const passivePerception = 10 + modifier(character.abilities.wis) + (character.skills.perception ? character.profBonus : 0);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 pb-10">
      {notesOpen && <RulesSheet onClose={closeNotes} />}

      <header className="flex flex-wrap items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <Dices className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-black tracking-tight">Dungeons &amp; Dragons</h1>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            The real tabletop game: character sheets, initiative, action economy
            and every polyhedral die. Free for everyone, no coins, no AI.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setNotesOpen(true)}
            title="Notes · Rules & How to play"
            aria-label="Open the notes and rules"
            className="grid size-9 cursor-pointer place-items-center rounded-lg border border-primary/50 bg-primary/10 text-primary transition-colors hover:bg-primary/20"
          >
            <FileQuestion className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => void shareInvite()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
          >
            <Link2 className="size-3.5" /> Share invite
          </button>
          <button
            ref={copyRef}
            type="button"
            onClick={() => {
              const url = new URL(window.location.origin + "/dnd");
              url.searchParams.set("code", session.code);
              url.searchParams.set("s", encodeSession(session));
              void navigator.clipboard
                ?.writeText(url.toString())
                .then(() => toast.success("Invite link copied"))
                .catch(() => window.prompt("Copy this invite link:", url.toString()));
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-2 font-mono text-[10px] uppercase tracking-widest text-primary transition-colors hover:bg-primary/20"
          >
            <Copy className="size-3.5" /> Copy link
          </button>
        </div>
      </header>

      {joinCode && (
        <section className="rounded-2xl border border-primary/50 bg-primary/5 p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Users className="size-4 text-primary" /> Join this table
          </h2>
          <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
            You opened an invite. Type the name the table should see — an
            account is not needed.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              value={joinName}
              onChange={(event) => setJoinName(event.target.value.slice(0, 40))}
              placeholder="Player or guest name"
              aria-label="Your player name"
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
            />
            <button
              type="button"
              onClick={join}
              className="cursor-pointer rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90"
            >
              Join the table
            </button>
            <button
              type="button"
              onClick={() => setJoinCode(null)}
              className="cursor-pointer rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground"
            >
              Later
            </button>
          </div>
        </section>
      )}

      {publicJoin && (
        <p className="rounded-xl border border-border/70 bg-background/50 px-3 py-2 font-mono text-[10px] leading-5 text-muted-foreground">
          Public table · nothing here needs an account. The board stays on this
          device, and the invite link carries its snapshot.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 rounded-2xl border border-border bg-card/40 p-2 sm:grid-cols-4">
        <label className="block sm:col-span-2">
          <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
            campaign
          </span>
          <input
            value={session.campaign}
            onChange={(event) => patch({ campaign: event.target.value.slice(0, 80) })}
            placeholder="Curse of the Rift"
            className="mt-0.5 w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary/70"
          />
        </label>
        <label className="block">
          <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
            session code
          </span>
          <input
            value={session.code}
            onChange={(event) =>
              patch({ code: event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 20) || "local" })
            }
            className="mt-0.5 w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-sm outline-none focus:border-primary/70"
          />
        </label>
        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-lg border border-border bg-background px-2 py-1 text-center">
            <p className="font-mono text-[8px] uppercase tracking-widest text-muted-foreground">round</p>
            <p className="font-mono text-lg font-bold">{session.round}</p>
          </div>
          <div className="rounded-lg border border-border bg-background px-2 py-1 text-center">
            <p className="font-mono text-[8px] uppercase tracking-widest text-muted-foreground">turn</p>
            <p className="truncate font-mono text-xs font-bold">
              {activePlayer?.name ?? "—"}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1.5" role="tablist" aria-label="D&D views">
        {([
          ["sheet", "Sheet", ScrollText],
          ["table", "Table", Users],
          ["dice", "Dice", Dices],
          ["log", "Log", BookOpen],
        ] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "archive-tap flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-[11px] font-semibold transition-colors",
              tab === key
                ? "border-primary/60 bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:border-primary/40",
            )}
          >
            <Icon className="size-3.5" /> {label}
          </button>
        ))}
      </div>

      {tab === "sheet" && (
        <section className="space-y-3 rounded-2xl border border-border bg-card/40 p-3 sm:p-4">
          <div className="grid gap-2 sm:grid-cols-4">
            <label className="block sm:col-span-2">
              <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                character
              </span>
              <input
                value={character.name}
                onChange={(event) => patchCharacter({ name: event.target.value.slice(0, 40) })}
                placeholder="Name"
                className="mt-0.5 w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary/70"
              />
            </label>
            <label className="block">
              <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                class
              </span>
              <input
                value={character.klass}
                onChange={(event) => patchCharacter({ klass: event.target.value.slice(0, 40) })}
                placeholder="Fighter"
                className="mt-0.5 w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary/70"
              />
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <NumberField label="level" value={character.level} min={1} max={20} onChange={(level) => patchCharacter({ level })} />
              <label className="block">
                <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">role</span>
                <select
                  value={character.role}
                  onChange={(event) => patchCharacter({ role: event.target.value === "DM" ? "DM" : "Player" })}
                  className="mt-0.5 w-full rounded-lg border border-border bg-background px-1.5 py-1.5 text-sm outline-none focus:border-primary/70"
                >
                  <option value="Player">Player</option>
                  <option value="DM">DM</option>
                </select>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {ABILITIES.map((ability) => (
              <div key={ability.key} className="rounded-xl border border-border bg-background/60 p-2 text-center">
                <p className="font-mono text-[9px] uppercase tracking-widest text-primary">{ability.short}</p>
                <input
                  type="number"
                  value={character.abilities[ability.key]}
                  min={1}
                  max={30}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    patchCharacter({
                      abilities: {
                        ...character.abilities,
                        [ability.key]: Number.isFinite(next) ? Math.min(30, Math.max(1, next)) : 10,
                      },
                    });
                  }}
                  aria-label={ability.label}
                  className="mt-0.5 w-full rounded-md border border-border bg-background px-1 py-0.5 text-center font-mono text-base font-bold outline-none focus:border-primary/70"
                />
                <p className="font-mono text-[11px] text-muted-foreground">
                  {signed(modifier(character.abilities[ability.key]))}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <NumberField label="AC" value={character.ac} onChange={(ac) => patchCharacter({ ac })} />
            <NumberField label="HP now" value={character.hpCurrent} onChange={(hpCurrent) => patchCharacter({ hpCurrent })} />
            <NumberField label="HP max" value={character.hpMax} onChange={(hpMax) => patchCharacter({ hpMax })} />
            <NumberField label="temp HP" value={character.hpTemp} onChange={(hpTemp) => patchCharacter({ hpTemp })} />
            <NumberField label="prof bonus" value={character.profBonus} max={9} onChange={(profBonus) => patchCharacter({ profBonus })} />
            <NumberField label="speed ft" value={character.speed} max={200} onChange={(speed) => patchCharacter({ speed })} />
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <NumberField label="initiative bonus" value={character.initiativeBonus} min={-10} max={20} onChange={(initiativeBonus) => patchCharacter({ initiativeBonus })} />
            <div className="rounded-lg border border-border bg-background px-2 py-1 text-center">
              <p className="font-mono text-[8px] uppercase tracking-widest text-muted-foreground">initiative</p>
              <p className="font-mono text-base font-bold">{signed(dexMod + character.initiativeBonus)}</p>
            </div>
            <div className="rounded-lg border border-border bg-background px-2 py-1 text-center">
              <p className="font-mono text-[8px] uppercase tracking-widest text-muted-foreground">passive perception</p>
              <p className="font-mono text-base font-bold">{passivePerception}</p>
            </div>
            <div className="rounded-lg border border-border bg-background px-2 py-1 text-center">
              <p className="font-mono text-[8px] uppercase tracking-widest text-muted-foreground">proficiency</p>
              <p className="font-mono text-base font-bold">{signed(character.profBonus)}</p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-background/40 p-2.5">
              <p className="font-mono text-[9px] uppercase tracking-widest text-primary">saving throws</p>
              <ul className="mt-1.5 grid grid-cols-2 gap-1">
                {ABILITIES.map((ability) => (
                  <li key={ability.key}>
                    <label className="flex items-center gap-1.5 text-[11px]">
                      <input
                        type="checkbox"
                        checked={!!character.saves[ability.key]}
                        onChange={(event) =>
                          patchCharacter({
                            saves: { ...character.saves, [ability.key]: event.target.checked },
                          })
                        }
                        className="size-3.5 accent-[var(--primary)]"
                      />
                      <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                        {ability.short}
                      </span>
                      <span className="ml-auto font-mono">
                        {signed(
                          modifier(character.abilities[ability.key]) +
                            (character.saves[ability.key] ? character.profBonus : 0),
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-border bg-background/40 p-2.5">
              <p className="font-mono text-[9px] uppercase tracking-widest text-primary">skills · tick to train</p>
              <ul className="archive-scroll mt-1.5 max-h-52 space-y-0.5 overflow-y-auto overscroll-contain pr-1">
                {SKILLS.map((skill) => (
                  <li key={skill.key}>
                    <label className="flex items-center gap-1.5 text-[11px]">
                      <input
                        type="checkbox"
                        checked={!!character.skills[skill.key]}
                        onChange={(event) =>
                          patchCharacter({
                            skills: { ...character.skills, [skill.key]: event.target.checked },
                          })
                        }
                        className="size-3.5 accent-[var(--primary)]"
                      />
                      <span className="truncate">{skill.label}</span>
                      <span className="ml-auto font-mono text-muted-foreground">
                        {skill.ability.toUpperCase()}
                      </span>
                      <span className="w-7 text-right font-mono">
                        {signed(
                          modifier(character.abilities[skill.ability]) +
                            (character.skills[skill.key] ? character.profBonus : 0),
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">conditions</span>
              <input
                value={character.conditions}
                onChange={(event) => patchCharacter({ conditions: event.target.value.slice(0, 200) })}
                placeholder="Prone · poisoned · concentrating"
                className="mt-0.5 w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary/70"
              />
            </label>
            <label className="block">
              <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">inventory &amp; equipment</span>
              <textarea
                value={character.inventory}
                onChange={(event) => patchCharacter({ inventory: event.target.value.slice(0, 2000) })}
                rows={2}
                placeholder="Longsword, shield, 10 gp…"
                className="mt-0.5 w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary/70"
              />
            </label>
          </div>

          <label className="block">
            <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">character notes</span>
            <textarea
              value={character.notes}
              onChange={(event) => patchCharacter({ notes: event.target.value.slice(0, 2000) })}
              rows={3}
              placeholder="Bonds, ideals, backstory, spell slots…"
              className="mt-0.5 w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary/70"
            />
          </label>
        </section>
      )}

      {tab === "table" && (
        <section className="space-y-3">
          <div className="rounded-2xl border border-border bg-card/40 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-bold">
                <Users className="size-4 text-primary" /> Turn order
              </h2>
              <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                round {session.round}
              </span>
              <button
                type="button"
                onClick={nextTurn}
                disabled={sortedPlayers.length === 0}
                className="ml-auto cursor-pointer rounded-lg border border-primary/60 bg-primary/10 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
              >
                Next turn
              </button>
            </div>

            {sortedPlayers.length === 0 ? (
              <p className="mt-2 rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] text-muted-foreground">
                No one in the order yet. Add the players below, or invite friends.
              </p>
            ) : (
              <ol className="mt-2 space-y-1.5">
                {sortedPlayers.map((player, index) => (
                  <li
                    key={player.id}
                    className={cn(
                      "flex items-center gap-2 rounded-xl border px-2.5 py-2",
                      index === session.turnIndex
                        ? "border-primary/60 bg-primary/10"
                        : "border-border bg-background/40",
                    )}
                  >
                    <span className="grid size-6 shrink-0 place-items-center rounded-md border border-border font-mono text-[10px]">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                      {player.name} {player.isDm && <span className="font-mono text-[9px] text-primary">DM</span>}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      init {player.initiative}
                    </span>
                    {index === session.turnIndex && (
                      <span className="rounded-full bg-primary px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-widest text-primary-foreground">
                        up
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        patch({ players: session.players.filter((row) => row.id !== player.id) })
                      }
                      aria-label={`Remove ${player.name}`}
                      className="cursor-pointer rounded-md border border-border p-1 text-muted-foreground transition-colors hover:text-destructive"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </li>
                ))}
              </ol>
            )}

            <div className="mt-2 grid gap-1.5 sm:grid-cols-3">
              <input
                value={playerName}
                onChange={(event) => setPlayerName(event.target.value.slice(0, 40))}
                placeholder="Player name"
                aria-label="New player name"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary/70"
              />
              <input
                type="number"
                value={playerInit}
                onChange={(event) => setPlayerInit(Number(event.target.value) || 0)}
                aria-label="Initiative"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-sm outline-none focus:border-primary/70"
              />
              <button
                type="button"
                onClick={addPlayer}
                className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
              >
                <Plus className="size-3.5" /> Add player
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card/40 p-3">
            <h2 className="font-mono text-[9px] uppercase tracking-widest text-primary">
              action economy · {activePlayer?.name ?? "nobody is up"}
            </h2>
            <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {([
                ["action", "Action"],
                ["bonus", "Bonus"],
                ["reaction", "Reaction"],
                ["movement", "Movement"],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() =>
                    patch({
                      actionsUsed: { ...session.actionsUsed, [key]: !session.actionsUsed[key] },
                    })
                  }
                  aria-pressed={session.actionsUsed[key]}
                  className={cn(
                    "archive-tap flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[11px] font-semibold transition-colors",
                    session.actionsUsed[key]
                      ? "border-primary/60 bg-primary/15 text-primary"
                      : "border-border text-muted-foreground",
                  )}
                >
                  {session.actionsUsed[key] && <Check className="size-3" />}
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card/40 p-3">
            <h2 className="font-mono text-[9px] uppercase tracking-widest text-primary">
              encounter &amp; board state
            </h2>
            <textarea
              value={sceneDraft}
              onChange={(event) => setSceneDraft(event.target.value.slice(0, 4000))}
              rows={4}
              placeholder="Positions, terrain, map notes: &#10;A1 Fighter · B3 Goblin · altar in the north corner"
              className="mt-1.5 w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary/70"
            />
            <div className="mt-1.5 flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  patch({ scene: sceneDraft });
                  toast.success("Board state saved");
                }}
                className="cursor-pointer rounded-lg border border-primary/60 bg-primary/10 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-primary transition-colors hover:bg-primary/20"
              >
                Save board
              </button>
              <button
                type="button"
                onClick={() =>
                  patch({
                    log: [...session.log, log("action", `Board: ${sceneDraft.slice(0, 200)}`)].slice(-200),
                  })
                }
                className="cursor-pointer rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
              >
                Log this state
              </button>
              <span className="ml-auto font-mono text-[9px] text-muted-foreground">
                saved: {session.scene ? "yes" : "nothing yet"}
              </span>
            </div>
          </div>
        </section>
      )}

      {tab === "dice" && (
        <section className="space-y-3 rounded-2xl border border-border bg-card/40 p-3 sm:p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-bold">
            <Dices className="size-4 text-primary" /> Dice
          </h2>
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
            {DICE.map((face) => (
              <button
                key={face}
                type="button"
                onClick={() => setDie(face)}
                aria-pressed={die === face}
                className={cn(
                  "archive-tap rounded-xl border py-2 font-mono text-xs font-bold transition-colors",
                  die === face
                    ? "border-primary/60 bg-primary/15 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/40",
                )}
              >
                d{face}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <NumberField label="count" value={count} min={1} max={20} onChange={setCount} />
            <NumberField label="modifier" value={bonus} min={-20} max={40} onChange={setBonus} />
            <label className="block">
              <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">mode</span>
              <select
                value={mode}
                onChange={(event) => setMode(event.target.value as typeof mode)}
                className="mt-0.5 w-full rounded-lg border border-border bg-background px-1.5 py-1.5 text-sm outline-none focus:border-primary/70"
              >
                <option value="normal">normal</option>
                <option value="advantage">advantage</option>
                <option value="disadvantage">disadvantage</option>
              </select>
            </label>
          </div>

          <button
            type="button"
            onClick={roll}
            className="w-full cursor-pointer rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90"
          >
            Roll {count}d{die}
            {bonus ? signed(bonus) : ""}
            {mode === "normal" ? "" : ` · ${mode}`}
          </button>

          {rollResult && (
            <p className="rounded-xl border border-primary/40 bg-primary/5 px-3 py-2.5 text-center font-mono text-sm">
              {rollResult}
            </p>
          )}
        </section>
      )}

      {tab === "log" && (
        <section className="rounded-2xl border border-border bg-card/40 p-3">
          <div className="flex items-center gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-bold">
              <ScrollText className="size-4 text-primary" /> Session log
            </h2>
            <button
              type="button"
              onClick={() => patch({ log: [] })}
              className="ml-auto cursor-pointer rounded-lg border border-border px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-destructive"
            >
              Clear
            </button>
          </div>
          {session.log.length === 0 ? (
            <p className="mt-2 rounded-lg border border-dashed border-border px-3 py-6 text-center text-[11px] text-muted-foreground">
              Nothing logged yet. Rolls, joins and board states land here.
            </p>
          ) : (
            <ul className="archive-scroll mt-2 max-h-80 space-y-1 overflow-y-auto overscroll-contain pr-1">
              {[...session.log].reverse().map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-start gap-2 rounded-lg border border-border/70 bg-background/40 px-2.5 py-1.5"
                >
                  <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                    {new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 text-[12px] leading-5",
                      entry.kind === "roll" ? "font-mono text-primary" : "",
                    )}
                  >
                    {entry.text}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (!window.confirm("Start a fresh session? The sheet and log on this device are reset.")) return;
            persist({ ...emptySession(session.code), seenNotes: true });
            setSceneDraft("");
            toast.success("Fresh session started");
          }}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-destructive"
        >
          <RotateCcw className="size-3.5" /> New session
        </button>
        <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
          human table only · no AI · free
        </p>
      </div>
    </div>
  );
}
