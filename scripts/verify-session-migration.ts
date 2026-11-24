/**
 * Verifies the session-migration, landing-layout, feature-naming and email
 * branding requirements from the production overhaul directive.
 *
 * These are static (source-level) assertions in the same style as the other
 * `scripts/verify-*.ts` checks: they pin the wiring that is easy to regress —
 * which matters here because the failure modes are silent (a token quietly
 * blanked, a relay that never delivers, an email sender silently switching
 * transports).
 *
 * Run: bun run verify:session-migration
 */
import { readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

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

const read = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
};

const session = read("src/lib/cross-domain-session.ts");
const accounts = read("src/lib/accounts.ts");
const main = read("src/main.tsx");
const landing = read("src/pages/Landing.tsx");
const manifest = read("public/manifest.webmanifest");

console.log("\n[1] Cross-domain session handoff actually delivers a token");

for (const symbol of [
  "buildSessionHandoffUrl",
  "consumeSessionHandoffFromUrl",
  "applyBootstrapPayload",
  "installSessionRelayListener",
  "captureActiveSession",
  "relaySessionToTarget",
]) {
  ok(`exports ${symbol}`, session.includes(`export function ${symbol}`));
}
// `stashSessionExport()` was removed on purpose: it wrote a second, permanent
// copy of the live JWT *and refresh token* to localStorage, which sign-out
// never cleared. Its absence is the shipped behaviour, so it is asserted as
// such rather than left as a stale "must exist" expectation.
ok(
  "the token-leaking stashSessionExport is gone",
  !session.includes("export function stashSessionExport") &&
    session.includes("Removed deliberately: `stashSessionExport()`"),
);
ok(
  "session travels in a URL fragment",
  session.includes("HANDOFF_HASH_PREFIX") && session.includes("#archive-session="),
);
ok(
  "fragment is stripped from the address bar",
  session.includes("history.replaceState"),
);
ok(
  "outbound relay targets the canonical host explicitly",
  session.includes("postMessage(payload, CANONICAL_ORIGIN)"),
);
ok(
  "the broken same-origin relay is gone",
  !session.includes("window.postMessage(payload, targetOrigin)") &&
    !session.includes("TARGET_ORIGINS"),
);

console.log("\n[2] A live session is never destroyed or swapped");

ok(
  "inbound payload is skipped while a valid session exists",
  session.includes("if (existing && authTokenLooksCompatible(existing)) return EMPTY_RESULT;"),
);
ok(
  "tokens are validated for this deployment (aud/exp)",
  session.includes('const APPLICATION_ID = "convex"') &&
    session.includes("claims.aud !== APPLICATION_ID"),
);
ok(
  "expired tokens are rejected",
  session.includes("claims.exp * 1000 < Date.now()"),
);
ok(
  "an empty JWT is never written to storage",
  /if \(snapshot\.jwt\) \{\s*\n\s*localStorage\.setItem\(keys\.jwtKey, snapshot\.jwt\);/.test(
    accounts,
  ),
);
ok(
  "denormalized starter snapshot (`jwt: \"\"`) is no longer imported",
  !/jwt:\s*""/.test(main),
);
ok(
  "storage keys are derived from the deployment address",
  accounts.includes("export function authStorageKeys") &&
    accounts.includes('CONVEX_URL.replace(/[^a-zA-Z0-9]/g, "")'),
);

console.log("\n[3] The handoff is applied before Convex Auth initializes");

ok(
  "main.tsx consumes the fragment at module scope",
  main.includes("consumeSessionHandoffFromUrl()"),
);
const handoffCall = main.indexOf("consumeSessionHandoffFromUrl()");
const clientInit = main.indexOf("new ConvexReactClient(");
ok(
  "…and before the Convex client is constructed",
  handoffCall > -1 && clientInit > -1 && handoffCall < clientInit,
);
ok(
  "a relayed session triggers exactly one reload",
  main.includes("RELAY_RELOAD_KEY") && main.includes("window.location.reload()"),
);
ok(
  "signed-in users on a secondary host get a one-click move",
  main.includes("<SessionHandoffBanner />") &&
    main.includes("buildSessionHandoffUrl(\"/dashboard\")"),
);

console.log("\n[4] Landing page: clean top section and sectioned content");

const heroStart = landing.indexOf("Hero / top section.");
const ninaStart = landing.indexOf("Nina Project — the named feature");
const hero = heroStart > -1 && ninaStart > heroStart ? landing.slice(heroStart, ninaStart) : "";
ok("hero block located", hero.length > 0);
ok("app name is the hero headline", hero.includes("The <span className=\"text-gradient-neon\">Archive</span>"));
ok("main Launch button is in the top section", hero.includes("Launch Application"));
const order = ["Sign In", "Create Account", "Guest Account"].map((label) =>
  hero.indexOf(`>\n                ${label}\n`),
);
ok(
  "actions are ordered Sign In → Create Account → Guest Account",
  order[0] > -1 && order[0] < order[1] && order[1] < order[2],
  `indexes ${order.join(",")}`,
);
ok(
  "Nina Project sits directly under the top section",
  ninaStart > heroStart && ninaStart > -1,
);
ok(
  "copyright footer is the last block on the page",
  landing.includes("</footer>\n    </div>\n  );\n}") &&
    landing.lastIndexOf("All Rights Reserved") > landing.lastIndexOf("<footer"),
);
ok("footer is pinned to the bottom of the flex column", landing.includes("mt-auto border-t"));

console.log("\n[5] Feature name is strictly \"Nina Project\"");

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return walk(full);
    return full.endsWith(".tsx") || full.endsWith(".ts") || full.endsWith(".json")
      ? [full]
      : [];
  });
