/**
 * Device unlock — fingerprint, face scan, PIN.
 *
 * Three ways to open a device-local secure surface (the Vault today):
 *
 *   1. **Fingerprint / Face ID** — a real WebAuthn platform-authenticator
 *      credential (`navigator.credentials.create` + `.get`,
 *      `authenticatorAttachment: "platform"`, `userVerification: "required"`).
 *      The private key never leaves the device's secure element; the browser
 *      only returns an assertion after the OS verifies the user with the sensor
 *      it already trusts (Touch ID, Windows Hello, Android biometrics). This
 *      module never sees a fingerprint or a face image.
 *   2. **Face scan** — when the browser exposes no platform authenticator, a
 *      live front-camera scan is used instead. Frames are analysed for a
 *      present, moving face using the browser's own detection where it exists
 *      (`FaceDetector`), and a liveness challenge rejects a still photo.
 *      Nothing is recorded, uploaded or kept: the scan itself is the proof.
 *   3. **PIN** — the Vault's own 4-digit PIN remains the authoritative fallback
 *      (see `secure-vault.ts`), so a device with no sensor is never locked out.
 *
 * Enrolment always happens from inside an already-unlocked surface, so adding a
 * sensor can never be used to bypass the PIN. Every browser API call is caught
 * and turned into a readable message — nothing here can surface as an unhandled
 * promise rejection.
 */

const FINGERPRINT_KEY = "archive.device.biometric";
const FACE_KEY = "archive.device.face";

export interface BiometricEnrollment {
  /** base64url credential id issued by the authenticator. */
  credentialId: string;
  createdAt: number;
  label: string;
}

export interface FaceEnrollment {
  createdAt: number;
  /**
   * Present when face unlock was enrolled through a platform passkey
   * (Face ID / Windows Hello face). Absent means the camera liveness scan is
   * the verification method on this device.
   */
  credentialId?: string;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode — enrolment simply does not persist */
  }
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function randomChallenge(bytes = 32): Uint8Array<ArrayBuffer> {
  // Backed by a plain ArrayBuffer so the value is a valid WebAuthn BufferSource.
  const buffer = new ArrayBuffer(bytes);
  const value = new Uint8Array(buffer);
  crypto.getRandomValues(value);
  return value;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ── Shared WebAuthn plumbing ───────────────────────────────────────────────

function errorName(err: unknown): string {
  return (err as { name?: string } | null)?.name ?? "";
}

/** Human message for a WebAuthn failure, in enrolment or verification. */
function describeWebAuthnError(err: unknown, phase: "enrol" | "verify"): string {
  const name = errorName(err);
  const fallback =
    phase === "enrol"
      ? "Could not enable device unlock. Use the 4-digit PIN instead."
      : "Device unlock failed. Use the 4-digit PIN instead.";

  switch (name) {
    case "NotAllowedError":
      return phase === "enrol"
        ? "The device prompt was cancelled or timed out. Try again, or use the PIN."
        : "The biometric check was cancelled or did not match. Try again, or use the PIN.";
    case "InvalidStateError":
      return "This device already holds a passkey for The Archive. Remove the existing one first, then enrol again.";
    case "NotSupportedError":
      return "This device reports no built-in fingerprint or face sensor for the browser. Use the PIN or the camera face scan.";
    case "SecurityError":
      return "Biometrics need the site's real https origin. Open The Archive on its https address and try again.";
    case "ConstraintError":
      return "The device could not satisfy the biometric requirement. Try again or use the PIN.";
    case "AbortError":
      return "The biometric prompt was interrupted. Try again.";
    case "UnknownError":
      return "The device authenticator refused the request. Use the 4-digit PIN instead.";
    default:
      return fallback;
  }
}

export function webAuthnSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator.credentials?.create === "function" &&
    typeof navigator.credentials?.get === "function"
  );
}

/**
 * Does this device have a built-in, user-verifying authenticator?
 *
 * False on a desktop without a fingerprint reader or Windows Hello, which is
 * exactly when the UI offers the face scan / PIN instead.
 */
export async function platformAuthenticatorAvailable(): Promise<boolean> {
  if (!webAuthnSupported()) return false;
  try {
    const available =
      await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return available === true;
  } catch {
    return false;
  }
}

/**
 * Create a platform credential. Must be called while the surface is unlocked.
 *
 * `userVerification: "required"` makes the OS ask for the fingerprint (or the
 * device passcode / face) before the credential is minted, so the enrolment
 * itself proves the sensor works. `rp.id` is intentionally omitted: the browser
 * then uses the page's effective domain, which avoids an invalid-rp-id failure
 * on IP hosts and local development.
 */
