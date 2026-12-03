/**
 * Device unlock invariants: WebAuthn fingerprint, camera face scan, PIN.
 *
 * There is no sensor or camera in CI, so what is enforced is the set of
 * mistakes that would make these options fake or unsafe: a "fingerprint" that
 * never touches WebAuthn, a face scan with no camera and no liveness check, a
 * sensor that can be enrolled from the locked screen, or a fallback that stops
 * working on a device without hardware.
 *
 * Run: bun run verify:security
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

const lib = read("src/lib/device-unlock.ts");
const ui = read("src/components/archive/DeviceUnlock.tsx");
const vault = read("src/components/archive/LocalVault.tsx");
const vaultLib = read("src/lib/secure-vault.ts");

console.log("\n[1] Fingerprint is real WebAuthn, not a button");

ok("the module exists", lib.length > 0);
ok(
  "a platform credential is created",
  /navigator\.credentials\.create/.test(lib) && /publicKey/.test(lib),
);
ok(
  "the sensor is asked for a real assertion",
  /navigator\.credentials\.get/.test(lib) && /allowCredentials/.test(lib),
);
ok(
  "the platform authenticator is required, not any security key",
  /authenticatorAttachment: "platform"/.test(lib),
);
ok(
  "user verification (the OS biometric prompt) is required",
  /userVerification: "required"/.test(lib),
);
ok(
  "a fresh random challenge is sent every time",
  /randomChallenge/.test(lib) && /crypto\.getRandomValues/.test(lib),
);
ok(
  "the relying party is bound to this hostname",
  /rp: \{ name: "The Archive", id: window\.location\.hostname \}/.test(lib),
);
ok(
  "availability is checked instead of assumed",
  /isUserVerifyingPlatformAuthenticatorAvailable/.test(lib),
);
ok(
  "no fingerprint data is ever stored — only the credential id",
  /credentialId: toBase64Url\(rawId\)/.test(lib) &&
    /writeJson\(BIOMETRIC_KEY, enrollment\)/.test(lib),
);

console.log("\n[2] Face scan uses the camera and checks liveness");

ok(
  "the front camera is requested",
  /getUserMedia/.test(lib) && /facingMode: "user"/.test(lib),
);
ok(
  "the browser's face detector is used where available",
  /FaceDetector/.test(lib) && /\.detect\(/.test(lib),
);
ok(
  "frames are sampled over a fixed scan window",
  /SCAN_DURATION_MS/.test(lib) && /SAMPLE_INTERVAL_MS/.test(lib),
);
ok(
  "a still photo fails the liveness threshold",
  /MIN_MOTION/.test(lib) && /motion < MIN_MOTION/.test(lib),
);
ok(
  "a missing face fails the scan",
  /MIN_FACE_RATIO/.test(lib) && /reason: "no-face"/.test(lib),
);
ok(
  "the camera is always released",
  /getTracks\(\)/.test(lib) && /track\.stop\(\)/.test(lib),
);
ok(
  "nothing from the camera is stored or uploaded",
  !/fetch\(|localStorage\.setItem\(.*frame|toDataURL/.test(lib),
);
ok(
  "a secure context is required before promising a scan",
  /isSecureContext/.test(lib),
);

console.log("\n[3] Enrolment cannot bypass the PIN");

ok(
  "the unlock panel is rendered while locked",
  /phase === "locked"/.test(vault) && /DeviceUnlockPanel/.test(vault),
);
ok(
  "enrolment is rendered only inside the unlocked Vault",
  /<DeviceUnlockEnrollment \/>/.test(vault) &&
    vault.lastIndexOf("<DeviceUnlockEnrollment />") > vault.indexOf('phase === "open"'),
);
ok(
  "the panel explains that enrolment lives inside the Vault",
  /enrolment is\s*\n?\s*only offered from inside an unlocked Vault|only offered from inside an unlocked/i.test(
    ui,
  ),
);
ok(
  "both sensors can be removed again",
  /disableBiometric/.test(ui) && /disableFace/.test(ui),
);

console.log("\n[4] The PIN fallback still works everywhere");

ok(
  "the Vault PIN is still the authority",
  /derivePinHash/.test(vaultLib) && /PBKDF2/.test(vaultLib),
);
ok(
  "the PIN is stored only as a salted hash",
  /pinHash/.test(vaultLib) && !/writeMeta\("pin", pin\)/.test(vaultLib),
);
ok(
  "wrong PINs still lock the vault out",
  /MAX_ATTEMPTS/.test(vaultLib) && /lockedUntil/.test(vaultLib),
);
ok(
  "a device check opens the Vault without pretending to decrypt",
  /openAfterDeviceCheck/.test(vault),
);
ok(
  "the PIN input is always shown next to the sensors",
  /Enter your PIN/.test(vault) && /Unlock Vault/.test(vault),
);
ok(
  "the Vault files stay in IndexedDB",
  /class SecureVaultDb extends Dexie/.test(vaultLib),
);

console.log("\n[5] The device UI degrades cleanly");

ok("the panel exists", ui.length > 0);
ok(
  "a missing sensor is explained, not hidden in silence",
  /no built-in fingerprint\/face sensor/.test(ui),
);
ok(
  "the fingerprint button waits for platform support",
  /disabled=\{busy !== null \|\| !platformReady\}/.test(ui),
);
ok(
  "the camera path reports a cancelled or failed scan",
  /The face scan did not complete/.test(ui),
);
ok("the face component exists", existsSync("src/components/archive/DeviceUnlock.tsx"));
ok("the device library exists", existsSync("src/lib/device-unlock.ts"));

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