const sources = [...walk("src"), "public/manifest.webmanifest"];
const offenders = sources.filter((file) => {
  const body = read(file);
  return body.includes("The Nina Project") || body.includes("Featuring");
});
ok(
  "no \"The Nina Project\" / \"Featuring\" copy remains",
  offenders.length === 0,
  offenders.join(", "),
);
ok("landing labels the feature \"Nina Project\"", landing.includes("Nina Project"));

console.log("\n[6] Firebase Google/GitHub auth");

ok(
  "the app initialises Firebase with the project configuration",
  read("src/lib/firebase.ts").includes('projectId: "thearchiveapp-vercel-app"') &&
    read("src/lib/firebase.ts").includes("initializeApp(firebaseConfig)") &&
    read("src/lib/firebase.ts").includes("getAnalytics(firebaseApp)"),
);
ok(
  "sign-in and sign-up use the Google and GitHub providers",
  read("src/lib/firebase-auth.ts").includes("GoogleAuthProvider") &&
    read("src/lib/firebase-auth.ts").includes("GithubAuthProvider") &&
    read("src/lib/firebase-auth.ts").includes("signInWithPopup"),
);
ok(
  "only a provider-verified address links to an existing Archive row",
  read("src/convex/auth/firebaseAuth.ts").includes(
    "shouldLinkViaEmail: trustedEmail",
  ) &&
    read("src/convex/auth/firebaseAuth.ts").includes("providerVerifiesEmail") &&
    read("src/pages/Auth.tsx").includes('signIn("firebase", { idToken })'),
);
ok(
  "the Convex session is minted from a verified Firebase token",
  read("src/convex/firebaseVerify.ts").includes("verifySignature") &&
    read("src/convex/firebaseVerify.ts").includes("securetoken") &&
    read("src/pages/Auth.tsx").includes('signIn("firebase", { idToken })'),
);
ok(
  "the emailed one-time-code system is gone",
  read("src/convex/auth/DevEmailOTP.ts") === "" &&
    read("src/convex/auth/emailOtp.ts") === "" &&
    read("src/convex/authEmailOtp.ts") === "" &&
    !read("src/convex/auth.ts").includes("email-otp") &&
    !read("src/pages/Auth.tsx").includes("Send Code to Email") &&
    // Email sign-in is a PIN + Secret Word credential now, not a mailed code.
    read("src/pages/Auth.tsx").includes('signIn("email-pin"'),
);
ok("manifest no longer brands the app as a PWA artifact", manifest.includes('"name": "The Archive"'));

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