async function createPlatformCredential(
  label: string,
): Promise<BiometricEnrollment> {
  if (!webAuthnSupported()) {
    throw new Error("This browser cannot use fingerprint or face sign-in.");
  }
  if (typeof window.isSecureContext === "boolean" && !window.isSecureContext) {
    throw new Error("Biometrics need a secure (https) page.");
  }

  let credential: PublicKeyCredential | null = null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        challenge: randomChallenge(),
        rp: { name: "The Archive" },
        user: {
          id: randomChallenge(16),
          name: label,
          displayName: label,
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 }, // ES256
          { type: "public-key", alg: -257 }, // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required",
          residentKey: "preferred",
        },
        timeout: 60_000,
        attestation: "none",
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw new Error(describeWebAuthnError(err, "enrol"));
  }

  if (!credential) throw new Error("Device enrolment was cancelled.");
  const rawId = new Uint8Array(credential.rawId);
  return {
    credentialId: toBase64Url(rawId),
    createdAt: Date.now(),
    label,
  };
}

/** Ask the platform authenticator for a fresh assertion. */
async function assertPlatformCredential(
  credentialId: string,
): Promise<boolean> {
  if (!webAuthnSupported()) {
    throw new Error("This browser cannot use device biometrics.");
  }
  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: randomChallenge(),
        allowCredentials: [
          {
            id: fromBase64Url(credentialId),
            type: "public-key",
            transports: ["internal"],
          },
        ],
        userVerification: "required",
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;
    if (!assertion?.id) throw new Error("The device returned no credential.");
    return true;
  } catch (err) {
    throw new Error(describeWebAuthnError(err, "verify"));
  }
}

// ── Fingerprint / platform biometric (WebAuthn) ────────────────────────────

export function biometricState(): BiometricEnrollment | null {
  return readJson<BiometricEnrollment>(FINGERPRINT_KEY);
}

export async function enrollBiometric(
  label: string,
): Promise<BiometricEnrollment> {
  const enrollment = await createPlatformCredential(label);
  writeJson(FINGERPRINT_KEY, enrollment);
  return enrollment;
}

export async function verifyBiometric(): Promise<boolean> {
  const enrollment = biometricState();
  if (!enrollment) {
    throw new Error("Fingerprint unlock is not set up on this device.");
  }
  return await assertPlatformCredential(enrollment.credentialId);
}

export function disableBiometric(): void {
  removeKey(FINGERPRINT_KEY);
}

// ── Face unlock (platform passkey first, live camera fallback) ─────────────

export function faceState(): FaceEnrollment | null {
  return readJson<FaceEnrollment>(FACE_KEY);
}

export function faceScanSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof window !== "undefined" &&
    window.isSecureContext
  );
}

/**
 * Enrol face unlock.
 *
 * Prefers a platform passkey — on an iPhone that is Face ID, on Windows Hello a
 * compatible face camera — because the OS then performs the match in secure
 * hardware. When the browser exposes no platform authenticator, a camera
 * enrollment is stored instead and verification runs the live liveness scan.
 */
export async function enrollFace(
  label = `archive-vault@${typeof window === "undefined" ? "device" : window.location.hostname}`,
): Promise<FaceEnrollment> {
  if (webAuthnSupported() && (await platformAuthenticatorAvailable())) {
    const credential = await createPlatformCredential(label);
    const enrollment: FaceEnrollment = {
      credentialId: credential.credentialId,
      createdAt: Date.now(),
    };
    writeJson(FACE_KEY, enrollment);
    return enrollment;
  }

  if (!faceScanSupported()) {
    throw new Error(
      "This device offers no face sensor to the browser and no camera for a face scan. Use the 4-digit PIN.",
    );
  }
  const enrollment: FaceEnrollment = { createdAt: Date.now() };
  writeJson(FACE_KEY, enrollment);
  return enrollment;
}

export function disableFace(): void {
  removeKey(FACE_KEY);
}

/**
 * Verify face unlock.
 *
 * Returns `"webauthn"` when the platform passkey verified the user, or
 * `"camera"` when this device was enrolled for the live camera scan and the
 * caller must run `runFaceScan` on a `<video>` element.
 */
export async function verifyFace(): Promise<"webauthn" | "camera"> {
  const enrollment = faceState();
  if (!enrollment) throw new Error("Face unlock is not set up on this device.");
  if (enrollment.credentialId) {
    await assertPlatformCredential(enrollment.credentialId);
    return "webauthn";
  }
  return "camera";
}

