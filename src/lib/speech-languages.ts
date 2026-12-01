/**
 * Speech locales for the Notebook's dictation button.
 *
 * The Web Speech API runs on the device's speech engine and takes any BCP-47
 * locale tag. English and Bangla are the two defaults the Notebook ships with;
 * every other locale here can be added to the quick-select strip and used the
 * same way — if the device has no voice data for it, the recogniser reports
 * `language-not-supported` and the Notebook shows the graceful fallback
 * instead of failing silently.
 *
 * There is no browser API to download a speech pack from a page, so the
 * `SPEECH_PACK_STEPS` copy tells the member exactly where the OS/browser
 * downloads it (Chrome, Android, iOS). That is the honest version of
 * "download a language pack".
 */

export interface SpeechLanguage {
  /** BCP-47 tag handed to `SpeechRecognition.lang`. */
  id: string;
  /** English name, used for search. */
  label: string;
  /** Name in the language itself, when it differs. */
  native?: string;
}

/** The two defaults that are always offered, in this order. */
export const DEFAULT_SPEECH_LANGUAGES = ["en-US", "bn-BD"] as const;

/** Locale catalogue offered by "Add language". */
export const SPEECH_LANGUAGES: SpeechLanguage[] = [
  { id: "en-US", label: "English (US)" },
  { id: "en-GB", label: "English (UK)" },
  { id: "en-IN", label: "English (India)" },
  { id: "en-AU", label: "English (Australia)" },
  { id: "bn-BD", label: "Bengali (Bangladesh)", native: "বাংলা" },
  { id: "bn-IN", label: "Bengali (India)", native: "বাংলা" },
  { id: "hi-IN", label: "Hindi", native: "हिन्दी" },
  { id: "ur-PK", label: "Urdu", native: "اردو" },
  { id: "ta-IN", label: "Tamil", native: "தமிழ்" },
  { id: "te-IN", label: "Telugu", native: "తెలుగు" },
  { id: "mr-IN", label: "Marathi", native: "मराठी" },
  { id: "gu-IN", label: "Gujarati", native: "ગુજરાતી" },
  { id: "kn-IN", label: "Kannada", native: "ಕನ್ನಡ" },
  { id: "ml-IN", label: "Malayalam", native: "മലയാളം" },
  { id: "pa-IN", label: "Punjabi", native: "ਪੰਜਾਬੀ" },
  { id: "ne-NP", label: "Nepali", native: "नेपाली" },
  { id: "si-LK", label: "Sinhala", native: "සිංහල" },
  { id: "ar-SA", label: "Arabic", native: "العربية" },
  { id: "fa-IR", label: "Persian", native: "فارسی" },
  { id: "tr-TR", label: "Turkish", native: "Türkçe" },
  { id: "he-IL", label: "Hebrew", native: "עברית" },
  { id: "es-ES", label: "Spanish", native: "Español" },
  { id: "es-MX", label: "Spanish (Mexico)", native: "Español" },
  { id: "fr-FR", label: "French", native: "Français" },
  { id: "de-DE", label: "German", native: "Deutsch" },
  { id: "it-IT", label: "Italian", native: "Italiano" },
  { id: "pt-BR", label: "Portuguese (Brazil)", native: "Português" },
  { id: "pt-PT", label: "Portuguese (Portugal)", native: "Português" },
  { id: "nl-NL", label: "Dutch", native: "Nederlands" },
  { id: "pl-PL", label: "Polish", native: "Polski" },
  { id: "ru-RU", label: "Russian", native: "Русский" },
  { id: "uk-UA", label: "Ukrainian", native: "Українська" },
  { id: "cs-CZ", label: "Czech", native: "Čeština" },
  { id: "el-GR", label: "Greek", native: "Ελληνικά" },
  { id: "sv-SE", label: "Swedish", native: "Svenska" },
  { id: "da-DK", label: "Danish", native: "Dansk" },
  { id: "nb-NO", label: "Norwegian", native: "Norsk" },
  { id: "fi-FI", label: "Finnish", native: "Suomi" },
  { id: "ro-RO", label: "Romanian", native: "Română" },
  { id: "hu-HU", label: "Hungarian", native: "Magyar" },
  { id: "sw-KE", label: "Swahili", native: "Kiswahili" },
  { id: "id-ID", label: "Indonesian", native: "Bahasa Indonesia" },
  { id: "ms-MY", label: "Malay", native: "Bahasa Melayu" },
  { id: "vi-VN", label: "Vietnamese", native: "Tiếng Việt" },
  { id: "th-TH", label: "Thai", native: "ไทย" },
  { id: "fil-PH", label: "Filipino", native: "Filipino" },
  { id: "zh-CN", label: "Chinese (Simplified)", native: "中文" },
  { id: "zh-TW", label: "Chinese (Traditional)", native: "中文" },
  { id: "ja-JP", label: "Japanese", native: "日本語" },
  { id: "ko-KR", label: "Korean", native: "한국어" },
];

