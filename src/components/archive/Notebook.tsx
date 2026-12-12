import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  Clipboard,
  Download,
  Info,
  Languages,
  Loader2,
  Mic,
  MicOff,
  NotebookPen,
  Pin,
  PinOff,
  Plus,
  Search,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useAiStream } from "@/hooks/use-ai-stream";
import {
  NOTEBOOK_AI_MAX_CHARS,
  NOTEBOOK_AI_SYSTEM,
  buildAnalyzePrompt,
  cleanAnalyzeReply,
} from "@/lib/notebook-ai";
import { clearDraft, readDraft, writeDraft } from "@/lib/notebook-cache";
import {
  DEFAULT_SPEECH_LANGUAGES,
  SPEECH_LANGUAGES,
  hasSpeechRecognition,
  readQuickLanguages,
  speechLanguage,
  speechLanguageChip,
  speechPackGuide,
  writeQuickLanguages,
} from "@/lib/speech-languages";
import { appendTranscript, visibleInterim } from "@/lib/transcript";
import { formatTranscript } from "@/components/archive/VoiceNotebook";
import { downloadBlob } from "@/lib/pdf";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * NOTEBOOK — the free, everyday notebook on The Grid.
 *
 * It supersedes the hidden Pro-only Voice Notebook: a phone-style note list and
 * a distraction-free editor (title, body, tags, pin, search, copy, export,
 * delete) with instant autosave to Convex, plus:
 *
 *   • voice dictation via the Web Speech API — English and Bangla by default,
 *     with any locale addable from the catalogue;
 *   • "Analyze / Fix with AI", routed through The Archive's System-Wide AI
 *     (`/ai/stream`), which repairs garbled dictation, spelling, grammar and
 *     punctuation in the note's own language and shows the result for review
 *     before anything is applied.
 *
 * There is no ad gate and no Pro check anywhere on this screen.
 */

// ── Dictation ──────────────────────────────────────────────────────────────

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [i: number]: { isFinal: boolean; 0: { transcript: string }; length: number };
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** One dictation session per gesture, auto-restarting like the Pro recorder. */
function useDictation({
  lang,
  onFinal,
}: {
  lang: string;
  onFinal: (segment: string) => void;
}) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [languageIssue, setLanguageIssue] = useState<string | null>(null);
  const supported = useMemo(() => hasSpeechRecognition(), []);

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const listeningRef = useRef(false);
  const wantedRef = useRef(false);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;
  const langRef = useRef(lang);
  langRef.current = lang;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      wantedRef.current = false;
      try {
        recRef.current?.abort();
      } catch {
        /* nothing was running */
      }
    };
  }, []);

  function begin() {
    if (listeningRef.current) return;
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    sessionStart(Ctor);
  }

  function sessionStart(Ctor: SpeechRecognitionCtor) {
    listeningRef.current = true;
    sessionSeqRetire();
    const rec = new Ctor();
    const sessionId = ++seqRef.current;
    rec.lang = langRef.current;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    // Chrome replays earlier finals when it resets `resultIndex`; this map
    // makes every segment commit exactly once.
    const committed = new Map<number, string>();

    rec.onresult = (event) => {
      if (sessionId !== seqRef.current) return;
      let interimText = "";
      const fresh: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        const spoken = result[0]?.transcript ?? "";
        if (result.isFinal) {
          if (committed.get(i) === spoken) continue;
          committed.set(i, spoken);
          const segment = spoken.trim();
          if (segment) fresh.push(segment);
        } else if (i >= event.resultIndex) {
          interimText += spoken;
        }
      }
      for (const segment of fresh) {
        onFinalRef.current(formatTranscript(segment, langRef.current));
      }
      if (mountedRef.current) setInterim(interimText);
    };

    rec.onerror = (event) => {
      if (sessionId !== seqRef.current) return;
      recRef.current = null;
      listeningRef.current = false;
      if (event.error !== "no-speech") wantedRef.current = false;
      if (mountedRef.current) {
        setListening(false);
        setInterim("");
      }
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        toast.error("Microphone permission was denied — enable it in site settings");
      } else if (event.error === "no-speech") {
        // Harmless: the recogniser is still on and keeps listening.
      } else if (event.error === "language-not-supported") {
        setLanguageIssue(langRef.current);
      } else if (event.error === "network") {
        toast.error("Dictation needs a connection for this language on this device");
      } else if (event.error !== "aborted") {
        toast.error(`Speech recognition error: ${event.error}`);
      }
    };

    rec.onend = () => {
      if (sessionId !== seqRef.current) return;
      recRef.current = null;
      listeningRef.current = false;
      if (mountedRef.current) {
        setListening(false);
        setInterim("");
      }
      // Chrome ends a continuous session after a pause; restart it so one tap
      // keeps dictating.
      if (wantedRef.current && mountedRef.current) {
        window.setTimeout(() => {
          if (wantedRef.current && mountedRef.current && !listeningRef.current) {
            begin();
          }
        }, 250);
      }
    };

    recRef.current = rec;
    try {
      rec.start();
      listeningRef.current = true;
      setListening(true);
      setInterim("");
      setLanguageIssue(null);
    } catch {
      recRef.current = null;
      listeningRef.current = false;
      toast.error("Could not start the microphone");
    }
  }

  /** Retire the previous recogniser so its `onend` cannot restart it. */
  function sessionSeqRetire() {
    seqRef.current += 1;
    try {
      recRef.current?.abort();
    } catch {
      /* nothing was running */
    }
  }

  const start = useCallback(() => {
    wantedRef.current = true;
    begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- begin reads refs only
  }, []);

  const stop = useCallback(() => {
    wantedRef.current = false;
    listeningRef.current = false;
    try {
      recRef.current?.stop();
    } catch {
      /* not running */
    }
    setListening(false);
    setInterim("");
  }, []);

  return { supported, listening, interim, languageIssue, start, stop, setLanguageIssue };
}