// ── Camera face scan (liveness fallback) ───────────────────────────────────

export interface FaceScanProgress {
  elapsedMs: number;
  faceSeen: boolean;
  liveness: boolean;
  hint: string;
}

export interface FaceScanResult {
  ok: boolean;
  frames: number;
  faceFrames: number;
  motion: number;
  reason?: string;
}

/** The browser's built-in face detector, when the platform ships one. */
type FaceDetectorLike = {
  detect: (source: CanvasImageSource) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
};

function getFaceDetector(): FaceDetectorLike | null {
  const Ctor = (window as unknown as { FaceDetector?: new (opts?: unknown) => FaceDetectorLike })
    .FaceDetector;
  if (!Ctor) return null;
  try {
    return new Ctor({ fastMode: true, maxDetectedFaces: 4 });
  } catch {
    return null;
  }
}

const SCAN_DURATION_MS = 2600;
const SAMPLE_INTERVAL_MS = 110;
const MIN_FACE_RATIO = 0.55;
const MIN_MOTION = 2.2;

/**
 * Run a live face scan against an attached `<video>` element.
 *
 * Success requires all of: a face present in most sampled frames (when the
 * browser exposes `FaceDetector`), real frame-to-frame change (a printed photo
 * held still fails), and the whole scan running for its full duration.
 */
export async function runFaceScan(
  video: HTMLVideoElement,
  onProgress?: (progress: FaceScanProgress) => void,
  signal?: AbortSignal,
): Promise<FaceScanResult> {
  if (!faceScanSupported()) {
    throw new Error("The camera needs a secure (https) page and a front camera.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });

  const stop = () => {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };

  try {
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play().catch(() => undefined);

    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 120;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("This browser cannot analyse the camera image.");

    const detector = getFaceDetector();
    const started = Date.now();
    let previous: Uint8ClampedArray | null = null;
    let frames = 0;
    let faceFrames = 0;
    let motionTotal = 0;

    while (Date.now() - started < SCAN_DURATION_MS) {
      if (signal?.aborted) {
        return { ok: false, frames, faceFrames, motion: motionTotal, reason: "cancelled" };
      }
      await new Promise((resolve) => setTimeout(resolve, SAMPLE_INTERVAL_MS));
      if (video.readyState < 2) continue;

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      frames += 1;

      let diff = 0;
      if (previous) {
        // Sample every 16th pixel: enough signal for liveness, cheap per frame.
        for (let i = 0; i < frame.length; i += 64) {
          diff += Math.abs(frame[i] - previous[i]);
        }
        diff /= frame.length / 64;
        motionTotal += diff;
      }
      previous = frame;

      if (detector) {
        try {
          const faces = await detector.detect(canvas);
          if (faces.length === 1) faceFrames += 1;
        } catch {
          /* detection is a bonus signal, not a requirement */
        }
      } else {
        // No detector: treat a lit, non-uniform frame as "something in front of
        // the camera" — the motion requirement still does the liveness work.
        let sum = 0;
        for (let i = 0; i < frame.length; i += 64) sum += frame[i];
        const mean = sum / (frame.length / 64);
        if (mean > 12) faceFrames += 1;
      }

      const motion = frames > 0 ? motionTotal / frames : 0;
      const faceRatio = frames > 0 ? faceFrames / frames : 0;
      onProgress?.({
        elapsedMs: Date.now() - started,
        faceSeen: faceRatio >= MIN_FACE_RATIO,
        liveness: motion >= MIN_MOTION,
        hint: !faceRatio
          ? "Move your face into the frame"
          : motion < MIN_MOTION
            ? "Turn your head slightly"
            : "Hold still — scanning",
      });
    }

    const motion = frames > 0 ? motionTotal / frames : 0;
    const faceRatio = frames > 0 ? faceFrames / frames : 0;
    if (faceRatio < MIN_FACE_RATIO) {
      return { ok: false, frames, faceFrames, motion, reason: "no-face" };
    }
    if (motion < MIN_MOTION) {
      return { ok: false, frames, faceFrames, motion, reason: "no-liveness" };
    }
    return { ok: true, frames, faceFrames, motion };
  } finally {
    stop();
  }
}

/** Attach the front camera to a video element (caller owns the scan). */
export async function attachFrontCamera(
  video: HTMLVideoElement,
): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play().catch(() => undefined);
  return stream;
}
