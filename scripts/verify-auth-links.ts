/**
 * Sign-in invariants for the Brevo 6-digit code flow.
 *
 * The credential is six digits mailed through Brevo and typed back into the app.
 * No password, no emailed link, no redirect URL and no Firebase auth anywhere.
 * These assertions pin the delivery path, the server-side code handling, the two
 * distinct flows, the PIN fallback, the Dungeon Master backdoor, the retained
 * Vault biometrics, silent Guest access and the hidden Voice Notebook.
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
const clientOtp = read("src/lib/email-otp.ts");
const mailer = read("src/convex/brevo.ts");
const codes = read("src/convex/emailOtp.ts");
const provider = read("src/convex/auth/emailOtpProvider.ts");
const providers = read("src/convex/auth.ts");
const schema = read("src/convex/schema.ts");
const util = read("src/convex/util.ts");
const ownerClient = read("src/lib/owner.ts");
const handoff = read("src/convex/auth/masterHandoff.ts");
const firebaseClient = read("src/lib/firebase.ts");
const requireAuth = read("src/components/RequireAuth.tsx");
const visibility = read("src/lib/module-visibility.ts");
const settingsHub = read("src/components/archive/SettingsHub.tsx");
const mainTsx = read("src/main.tsx");

console.log("\n[1] Brevo owns delivery");

ok(
  "the code is mailed through the Brevo transactional endpoint",
  mailer.includes("https://api.brevo.com/v3/smtp/email"),
);
ok("the sender name is the Hawkins Lab identity", /Hawkins Lab - The Archive/.test(mailer));
ok(
  "the sender and reply-to address are the support inbox",
  /thearchiveapp\.hawkins@gmail\.com/.test(mailer) &&
    /replyTo/.test(mailer) &&
    /SUPPORT_EMAIL/.test(mailer),
);
ok(
  "the template is the dark neon-red Stranger Things treatment",
  /#09090b/.test(mailer) && /#ef4444/.test(mailer) && /Hellfire/i.test(mailer),
);
ok(
  "the 6-digit code is the largest element of the email",
  /spacedCode/.test(mailer) && /font-size:44px/.test(mailer) && /letter-spacing:12px/.test(mailer),
);
ok(
  "the email states the expiry and single use",
  /CODE_TTL_MINUTES/.test(mailer) && /minutes/i.test(mailer) && /single use/i.test(mailer),
);
ok(
  "the API key is read from the deployment environment",
  /process\.env\.BREVO_API_KEY/.test(mailer),
);
ok(
  "no API key is hard-coded anywhere in the auth path",
  ![mailer, codes, provider, authPage, clientOtp].some((source) => /xkeysib-[A-Za-z0-9]/.test(source)),
);
ok("a missing key fails with an actionable sentence", /BREVO_API_KEY to this Convex deployment/.test(mailer));
ok(
  "the send action runs only after the code is stored",
  /internal\.brevo\.sendOtpEmail/.test(codes) &&
    codes.indexOf("issueCode") < codes.indexOf("sendOtpEmail"),
);
ok(
  "a failed delivery retires the code instead of leaving it live",
  /internal\.emailOtp\.discardCode/.test(codes),
);

console.log("\n[2] Nothing Firebase or link based remains");

ok("the Firebase auth client module is gone", !existsSync("src/lib/firebase-auth.ts"));
ok("the Firebase provider module is gone", !existsSync("src/convex/auth/firebaseAuth.ts"));
ok("the Firebase token verifier is gone", !existsSync("src/convex/firebaseVerify.ts"));
ok(
  "no email-link SDK call survives anywhere in the auth path",
  ![authPage, clientOtp, firebaseClient].some((source) =>
    /sendSignInLinkToEmail|signInWithEmailLink|isSignInWithEmailLink/.test(source),
  ),
);
ok(
  "the firebase provider is no longer registered",
  !/firebaseAuth/.test(providers) && /import \{ emailOtp \}/.test(providers),
);
ok("Firebase is analytics only", !/firebaseAuth|getAuth\(/.test(firebaseClient));
ok(
  "no password field or password flow exists",
  !/type=["']password["']/.test(authPage) &&
    !/signInWithEmailAndPassword|createUserWithEmailAndPassword/.test(authPage),
);
ok("the old link steps are gone from the screen", !/linkSent|completeLink|completingLink/.test(authPage));

console.log("\n[3] The 6-digit code is verified server-side, once");

ok(
  "a cryptographic 6-digit code is generated",
  /sixDigitCode/.test(codes) &&
    /crypto\.getRandomValues/.test(codes) &&
    /% 1_000_000/.test(codes),
);
ok("only a salted hash is stored", /makePinHash/.test(codes) && /codeHash: v\.string\(\)/.test(schema));
ok("the code expires in ten minutes", /CODE_TTL_MS = 10 \* 60 \* 1000/.test(codes));
ok("a code is single use", /consumedAt/.test(codes) && /consumedAt: v\.optional\(v\.number\(\)\)/.test(schema));
ok("five wrong guesses retire the code", /MAX_ATTEMPTS = 5/.test(codes));
ok(
  "resends are throttled per address",
  /RESEND_COOLDOWN_MS = 45 \* 1000/.test(codes) && /MAX_CODES_PER_HOUR = 6/.test(codes),
);
ok("a new code retires the previous one", /await ctx\.db\.patch\(row\._id, \{ consumedAt: now \}\)/.test(codes));
ok(
  "the provider re-verifies the typed code before minting a session",
  /internal\.emailOtp\.consumeCode/.test(provider) &&
    /ConvexCredentials/.test(provider) &&
    /const PROVIDER = "email-otp"/.test(provider),
);
ok(
  "a proven address links to the existing account",
  /shouldLinkViaEmail: true/.test(provider) && /emailVerified: true/.test(provider),
);
ok("the provider is registered", /emailOtp,/.test(providers));
ok(
  "the table is keyed by address",
  /emailOtpCodes: defineTable/.test(schema) && /\.index\("by_email", \["email"\]\)/.test(schema),
);

console.log("\n[4] The screen asks for six digits");

ok("a six-digit entry field exists", /maxLength=\{OTP_LENGTH\}/.test(authPage));
ok(
  "the field renders six slots",
  /Array\.from\(\{ length: OTP_LENGTH \}\)/.test(authPage) && /OTP_LENGTH = 6/.test(clientOtp),
);
ok(
  "the code is verified through the email-otp provider",
  /signIn\("email-otp", \{ email: normalizedEmail, code \}\)/.test(authPage),
);
ok(
  "the screen mails a code instead of a link",
  /requestCode\(\{ email: normalizedEmail, mode: authMode \}\)/.test(authPage),
);
ok("a resend countdown is shown", /resendWait/.test(authPage) && /Resend in/.test(authPage));
ok("the screen opens on a chooser", /step === "landing"/.test(authPage));
ok(
  "Sign In and Create Account stay separate flows",
  /beginFlow\("signIn"\)/.test(authPage) && /beginFlow\("signUp"\)/.test(authPage),
);
ok(
  "sign-in refuses to register an unknown address",
  /No Archive account is registered to that email yet/.test(authPage),
);
ok(
  "registration refuses an address that already has an account",
  /already has an Archive account/.test(authPage),
);
ok("a new account still chooses a tag", /step === "newTag"/.test(authPage));

console.log("\n[5] The 4-digit PIN remains a sign-in fallback");

ok("the page offers PIN sign-in", /step === "signinPin"/.test(authPage));
ok(
  "PIN sign-in uses the existing pin-auth provider",
  /signIn\("pin-auth", \{ pin/.test(authPage) && /id: "pin-auth"/.test(read("src/convex/auth/pinAuth.ts")),
);
ok("the PIN is entered as four digits", /Array\.from\(\{ length: 4 \}\)/.test(authPage));

console.log("\n[6] Dungeon Master emails and backdoor");

ok(
  "both Dungeon Master addresses are authorised on the client",
  /zarifsharker3@gmail\.com/.test(ownerClient) &&
    /thearchiveapp\.hawkins@gmail\.com/.test(ownerClient),
);
ok(
  "both Dungeon Master addresses are authorised on the server",
  /zarifsharker3@gmail\.com/.test(util) && /thearchiveapp\.hawkins@gmail\.com/.test(util),
);
ok(
  "the secret question is Max or El",
  /MASTER_QUESTION = "Max or El"/.test(util) && /MASTER_QUESTION = "Max or El"/.test(ownerClient),
);
ok(
  "the secret answer is El",
  /MASTER_ANSWER = "El"/.test(util) && /MASTER_ANSWER = "El"/.test(ownerClient),
);
ok(
  "the secret PIN is 0101",
  /MASTER_PIN = "0101"/.test(util) && /MASTER_PIN = "0101"/.test(ownerClient),
);
ok("the handoff provider still exists", handoff.length > 0);
ok("it is still registered", /masterHandoff,/.test(providers));
ok(
  "question, answer and PIN are all re-checked server-side",
  /MASTER_QUESTION/.test(handoff) && /MASTER_ANSWER/.test(handoff) && /MASTER_PIN/.test(handoff),
);
ok(
  "the page still walks the three challenge screens",
  /masterQuestion/.test(authPage) && /masterAnswer/.test(authPage) && /masterPin/.test(authPage),
);
ok("the owner address still gets a choice screen", /step === "masterMethod"/.test(authPage));
ok(
  "an owner code is routed to the Master Control dashboard",
  /master: isOwnerEmail\(normalizedEmail\)/.test(authPage),
);

console.log("\n[7] Biometric and PIN device unlock are retained");

const deviceUnlock = read("src/lib/device-unlock.ts");
const unlockPanel = read("src/components/archive/DeviceUnlock.tsx");
const localVault = read("src/components/archive/LocalVault.tsx");

ok(
  "fingerprint mints a real WebAuthn platform credential",
  /navigator\.credentials\.create/.test(deviceUnlock) &&
    /isUserVerifyingPlatformAuthenticatorAvailable/.test(deviceUnlock),
);
ok(
  "fingerprint verification asserts against that credential",
  /navigator\.credentials\.get/.test(deviceUnlock),
);
ok(
  "the face scan opens the front camera with getUserMedia",
  /getUserMedia\(\{\s*video: \{ facingMode: "user"/.test(deviceUnlock),
);
ok(
  "the face scan requires liveness, so a still photo fails",
  /MIN_MOTION/.test(deviceUnlock) && /no-liveness/.test(unlockPanel),
);
ok("the 4-digit PIN stays the fallback", /PIN_LENGTH = 4/.test(read("src/lib/pin.ts")));
ok(
  "the unlock panel and enrolment are still mounted in the Vault",
  /DeviceUnlockPanel/.test(localVault) && /DeviceUnlockEnrollment/.test(localVault),
);

console.log("\n[8] Guest access never detours through /auth");

ok(
  "the guard mints a guest session instead of redirecting",
  /signIn\("anonymous"\)/.test(requireAuth) &&
    /markGuestSessionActive/.test(requireAuth) &&
    /markGuestEntrancePending/.test(requireAuth),
);
ok(
  "no route guard navigates to /auth",
  !/Navigate to=\{`\/auth/.test(requireAuth),
);
ok("the landing page still offers Guest Account", /handleGuestClick/.test(read("src/pages/Landing.tsx")));

console.log("\n[9] Voice Notebook is hidden but intact");

ok("the module registry hides voice", /"voice"/.test(visibility) && /HIDDEN_MODULES/.test(visibility));
ok(
  "Settings renders it only while the module is visible",
  /\{!isModuleHidden\("voice"\) && <VoiceNotebook \/>\}/.test(settingsHub),
);
ok("its source is preserved", existsSync("src/components/archive/VoiceNotebook.tsx"));
ok("its route is still mounted", /tools\/voice/.test(mainTsx));
ok("its backend is preserved", existsSync("src/convex/voiceNotes.ts"));

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