const STORAGE_KEY = "archive.notebook.voice-languages";

/** Look a locale up; unknown tags still render (as the raw tag). */
export function speechLanguage(id: string): SpeechLanguage {
  return (
    SPEECH_LANGUAGES.find((entry) => entry.id === id) ?? { id, label: id }
  );
}

/** Short chip label: the native name when there is one, else the tag. */
export function speechLanguageChip(id: string): string {
  const language = speechLanguage(id);
  const name = language.native ?? language.label;
  return name.length > 16 ? id : name;
}

/**
 * The member's quick-select locales: the two defaults first, then whatever
 * they added, persisted on this device.
 */
export function readQuickLanguages(): string[] {
  const defaults: string[] = [...DEFAULT_SPEECH_LANGUAGES];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaults;
    const seen = new Set(defaults);
    for (const value of parsed) {
      if (typeof value !== "string") continue;
      const id = value.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      defaults.push(id);
    }
  } catch {
    /* private mode or corrupt JSON — defaults are still usable */
  }
  return defaults;
}

export function writeQuickLanguages(ids: string[]): void {
  const defaults = new Set<string>(DEFAULT_SPEECH_LANGUAGES);
  const extra = ids.filter((id) => id.trim() && !defaults.has(id));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(extra));
  } catch {
    /* private mode — the choice just does not survive a reload */
  }
}

/** Does this browser expose the Web Speech recognition API at all? */
export function hasSpeechRecognition(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  return Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition);
}

export interface SpeechPackGuide {
  platform: string;
  steps: string[];
}

/**
 * Where the device stores its offline speech data.
 *
 * A page cannot trigger that download (no browser exposes an API for it), so
 * the Notebook links the member to the exact settings screen instead.
 */
export function speechPackGuide(): SpeechPackGuide {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/android/i.test(ua)) {
    return {
      platform: "Android",
      steps: [
        "Open Settings → System → Languages & input → On-screen keyboard → Gboard.",
        "Tap Voice typing → Languages → Add language, then pick your language.",
        "Gboard downloads the offline voice pack once; dictation then works without a network.",
      ],
    };
  }
  if (/iphone|ipad|ipod/i.test(ua)) {
    return {
      platform: "iPhone / iPad",
      steps: [
        "Open Settings → General → Keyboard → Keyboards → Add New Keyboard.",
        "Pick the language, then tap it and enable Dictation.",
        "iOS downloads the offline dictation data; Siri & Dictation must stay on.",
      ],
    };
  }
  if (/edg\//i.test(ua)) {
    return {
      platform: "Microsoft Edge",
      steps: [
        "Open Settings → Languages → Add languages and add your language.",
        "Enable \"Offer to translate pages\" and keep the language at the top of the list.",
        "Edge uses the online speech service, so dictation needs a connection for most locales.",
      ],
    };
  }
  return {
    platform: "Chrome / Chromium",
    steps: [
      "Open chrome://settings/languages and add your language to the list.",
      "For offline dictation, install the Chrome OS / Android voice pack for that language.",
      "Desktop Chrome streams speech to Google's service, so dictation needs a connection there.",
    ],
  };
}
