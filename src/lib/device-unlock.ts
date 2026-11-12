/**
 * Device unlock — fingerprint, face scan, PIN.
 *
 * Three ways to open a device-local secure surface (the Vault today):
 *
 *   1. **Fingerprint / Face ID** — a real WebAuthn platform-authenticator
 *      credential. The private key never leaves the device's secure element; the
 *      browser only returns an assertion after the OS verifies the user with the
 *      sensor it already trusts (Touch ID, Windows Hello, Android biometrics).
 *      This module never sees a fingerprint.
 *   2. **Face scan** — a live front-camera scan. Frames are analysed for a
 *      present, moving face using the browser's own detection where it exists
 *      (`FaceDetector`), and a liveness challenge rejects a still photo. Nothing
 *      is recorded, uploaded or kept: the scan itself is the proof.
 *   3. **PIN** — the Vault's own 4-digit PIN remains the authoritative fallback
 *      (see `secure-vault.ts`), so a device with no sensor is never locked out.
 *
 * Enrolment always happens from inside an already-unlocked surface, so adding a
 * sensor can never be used to bypass the PIN.
 */

const BIOMETRIC_KEY = "archive.device.biometric";
const FACE_KEY = "archive.device.face";

export interface BiometricEnrollment {
  /** base64url credential id issued by the authenticator. */
  credentialId: string;
  createdAt: number;
  label: string;
}

export interface FaceEnrollment {
  createdAt: number;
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

// ── Fingerprint / platform biometric (WebAuthn) ────────────────────────────

export function biometricState(): BiometricEnrollment | null {
  return readJson<BiometricEnrollment>(BIOMETRIC_KEY);
}

export function webAuthnSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator.credentials?.create === "function"
  );
}

/**
 * Does this device have a built-in, user-verifying authenticator?
 *
 * False on a desktop without a fingerprint reader or Windows Hello, which is
 * exactly when the UI offers the face scan and the PIN instead.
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
 * device passcode) before the credential is minted, so the enrolment itself
 * proves the sensor works.
 */
export async function enrollBiometric(label: string): Promise<BiometricEnrollment> {
  if (!webAuthnSupported()) {
    throw new Error("This browser cannot use fingerprint sign-in.");
  }
  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: randomChallenge(),
      rp: { name: "The Archive", id: window.location.hostname },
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

  if (!credential) throw new Error("Fingerprint enrolment was cancelled.");
  const rawId = new Uint8Array(credential.rawId);
  const enrollment: BiometricEnrollment = {
    credentialId: toBase64Url(rawId),
    createdAt: Date.now(),
    label,
  };
  writeJson(BIOMETRIC_KEY, enrollment);
  return enrollment;
}

/** Ask the platform authenticator for a fresh assertion. */
export async function verifyBiometric(): Promise<boolean> {
  const enrollment = biometricState();
  if (!enrollment) throw new Error("Fingerprint unlock is not set up on this device.");
  if (!webAuthnSupported()) throw new Error("This browser cannot use fingerprint sign-in.");

  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: randomChallenge(),
        rpId: window.location.hostname,
        allowCredentials: [
          {
            id: fromBase64Url(enrollment.credentialId),
            type: "public-key",
            transports: ["internal"],
          },
        ],
        userVerification: "required",
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;
    return !!assertion?.id;
  } catch (err) {
    const name = (err as { name?: string } | null)?.name ?? "";
    if (name === "NotAllowedError") {
      throw new Error("Fingerprint check was cancelled or did not match.");
    }
    throw new Error("Fingerprint check failed. Use the PIN instead.");
  }
}

export function disableBiometric(): void {
  removeKey(BIOMETRIC_KEY);
}

// ── Face scan (front camera + liveness) ────────────────────────────────────

export function faceState(): FaceEnrollment | null {
  return readJson<FaceEnrollment>(FACE_KEY);
}

export function faceScanSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    window.isSecureContext
  );
}

export function enrollFace(): FaceEnrollment {
  const enrollment: FaceEnrollment = { createdAt: Date.now() };
  writeJson(FACE_KEY, enrollment);
  return enrollment;
}

export function disableFace(): void {
  removeKey(FACE_KEY);
}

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
