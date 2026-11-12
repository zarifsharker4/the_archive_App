import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  Download,
  FileText,
  Languages,
  Lock,
  Mic,
  MicOff,
  Square,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { downloadBlob, textToPdf } from "@/lib/pdf";
import { timeAgo } from "@/lib/format";
import {
  appendTranscript,
  dedupeSentences,
  visibleInterim,
} from "@/lib/transcript";

/**
 * Voice Notebook (Specification Section 7).
 *
 * Real-time transcription via the Web Speech API in Bengali (bn-BD) and English
 * (en-US). Speech-to-Text runs entirely in the browser — only finished
 * transcripts are persisted. Locked to Pro and Owner tiers, enforced on the
 * server (see convex/voiceNotes.ts), not merely hidden here.
 *
 * Export: neatly formatted PDF (paginated A4) or Markdown.
 */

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

const LANGS = [
  { id: "bn-BD", label: "বাংলা", hint: "Bengali" },
  { id: "en-US", label: "English", hint: "English" },
] as const;

/**
 * Transcript formatting — turns raw Web Speech output into clean prose:
 *
 *   • collapses whitespace and repairs spacing around punctuation;
 *   • converts spoken punctuation tokens ("comma", "period", "full stop",
 *     "question mark", and their Bengali equivalents) into real marks;
 *   • capitalizes the first letter of every sentence;
 *   • inserts a missing period at sentence ends when speech pauses there —
 *     Web Speech final segments usually equal one spoken sentence.
 *
 * The result is transcription that reads like written text with no manual
 * cleanup, in both English and Bengali.
 */
const SPOKEN_TOKENS: Record<string, string> = {
  comma: ",",
  period: ".",
  "full stop": ".",
  "fullstop": ".",
  "question mark": "?",
  "exclamation mark": "!",
  "exclamation point": "!",
  colon: ":",
  semicolon: ";",
  "new line": "\n",
  "new paragraph": "\n\n",
  // Bengali spoken tokens (Bengali dictation does not emit marks itself).
  কমা: ",",
  দাড়ি: ".",
  "পূর্ণ দাড়ি": ".",
  প্রশ্নবোধক: "?",
};

const BENGALI_RANGE = /[\u0980-\u09FF]/u;

