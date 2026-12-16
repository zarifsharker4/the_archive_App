/**
 * Z — the built-in guide assistant.
 *
 * Z is plain code. There is no model, no network call and no free text: every
 * message below is fixed text, shown once per account per id. Edit a sentence
 * or add an id in this file only.
 *
 * ── Edit one message ─────────────────────────────────────────────────────
 * Change the string after `id:`. That is the whole edit.
 *
 * ── Add an id ────────────────────────────────────────────────────────────
 * Add `"my-id": "One to three short sentences.",` to Z_GUIDE, then map the
 * route to it in `guideIdForPath`.
 * ─────────────────────────────────────────────────────────────────────────
 */

/** Every orientation message. One id per main destination and shared tool. */
export const Z_GUIDE = {
  grid:
    "This is The Grid. Every module starts here. Pick a tile to open it, or use the bottom bar for the main screens.",
  feed:
    "The Feed holds posts, notes and files. Use Drop a file to add one, and search or tag chips to narrow the list.",
  messages:
    "Messages is Cerebro for direct chat. Pick a conversation to read it, or start a new chat with a member.",
  cerebro:
    "Cerebro Studio edits video, audio and text. Choose a clip or a track, then export from the toolbar.",
  forums:
    "Forums holds the community board. Open a category to read threads, or start a thread of your own.",
  reserve:
    "Reserve is your private pin board. Files you keep here stay out of the public feed.",
  workspace:
    "Workspace gathers the making tools. Open a studio, the terminal, the Notebook or Vecna's Clock from here.",
  studio:
    "Archive Studio works on files. Convert, compress or prepare them, then send the result to the Feed.",
  zcode:
    "Z Code is the code terminal. Write in the editor and run the preview to see the result.",
  notebook:
    "Notebook keeps your written notes. Add a note, dictate with the mic, or pin the ones you use most.",
  "stego-shield":
    "Stego Shield hides a message inside an image. Pick the image and the payload, then save the result.",
  "vecna-clock":
    "Vecna's Clock is a timer with music and a focus lock. Set the time and start it to seal the screen.",
  vault:
    "The Vault locks files on this device. Open it with your PIN or fingerprint to add or read them.",
  themes:
    "Themes, Music, UI and Scaling Presets change how the app looks and sounds. Pick a palette, a track, a layout or a text size.",
  settings:
    "Settings holds your account preferences. Use the rows to change the tier, the theme and the Z guide.",
  hawkins:
    "The Hawkins Archive is the book library. Read a book with the daily pass, or publish your own.",
  "rift-vault":
    "The Rift Vault holds encrypted drops. A PIN and a time lock keep them sealed.",
  logs:
    "System Logs shows delivery and beacon status. Read the rows to check what reached members.",
  coins:
    "Archive Coins shows your balance, ad tokens and streak. Claim the daily coin from the top button.",
  "beyond-the-gate":
    "Beyond the Gate is the public manifesto. Read it, play the track, and open the featured link.",
  profile:
    "This is a profile page. You can follow the member, open a chat, or read their drops.",
  "security-system":
    "The Security System shows account counts. Only the Dungeon Master sees this panel.",
  download:
    "The last block of every page holds the Android downloads. Tap the button to get the newest APK.",
  "breach-alerts":
    "Breach Alerts lists security events. Read the log to see what the guard recorded.",
  radar:
    "Radar Drop finds nearby drops. Start a scan to see what is around you.",
  community:
    "Community is the shared wall. Post a request or a file, and read what other members shared.",
  "user-directory":
    "The User Directory lists members. Open a row to visit the profile.",
  nina:
    "The Nina Project holds anonymous drops. Read the inbox, or adjust what you accept.",
  mirror:
    "The Upside Mirror is your shadow profile. Switch faces here without changing your records.",
  reader:
    "The Document Reader opens a file in place. Use the page controls to move through it.",
  master:
    "Master Controls holds the owner tools. Each card manages one part of the deployment.",
  "drop-detail":
    "This page shows one drop. You can download it, copy the link, or comment.",
  "ai-hub":
    "The AI Hub lists the assistants. Pick one to open its chat.",
  "pin-hub":
    "The Security PIN Hub shows your unlock codes. Use it to set or review the login PIN and the Premium PIN.",
  analytics:
    "Analytics shows live counts from the backend. The numbers cover drops, members and grants.",
  "api-integrations":
    "API Integrations stores your provider key. Paste one key and the app detects the provider.",
} as const;

export type ZGuideId = keyof typeof Z_GUIDE;
export type ZGuideMessage = (typeof Z_GUIDE)[ZGuideId];

/** The message for an id, or undefined when the id has no entry yet. */
export function zGuideMessage(id: string): string | undefined {
  return (Z_GUIDE as Record<string, string | undefined>)[id];
}

/** Module console keys (`/dashboard/modules/:module`) → guide id. */
const MODULE_GUIDE_IDS: Record<string, ZGuideId> = {
  logs: "logs",
  pin: "pin-hub",
  analytics: "analytics",
  api: "api-integrations",
};

