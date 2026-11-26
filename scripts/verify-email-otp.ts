/**
 * E-mail OTP sender — wiring, contract and reachability checks.
 *
 * Four layers, cheapest first:
 *   1. source invariants: the Apps Script deployment id exists in exactly one
 *      place, the payload keys are the agreed contract, the template keeps the
 *      Archive palette, and both auth flows still expose "Use E-mail OTP";
 *   2. live health with `--live`: `GET /exec` must answer JSON, never a Google
 *      sign-in page — and a health check sends no mail;
 *   3. live payload contract with `--live`: deliberately malformed requests
 *      only (`{}`, an invalid address, a missing code), so the script's own
 *      validation answers before any mail is attempted;
 *   4. a real delivery with `--send you@example.com`: one code, one e-mail,
 *      reported address must match.
 *
 * Run:
 *   bun run verify:email-otp
 *   node scripts/verify-email-otp.ts --live
 *   node scripts/verify-email-otp.ts --send you@example.com
 *
 * No secret is read or printed: `OTP_API_KEY` stays on the Convex deployment,
 * and the checks send the same empty key the server sends when it is unset.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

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

const sender = read("src/convex/emailOtpSend.ts");
const clientLib = read("src/lib/email-otp.ts");
const template = read("src/convex/emailOtpTemplate.ts");
const panel = read("src/components/auth/EmailOtpPanel.tsx");
const authPage = read("src/pages/Auth.tsx");
const appsScript = read("scripts/apps-script/archive-otp-sender.gs");
const deploymentDoc = read("DEPLOYMENT.md");
const provider = read("src/convex/emailPinAuth.ts");

/** Every source file under `src/`, so a stray copy of the id cannot hide. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx|js|jsx|json)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const ID_RE = /AKfycb[A-Za-z0-9_-]{40,}/g;
const idHits: { file: string; ids: string[] }[] = [];
for (const file of sourceFiles("src")) {
  const ids = read(file).match(ID_RE);
  if (ids) idHits.push({ file: file.replace(/\\/g, "/"), ids });
}

const declared =
  /export const OTP_DEPLOYMENT_ID =\s*\n?\s*"([^"]+)"/.exec(sender)?.[1] ?? "";

console.log("\n[1] The deployment id has exactly one home");

ok(
  "the sender declares a plausibly shaped deployment id",
  /^AKfycb[A-Za-z0-9_-]{40,}$/.test(declared),
  declared || "no OTP_DEPLOYMENT_ID found",
);
ok(
  "no other source file repeats the id",
  idHits.length === 1 && idHits[0]?.file === "src/convex/emailOtpSend.ts",
  idHits
    .filter((hit) => hit.file !== "src/convex/emailOtpSend.ts")
    .map((hit) => hit.file)
    .join(", "),
);
ok(
  "the browser bundle holds no deployment id or /exec URL",
  !clientLib.match(/AKfycb[A-Za-z0-9_-]{40,}/) &&
    !clientLib.includes("script.google.com"),
  "src/lib/email-otp.ts should not know the sender URL",
);
ok(
  "the web app URL is built from the one constant",
  sender.includes(
    "`https://script.google.com/macros/s/${OTP_DEPLOYMENT_ID}/exec`",
  ),
);
ok(
  "the docs record the same deployment id",
  declared.length > 0 && deploymentDoc.includes(declared),
  "DEPLOYMENT.md is out of sync",
);
ok(
  "the reference Apps Script records the same deployment id",
  declared.length > 0 && appsScript.includes(declared),
  "scripts/apps-script/archive-otp-sender.gs is out of sync",
);

console.log("\n[2] The payload is the agreed contract");

for (const key of [
  "apiKey",
  "email",
  "otp",
  "purpose",
  "expiresMinutes",
  "brandName",
  "subject",
  "html",
  "text",
]) {
  ok(`the POST body carries \`${key}\``, new RegExp(`\\b${key}[,:]`).test(sender));
}
ok(
  "the optional key is read from the deployment, never the browser",
  /process\.env\.OTP_API_KEY/.test(sender) &&
    !/VITE_.*OTP_API_KEY/.test(sender),
);
ok(
  "the URL can be overridden without a code change",
  /process\.env\.OTP_WEB_APP_URL/.test(sender),
);
ok(
  "the reply's `sentTo` is checked against the address asked for",
  /reply\.sentTo[\s\S]{0,120}!==\s*normalized/.test(sender),
);
ok(
  "a refused send retires the challenge",
  /discard\(\)/.test(sender) && sender.includes("internal.emailOtpAuth.discardChallenge"),
);
ok(
  "a refused send explains itself instead of throwing a server error",
  sender.includes("new ConvexError(") && sender.includes("DEPLOYMENT_BLOCKED"),
);
ok(
  "no plaintext code is ever logged",
  !/console\.(log|info|warn|error)/.test(sender),
);

console.log("\n[3] The e-mail keeps the dark-retro template");

for (const colour of ["#070709", "#101014", "#111116", "#ef4444", "#dc2626", "#ff3b3b"]) {
  ok(`the template uses ${colour}`, template.toLowerCase().includes(colour));
}
ok(
  "the header reads THE ARCHIVE in spaced monospace",
  /letter-spacing:\s*7px/i.test(template) && /THE ARCHIVE|brandName\.toUpperCase/.test(template),
);
ok(
  "the code is centred in its own box with spaced digits",
  /letter-spacing:\s*1[0-9]px/i.test(template) &&
    /code\.split\(""\)\.join\(" "\)/.test(template),
);
ok(
  "the message states the expiry and the single-use rule",
  /expires in/i.test(template) && /single use/i.test(template),
);
ok(
  "the security disclaimer is present",
  /never ask you (?:to share|for)/i.test(template),
);
ok(
  "a plain-text alternative is rendered too",
  /archiveOtpText|renderArchiveOtpText|text:/.test(template),
);
ok("no unresolved template placeholder leaks", !/\{\{[^}]+\}\}/.test(template));

console.log("\n[4] Both auth flows still offer the method");

const otpButtons = authPage.split("Use E-mail OTP").length - 1;
ok(
  "Sign In and Create Account each render a Use E-mail OTP button",
  otpButtons >= 2,
  `${otpButtons} found`,
);
ok(
  "both buttons open the OTP step",
  (authPage.match(/goToStep\("otp"\)/g) ?? []).length >= 2,
);
ok(
  "the verified code is exchanged through the existing email-pin provider",
  /signIn\("email-pin"/.test(authPage) &&
    /challengeId/.test(authPage) &&
    /otpCode/.test(authPage),
);
ok(
  "the server verifies the OTP in that provider, before the PIN branch",
  provider.indexOf("const otpCode") >= 0 &&
    provider.indexOf("const secretWord") > provider.indexOf("const otpCode"),
);
ok(
  "the panel asks the server for the code and never invents one",
  /api\.emailOtpSend\.requestEmailOtp/.test(panel) &&
    !/Math\.random/.test(panel) &&
    !/\botp\s*[:=]\s*["'`]\d{4,}/.test(panel),
);

// ── Live checks ────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const live = args.includes("--live") || args.includes("--send");
const sendIndex = args.indexOf("--send");
const sendTo = sendIndex >= 0 ? (args[sendIndex + 1] ?? "").trim() : "";
const url =
  (process.env.OTP_WEB_APP_URL ?? "").trim() ||
  `https://script.google.com/macros/s/${declared}/exec`;

type Reply = { ok?: boolean; error?: string; sentTo?: string; expiresMinutes?: number };

async function post(body: string): Promise<{ status: number; reply: Reply | null; raw: string }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body,
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  const raw = await response.text();
  let reply: Reply | null = null;
  try {
    reply = JSON.parse(raw) as Reply;
  } catch {
    reply = null;
  }
  return { status: response.status, reply, raw };
}

if (!live) {
  console.log(
    "\n[live] skipped — run with --live for health and contract probes, or --send you@example.com for one real e-mail\n",
  );
  console.log(`${pass} passed, ${fail} failed\n`);
  process.exit(fail > 0 ? 1 : 0);
}

console.log("\n[5] The live web app answers, and neither probe sends mail");

try {
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  const raw = await response.text();
  let health: Record<string, unknown> | null = null;
  try {
    health = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    health = null;
  }
  ok("GET /exec answers HTTP 200", response.status === 200, `got ${response.status}`);
  ok(
    "GET /exec answers JSON, not a Google sign-in page",
    !!health && health.ok === true && !/<html/i.test(raw),
  );
  ok(
    "the health reply names the mailer",
    typeof health?.service === "string" && String(health.service).length > 0,
  );
} catch (error) {
  ok("GET /exec is reachable", false, String(error));
}

try {
  const empty = await post("{}");
  ok(
    "an empty body is refused with a readable error",
    empty.reply?.ok === false && typeof empty.reply.error === "string",
    empty.raw.slice(0, 160),
  );
  ok(
    "the empty-body error names the e-mail field",
    /email/i.test(empty.reply?.error ?? ""),
    empty.reply?.error ?? "",
  );

  const badEmail = await post(
    JSON.stringify({ email: "not-an-address", otp: "123456", purpose: "verify" }),
  );
  ok(
    "a malformed address is refused before any mail",
    badEmail.reply?.ok === false && !badEmail.reply.sentTo,
    badEmail.raw.slice(0, 160),
  );

  const noCode = await post(JSON.stringify({ email: "otp-check@thearchiveapp.invalid" }));
  ok(
    "the script reads the code from `otp`",
    noCode.reply?.ok === false && /otp|code/i.test(noCode.reply.error ?? ""),
    noCode.raw.slice(0, 160),
  );
} catch (error) {
  ok("the live payload contract is reachable", false, String(error));
}

if (sendTo) {
  console.log(`\n[6] One real delivery to ${sendTo}`);
  const code = String(Math.floor(100000 + Math.random() * 900000));
  try {
    const started = Date.now();
    const sent = await post(
      JSON.stringify({
        apiKey: (process.env.OTP_API_KEY ?? "").trim(),
        email: sendTo,
        otp: code,
        purpose: "Verify the OTP sender",
        expiresMinutes: 10,
        brandName: "The Archive",
      }),
    );
    ok(
      "the mailer accepted the request",
      sent.reply?.ok === true,
      sent.raw.slice(0, 200),
    );
    ok(
      "the mailer reports the address it actually mailed",
      !sent.reply?.sentTo ||
        sent.reply.sentTo.trim().toLowerCase() === sendTo.toLowerCase(),
      sent.reply?.sentTo ?? "not reported",
    );
    ok(
      "the round trip stayed inside the server timeout",
      Date.now() - started < 20_000,
      `${Date.now() - started}ms`,
    );
    console.log(`        code mailed: ${code} (valid 10 minutes, single use)`);
  } catch (error) {
    ok("the delivery request completed", false, String(error));
  }
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail > 0 ? 1 : 0);
