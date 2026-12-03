/**
 * International Morse code — the single table shared by the translator dialog
 * and the chat composer's quick convert action.
 *
 * Encoding is word-aware: letters are separated by one space and words by
 * `" / "`, which is the convention every other Morse tool reads. Decoding is
 * deliberately forgiving: any run of whitespace counts as a letter gap, `/`
 * (or `|`) is a word gap, and unknown codes are dropped instead of poisoning
 * the whole message.
 */

const MORSE: Record<string, string> = {
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.",
  G: "--.", H: "....", I: "..", J: ".---", K: "-.-", L: ".-..",
  M: "--", N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.",
  S: "...", T: "-", U: "..-", V: "...-", W: ".--", X: "-..-",
  Y: "-.--", Z: "--..",
  "1": ".----", "2": "..---", "3": "...--", "4": "....-", "5": ".....",
  "6": "-....", "7": "--...", "8": "---..", "9": "----.", "0": "-----",
  ".": ".-.-.-", ",": "--..--", "?": "..--..", "'": ".----.",
  "!": "-.-.--", "/": "-..-.", "(": "-.--.", ")": "-.--.-",
  "&": ".-...", ":": "---...", ";": "-.-.-.", "=": "-...-",
  "+": ".-.-.", "-": "-....-", _: "..--.-", '"': ".-..-.",
  $: "...-..-", "@": ".--.-.",
};

const REVERSE: Record<string, string> = Object.fromEntries(
  Object.entries(MORSE).map(([char, code]) => [code, char]),
);

/** Text → International Morse. Unknown characters are skipped. */
export function toMorse(text: string): string {
  return text
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .map((word) =>
      word
        .split("")
        .map((char) => MORSE[char] ?? "")
        .filter(Boolean)
        .join(" "),
    )
    .filter(Boolean)
    .join(" / ");
}

/** International Morse → text. Tolerant of messy spacing and separators. */
export function fromMorse(input: string): string {
  const tokens = input.trim().replace(/\s+/g, " ").split(" ").filter(Boolean);
  const words: string[] = [];
  let current = "";

  const closeWord = () => {
    words.push(current);
    current = "";
  };

  for (const token of tokens) {
    if (token === "/" || token === "|") {
      closeWord();
      continue;
    }
    const char = REVERSE[token];
    if (char) current += char;
  }
  if (current || words.length === 0) closeWord();

  return words.filter((word) => word.length > 0).join(" ");
}

/** True when the string can only be Morse (dots, dashes and separators). */
export function looksLikeMorse(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (!/[.-]/.test(trimmed)) return false;
  return /^[./|\s-]+$/.test(trimmed);
}

/**
 * Flip a draft between English and Morse, guessing the direction.
 *
 * This is what the composer's quick toggle uses: a member who typed plain text
 * gets Morse, and a member who pasted Morse gets English back.
 */
export function convertDraft(text: string): string {
  return looksLikeMorse(text) ? fromMorse(text) : toMorse(text);
}