/**
 * The guide id for a dashboard URL.
 *
 * Longer paths are checked before their parents, so `/dashboard/tools/cerebro`
 * never reads as Messages and `/dashboard/u/@tag` never reads as Settings.
 */
export function guideIdForPath(pathname: string, hash = ""): ZGuideId | undefined {
  const path = (pathname.replace(/\/+$/, "") || "/").toLowerCase();

  if (hash === "#security-system") return "security-system";
  if (path === "/dashboard" || path === "/dashboard/") return "grid";
  if (path.startsWith("/dashboard/feed")) return "feed";
  if (path.startsWith("/dashboard/messages")) return "messages";
  if (path.startsWith("/dashboard/forums")) return "forums";
  if (path.startsWith("/dashboard/reserve")) return "reserve";
  if (path.startsWith("/dashboard/nina") || path.startsWith("/dashboard/ghost"))
    return "nina";
  if (path.startsWith("/dashboard/community")) return "community";
  if (path.startsWith("/dashboard/users")) return "user-directory";
  if (path.startsWith("/dashboard/workspace")) return "workspace";
  if (path.startsWith("/dashboard/tools/studio")) return "studio";
  if (path.startsWith("/dashboard/tools/cerebro")) return "cerebro";
  if (path.startsWith("/dashboard/tools/notebook")) return "notebook";
  if (path.startsWith("/dashboard/tools/zcode")) return "zcode";
  if (path.startsWith("/dashboard/tools/shield")) return "stego-shield";
  if (path.startsWith("/dashboard/tools/vecna-clock")) return "vecna-clock";
  if (path.startsWith("/dashboard/tools/rift")) return "rift-vault";
  if (path.startsWith("/dashboard/tools/radar")) return "radar";
  if (path.startsWith("/dashboard/tools/breach")) return "breach-alerts";
  if (path.startsWith("/dashboard/vault")) return "vault";
  if (path.startsWith("/dashboard/themes")) return "themes";
  if (path.startsWith("/dashboard/settings")) return "settings";
  if (path.startsWith("/dashboard/hawkins")) return "hawkins";
  if (path.startsWith("/dashboard/coins")) return "coins";
  if (path.startsWith("/dashboard/mirror")) return "mirror";
  if (path.startsWith("/dashboard/reader")) return "reader";
  if (path.startsWith("/dashboard/master")) return "master";
  if (path.startsWith("/dashboard/ai")) return "ai-hub";
  if (path.startsWith("/dashboard/drop/")) return "drop-detail";
  if (path.startsWith("/dashboard/u/")) return "profile";
  if (path.startsWith("/dashboard/modules/")) {
    const key = path.slice("/dashboard/modules/".length).split("/")[0];
    return MODULE_GUIDE_IDS[key];
  }
  return undefined;
}

const LOCAL_SEEN_PREFIX = "archive.z.seen.v1.";
const LOCAL_PENDING_PREFIX = "archive.z.pending.v1.";
const LOCAL_OFF_PREFIX = "archive.z.off.v1.";

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode — the server copy still holds the state */
  }
}

/** Offline fallback: the ids this account has seen on this device. */
export function readLocalSeen(userId: string): string[] {
  const raw = safeGet(LOCAL_SEEN_PREFIX + userId);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function writeLocalSeen(userId: string, ids: string[]): void {
  safeSet(LOCAL_SEEN_PREFIX + userId, JSON.stringify([...new Set(ids)].slice(0, 200)));
}

/**
 * Dismissals written while offline. Only these are pushed when the connection
 * returns — the seen mirror above stays local so a server reset can never be
 * undone by an old copy.
 */
export function readLocalPending(userId: string): string[] {
  const raw = safeGet(LOCAL_PENDING_PREFIX + userId);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function writeLocalPending(userId: string, ids: string[]): void {
  safeSet(LOCAL_PENDING_PREFIX + userId, JSON.stringify([...new Set(ids)].slice(0, 200)));
}

/** Offline fallback for the on/off switch. */
export function readLocalEnabled(userId: string): boolean | undefined {
  const raw = safeGet(LOCAL_OFF_PREFIX + userId);
  if (raw === null) return undefined;
  return raw !== "1";
}

export function writeLocalEnabled(userId: string, enabled: boolean): void {
  safeSet(LOCAL_OFF_PREFIX + userId, enabled ? "0" : "1");
}

/** Ask the mounted card to show a tip now (Settings: "Show this screen's tip"). */
export const Z_GUIDE_SHOW_EVENT = "archive:z-guide-show";

/** Tell the mounted card that the seen list was just cleared. */
export const Z_GUIDE_RESET_EVENT = "archive:z-guide-reset";

export function requestZGuide(id?: string): void {
  try {
    window.dispatchEvent(
      new CustomEvent(Z_GUIDE_SHOW_EVENT, { detail: id ?? null }),
    );
  } catch {
    /* no window — nothing to show */
  }
}
