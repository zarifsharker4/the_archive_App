import {
  Fingerprint,
  Loader2,
  ScanFace,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  biometricState,
  disableBiometric,
  disableFace,
  enrollBiometric,
  enrollFace,
  faceScanSupported,
  faceState,
  platformAuthenticatorAvailable,
  runFaceScan,
  verifyBiometric,
  verifyFace,
  type FaceScanProgress,
  type FaceScanResult,
} from "@/lib/device-unlock";

/**
 * Unlock options for a device-local secure surface.
 *
 * Shown while the Vault is locked. Every option is real hardware verification:
 * the fingerprint path is a WebAuthn platform assertion (the OS checks the
 * sensor, this app never sees a fingerprint), and the face path is a live front
 * camera scan that requires a present face and frame-to-frame movement so a
 * still photograph fails. The 4-digit PIN sits beside them as the fallback and
 * keeps working on a device with no sensor at all.
 */
export function DeviceUnlockPanel({ onVerified }: { onVerified: () => void }) {
  const [bioEnrolled, setBioEnrolled] = useState(false);
  const [faceEnrolled, setFaceEnrolled] = useState(false);
  const [facePasskey, setFacePasskey] = useState(false);
  const [platformReady, setPlatformReady] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [busy, setBusy] = useState<"fingerprint" | "face" | null>(null);
  const [scan, setScan] = useState<FaceScanProgress | null>(null);
  const [result, setResult] = useState<FaceScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    // Reading localStorage / capability probes is an external-system read, so
    // the resulting state updates are queued rather than applied synchronously
    // inside the effect body.
    const timer = window.setTimeout(() => {
      const face = faceState();
      setBioEnrolled(!!biometricState());
      setFaceEnrolled(!!face);
      setFacePasskey(!!face?.credentialId);
      setCameraReady(faceScanSupported());
    }, 0);
    void platformAuthenticatorAvailable().then(setPlatformReady);
    return () => window.clearTimeout(timer);
  }, []);

  const runFingerprint = async () => {
    if (busy) return;
    setBusy("fingerprint");
    setError(null);
    try {
      await verifyBiometric();
      toast.success("Fingerprint verified");
      onVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fingerprint check failed.");
    } finally {
      setBusy(null);
    }
  };

  const runFaceCheck = async () => {
    if (busy) return;
    setBusy("face");
    setError(null);
    setResult(null);
    try {
      // Platform passkey first (Face ID / Windows Hello face). This is real
      // hardware verification, handled entirely by the OS.
      const mode = await verifyFace();
      if (mode === "webauthn") {
        toast.success("Face verified");
        onVerified();
        return;
      }

      // Camera-enrolled device: let the video element mount, then scan.
      await new Promise((resolve) => window.setTimeout(resolve, 80));
      const video = videoRef.current;
      if (!video) {
        setError("The camera preview is not ready yet. Try again.");
        return;
      }
      const outcome = await runFaceScan(video, setScan);
      setResult(outcome);
      if (!outcome.ok) {
        setError(
          outcome.reason === "no-face"
            ? "No face detected. Face the camera in even light and try again."
            : outcome.reason === "no-liveness"
              ? "That looked like a still image. Move naturally and try again."
              : "The face scan did not complete. Try again.",
        );
        return;
      }
      toast.success("Face verified");
      onVerified();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "The face check could not start.",
      );
    } finally {
      setBusy(null);
      setScan(null);
    }
  };

  const nothingEnrolled = !bioEnrolled && !faceEnrolled;

  return (
    <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <ShieldCheck className="size-4 text-primary" /> Unlock this device
      </p>

      {nothingEnrolled ? (
        <p className="text-xs leading-5 text-muted-foreground">
          Unlock with your 4-digit PIN below. To add fingerprint or face unlock,
          open the Vault with the PIN once and enable them there — enrolment is
          only offered from inside an unlocked Vault. If this device has no
          built-in biometric sensor, the PIN always works.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {bioEnrolled && (
              <button
                type="button"
                disabled={busy !== null || !platformReady}
                onClick={() => void runFingerprint()}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
              >
                {busy === "fingerprint" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Fingerprint className="size-4" />
                )}
                Fingerprint
              </button>
            )}
            {faceEnrolled && (
              <button
                type="button"
                disabled={busy !== null || (!cameraReady && !facePasskey)}
                onClick={() => void runFaceCheck()}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
              >
                {busy === "face" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ScanFace className="size-4" />
                )}
                Face scan
              </button>
            )}
          </div>

          {(busy === "face" || scan) && (
            <div className="space-y-2">
              <video
                ref={videoRef}
                className="mx-auto h-40 w-full max-w-60 rounded-lg border border-border object-cover"
                playsInline
                muted
              />
              <p className="text-center font-mono text-[11px] text-muted-foreground">
                {scan?.hint ?? "Starting the camera…"}
              </p>
              <div className="h-1.5 overflow-hidden rounded-full bg-border">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-150"
                  style={{
                    width: `${Math.min(100, Math.round(((scan?.elapsedMs ?? 0) / 2600) * 100))}%`,
                  }}
                />
              </div>
            </div>
          )}

          {result?.ok && (
            <p className="font-mono text-[10px] text-primary">
              face frames {result.faceFrames}/{result.frames} · motion{" "}
              {result.motion.toFixed(1)}
            </p>
          )}

          <p className="font-mono text-[10px] text-muted-foreground">
            The 4-digit PIN below always works as the fallback.
          </p>
        </>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/**
 * Enrolment controls, only rendered from inside an unlocked surface.
 *
 * Enrolling from here (never from the locked screen) is what stops a sensor from
 * being used to bypass the PIN: you must already know the PIN to add one.
 */
export function DeviceUnlockEnrollment() {
  const [bio, setBio] = useState(!!biometricState());
  const [face, setFace] = useState(!!faceState());
  const [platformReady, setPlatformReady] = useState(false);
  const [busy, setBusy] = useState<"fingerprint" | "face" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void platformAuthenticatorAvailable().then(setPlatformReady);
  }, []);

  const addFingerprint = async () => {
    if (busy) return;
    setBusy("fingerprint");
    setError(null);
    try {
      const label =
        typeof window === "undefined"
          ? "archive-vault"
          : `archive-vault@${window.location.hostname}`;
      await enrollBiometric(label);
      setBio(true);
      toast.success("Fingerprint unlock enabled", {
        description: "The next unlock can use your device biometrics.",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not enable fingerprint unlock.");
    } finally {
      setBusy(null);
    }
  };

  const addFace = async () => {
    if (busy) return;
    setBusy("face");
    setError(null);
    try {
      const enrollment = await enrollFace();
      setFace(true);
      toast.success("Face unlock enabled", {
        description: enrollment.credentialId
          ? "Unlocking will ask the device to verify your face."
          : "Unlocking will ask for a live camera scan.",
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not enable face unlock on this device.",
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-dashed border-border p-4">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <ShieldCheck className="size-4 text-primary" /> Device unlock
      </p>
      <p className="text-xs leading-5 text-muted-foreground">
        Add a faster way into this Vault. Fingerprint uses the sensor your device
        already trusts; the face scan uses the front camera and checks for a live
        face. Your PIN stays valid either way.
      </p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null || !platformReady || bio}
          onClick={() => void addFingerprint()}
          className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
        >
          {busy === "fingerprint" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Fingerprint className="size-3.5" />
          )}
          {bio ? "Fingerprint enabled" : "Enable fingerprint"}
        </button>

        <button
          type="button"
          disabled={face || busy !== null}
          onClick={() => void addFace()}
          className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
        >
          {busy === "face" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <ScanFace className="size-3.5" />
          )}
          {face ? "Face unlock enabled" : "Enable face unlock"}
        </button>

        {bio && (
          <button
            type="button"
            onClick={() => {
              disableBiometric();
              setBio(false);
            }}
            className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 font-mono text-[11px] text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
            Remove fingerprint
          </button>
        )}

        {face && (
          <button
            type="button"
            onClick={() => {
              disableFace();
              setFace(false);
            }}
            className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 font-mono text-[11px] text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
            Remove face scan
          </button>
        )}
      </div>

      {!platformReady && (
        <p className="font-mono text-[10px] text-muted-foreground">
          This device reports no built-in fingerprint/face sensor for the browser,
          so the PIN and the camera scan remain available.
        </p>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
