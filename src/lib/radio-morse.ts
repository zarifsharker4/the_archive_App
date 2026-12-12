/**
 * MORSE for the Cerebro Transmitter.
 *
 * A compact ITU table with encode, decode and a light "does this look like
 * Morse" test. No audio playback and no dependency: the Transmitter only needs
 * to translate text so a message can travel as radio dots and dashes.
 */

const TABLE: Array<[string, string]> = [
  ["A", ".-"],
  ["B", "-..."],
  ["C", "-.-."],
  ["D", "-.."],
  ["E", "."],
  ["F", "..-."],
  ["G", "--."],
  ["H", "...."],
  ["I", ".."],
  ["J", ".---"],
  ["K", "-.-"],
  ["L", ".-.."],
  ["M", "--"],
  ["N", "-."],
  ["O", "---"],
  ["P", ".--."],
  ["Q", "--.-"],
  ["R", ".-."],
  ["S", "..."],
  ["T", "-"],
  ["U", "..-"],
  ["V", "...-"],
  ["W", ".--"],
  ["X", "-..-"],
  ["Y", "-.--"],
  ["Z", "--.."],
  ["0", "-----"],
  ["1", ".----"],
  ["2", "..---"],
  ["3", "...--"],
  ["4", "....-"],
  ["5", "....."],
  ["6", "-...."],
  ["7", "--..."],
  ["8", "---.."],
  ["9", "----."],
  [".", ".-.-.-"],
  [",", "--..--"],
  ["?", "..--.."],
  ["'", ".----."],
  ["!", "-.-.--"],
  ["/", "-..-."],
  ["(", "-.--."],
  [")", "-.--.-"],
  ["&", ".-..."],
  [":", "---..."],
  [";", "-.-.-."],
  ["=", "-...-"],
  ["+", ".-.-."],
  ["-", "-....-"],
  ["_", "..--.-"],
  ['"', ".-..-."],
  ["@", ".--.-."],
];

const TO_MORSE = new Map(TABLE);
const FROM_MORSE = new Map(TABLE.map(([text, code]) => [code, text]));

/** Prefix the Transmitter uses to mark a Morse payload inside a message body. */
export const MORSE_PREFIX = "[MORSE] ";

/** Encode text as Morse. Words are separated by " / ". */
export function textToMorse(text: string): string {
  return text
    .toUpperCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) =>
      [...word]
        .map((char) => TO_MORSE.get(char) ?? "")
        .filter(Boolean)
        .join(" "),
    )
    .filter(Boolean)
    .join(" / ");
}

/** Decode Morse back to text. Unknown codes are skipped, never mangled. */
export function morseToText(code: string): string {
  return code
    .replace(/\s*\/\s*/g, "  ")
    .trim()
    .split("  ")
    .map((word) =>
      word
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((symbol) => FROM_MORSE.get(symbol) ?? "")
        .join(""),
    )
    .filter(Boolean)
    .join(" ")
    .trim();
}

/** True when a body is a Morse payload from the Transmitter. */
export function isMorseBody(body: string): boolean {
  return body.startsWith(MORSE_PREFIX);
}

/** The Morse code inside a marked body. */
export function morseBodyCode(body: string): string {
  return body.startsWith(MORSE_PREFIX) ? body.slice(MORSE_PREFIX.length) : "";
}

/** A short sanity test for the composer's "looks like Morse" hint. */
export function looksLikeMorse(value: string): boolean {
  const text = value.trim();
  if (!text) return false;
  return /^[-./\s]+$/.test(text) && /[-.]/.test(text);
}
