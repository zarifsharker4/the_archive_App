/**
 * Six-digit email OTP sign-in invariants.
 *
 * The sign-in screen must be code-only: no password field, no verification
 * link, no redirect out of the app. These assertions pin the pieces that make
 * that true end to end — the UI steps, the provider registration, the server
 * side code store (expiry, attempts, rate limits, hashed at rest), the mail
 * transport, and the fact that the Dungeon Master and Vault paths are still
 * present and untouched by this flow.
 *
 * Run: bun run verify:auth
 */
import { existsSync, readFileSync } from "node:fs";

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

const authPage = read("src/pages/Auth.tsx");
const authProviders = read("src/convex/auth.ts");
const provider = read("src/convex/auth/DevEmailOTP.ts");
const codeStore = read("src/convex/authEmailOtp.ts");
const transport = read("src/convex/auth/emailOtp.ts");
const schema = read("src/convex/schema.ts");
const firebaseClient = read("src/lib/firebase-auth.ts");

console.log("\n[1] The sign-in screen is code-only");

ok("the page exists", authPage.length > 0);
ok(
  "no password input is rendered",
  !/type=["']password["']/.test(authPage),
  "a password field would reintroduce the removed flow",
);
ok(
  "no password state or copy is left",
  !/password/i.test(authPage.replace(/type=["']password["']/g, "")),
);
ok(
  "no verification link handling is left",
  !/oobCode|verifyEmail|sendEmailVerification|applyActionCode/.test(authPage),
);
ok(
  "the Firebase password/link helpers are gone from the client",
  !/signInWithEmailAndPassword|sendSignInLinkToEmail|signInWithEmailLink|sendEmailVerification/.test(
    firebaseClient,
  ),
);
ok(
  "the code input is a six-slot OTP field",
  /InputOTP/.test(authPage) &&
    /maxLength=\{6\}/.test(authPage) &&
    /Array\.from\(\{ length: 6 \}\)/.test(authPage),
  "expected an InputOTP with maxLength 6 and six slots",
);

console.log("\n[2] Both entry paths request and verify a 6-digit code");

ok(
  "sign-in sends the code with the email only",
  /signIn\("email-otp", \{ email: [^}]*\}\)/.test(authPage),
);
ok(
  "sign-in verifies email + code",
  /signIn\("email-otp", \{ email: [^,]*, code: otp \}\)/.test(authPage),
);
ok(
  "sign-in moves to a dedicated code step",
  /setStep\("signinCode"\)/.test(authPage) && /step === "signinCode"/.test(authPage),
);
ok(
  "sign-up has its own email step and code step",
  /step === "newEmail"/.test(authPage) && /step === "newOtp"/.test(authPage),
);
ok(
  "sign-up verifies with a code too",
  /signIn\("email-otp", \{ email: value, code: otp \}\)/.test(authPage),
);
ok(
  "the code is rejected unless it is exactly six digits",
  /otp\.length !== 6/.test(authPage),
);
ok(
  "a fresh account still picks a tag after verification",
  /step === "newTag"/.test(authPage) && /claimTag/.test(authPage),
);

console.log("\n[3] The provider is registered and owns the session");

ok(
  "convex/auth.ts registers the email-otp provider",
  /import \{ devEmailOtp \}/.test(authProviders) &&
    /devEmailOtp,/.test(authProviders),
);
ok(
  'the provider id is exactly "email-otp"',
  /id: "email-otp"/.test(provider),
);
ok(
  "issuing a code returns no session",
  /return null;/.test(provider),
);
ok(
  "an undelivered code is discarded, never left usable",
  /discardUnsentCode/.test(provider),
);
ok(
  "verification creates or reuses the account",
  /retrieveAccount/.test(provider) && /createAccount/.test(provider),
);
ok(
  "an existing row with the same address is linked, not duplicated",
  /shouldLinkViaEmail: true/.test(provider),
);
ok(
  "the provider only speaks calm user-facing sentences",
  /cleanAuthError\(/.test(provider) && /DELIVERY_FAILED/.test(provider),
  "expected errors to be cleaned, never rethrown raw",
);

console.log("\n[4] The server-side code store is not naive");

ok("the code table exists in the schema", /authEmailCodes: defineTable/.test(schema));
ok("codes are hashed at rest", /codeHash/.test(schema) && /pinHashMatches/.test(codeStore));
ok(
  "a code never outlives 15 minutes",
  /EMAIL_CODE_TTL_MS = 15 \* 60 \* 1000/.test(codeStore),
);
ok("wrong guesses are capped", /MAX_ATTEMPTS = 5/.test(codeStore));
ok(
  "requests are rate limited per address",
  /SEND_COOLDOWN_MS|HOURLY_LIMIT/.test(codeStore),
);
ok(
  "a code is single use",
  /consumed: true/.test(codeStore),
);
ok(
  "an older code for the same address is retired",
  /consumed: true/.test(codeStore) && /by_email_createdAt/.test(codeStore),
);
ok(
  "an email is validated before anything is sent",
  /EMAIL_RE/.test(codeStore) && /Enter a valid email address/.test(codeStore),
);

console.log("\n[5] Mail delivery");

ok(
  "codes are mailed through the EmailJS REST endpoint",
  /api\.emailjs\.com\/api\/v1\.0\/email\/send/.test(transport),
);
ok(
  "the sender name is a fixed constant, not an env default",
  /AUTH_EMAIL_SENDER_NAME = "Hawkins Lab — The Archive"/.test(transport),
);
ok(
  "the template receives the code parameter",
  /code/.test(transport) && /to_email|email/.test(transport),
);
ok(
  "delivery failures never leak provider detail to the browser",
  /DELIVERY_FAILED/.test(transport) && !/response\.body.*throw/.test(transport),
);

console.log("\n[6] Preserved: Dungeon Master + Vault");

const handoff = read("src/convex/auth/masterHandoff.ts");
const handoffRegistered = /masterHandoff,/.test(authProviders);
ok("the master-handoff provider file still exists", handoff.length > 0);
ok("it is still registered", handoffRegistered);
ok(
  "the Secret PIN path still validates question, answer and PIN",
  /MASTER_PIN|MASTER_QUESTION|MASTER_ANSWER/.test(handoff),
);
ok(
  "the owner row is still auto-provisioned",
  /provisionMasterOwner/.test(read("src/convex/masterProvision.ts")),
);
ok(
  "the auth page still exposes the Dungeon Master challenge steps",
  /masterQuestion/.test(authPage) &&
    /masterAnswer/.test(authPage) &&
    /masterPin/.test(authPage) &&
    /master-handoff/.test(authPage),
);
ok(
  "the Vault still stores files in IndexedDB (via Dexie)",
  /class SecureVaultDb extends Dexie/.test(read("src/lib/secure-vault.ts")) &&
    /IndexedDB/.test(read("src/lib/secure-vault.ts")),
);
ok(
  "the Vault still gates on a 4-digit PIN",
  /pin/i.test(read("src/components/archive/LocalVault.tsx")) &&
    /pinHash/i.test(read("src/lib/secure-vault.ts")),
);
ok(
  "the Vault is still mounted in Settings",
  /LocalVault/.test(read("src/components/archive/SettingsHub.tsx")),
);
ok("the Vault files exist", existsSync("src/components/archive/LocalVault.tsx"));

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
