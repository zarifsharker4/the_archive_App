/**
 * Voice Notebook de-duplication + audio boost invariants.
 *
 * The duplication bug is a logic bug, so it is tested as one: the merge helpers
 * are exercised directly with the exact sequences Web Speech produces (replayed
 * finals, echoed tails, interim overlap), and the wiring is asserted against
 * the source that runs in the browser.
 *
 * Run: bun run verify:voice
 */
import { readFileSync } from "node:fs";
import {
  appendTranscript,
  dedupeSentences,
  visibleInterim,
} from "../src/lib/transcript";

let pass = 0;
let fail = 0;

function ok(name: string, condition: boolean, detail = "") {
  if (condition) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const read = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

const notebook = read("src/components/archive/VoiceNotebook.tsx");

console.log("\n[1] Transcript merge: one sentence is stored once");

ok(
  "a first segment is kept verbatim",
  appendTranscript("", "The archive is open.") === "The archive is open.",
);

ok(
  "a re-delivered final is dropped",
  appendTranscript("The archive is open.", "The archive is open.") ===
    "The archive is open.",
);

// Chrome resets resultIndex to 0 and replays the whole list: the same sentence
// arrives five or six times in a row.
let replayed = "";
for (let i = 0; i < 6; i += 1) {
  replayed = appendTranscript(replayed, "We walked into the vault.");
}
ok(
  "six replays of one sentence produce it exactly once",
  replayed === "We walked into the vault.",
  replayed,
);

ok(
  "a repeated sentence body still collapses to one copy",
  appendTranscript("open the door", "Open the door.") === "open the door",
);

ok(
  "an echoed tail loses only the overlapping words",
  appendTranscript(
    "I went down to the basement",
    "to the basement and found the tape",
  ) === "I went down to the basement and found the tape",
  appendTranscript(
    "I went down to the basement",
    "to the basement and found the tape",
  ),
);

ok(
  "punctuation differences do not defeat the duplicate check",
  appendTranscript("hello world", "Hello, world!") === "hello world",
);

ok(
  "genuinely new sentences still append",
  appendTranscript("Hello world.", "Second sentence.") ===
    "Hello world. Second sentence.",
);

console.log("\n[2] Interim preview never repeats the final text");

ok(
  "an interim that echoes the final is hidden",
  visibleInterim("The tape is rolling.", "The tape is rolling.") === "",
);
ok(
  "an interim that echoes the tail shows only the new words",
  visibleInterim("The tape is rolling.", "is rolling fast") === "fast",
  visibleInterim("The tape is rolling.", "is rolling fast"),
);
ok(
  "fresh interim text is preserved",
  visibleInterim("The tape is rolling.", "and the lights") === "and the lights",
);
ok("empty interim stays empty", visibleInterim("anything", "   ") === "");

console.log("\n[2b] Sentence-level de-duplication of the finished transcript");

ok(
  "an immediately repeated sentence is removed",
  dedupeSentences("The tape rolled. The tape rolled.") === "The tape rolled.",
  dedupeSentences("The tape rolled. The tape rolled."),
);
ok(
  "a repeat with different punctuation still collapses",
  dedupeSentences("Open the door. open the door") === "Open the door.",
  dedupeSentences("Open the door. open the door"),
);
ok(
  "distinct sentences are untouched",
  dedupeSentences("One. Two. Three.") === "One. Two. Three.",
);
ok(
  "paragraph breaks survive",
  dedupeSentences("First line.\n\nSecond line.") === "First line.\n\nSecond line.",
  JSON.stringify(dedupeSentences("First line.\n\nSecond line.")),
);
ok("an empty transcript stays empty", dedupeSentences("   ") === "");
ok(
  "the notebook displays the de-duplicated text",
  /dedupeSentences\(final\)/.test(notebook),
);

console.log("\n[3] Recognizer wiring in the Voice Notebook");

ok(
  "every result in the event is walked, not only from resultIndex",
  /for \(let i = 0; i < event\.results\.length; i \+= 1\)/.test(notebook),
);
ok(
  "the stale resultIndex loop is gone",
  !/i = event\.resultIndex/.test(notebook),
);
ok(
  "final results are tracked per index and text",
  /committed\.get\(i\) === spoken/.test(notebook) &&
    /committed\.set\(i, spoken\)/.test(notebook),
);
ok(
  "fresh finals go through the duplicate guard",
  /appendTranscript\(prev, formatted\)/.test(notebook),
);
ok(
  "the live preview uses the overlap-trimmed interim",
  /visibleInterim\(transcript, interim\)/.test(notebook),
);
ok(
  "the recognizer map is rebuilt for each recording session",
  /const committed = new Map<number, string>\(\)/.test(notebook),
);

console.log("\n[4] Deployment surfaces");

const grid = read("src/components/archive/GridHub.tsx");
const themes = read("src/components/archive/ThemesTab.tsx");
const player = read("src/lib/music-player.ts");

ok(
  "the Grid keeps its single top Master Controls bar pointing at /dashboard/master",
  /to="\/dashboard\/master"/.test(grid) &&
    /Master Controls/.test(grid) &&
    /isMaster && \(/.test(grid),
);
ok(
  "no duplicate Master Controls tile sits inside the grid",
  !/label: "Master Controls"/.test(grid),
);

const order = ['id: "themes"', 'id: "music"', 'id: "ui"', 'id: "scaling"'].map(
  (needle) => themes.indexOf(needle),
);
ok(
  "the settings module declares all four steps",
  order.every((at) => at >= 0),
);
ok(
  "the steps are ordered Themes → Music → UI → Scaling Presets",
  order.every((at, index) => index === 0 || (at > order[index - 1] && at >= 0)),
);
ok(
  "playback survives leaving the Music section",
  // The <audio> element lives in the player singleton, not in the page, so
  // navigating away can never stop the track.
  /document\.createElement\("audio"\)/.test(player) &&
    /document\.body\.appendChild/.test(player),
);
ok(
  "the Music section is deep-linkable through ?section= and keeps ?tab=music",
  /params\.get\("section"\)/.test(themes) && /params\.get\("tab"\)/.test(themes),
);

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
