/**
 * Verifies the AI credential selection and failure wording.
 *
 * The live failure this guards: every provider key bound on the deployment was
 * refused (401/403), and the client only ever saw Convex's redacted "Server
 * Error", so there was no way to tell "no key configured" from "key rejected"
 * from "out of credit". These checks pin the ordering (deployment key first,
 * Dungeon Master's saved key second, no duplicates, no blank values) and the exact
 * sentence each status produces.
 *
 * Run: bun run verify:ai-keys
 */
import { aiFailureMessage, keyCandidates } from "../src/convex/aiKeys";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

console.log("\n[1] Candidate order and de-duplication");
const both = keyCandidates("deployment-key", "master-key");
ok("deployment key is tried first", both[0]?.source === "deployment");
ok("Dungeon Master key is the second chance", both[1]?.source === "master");
ok("exactly two candidates", both.length === 2, `${both.length}`);

const onlyDeployment = keyCandidates("deployment-key", null);
ok(
  "a missing Master key leaves one candidate",
  onlyDeployment.length === 1 && onlyDeployment[0].source === "deployment",
);

const onlyMaster = keyCandidates(undefined, "master-key");
ok(
  "with no deployment key the Master key is used first",
  onlyMaster.length === 1 && onlyMaster[0].source === "master",
);

ok("no keys at all yields no candidates", keyCandidates(null, null).length === 0);
ok(
  "blank and whitespace-only keys are ignored",
  keyCandidates("", "   ").length === 0,
);
ok(
  "keys are trimmed before use",
  keyCandidates("  spaced-key  ", null)[0]?.key === "spaced-key",
);
ok(
  "an identical key is not sent twice",
  keyCandidates("same-key", "same-key").length === 1,
);

console.log("\n[2] Failure wording distinguishes the cases");
const rejectedOne = aiFailureMessage(401, 1, 3);
const rejectedEveryKey = aiFailureMessage(401, 4, 3);
ok(
  "a single rejected key points at Settings → Owner Controls",
  rejectedOne.includes("Settings → Owner Controls") &&
    !rejectedOne.includes("both"),
  rejectedOne,
);
ok(
  "a rejected deployment + Master key says both were refused",
  rejectedEveryKey.includes("both"),
  rejectedEveryKey,
);
ok(
  "403 is treated as a rejected key",
  aiFailureMessage(403, 1, 3).includes("rejected the configured key"),
);
ok(
  "402 reports an out-of-credit account",
  aiFailureMessage(402, 1, 3).includes("out of credit"),
);
ok(
  "429 reports rate limiting",
  aiFailureMessage(429, 1, 3).includes("rate limiting"),
);
ok(
  "any other status is reported with its code",
  aiFailureMessage(500, 1, 3).includes("HTTP 500"),
);
ok(
  "no status at all means an empty reply",
  aiFailureMessage(0, 3, 3).includes("empty reply"),
);
ok(
  "a message is always produced",
  [0, 400, 401, 402, 403, 429, 500, 502].every(
    (status) => aiFailureMessage(status, 1, 3).length > 0,
  ),
);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