export function formatTranscript(raw: string, language: string): string {
  let text = raw.replace(/\s+/g, " ").trim();
  if (!text) return "";

  // Spoken punctuation tokens → real marks. Latin tokens match with word
  // boundaries; Bengali tokens (not \w in JS regex) match without them.
  for (const [token, mark] of Object.entries(SPOKEN_TOKENS)) {
    const isAscii = /^[A-Za-z0-9 ]+$/.test(token);
    const escape = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(
      `\\s*${isAscii ? "\\b" : ""}(?:${escape})${isAscii ? "\\b" : ""}\\s*`,
      isAscii ? "gi" : "g",
    );
    text = text.replace(pattern, `${mark} `);
  }

  // Repair spacing before marks and collapse doubles.
  text = text.replace(/\s+([,.!?;:])/g, "$1").replace(/\s{2,}/g, " ");

  // Capitalize Latin sentence starts.
  text = text.replace(
    /(^|[.!?]\s+|\n+)([a-z])/g,
    (_m, lead: string, ch: string) => lead + ch.toUpperCase(),
  );

  // unwrap — ensure a pause-terminated segment ends with a sentence mark.
  if (!/[.!?:;"”»-]$/.test(text) && !BENGALI_RANGE.test(text)) {
    text += ".";
  }
  // Bengali sentence color: দাড়ি appears, don't add a latin period there.
  void language;

  return text.trim();
}

/** Split a formatted transcript into paragraphs at blank lines. */
export function paragraphsOf(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

export function VoiceNotebook() {
  const vault = useQuery(api.vault.vault);
  // Skip while the vault tier is still resolving AND once it resolves to a
  // non-Pro account: `voiceNotes.listVoiceNotes` bounces non-Pro callers with
  // a server error, and running that query anyway used to surface a Convex
  // runtime error in the console on every visit by a free account.
  const notes = useQuery(
    api.voiceNotes.listVoiceNotes,
    vault?.isPro === true ? {} : "skip",
  );
  const save = useMutation(api.voiceNotes.saveVoiceNote);
  const remove = useMutation(api.voiceNotes.deleteVoiceNote);

  const [lang, setLang] = useState<string>("bn-BD");
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [final, setFinal] = useState("");
  const [title, setTitle] = useState("");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const listeningRef = useRef(false);
  /** Newest session id; older recognizers may never touch shared state. */
  const sessionSeqRef = useRef(0);
  const supported = getRecognitionCtor() !== null;

  // Free accounts see a locked panel, not a broken recorder.
  const locked = vault !== undefined && !vault.isPro;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      try {
        recognitionRef.current?.abort();
      } catch {
        /* already stopped */
      }
    };
  }, []);

  /** True while the user still wants to be dictating (across auto-restarts). */
  const wantedRef = useRef(false);

  /** Build and start one recognizer. Never called twice in parallel. */
  const beginSession = () => {
    if (listeningRef.current) return;
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    listeningRef.current = true;
    // iOS/Safari surface one recognition session per gesture; a recognizer
    // left over from a previous session must be discarded first or start()
    // throws InvalidStateError on the click.
    // Retire the previous session first: its abort fires `onend`, and without
    // this the stale handler would clear the new recognizer's reference and
    // schedule a second restart — the duplicate-transcript loop.
    sessionSeqRef.current += 1;
    try {
      recognitionRef.current?.abort();
    } catch {
      /* nothing was running */
    }

    const rec = new Ctor();
    const sessionId = ++sessionSeqRef.current;
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    // Every final result this recognition session has already committed, keyed
    // by its position in `event.results` and remembered with its text. Chrome
    // resets `resultIndex` to 0 on some continuous-mode events and then replays
    // the whole list; without this map each replay re-appended every earlier
    // sentence, which is what produced the 5–6× duplication.
    const committed = new Map<number, string>();

    rec.onresult = (event) => {
      if (sessionId !== sessionSeqRef.current) return;
      let interimText = "";
      const fresh: string[] = [];
      // Walk the WHOLE result list, not from `event.resultIndex`: the index is
      // not trustworthy, and a replayed final is caught by `committed` instead.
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
      // Each final Web Speech segment is one spoken sentence: format it on its
      // own (punctuation + capitals), then merge it through the duplicate guard
      // so a replayed or overlapping segment never reaches the transcript.
      for (const segment of fresh) {
        const formatted = formatTranscript(segment, lang);
        setFinal((prev) => appendTranscript(prev, formatted));
      }
      setInterim(interimText);
    };
    rec.onerror = (event) => {
      if (sessionId !== sessionSeqRef.current) return;
      // Abort fires `onend` after an error; unless we drop the reference here,
      // a second start() inside the same session re-routes events into a dead
      // recognizer.
      recognitionRef.current = null;
      listeningRef.current = false;
      // A fatal error must not be retried in a loop; "no-speech" must be.
      if (event.error !== "no-speech") wantedRef.current = false;
      toast.error(
        event.error === "not-allowed"
          ? "Microphone permission was denied — enable it in site settings"
          : event.error === "no-speech"
            ? "Nothing was heard — the microphone is still on, keep speaking"
            : `Speech recognition error: ${event.error}`,
      );
      if (mountedRef.current) {
        setListening(false);
        setInterim("");
      }
    };
    rec.onend = () => {
      if (sessionId !== sessionSeqRef.current) return;
      recognitionRef.current = null;
      listeningRef.current = false;
      if (mountedRef.current) {
        setListening(false);
        setInterim("");
      }
      // Chrome ends a "continuous" session every ~60s of silence. Restarting
      // keeps one dictation pass going instead of silently stopping; a fresh
      // session continues numbering after the segments already collected, so
      // nothing is re-emitted twice.
      if (wantedRef.current && mountedRef.current) {
        window.setTimeout(() => {
          if (wantedRef.current && mountedRef.current && !listeningRef.current) {
            beginSession();
          }
        }, 250);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      listeningRef.current = true;
      setListening(true);
      setInterim("");
    } catch {
      // Every start() failure path must clear the ref too — otherwise a
      // fresh recorder never replaces the one that failed to start.
      recognitionRef.current = null;
      listeningRef.current = false;
      toast.error("Could not start the microphone");
    }
  };

  const start = () => {
    wantedRef.current = true;
    // Stamp the take once, per user gesture — an auto-restart continues the
    // same take instead of resetting the elapsed time.
    setStartedAt(Date.now());
    beginSession();
  };

  const stop = () => {
    wantedRef.current = false;
    listeningRef.current = false;
    try {
      recognitionRef.current?.stop();
    } catch {
      /* not running */
    }
    setListening(false);
    setInterim("");
  };

  // Clean single pass: sentence repeats that survived the live merge — or that
  // an earlier session left behind — are collapsed before display and save.
  const transcript = dedupeSentences(final);
  const interimVisible = visibleInterim(transcript, interim);

  const persist = async () => {
    if (!transcript) return;
    setBusy(true);
    try {
      await save({
        title,
        transcript,
        language: lang,
        durationMs: startedAt ? Date.now() - startedAt : undefined,
      });
      setFinal("");
      setInterim("");
      setTitle("");
      setStartedAt(null);
      toast.success("Transcript saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const exportMarkdown = (t: string, noteTitle: string, language: string) => {
    const md = `# ${noteTitle}\n\n_Language: ${language} · exported ${new Date().toLocaleString()}_\n\n${t}\n`;
    downloadBlob(new Blob([md], { type: "text/markdown;charset=utf-8" }), `${noteTitle.replace(/[^a-z0-9]+/gi, "-")}.md`);
  };

  const exportPdf = async (t: string, noteTitle: string, language: string) => {
    setBusy(true);
    try {
      const { blob, fileName } = await textToPdf(noteTitle, t, {
        subtitle: `Voice Notebook · ${language}`,
      });
      downloadBlob(blob, fileName);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "PDF export failed");
    } finally {
      setBusy(false);
    }
  };

  if (locked) {
    return (
      <section className="glass rounded-2xl p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Lock className="size-4 text-[var(--neon-2)]" />
          Voice Notebook is Pro
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Real-time Bengali and English transcription is a Pro feature. Redeem a
          Pro referral link in Settings to unlock recording and export.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <div className="glass rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Mic className="size-4 text-primary" />
            Voice Notebook
          </h2>
          <span className="font-mono text-[11px] text-muted-foreground">
            Web Speech-to-Text · Pro
          </span>
        </div>

        {/* Language picker */}
        <div className="mt-3 flex flex-wrap gap-2">
          <Languages className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {LANGS.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setLang(l.id)}
              disabled={listening}
              aria-pressed={lang === l.id}
              className={
                "rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 " +
                (lang === l.id
                  ? "border-primary/60 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground")
              }
            >
              {l.label}
              <span className="ml-1 font-mono text-[10px] opacity-70">
                {l.hint}
              </span>
            </button>
          ))}
        </div>

        {!supported && (
          <p className="mt-3 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs">
            This browser has no Speech Recognition API. Chrome, Edge and Safari
            support Bengali and English dictation; saved transcripts can still
            be exported from any browser.
          </p>
        )}

        {/* Recorder */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={listening ? stop : start}
            disabled={!supported}
            className={
              "inline-flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-opacity hover:opacity-90 disabled:opacity-50 " +
              (listening ? "bg-destructive text-white" : "bg-primary text-primary-foreground")
            }
          >
            {listening ? (
              <>
                <Square className="size-4 fill-current" /> Stop
              </>
            ) : (
              <>
                <Mic className="size-4" /> Record
              </>
            )}
          </button>
          {listening && (
            <span className="flex items-center gap-2 text-xs font-semibold text-destructive">
              <span className="size-2 animate-pulse rounded-full bg-destructive" />
              listening · {lang}
            </span>
          )}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (optional)"
            aria-label="Transcript title"
            className="min-w-[10rem] flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          />
          <button
            type="button"
            disabled={!transcript || busy}
            onClick={persist}
            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            <FileText className="size-3.5" /> Save
          </button>
        </div>

        {/* Live transcript */}
        <div className="mt-3 min-h-[7rem] rounded-xl border border-border bg-background/70 p-3">
          {transcript || interimVisible ? (
            <p className="whitespace-pre-wrap text-sm leading-relaxed">
              {transcript}
              <span className="text-muted-foreground">
                {interimVisible ? ` ${interimVisible}` : ""}
              </span>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {listening
                ? "Listening… start speaking."
                : "Transcript appears here as you speak. Nothing is uploaded while recording."}
            </p>
          )}
        </div>

        {transcript && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => exportPdf(transcript, title.trim() || "Voice transcript", lang)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
            >
              <Download className="size-3.5" /> Export PDF
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => exportMarkdown(transcript, title.trim() || "Voice transcript", lang)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
            >
              <Download className="size-3.5" /> Export Markdown
            </button>
            <button
              type="button"
              onClick={() => {
                setFinal("");
                setInterim("");
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
            >
              <MicOff className="size-3.5" /> Clear
            </button>
          </div>
        )}
      </div>

      {/* Saved transcripts */}
      {notes && notes.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            Saved transcripts
            <span className="ml-2 font-mono text-xs text-muted-foreground">
              {notes.length}
            </span>
          </h3>
          {notes.map((n) => (
            <div
              key={n._id}
              className="rounded-xl border border-border bg-card/60 p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                  {n.title}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {n.language} · {timeAgo(n.createdAt)}
                </span>
              </div>
              <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">
                {n.transcript}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => exportPdf(n.transcript, n.title, n.language)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold transition-colors hover:border-primary/50 hover:text-primary"
                >
                  <Download className="size-3" /> PDF
                </button>
                <button
                  type="button"
                  onClick={() => exportMarkdown(n.transcript, n.title, n.language)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold transition-colors hover:border-primary/50 hover:text-primary"
                >
                  <Download className="size-3" /> .md
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await remove({ id: n._id });
                    } catch (err) {
                      toast.error(
                        err instanceof Error ? err.message : "Could not delete",
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:text-destructive"
                >
                  <Trash2 className="size-3" /> Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}