// ── Notebook ───────────────────────────────────────────────────────────────

interface Draft {
  id: Id<"notebooks">;
  title: string;
  body: string;
  tags: string[];
  language?: string;
  updatedAt: number;
}

type SaveStatus = "saved" | "dirty" | "saving" | "error";

const LANG_DEVICE_KEY = "archive.notebook.voice-lang";

function readDeviceLanguage(): string {
  try {
    const stored = localStorage.getItem(LANG_DEVICE_KEY);
    if (stored) return stored;
  } catch {
    /* private mode */
  }
  return DEFAULT_SPEECH_LANGUAGES[0];
}

function writeDeviceLanguage(lang: string): void {
  try {
    localStorage.setItem(LANG_DEVICE_KEY, lang);
  } catch {
    /* private mode */
  }
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function fileStem(title: string, fallback = "note"): string {
  const base = title.trim().replace(/[^a-z0-9\u0980-\u09FF]+/gi, "-").replace(/^-+|-+$/g, "");
  return (base || fallback).slice(0, 60).toLowerCase();
}

export function Notebook() {
  const notes = useQuery(api.notebook.list, {});
  const createNote = useMutation(api.notebook.create);
  const updateNote = useMutation(api.notebook.update);
  const pinNote = useMutation(api.notebook.setPinned);
  const deleteNote = useMutation(api.notebook.remove);
  const stream = useAiStream();

  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [showEditor, setShowEditor] = useState(false);

  const [search, setSearch] = useState("");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<Id<"notebooks"> | null>(null);

  const [lang, setLang] = useState<string>(() => readDeviceLanguage());
  const [quickLanguages, setQuickLanguages] = useState<string[]>(() => readQuickLanguages());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [packHelpOpen, setPackHelpOpen] = useState(false);

  const [aiResult, setAiResult] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [applied, setApplied] = useState(false);
  const [undoBody, setUndoBody] = useState<string | null>(null);

  draftRef.current = draft;

  /** Push the current draft to Convex (no-op when it is already saved). */
  const flush = useCallback(async () => {
    const current = draftRef.current;
    if (!current || !dirtyRef.current) return;
    dirtyRef.current = false;
    setStatus("saving");
    try {
      await updateNote({
        id: current.id,
        title: current.title,
        body: current.body,
        tags: current.tags,
        ...(current.language ? { language: current.language } : {}),
      });
      // Only drop the local mirror when the server now holds exactly the text
      // that was mirrored; a newer keystroke written during the round trip
      // must keep its local copy.
      const latest = draftRef.current;
      if (
        latest &&
        latest.id === current.id &&
        latest.title === current.title &&
        latest.body === current.body
      ) {
        clearDraft(current.id);
      }
      setStatus(dirtyRef.current ? "dirty" : "saved");
    } catch (error) {
      dirtyRef.current = true;
      setStatus("error");
      toast.error(error instanceof Error ? error.message : "Could not save this note");
    }
  }, [updateNote]);

  /** Local edit: instant in the UI, mirrored locally, debounced to the server. */
  const edit = useCallback(
    (patch: Partial<Omit<Draft, "id">>) => {
      const current = draftRef.current;
      if (!current) return;
      const next: Draft = { ...current, ...patch };
      draftRef.current = next;
      setDraft(next);
      dirtyRef.current = true;
      setStatus("dirty");
      writeDraft({
        id: next.id,
        title: next.title,
        body: next.body,
        tags: next.tags,
        at: Date.now(),
      });
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void flush();
      }, 700);
    },
    [flush],
  );

  // Save whatever is pending when the screen unmounts.
  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      void flush();
    },
    [flush],
  );

  const openNote = useCallback(
    (row: Doc<"notebooks">, reveal: boolean) => {
      void flush();
      dirtyRef.current = false;
      const cached = readDraft(row._id);
      const useCache = Boolean(cached && cached.at > row.updatedAt);
      const next: Draft = {
        id: row._id,
        title: useCache ? (cached?.title ?? row.title) : row.title,
        body: useCache ? (cached?.body ?? row.body) : row.body,
        tags: useCache ? (cached?.tags ?? row.tags) : row.tags,
        language: row.language,
        updatedAt: row.updatedAt,
      };
      draftRef.current = next;
      setDraft(next);
      dirtyRef.current = useCache;
      setStatus(useCache ? "dirty" : "saved");
      setTagInput("");
      setConfirmDelete(null);
      setAiResult(null);
      setAiError(null);
      setApplied(false);
      setUndoBody(null);
      if (row.language) setLang(row.language);
      if (reveal) setShowEditor(true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- flush reads refs
    [flush],
  );

  // Select the first note once the list loads (desktop shows it immediately;
  // the mobile editor still waits for a tap).
  useEffect(() => {
    if (!notes || notes.length === 0) return;
    const currentId = draftRef.current?.id;
    if (currentId && notes.some((row) => row._id === currentId)) return;
    openNote(notes[0], false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on list arrival
  }, [notes]);

  const createBlank = async () => {
    await flush();
    try {
      const id = await createNote({});
      const now = Date.now();
      const next: Draft = {
        id,
        title: "",
        body: "",
        tags: [],
        updatedAt: now,
      };
      draftRef.current = next;
      setDraft(next);
      dirtyRef.current = false;
      setStatus("saved");
      setAiResult(null);
      setAiError(null);
      setApplied(false);
      setUndoBody(null);
      setShowEditor(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create a note");
    }
  };

  const togglePin = async (id: Id<"notebooks">, pinned: boolean) => {
    try {
      await pinNote({ id, pinned: !pinned });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not pin this note");
    }
  };

  const remove = async (id: Id<"notebooks">) => {
    try {
      await deleteNote({ id });
      clearDraft(id);
      if (draftRef.current?.id === id) {
        const nextRow = (notes ?? []).find((row) => row._id !== id);
        draftRef.current = null;
        dirtyRef.current = false;
        if (nextRow) openNote(nextRow, false);
        else {
          setDraft(null);
          setShowEditor(false);
        }
      }
      setConfirmDelete(null);
      toast.success("Note deleted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete this note");
    }
  };

  // ── Dictation ────────────────────────────────────────────────────────────
  const dictation = useDictation({
    lang,
    onFinal: (segment) => {
      const current = draftRef.current;
      if (!current) return;
      edit({ body: appendTranscript(current.body, segment) });
    },
  });

  const chooseLanguage = (id: string) => {
    setLang(id);
    writeDeviceLanguage(id);
    dictation.setLanguageIssue(null);
    const current = draftRef.current;
    if (current) edit({ language: id });
    setPickerOpen(false);
    setPickerQuery("");
  };

  const addLanguage = (id: string) => {
    const next = [...new Set([...quickLanguages, id])];
    setQuickLanguages(next);
    writeQuickLanguages(next);
    chooseLanguage(id);
  };

  // ── AI analysis ──────────────────────────────────────────────────────────
  const analyze = async () => {
    const current = draftRef.current;
    if (!current) return;
    if (!current.body.trim()) {
      toast.error("Write or dictate something first.");
      return;
    }
    if (current.body.length > NOTEBOOK_AI_MAX_CHARS) {
      toast.error(
        `Analyze works on notes up to ${NOTEBOOK_AI_MAX_CHARS.toLocaleString()} characters.`,
      );
      return;
    }
    await flush();
    setAiResult(null);
    setAiError(null);
    setApplied(false);
    setAnalyzing(true);
    try {
      const reply = await stream.run({
        provider: "archive",
        prompt: buildAnalyzePrompt({
          title: current.title,
          body: current.body,
          language: current.language,
        }),
        system: NOTEBOOK_AI_SYSTEM,
      });
      const cleaned = cleanAnalyzeReply(reply);
      if (!cleaned) throw new Error("The AI returned an empty result.");
      setAiResult(cleaned);
    } catch (error) {
      setAiError(
        error instanceof Error ? error.message : "Could not analyze this note.",
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const applyAi = () => {
    const current = draftRef.current;
    if (!current || !aiResult) return;
    setUndoBody(current.body);
    edit({ body: aiResult });
    setAiResult(null);
    setApplied(true);
    toast.success("AI changes applied — Undo is available");
  };

  const undoAi = () => {
    if (undoBody === null) return;
    edit({ body: undoBody });
    setUndoBody(null);
    setApplied(false);
    toast.success("Original text restored");
  };

  // ── Derived list ─────────────────────────────────────────────────────────
  const allTags = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of notes ?? []) {
      for (const tag of row.tags) {
        const key = tag.toLowerCase();
        if (!seen.has(key)) seen.set(key, tag);
      }
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [notes]);

  const visibleNotes = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (notes ?? []).filter((row) => {
      if (tagFilter && !row.tags.some((tag) => tag.toLowerCase() === tagFilter.toLowerCase())) {
        return false;
      }
      if (!needle) return true;
      return (
        row.title.toLowerCase().includes(needle) ||
        row.body.toLowerCase().includes(needle) ||
        row.tags.some((tag) => tag.toLowerCase().includes(needle))
      );
    });
  }, [notes, search, tagFilter]);

  const body = draft?.body ?? "";
  const interimVisible = visibleInterim(body, dictation.interim);
  const words = wordCount(body);

  const addTag = () => {
    const value = tagInput.trim().replace(/^#/, "").replace(/,+$/, "");
    if (!value || !draft) return;
    if (draft.tags.some((tag) => tag.toLowerCase() === value.toLowerCase())) {
      setTagInput("");
      return;
    }
    edit({ tags: [...draft.tags, value].slice(0, 12) });
    setTagInput("");
  };

  const copyNote = async () => {
    if (!draft) return;
    const text = draft.title.trim() ? `${draft.title}\n\n${draft.body}` : draft.body;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Note copied");
    } catch {
      toast.error("Clipboard is blocked in this browser");
    }
  };

  const exportNote = () => {
    if (!draft) return;
    const title = draft.title.trim() || "Untitled note";
    const md =
      `# ${title}\n\n` +
      (draft.tags.length ? `_${draft.tags.map((tag) => `#${tag}`).join(" · ")}_\n\n` : "") +
      `_Updated ${new Date(draft.updatedAt).toLocaleString()}_\n\n${draft.body}\n`;
    void downloadBlob(
      new Blob([md], { type: "text/markdown;charset=utf-8" }),
      `${fileStem(title)}.md`,
    );
  };

  const packGuide = useMemo(() => speechPackGuide(), []);
  const pickerResults = useMemo(() => {
    const needle = pickerQuery.trim().toLowerCase();
    return SPEECH_LANGUAGES.filter(
      (entry) =>
        !needle ||
        entry.label.toLowerCase().includes(needle) ||
        entry.id.toLowerCase().includes(needle) ||
        (entry.native ?? "").toLowerCase().includes(needle),
    );
  }, [pickerQuery]);

  if (notes === undefined) {
    return (
      <div className="flex min-h-[40dvh] items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  const statusLabel =
    status === "saving"
      ? "Saving…"
      : status === "dirty"
        ? "Unsaved changes"
        : status === "error"
          ? "Save failed — retrying on next edit"
          : "Saved";

  return (
    <section className="space-y-3">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 text-lg font-black tracking-tight">
          <NotebookPen className="size-4 text-primary" />
          Notebook
        </h2>
        <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
          Free for everyone
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {notes.length} {notes.length === 1 ? "note" : "notes"}
        </span>
        <button
          type="button"
          onClick={() => void createBlank()}
          className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90"
        >
          <Plus className="size-3.5" /> New note
        </button>
      </header>

      {/* Container-driven two-pane layout.
          The dashboard shell keeps a navigation rail and a right-hand column,
          so the usable content pane is far narrower than the window — a
          viewport media query would split into two columns here and squeeze the
          editor to a few pixels. The pane is measured instead, and only becomes
          two columns when it actually has the room. */}
      <div className="@container">
        <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-start">
        {/* ── List ─────────────────────────────────────────────────────── */}
        <aside
          className={cn(
            "w-full min-w-0 space-y-2 @2xl:w-72 @2xl:shrink-0",
            showEditor && "hidden @2xl:block",
          )}
        >
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search notes and tags"
              aria-label="Search notes"
              className="w-full rounded-xl border border-border bg-background py-2 pl-8 pr-2.5 text-xs outline-none focus:border-primary"
            />
          </div>

          {allTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                  aria-pressed={tagFilter === tag}
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors",
                    tagFilter === tag
                      ? "border-primary/60 bg-primary/15 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}

          <div className="max-h-[62dvh] space-y-1.5 overflow-y-auto pr-0.5">
            {visibleNotes.length === 0 && (
              <p className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                {notes.length === 0
                  ? "No notes yet. Tap “New note” to start."
                  : "Nothing matches that search."}
              </p>
            )}
            {visibleNotes.map((row) => {
              const active = draft?.id === row._id;
              return (
                <div
                  key={row._id}
                  className={cn(
                    "group rounded-xl border p-2.5 transition-colors",
                    active
                      ? "border-primary/60 bg-primary/10"
                      : "border-border bg-card/40 hover:border-primary/30",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => openNote(row, true)}
                    className="block w-full text-left"
                  >
                    <span className="flex items-center gap-1.5">
                      {row.pinned && <Pin className="size-3 shrink-0 text-primary" />}
                      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                        {row.title.trim() || "Untitled note"}
                      </span>
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground">
                      {timeAgo(row.updatedAt)} · {wordCount(row.body)}w
                    </span>
                    <span className="mt-1 block line-clamp-2 whitespace-pre-wrap text-[11px] leading-snug text-muted-foreground">
                      {row.body.trim() || "Empty note"}
                    </span>
                  </button>
                  <div className="mt-1.5 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void togglePin(row._id, row.pinned)}
                      aria-label={row.pinned ? "Unpin note" : "Pin note"}
                      title={row.pinned ? "Unpin" : "Pin"}
                      className="rounded-md p-1 text-muted-foreground transition-colors hover:text-primary"
                    >
                      {row.pinned ? <PinOff className="size-3" /> : <Pin className="size-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(row._id)}
                      aria-label="Delete note"
                      title="Delete"
                      className="rounded-md p-1 text-muted-foreground transition-colors hover:text-destructive"
                    >
                      <Trash2 className="size-3" />
                    </button>
                    {confirmDelete === row._id && (
                      <span className="ml-auto flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void remove(row._id)}
                          className="rounded-md bg-destructive px-1.5 py-0.5 text-[10px] font-bold text-white"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(null)}
                          className="rounded-md border border-border px-1.5 py-0.5 text-[10px]"
                        >
                          Cancel
                        </button>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* ── Editor ───────────────────────────────────────────────────── */}
        <div
          className={cn(
            "min-w-0 flex-1",
            !showEditor && "hidden @2xl:block",
          )}
        >
          {!draft ? (
            <div className="glass flex min-h-[40dvh] flex-col items-center justify-center gap-2 rounded-2xl p-6 text-center">
              <NotebookPen className="size-6 text-primary" />
              <p className="text-sm font-semibold">Start a note</p>
              <p className="max-w-xs text-xs text-muted-foreground">
                Write it, or tap the mic and dictate in English or Bangla. Every
                edit saves itself.
              </p>
              <button
                type="button"
                onClick={() => void createBlank()}
                className="mt-1 inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
              >
                <Plus className="size-3.5" /> New note
              </button>
            </div>
          ) : (
            <div className="glass flex min-h-[60dvh] flex-col gap-2 rounded-2xl p-3 sm:p-4">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    void flush();
                    setShowEditor(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold text-muted-foreground @2xl:hidden"
                >
                  <ArrowLeft className="size-3" /> Notes
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void togglePin(
                      draft.id,
                      Boolean(notes.find((row) => row._id === draft.id)?.pinned),
                    )
                  }
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors",
                    notes.find((row) => row._id === draft.id)?.pinned
                      ? "border-primary/60 bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Pin className="size-3" />
                  {notes.find((row) => row._id === draft.id)?.pinned ? "Pinned" : "Pin"}
                </button>
                <button
                  type="button"
                  onClick={() => void copyNote()}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Clipboard className="size-3" /> Copy
                </button>
                <button
                  type="button"
                  onClick={exportNote}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Download className="size-3" /> Export
                </button>
                {applied && undoBody !== null && (
                  <button
                    type="button"
                    onClick={undoAi}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-400"
                  >
                    <Undo2 className="size-3" /> Undo AI change
                  </button>
                )}
                <span
                  className={cn(
                    "ml-auto shrink-0 font-mono text-[10px]",
                    status === "error" ? "text-destructive" : "text-muted-foreground",
                  )}
                  aria-live="polite"
                >
                  {statusLabel}
                </span>
              </div>

              <input
                value={draft.title}
                onChange={(event) => edit({ title: event.target.value })}
                placeholder="Title"
                aria-label="Note title"
                className="w-full border-none bg-transparent text-lg font-black tracking-tight outline-none placeholder:text-muted-foreground/60"
              />

              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <Tag className="size-3 text-muted-foreground" />
                {draft.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-semibold text-primary"
                  >
                    #{tag}
                    <button
                      type="button"
                      onClick={() => edit({ tags: draft.tags.filter((value) => value !== tag) })}
                      aria-label={`Remove tag ${tag}`}
                      className="text-primary/70 hover:text-primary"
                    >
                      <X className="size-2.5" />
                    </button>
                  </span>
                ))}
                <input
                  value={tagInput}
                  onChange={(event) => setTagInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === ",") {
                      event.preventDefault();
                      addTag();
                    }
                  }}
                  onBlur={addTag}
                  placeholder="add tag"
                  aria-label="Add a tag"
                  className="w-20 rounded-full border border-border bg-transparent px-2 py-0.5 text-[10px] outline-none focus:border-primary"
                />
              </div>

              <textarea
                value={body}
                onChange={(event) => edit({ body: event.target.value })}
                placeholder="Write anything. Tap the mic to dictate."
                aria-label="Note body"
                spellCheck
                className="min-h-[42dvh] w-full flex-1 resize-y rounded-xl border border-border bg-background/70 p-3 text-sm leading-relaxed outline-none focus:border-primary"
              />

              {/* Dictation bar */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/40 p-2">
                <button
                  type="button"
                  onClick={() =>
                    dictation.listening ? dictation.stop() : dictation.start()
                  }
                  disabled={!dictation.supported}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition-opacity disabled:opacity-40",
                    dictation.listening
                      ? "bg-destructive text-white"
                      : "bg-primary text-primary-foreground hover:opacity-90",
                  )}
                >
                  {dictation.listening ? (
                    <>
                      <Square className="size-3.5 fill-current" /> Stop
                    </>
                  ) : (
                    <>
                      <Mic className="size-3.5" /> Dictate
                    </>
                  )}
                </button>

                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Languages className="size-3.5" />
                  {quickLanguages.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        if (dictation.listening) dictation.stop();
                        chooseLanguage(id);
                      }}
                      aria-pressed={lang === id}
                      title={speechLanguage(id).label}
                      className={cn(
                        "rounded-lg border px-2 py-0.5 text-[10px] font-semibold transition-colors",
                        lang === id
                          ? "border-primary/60 bg-primary/10 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {speechLanguageChip(id)}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setPickerOpen((open) => !open)}
                    className="rounded-lg border border-dashed border-border px-2 py-0.5 text-[10px] font-semibold text-muted-foreground hover:text-primary"
                  >
                    <Plus className="mr-0.5 inline size-2.5" />
                    Add language
                  </button>
                </span>

                {dictation.listening && (
                  <span className="flex items-center gap-1.5 text-[10px] font-semibold text-destructive">
                    <span className="size-2 animate-pulse rounded-full bg-destructive" />
                    listening · {speechLanguage(lang).label}
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setPackHelpOpen((open) => !open)}
                  className="ml-auto inline-flex items-center gap-1 text-[10px] text-muted-foreground underline decoration-dotted hover:text-foreground"
                >
                  <Info className="size-3" /> Language packs
                </button>
              </div>

              {dictation.listening && (
                <p className="min-h-[1.25rem] rounded-lg border border-primary/30 bg-primary/5 px-2 py-1 text-xs text-muted-foreground">
                  {interimVisible || "Listening… speak now."}
                </p>
              )}

              {!dictation.supported && (
                <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] leading-snug">
                  This browser has no Speech Recognition API, so dictation is
                  off. Chrome, Edge and Safari on iOS support English and Bangla;
                  typing and AI cleanup work everywhere.
                </p>
              )}

              {dictation.languageIssue && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-snug text-amber-300">
                  <p>
                    This device has no speech pack for{" "}
                    <strong>{speechLanguage(dictation.languageIssue).label}</strong>.
                    Everything else still works — add the language in{" "}
                    {packGuide.platform} settings, or dictate in another
                    language.
                  </p>
                  <div className="mt-1 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        dictation.setLanguageIssue(null);
                        chooseLanguage("en-US");
                      }}
                      className="rounded-md border border-amber-500/50 px-2 py-0.5 font-semibold"
                    >
                      Use English
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        dictation.setLanguageIssue(null);
                        chooseLanguage("bn-BD");
                      }}
                      className="rounded-md border border-amber-500/50 px-2 py-0.5 font-semibold"
                    >
                      Use বাংলা
                    </button>
                  </div>
                </div>
              )}

              {pickerOpen && (
                <div className="rounded-xl border border-border bg-background/90 p-2">
                  <div className="flex items-center gap-2">
                    <input
                      value={pickerQuery}
                      onChange={(event) => setPickerQuery(event.target.value)}
                      placeholder="Search 50+ languages"
                      aria-label="Search speech languages"
                      autoFocus
                      className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-xs outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setPickerOpen(false);
                        setPickerQuery("");
                      }}
                      aria-label="Close language picker"
                      className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                  <div className="mt-1.5 max-h-44 space-y-0.5 overflow-y-auto">
                    {pickerResults.map((entry) => {
                      const added = quickLanguages.includes(entry.id);
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => addLanguage(entry.id)}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[11px] hover:bg-muted/60"
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {entry.label}
                            {entry.native ? (
                              <span className="ml-1 text-muted-foreground">{entry.native}</span>
                            ) : null}
                          </span>
                          <span className="shrink-0 font-mono text-[9px] text-muted-foreground">
                            {entry.id}
                          </span>
                          <span className="shrink-0 text-[9px] font-bold text-primary">
                            {added ? "Added" : "Add"}
                          </span>
                        </button>
                      );
                    })}
                    {pickerResults.length === 0 && (
                      <p className="px-2 py-3 text-center text-[11px] text-muted-foreground">
                        No locale matches that search.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {packHelpOpen && (
                <div className="rounded-xl border border-border bg-card/50 p-2.5 text-[11px] leading-snug text-muted-foreground">
                  <p className="font-semibold text-foreground">
                    Offline speech packs ({packGuide.platform})
                  </p>
                  <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                    {packGuide.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  <p className="mt-1.5">
                    A web page cannot install a speech pack itself, so the
                    download lives in the settings above. If a language is not
                    available, dictation reports it here and you can keep
                    typing.
                  </p>
                </div>
              )}

              {/* AI analysis */}
              <div className="rounded-xl border border-border bg-card/40 p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void analyze()}
                    disabled={analyzing || !body.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 px-3 py-2 text-xs font-bold text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
                  >
                    {analyzing ? (
                      <>
                        <Loader2 className="size-3.5 animate-spin" /> Analyzing…
                      </>
                    ) : (
                      <>
                        <Sparkles className="size-3.5" /> Analyze / Fix with AI
                      </>
                    )}
                  </button>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    System-Wide AI · fixes misheard words, spelling, grammar &amp; punctuation
                  </span>
                  {analyzing && (
                    <button
                      type="button"
                      onClick={() => stream.stop()}
                      className="ml-auto rounded-lg border border-border px-2 py-1 text-[10px] font-semibold text-muted-foreground hover:text-foreground"
                    >
                      Cancel
                    </button>
                  )}
                </div>

                {(analyzing || aiResult || aiError) && (
                  <div className="mt-2 space-y-2">
                    {aiError && (
                      <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] leading-snug">
                        {aiError}
                      </p>
                    )}
                    {(analyzing || aiResult) && (
                      <div className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-background/80 p-2.5 text-xs leading-relaxed">
                        {analyzing ? (
                          <>
                            {cleanAnalyzeReply(stream.text) || "Reading the note…"}
                            <span className="text-primary">▍</span>
                          </>
                        ) : (
                          aiResult
                        )}
                      </div>
                    )}
                    {aiResult && !analyzing && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={applyAi}
                          className="rounded-lg bg-primary px-3 py-1.5 text-[11px] font-bold text-primary-foreground"
                        >
                          Apply to note
                        </button>
                        <button
                          type="button"
                          onClick={() => void navigator.clipboard.writeText(aiResult).then(
                            () => toast.success("Cleaned text copied"),
                            () => toast.error("Clipboard is blocked in this browser"),
                          )}
                          className="rounded-lg border border-border px-3 py-1.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                        >
                          Copy result
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAiResult(null);
                            setAiError(null);
                          }}
                          className="rounded-lg border border-border px-3 py-1.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                        >
                          Discard
                        </button>
                        <span className="self-center font-mono text-[10px] text-muted-foreground">
                          Your note is untouched until you press Apply.
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
                <span>{words} words</span>
                <span>·</span>
                <span>{body.length} characters</span>
                <span>·</span>
                <span>edited {timeAgo(draft.updatedAt)}</span>
                <button
                  type="button"
                  onClick={() => {
                    if (dictation.listening) dictation.stop();
                  }}
                  className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                >
                  <MicOff className="size-3" /> Stop dictation
                </button>
              </div>
            </div>
          )}
        </div>
        </div>
      </div>
    </section>
  );
}
