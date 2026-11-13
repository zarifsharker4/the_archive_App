/**
 * Firebase native Email Link sign-in invariants.
 *
 * The sign-in screen must be passwordless end to end: one address, one Firebase
 * link, no password field, no app-issued code. These assertions pin the UI
 * steps, the Firebase calls, the removal of the custom OTP stack, the PIN
 * fallback, and the fact that the Dungeon Master path is untouched.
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
const firebaseClient = read("src/lib/firebase-auth.ts");
const providers = read("src/convex/auth.ts");
const verify = read("src/convex/firebaseVerify.ts");
const schema = read("src/convex/schema.ts");

console.log("\n[1] Firebase owns the credential");

ok(
  "the link is requested with sendSignInLinkToEmail",
  /sendSignInLinkToEmail/.test(firebaseClient),
);
ok(
  "the link is completed with signInWithEmailLink",
  /signInWithEmailLink/.test(firebaseClient),
);
ok(
  "the app detects its own link before spending it",
  /isSignInWithEmailLink/.test(firebaseClient) &&
    /isLoginLink/.test(authPage),
);
ok(
  "the link returns into this app (handleCodeInApp)",
  /handleCodeInApp: true/.test(firebaseClient),
);
ok(
  "the address survives the inbox round trip",
  /PENDING_EMAIL_KEY/.test(firebaseClient) &&
    /readPendingEmail/.test(authPage),
);
ok(
  "an expired or reused link produces one actionable sentence",
  /auth\/expired-action-code/.test(firebaseClient) &&
    /auth\/invalid-action-code/.test(firebaseClient),
);

console.log("\n[2] Nothing password or code based is left");

ok(
  "no password input is rendered",
  !/type=["']password["']/.test(authPage),
);
ok(
  "no password flow is left in the client",
  !/signInWithEmailAndPassword|createUserWithEmailAndPassword|sendPasswordResetEmail/.test(
    firebaseClient,
  ),
);
ok(
  "no app-issued OTP backend remains",
  !existsSync("src/convex/authEmailOtp.ts") &&
    !existsSync("src/convex/auth/DevEmailOTP.ts") &&
    !existsSync("src/convex/auth/emailOtp.ts"),
);
ok(
  "the OTP table is gone from the schema",
  !/authEmailCodes/.test(schema),
);
ok(
  "the OTP provider is no longer registered",
  !/devEmailOtp/.test(providers),
);
ok(
  "no six-digit entry field remains",
  !/Array\.from\(\{ length: 6 \}\)/.test(authPage),
);

console.log("\n[3] Sign In and Create Account are two distinct flows");

ok("the screen opens on a chooser", /step === "landing"/.test(authPage));
ok(
  "both actions are offered as separate buttons",
  /Sign In/.test(authPage) && /Create Account/.test(authPage),
);
ok(
  "Sign In starts only the sign-in flow",
  /beginFlow\("signIn"\)/.test(authPage),
);
ok(
  "Create Account starts only the registration flow",
  /beginFlow\("signUp"\)/.test(authPage),
);
ok(
  "the email step is titled by the chosen flow",
  /authMode === "signUp" \? "Create Account" : "Sign In"/.test(authPage),
);
ok(
  "the chosen flow travels with the emailed link",
  /flow=\$\{mode\}/.test(firebaseClient) && /readPendingMode\(\)/.test(authPage),
);
ok(
  "the continue URL never reuses Firebase's reserved mode parameter",
  !/[?&]mode=\$\{/.test(firebaseClient),
);
ok(
  "a signed-out visitor is never forced onto /auth by a route guard",
  !/Navigate to=\{`\/auth/.test(read("src/components/RequireAuth.tsx")),
);
ok(
  "a returned email link is detected on its own terms, not only by the SDK",
  /oobCode/.test(firebaseClient) && /get\("link"\) === "1"/.test(firebaseClient),
);
ok(
  "sign-in refuses to register an unknown address",
  /No Archive account is registered to that email yet/.test(authPage),
);
ok(
  "registration refuses an address that already has an account",
  /already has an Archive account/.test(authPage),
);
ok("an email step exists", /step === "signinEmail"/.test(authPage));
ok("a sent-link step exists", /step === "linkSent"/.test(authPage));
ok(
  "the link creates a new account in the registration flow",
  /creates the account[^.]{0,80}first\s+time/is.test(authPage),
);
ok(
  "sign-up is not a separate password form",
  !/step === "signup"|step === "signUp"/.test(authPage),
);
ok("a new account still chooses a tag", /step === "newTag"/.test(authPage));
ok(
  "the link can be resent without retyping the address",
  /resendLoginLink/.test(authPage),
);
ok(
  "a link opened on a browser without the address asks for it once",
  /step === "completeLink"/.test(authPage),
);

console.log("\n[4] The session still comes from the verified token");

ok(
  "the page exchanges the Firebase session for a Convex one",
  /signIn\("firebase", \{ idToken \}\)/.test(authPage),
);
ok(
  "the backend still registers the firebase provider",
  /import \{ firebaseAuth \}/.test(providers) && /firebaseAuth,/.test(providers),
);
ok(
  "the ID token is verified against Google's certificates",
  /securetoken@system\.gserviceaccount\.com/.test(verify) &&
    /X509Certificate/.test(verify) &&
    /RSA-SHA256/.test(verify),
);
ok(
  "the audience and issuer are pinned to this project",
  /PROJECT_ID = "thearchiveapp-vercel-app"/.test(verify) &&
    /securetoken\.google\.com/.test(verify),
);
ok(
  "an unverified address can never bridge a session",
  /emailVerified/.test(verify) && /emailVerified/.test(read("src/convex/auth/firebaseAuth.ts")),
);

console.log("\n[5] The 4-digit PIN remains a sign-in fallback");

ok(
  "the page offers PIN sign-in",
  /step === "signinPin"/.test(authPage) && /Sign in with a 4-digit PIN/.test(authPage),
);
ok(
  "PIN sign-in uses the existing pin-auth provider",
  /signIn\("pin-auth", \{ pin/.test(authPage) && /id: "pin-auth"/.test(read("src/convex/auth/pinAuth.ts")),
);
ok(
  "the PIN is entered as four digits",
  /Array\.from\(\{ length: 4 \}\)/.test(authPage),
);

console.log("\n[6] Dungeon Master is untouched");

const handoff = read("src/convex/auth/masterHandoff.ts");
ok("the handoff provider still exists", handoff.length > 0);
ok("it is still registered", /masterHandoff,/.test(providers));
ok(
  "question, answer and Secret PIN are still all checked",
  /MASTER_QUESTION/.test(handoff) &&
    /MASTER_ANSWER/.test(handoff) &&
    /MASTER_PIN/.test(handoff),
);
ok(
  "the owner row is still auto-provisioned",
  /provisionMasterOwner/.test(read("src/convex/masterProvision.ts")),
);
ok(
  "the page still walks the backdoor steps",
  /masterQuestion/.test(authPage) &&
    /masterAnswer/.test(authPage) &&
    /masterPin/.test(authPage),
);
ok(
  "the owner address still gets a choice screen",
  /step === "masterMethod"/.test(authPage),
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
ok(
  "the 4-digit PIN stays the fallback",
  /PIN_LENGTH = 4/.test(read("src/lib/pin.ts")),
);
ok(
  "the unlock panel and enrolment are still mounted in the Vault",
  /DeviceUnlockPanel/.test(localVault) &&
    /DeviceUnlockEnrollment/.test(localVault),
);

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
