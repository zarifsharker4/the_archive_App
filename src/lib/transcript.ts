/**
 * Transcript de-duplication for the Voice Notebook.
 *
 * The Web Speech API does not deliver each spoken sentence exactly once. With
 * `continuous = true` Chrome periodically fires `onresult` with `resultIndex`
 * reset to 0, replaying every final result of the session; several engines also
 * re-send the tail of the previous final inside the next one, and the interim
 * stream can repeat words that already became final. Appending every final
 * verbatim therefore produced the same sentence five or six times.
 *
 * Everything here is pure and comparison-only: the spoken text itself is never
 * rewritten, it is just never stored twice.
 */

/** Case- and punctuation-insensitive comparison key. */
export function compareKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Append one recognized segment without repeating words.
 *
 * A segment the transcript already ends with is dropped outright (a replayed
 * final); a segment whose head overlaps the transcript's tail loses only the
 * overlapping words. Anything else is appended after a single space.
 */
export function appendTranscript(existing: string, addition: string): string {
  const next = addition.replace(/\s+/g, " ").trim();
  if (!next) return existing;

  const base = existing.trimEnd();
  if (!base) return next;

  const baseKey = compareKey(base);
  const nextKey = compareKey(next);
  if (!nextKey) return base;

  // Re-delivered final: the whole sentence is already at the end.
  if (baseKey === nextKey || baseKey.endsWith(` ${nextKey}`)) return base;

  const baseWords = baseKey.split(" ");
  const nextWords = nextKey.split(" ");
  const rawWords = next.split(/\s+/);
  const max = Math.min(baseWords.length, nextWords.length);

  // Partial echo: strip the duplicated leading words from the raw addition.
  for (let overlap = max; overlap > 0; overlap -= 1) {
    if (
      baseWords.slice(-overlap).join(" ") === nextWords.slice(0, overlap).join(" ")
    ) {
      const remainder = rawWords.slice(overlap).join(" ").trim();
      return remainder ? `${base} ${remainder}` : base;
    }
  }

  return `${base} ${next}`;
}

/**
 * Collapse a transcript that already contains repeated sentences.
 *
 * The merge guards stop new repeats, but a finished transcript can still hold
 * them: two recognition sessions can each deliver the same sentence, and some
 * engines re-emit a line with different punctuation ("The tape rolled." then
 * "the tape rolled"). This cleans a completed transcript before it is
 * displayed, saved or exported. Paragraph breaks are preserved.
 */
export function dedupeSentences(text: string): string {
  if (!text.trim()) return "";
  return text
    .split(/\n{2,}/)
    .map(dedupeParagraph)
    .filter(Boolean)
    .join("\n\n");
}

function dedupeParagraph(paragraph: string): string {
  const flat = paragraph.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  // Keep each sentence with its terminator.
  const sentences = flat.match(/[^.!?\u0964]+[.!?\u0964]*/gu) ?? [flat];
  const kept: string[] = [];
  let previous = "";
  for (const candidate of sentences) {
    const sentence = candidate.trim();
    const key = compareKey(sentence);
    if (!sentence || !key) continue;
    if (key === previous) continue;
    kept.push(sentence);
    previous = key;
  }
  return kept.join(" ");
}

/**
 * Interim text that is not already visible at the end of the final transcript.
 *
 * The live preview renders `final + interim`, so an interim stream that echoes
 * already-final words would print them twice on screen.
 */
export function visibleInterim(transcript: string, interim: string): string {
  const text = interim.replace(/\s+/g, " ").trim();
  if (!text) return "";

  const baseKey = compareKey(transcript);
  if (!baseKey) return text;

  const nextKey = compareKey(text);
  if (!nextKey) return "";
  if (baseKey === nextKey || baseKey.endsWith(` ${nextKey}`)) return "";

  const baseWords = baseKey.split(" ");
  const nextWords = nextKey.split(" ");
  const rawWords = text.split(/\s+/);
  const max = Math.min(baseWords.length, nextWords.length);

  for (let overlap = max; overlap > 0; overlap -= 1) {
    if (
      baseWords.slice(-overlap).join(" ") === nextWords.slice(0, overlap).join(" ")
    ) {
      return rawWords.slice(overlap).join(" ");
    }
  }

  return text;
}
