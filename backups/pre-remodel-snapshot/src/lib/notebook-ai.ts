/**
 * Notebook → System-Wide AI cleanup.
 *
 * The Notebook never talks to a provider directly: `analyzeNote` builds the
 * instruction and the caller sends it through The Archive's existing
 * System-Wide AI stream (`useAiStream` → `/ai/stream` → `convex/aiStudio.ts`),
 * so key resolution, provider routing and fallback are exactly the ones every
 * other AI surface uses.
 *
 * The prompt is deliberately a cleaner, not a writer: it repairs garbled or
 * misheard dictation and grammar, and it must return the text in its original
 * language — a Bengali note stays Bengali.
 */

/** Largest note body a single analysis pass sends to the model. */
export const NOTEBOOK_AI_MAX_CHARS = 9000;

export const NOTEBOOK_AI_SYSTEM = [
  "You are the Notebook Cleaner inside The Archive, a private notes app.",
  "The note was either typed or dictated with speech-to-text, so it may contain",
  "misheard words, missing punctuation and spelling mistakes.",
  "",
  "Your job:",
  "- Fix spelling, grammar, punctuation, capitalisation and spacing.",
  "- Repair obviously misheard or garbled words using the surrounding context",
  "  (for example a name or term the recogniser mangled), but never invent facts.",
  "- Keep paragraph breaks and line structure.",
  "- Preserve the note's language exactly: a Bengali note stays Bengali, an",
  "  English note stays English, a mixed note stays mixed. Never translate.",
  "- Never change names, @tags, links, emails, numbers, code, PINs or quoted text.",
  "- Never add opinions, summaries, headings or extra sentences.",
  "",
  "Reply with the corrected note text only. No preamble, no explanation, no",
  "quotation marks around it and no code fences. If nothing needs fixing,",
  "return the note exactly as it was.",
].join("\n");

export interface AnalyzeArgs {
  title: string;
  body: string;
  /** BCP-47 tag of the note's dictation language, when known. */
  language?: string;
}

/** The user turn for one note. */
export function buildAnalyzePrompt({ title, body, language }: AnalyzeArgs): string {
  const languageLabel = language ? `Language: ${language}\n` : "";
  return (
    `${languageLabel}` +
    `Note title: ${title.trim() || "(untitled)"}\n\n` +
    `Note text:\n"""\n${body.slice(0, NOTEBOOK_AI_MAX_CHARS)}\n"""`
  );
}

/**
 * Turn the model's reply into text that can be applied to the note.
 *
 * Models sometimes wrap an answer in a fence or prepend a label; those are
 * stripped so "Apply" never writes "Corrected note:" into the member's note.
 */
export function cleanAnalyzeReply(raw: string): string {
  let text = raw.trim();

  const fenced = text.match(/^```[a-zA-Z]*\s*\n([\s\S]*?)\n```\s*$/);
  if (fenced) text = fenced[1].trim();

  text = text
    .replace(
      /^(?:here(?:'s| is) (?:the )?(?:corrected|cleaned|fixed|revised)[^:\n]*:\s*)/i,
      "",
    )
    .replace(/^(?:corrected|cleaned|fixed|revised)(?: note| text)?:\s*/i, "")
    .trim();

  // A reply that only wrapped the whole note in quotes is unhelpful punctuation.
  const quoted = text.match(/^"([\s\S]*)"$/);
  if (quoted && quoted[1].includes("\n")) text = quoted[1].trim();

  return text;
}
