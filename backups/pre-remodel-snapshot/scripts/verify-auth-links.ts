/**
 * Sign-in invariants for the four guest/account methods.
 *
 * The Archive accepts Google, GitHub, email/password and phone (SMS) identities
 * through Firebase Authentication, and only then exchanges a verified Firebase
 * ID token for a Convex session. The Archive's own email + PIN + Secret Word
 * credential remains a separate provider. These assertions pin all four
 * methods, the countdown and fallback notes, the server-side token
 * verification, the hidden Dungeon Master handoff, the retained Vault
 * biometrics, silent Guest access and the hidden Voice Notebook.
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
const firebaseClient = read("src/lib/firebase.ts");
const oauthClient = read("src/lib/firebase-auth.ts");
const provider = read("src/convex/auth/firebaseAuth.ts");
const verifier = read("src/convex/firebaseVerify.ts");
const providers = read("src/convex/auth.ts");
const schema = read("src/convex/schema.ts");
const util = read("src/convex/util.ts");
const ownerClient = read("src/lib/owner.ts");
const handoff = read("src/convex/auth/masterHandoff.ts");
const backdoor = read("src/components/archive/MasterBackdoor.tsx");
const requireAuth = read("src/components/RequireAuth.tsx");
const visibility = read("src/lib/module-visibility.ts");
const settingsHub = read("src/components/archive/SettingsHub.tsx");
const mainTsx = read("src/main.tsx");

console.log("\n[1] All four sign-in methods are offered");

ok(
  "the client registers exactly the two federated providers",
  /id: "google", label: "Google"/.test(oauthClient) &&
    /id: "github", label: "GitHub"/.test(oauthClient),
);
ok(
  "Google uses GoogleAuthProvider with an explicit account chooser",
  /new GoogleAuthProvider\(\)/.test(oauthClient) &&
    /prompt: "select_account"/.test(oauthClient),
);
ok(
  "GitHub uses GithubAuthProvider",
  /new GithubAuthProvider\(\)/.test(oauthClient),
);
ok(
  "a popup is the primary sign-in path",
  /signInWithPopup\(firebaseAuth, provider\)/.test(oauthClient),
);
ok(
  "a blocked popup falls back to a redirect",
  /code === "auth\/popup-blocked"/.test(oauthClient) &&
    /signInWithRedirect\(firebaseAuth, provider\)/.test(oauthClient),
);
ok(
  "the return trip finishes the redirect",
  /getRedirectResult\(firebaseAuth\)/.test(oauthClient),
);
ok(
  "the ID token is refreshed before the exchange",
  /getIdToken\(forceRefresh\)/.test(oauthClient),
);
ok(
  "a configuration failure names the Firebase screen to fix",
  /case "auth\/unauthorized-domain"/.test(oauthClient) &&
    /Authorized domains/.test(oauthClient),
);
ok(
  "email/password sign-in and registration are both implemented",
  /signInWithEmailAndPassword\(/.test(oauthClient) &&
    /createUserWithEmailAndPassword\(/.test(oauthClient) &&
    /sendEmailVerification\(/.test(oauthClient),
);
ok(
  "phone (SMS) verification is implemented with a cleared reCAPTCHA",
  /signInWithPhoneNumber\(/.test(oauthClient) &&
    /new RecaptchaVerifier\(/.test(oauthClient) &&
    /export function resetPhoneSignIn/.test(oauthClient) &&
    /verifier\.clear\(\)/.test(oauthClient),
);
ok(
  "email & password and phone are reachable from the sign-in screen",
  /Email &amp; Password/.test(authPage) &&
    /Phone \(SMS\)/.test(authPage) &&
    /signInWithEmailPassword/.test(authPage) &&
    /signUpWithEmailPassword/.test(authPage) &&
    /startPhoneSignIn/.test(authPage) &&
    /confirmPhoneCode/.test(authPage),
);
ok(
  "a visible 30-second countdown backs both flows",
  read("src/hooks/use-auth-countdown.ts").includes(
    "AUTH_COUNTDOWN_SECONDS = 30",
  ) &&
    /countdown\.start\(\)/.test(authPage) &&
    /countdown\.stop\(\)/.test(authPage) &&
    /secondsLeft/.test(authPage),
);
ok(
  "each flow shows its own fallback note after the countdown",
  /FallbackNote kind="phone"/.test(authPage) &&
    /FallbackNote kind="email"/.test(authPage) &&
    /daily SMS quota/.test(authPage) &&
    /3–4 minutes/.test(authPage),
);
ok(
  "the Brevo / OTP / PIN providers stay deleted",
  !existsSync("src/convex/brevo.ts") &&
    !existsSync("src/convex/emailOtp.ts") &&
    !existsSync("src/convex/auth/emailOtp.ts") &&
    !existsSync("src/convex/auth/emailOtpProvider.ts") &&
    !existsSync("src/convex/auth/pinAuth.ts"),
);

console.log("\n[2] The Firebase token is verified before a session exists");

ok(
  "the provider is registered under the firebase id",
  /const PROVIDER = "firebase"/.test(provider) && /id: PROVIDER/.test(provider),
);
ok(
  "the token is handed to the verifier action",
  /internal\.firebaseVerify\.verifyIdToken/.test(provider),
);
ok(
  "the signature is checked against Google's securetoken certificates",
  /securetoken@system\.gserviceaccount\.com/.test(verifier) &&
    /verifySignature\(/.test(verifier),
);
ok(
  "the audience is pinned to this project",
  /payload\.aud !== PROJECT_ID/.test(verifier),
);
ok(
  "the issuer is pinned to the securetoken authority",
  /payload\.iss !== ISSUER/.test(verifier) &&
    /securetoken\.google\.com/.test(verifier),
);
ok("an expired token is refused", /payload\.exp < now/.test(verifier));
ok(
  "a missing token is refused with an actionable sentence",
  /Missing Firebase session\. Sign in again\./.test(provider),
);
ok(
  "a returning Firebase UID resolves the row it already owns",
  /findLinkedUser/.test(provider) && /providerAndAccountId/.test(provider),
);
ok(
  "only a provider-verified address links to the existing Archive row",
  /shouldLinkViaEmail: trustedEmail/.test(provider) &&
    /providerVerifiesEmail/.test(provider) &&
    /identity\.emailVerified \|\| providerVerifiesEmail/.test(provider),
);
ok(
  "a phone-only identity is accepted without inventing an email",
  /payload\.phone_number/.test(verifier) &&
    /if \(!email && !phone\)/.test(verifier),
);
ok(
  "only the intended providers are registered",
  /providers: \[firebaseAuth, emailPinAuth, masterHandoff, Anonymous\]/.test(
    providers,
  ),
);
ok(
  "email sign-in asks for an address, then a PIN, then a Secret Word",
  /step === "email"/.test(authPage) &&
    /step === "pin"/.test(authPage) &&
    /step === "secret"/.test(authPage) &&
    /signIn\("email-pin"/.test(authPage) &&
    /One word only/.test(authPage),
);
ok(
  "the email credential is stored as a salted hash, never in plaintext",
  read("src/convex/emailPinAuth.ts").includes("emailSecretHash") &&
    read("src/convex/emailPinAuth.ts").includes("makePinHash") &&
    !read("src/convex/emailPinAuth.ts").includes("secretWord: v.string(),\n      });\n      return"),
);
ok(
  "Single Session Mode is an optional, explained switch",
  /Single Session Mode/.test(authPage) &&
    /setSingleSessionEnabled/.test(authPage) &&
    read("src/lib/single-session.ts").includes("installSingleSessionOnLoad"),
);

console.log("\n[3] The screen keeps every intended way in");

ok("the screen opens on a chooser", /step === "landing"/.test(authPage));
ok(
  "Create Account and Sign In stay separate flows",
  /setFlow\("signUp"\)/.test(authPage) && /setFlow\("signIn"\)/.test(authPage),
);
ok(
  "both providers are offered on the chooser",
  /Continue using Google/.test(authPage) &&
    /Continue using GitHub/.test(authPage),
);
ok(
  "the chooser is its own step",
  /step === "provider"/.test(authPage),
);
ok(
  "Guest access is offered beside the providers",
  /Continue as Guest/.test(authPage) && /signIn\("anonymous"\)/.test(authPage),
);
ok(
  "the Firebase identity is exchanged for a Convex session",
  /signIn\("firebase", \{ idToken \}\)/.test(authPage),
);
ok(
  "a brand-new account still chooses a tag",
  /step === "newTag"/.test(authPage),
);
ok(
  "an owner lands in Master Control instead of a normal page",
  /role === "master_owner" \|\| isOwnerTag\(resolvedTag\)/.test(authPage) &&
    /navigate\("\/dashboard\/master"/.test(authPage),
);

console.log("\n[4] The Dungeon Master handoff stays hidden and server-checked");

ok(
  "the backdoor opens only after a ten-second hold",
  /const HOLD_MS = 10_000/.test(backdoor) &&
    /aria-label="The Archive"/.test(backdoor),
);
ok(
  "it walks email → question → answer → PIN",
  /const STEP_ORDER: BackdoorStep\[\] = \["email", "question", "answer", "pin"\]/.test(
    backdoor,
  ),
);
ok(
  "it signs in through the master-handoff provider",
  /signIn\("master-handoff", \{/.test(backdoor),
);
ok(
  "it routes to the Master Control dashboard",
  /navigate\("\/dashboard\/master"/.test(backdoor),
);
ok(
  "both Dungeon Master addresses are authorised on the client",
  /zarifsharker3@gmail\.com/.test(ownerClient) &&
    /thearchiveapp\.hawkins@gmail\.com/.test(ownerClient),
);
ok(
  "both Dungeon Master addresses are authorised on the server",
  /zarifsharker3@gmail\.com/.test(util) &&
    /thearchiveapp\.hawkins@gmail\.com/.test(util),
);
ok(
  "the secret question is Max or El",
  /MASTER_QUESTION = "Max or El"/.test(util) &&
    /MASTER_QUESTION = "Max or El"/.test(ownerClient),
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
  /MASTER_QUESTION/.test(handoff) &&
    /MASTER_ANSWER/.test(handoff) &&
    /MASTER_PIN/.test(handoff),
);
ok(
  "the handoff refuses a non-owner address",
  /isOwnerEmail/.test(handoff),
);

console.log("\n[5] Biometric and PIN device unlock are retained");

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

console.log("\n[6] Guest access never detours through /auth");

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

console.log("\n[7] Voice Notebook is hidden but intact");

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
