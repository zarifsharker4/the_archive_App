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
const emailOtp = read("src/convex/auth/emailOtp.ts");
const devOtp = read("src/convex/auth/DevEmailOTP.ts");
const tagAuth = read("src/convex/auth/tagAuth.ts");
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

console.log('\n[6] Auth email sender identity and real delivery');

ok(
  "sender name is the hardcoded Hawkins Lab identity",
  emailOtp.includes(
    'export const AUTH_EMAIL_SENDER_NAME = "Hawkins Lab — The Archive";',
  ),
);
ok(
  "delivery runs only through EmailJS and no gateway fallback",
  emailOtp.includes("EMAILJS_SERVICE_ID") &&
    emailOtp.includes("EMAILJS_TEMPLATE_ID") &&
    emailOtp.includes("EMAILJS_PUBLIC_KEY") &&
    emailOtp.includes("EMAILJS_PRIVATE_KEY") &&
    emailOtp.includes("https://api.emailjs.com/api/v1.0/email/send") &&
    emailOtp.includes("accessToken: config.privateKey") &&
    !/VLY_INTEGRATION_KEY/.test(emailOtp) &&
    !/integrations\.vly\.ai/.test(emailOtp) &&
    !/RESEND_API_KEY/.test(emailOtp) &&
    !/api\.resend\.com/.test(emailOtp) &&
    !/onboarding@resend\.dev/.test(emailOtp) &&
    !/freebuff/i.test(emailOtp),
);
ok(
  "the legacy gateway client and its documentation are gone",
  read("src/lib/vly-integrations.ts") === "" &&
    read("integrations.md") === "" &&
    !read("src/main.tsx").includes("vly-integrations"),
);
ok(
  "a failed tag-code delivery cannot leave a stale code or cooldown",
  /internal\.authTag\.clearLoginCode/.test(tagAuth) &&
    read("src/convex/authTag.ts").includes("export const clearLoginCode"),
);
ok(
  "a missing transport returns one clean sentence, never a stack",
  emailOtp.includes("const DELIVERY_FAILED =") &&
    emailOtp.includes("throw new Error(DELIVERY_FAILED)") &&
    !/Sign-in email is not configured/.test(emailOtp) &&
    !emailOtp.includes("[DEV EMAIL OTP]"),
);
ok(
  "both auth flows deliver through one branded entry point",
  // The email-OTP provider and the tag-first sign-in flow emit through
  // `sendAuthCode`, so the branded sender has a single source of truth.
  /export async function sendAuthCode\(/.test(emailOtp) &&
    tagAuth.includes('import { sendAuthCode } from "./emailOtp"') &&
    tagAuth.includes("await sendAuthCode(") &&
    /await sendAuthCode\(\s*email,\s*issued\.code\)/.test(devOtp),
);
ok(
  "the verification mail renders the branded identity and the code",
  emailOtp.includes("${AUTH_EMAIL_SENDER_NAME}") &&
    emailOtp.includes("${token}") &&
    emailOtp.includes("Your verification code") &&
    emailOtp.includes("Security notice") &&
    emailOtp.includes("Never share this code with anyone"),
);
ok(
  "codes are fresh 6-digit values from a cryptographic source",
  read("src/convex/authEmailOtp.ts").includes("crypto.getRandomValues") &&
    read("src/convex/authEmailOtp.ts").includes("padStart(6, \"0\")") &&
    read("src/convex/auth/DevEmailOTP.ts").includes("/^\\d{6}$/"),
);
ok(
  "the transport diagnostic reports the branded identity without secrets",
  /emailTransportInfo = internalAction/.test(emailOtp) &&
    emailOtp.includes("senderName: AUTH_EMAIL_SENDER_NAME") &&
    emailOtp.includes("emailjsConfigured") &&
    !emailOtp.includes("resendApiKeyConfigured") &&
    !/Authorization/.test(emailOtp) &&
    !emailOtp.includes("emailjsPublicKey:"),
);
ok(
  "auth errors are sanitized before they reach the sign-in panel",
  devOtp.includes('import { cleanAuthError } from "./cleanError"') &&
    tagAuth.includes('import { cleanAuthError } from "./cleanError"') &&
    read("src/pages/Auth.tsx").includes("[CONVEX"),
);
// Strip comments so the doc comment that *names* the avoided identifiers is
// not mistaken for code that uses them.
const emailOtpCode = emailOtp
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split("\n")
  .filter((line) => !line.trim().startsWith("//"))
  .join("\n");
ok(
  "no erratic sender identifiers are referenced in code",
  !emailOtpCode.includes("warm-carpets-relax") && !emailOtpCode.includes("TagDrop"),
);
ok("manifest no longer brands the app as a PWA artifact", manifest.includes('"name": "The Archive"'));

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
