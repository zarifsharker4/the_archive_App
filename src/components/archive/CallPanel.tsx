import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { useMutation, useQuery } from "convex/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Loader2, Mic, MicOff, Phone, PhoneIncoming, PhoneOff } from "lucide-react";
import { toast } from "sonner";

/**
 * Cerebro calling.
 *
 * The audio is a direct WebRTC peer connection between the two browsers; Convex
 * only carries the handful of kilobytes needed to introduce them (`calls.ts`).
 * This component owns the whole lifecycle:
 *
 *   ring → offer / answer → connected (muted, timed) → hung up
 *
 * Failure handling is deliberate: a browser without `RTCPeerConnection` never
 * starts a call, a denied microphone downgrades the call to listen-only instead
 * of dropping it, an unanswered ring ends after 45 seconds, and a closed tab is
 * cleaned up by the server-side ring expiry. Nothing here can leave a call card
 * stuck on screen — every terminal state calls back to the provider.
 */

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

const RING_TIMEOUT_MS = 45_000;

function callingSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.RTCPeerConnection === "function"
  );
}

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** `RTCSignalingState` in this TS lib omits "closed", so compare loosely. */
function isClosed(pc: RTCPeerConnection): boolean {
  return (pc.signalingState as string) === "closed";
}

function clock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

interface CallContextValue {
  /** Ring a @tag. No-op (with a toast) when the browser cannot do WebRTC. */
  startCall: (tag: string) => void;
  /** True while a call card is on screen, so callers can disable the button. */
  inCall: boolean;
}

const CallContext = createContext<CallContextValue | null>(null);

export function useCall(): CallContextValue {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error("useCall must be used inside CallProvider");
  return ctx;
}

interface Session {
  callId: Id<"calls">;
  role: "caller" | "callee";
  peerTag: string;
}

export function CallProvider({ children }: { children: ReactNode }) {
  const startCallMutation = useMutation(api.calls.startCall);
  const declineCall = useMutation(api.calls.declineCall);
  const [session, setSession] = useState<Session | null>(null);
  const incoming = useQuery(api.calls.incomingCall);
  const [starting, setStarting] = useState(false);

  const endSession = useCallback(() => setSession(null), []);

  const startCall = useCallback(
    (tag: string) => {
      if (!callingSupported()) {
        toast.error("Calling isn't supported in this browser", {
          description: "Cerebro calls need WebRTC. Try the desktop app or a current browser.",
        });
        return;
      }
      if (session || starting) {
        toast.info("You're already on a call");
        return;
      }
      setStarting(true);
      void (async () => {
        try {
          const callId = await startCallMutation({ toTag: tag });
          setSession({ callId, role: "caller", peerTag: tag });
        } catch (err) {
          toast.error("Could not start the call", {
            description: messageOf(err, "Try again in a moment."),
          });
        } finally {
          setStarting(false);
        }
      })();
    },
    [session, starting, startCallMutation],
  );

  const accept = useCallback(
    (callId: Id<"calls">, callerTag: string) => {
      if (!callingSupported()) {
        toast.error("Calling isn't supported in this browser");
        void declineCall({ callId }).catch(() => undefined);
        return;
      }
      setSession({ callId, role: "callee", peerTag: callerTag });
    },
    [declineCall],
  );

  const value = useMemo<CallContextValue>(
    () => ({ startCall, inCall: session !== null || starting }),
    [startCall, session, starting],
  );

  // Never stack two cards: an incoming ring is only offered when this side is
  // not already talking.
  const ring = session ? null : incoming;

  return (
    <CallContext.Provider value={value}>
      {children}

      {session && (
        <CallSession
          key={session.callId}
          callId={session.callId}
          role={session.role}
          peerTag={session.peerTag}
          onClose={endSession}
        />
      )}

      {ring && (
        <div
          role="dialog"
          aria-label={`Incoming call from ${ring.callerTag}`}
          className="fixed right-4 bottom-4 z-[80] w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-primary/50 bg-card shadow-2xl"
        >
          <div className="flex items-center gap-3 border-b border-border/70 bg-primary/10 px-4 py-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
              <PhoneIncoming className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate font-mono text-sm font-semibold text-primary">
                {ring.callerTag}
              </p>
              <p className="truncate font-mono text-[10px] text-muted-foreground">
                {ring.callerName ?? "Cerebro"} · incoming voice call
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 p-3">
            <Button
              variant="outline"
              className="h-9 flex-1"
              onClick={() => {
                void declineCall({ callId: ring._id }).catch(() => undefined);
              }}
            >
              <PhoneOff className="size-4" /> Decline
            </Button>
            <Button
              className="h-9 flex-1"
              disabled={!ring.hasOffer}
              onClick={() => accept(ring._id, ring.callerTag)}
            >
              {ring.hasOffer ? (
                <Phone className="size-4" />
              ) : (
                <Loader2 className="size-4 animate-spin" />
              )}
              Accept
            </Button>
          </div>
        </div>
      )}
    </CallContext.Provider>
  );
}

function CallSession({
  callId,
  role,
  peerTag,
  onClose,
}: {
  callId: Id<"calls">;
  role: "caller" | "callee";
  peerTag: string;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const myId = user?._id;
  const call = useQuery(api.calls.getCall, { callId });
  const setOffer = useMutation(api.calls.setOffer);
  const answerCall = useMutation(api.calls.answerCall);
  const addIce = useMutation(api.calls.addIce);
  const endCall = useMutation(api.calls.endCall);

  const [muted, setMuted] = useState(false);
  const [micBlocked, setMicBlocked] = useState(false);
  const [seconds, setSeconds] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const addIceRef = useRef(addIce);
  addIceRef.current = addIce;

  // All negotiation bookkeeping is tied to a *specific* peer connection. A
  // React development double-mount (and a remount after a failed call) closes
  // the first connection and builds a new one; a plain boolean flag would then
  // make the fresh connection skip its offer and fail with "signalingState is
  // closed". Comparing identity re-negotiates on the live connection only.
  const offeredFor = useRef<RTCPeerConnection | null>(null);
  const answeredFor = useRef<RTCPeerConnection | null>(null);
  const remoteAnswerFor = useRef<RTCPeerConnection | null>(null);
  const iceApplied = useRef<{ pc: RTCPeerConnection | null; count: number }>({
    pc: null,
    count: 0,
  });
  const closedRef = useRef(false);

  const hangUp = useCallback(() => {
    closedRef.current = true;
    void endCall({ callId }).catch(() => undefined);
    pcRef.current?.close();
    localRef.current?.getTracks().forEach((track) => track.stop());
    onClose();
  }, [callId, endCall, onClose]);

  // ── Peer connection ────────────────────────────────────────────────────
  useEffect(() => {
    closedRef.current = false;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pcRef.current = pc;

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (audioRef.current && stream) audioRef.current.srcObject = stream;
    };
    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      void addIceRef
        .current({
          callId,
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid ?? undefined,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? undefined,
        })
        .catch(() => undefined);
    };

    return () => {
      closedRef.current = true;
      pc.close();
      localRef.current?.getTracks().forEach((track) => track.stop());
      localRef.current = null;
    };
  }, [callId]);

  // Microphone is optional: a denied permission keeps the call alive in
  // listen-only mode instead of ending it.
  const openMicrophone = useCallback(async (pc: RTCPeerConnection) => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no media");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (closedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      localRef.current = stream;
      stream.getAudioTracks().forEach((track) => {
        track.enabled = true;
        pc.addTrack(track, stream);
      });
    } catch {
      if (!closedRef.current) setMicBlocked(true);
    }
  }, []);

  // Caller: offer once per peer connection, right after the ring is created.
  useEffect(() => {
    if (role !== "caller") return;
    const pc = pcRef.current;
    if (!pc || offeredFor.current === pc) return;
    offeredFor.current = pc;
    void (async () => {
      await openMicrophone(pc);
      // React's development double-mount closes the first peer connection
      // while this offer is still being prepared. An abandoned connection must
      // abort silently instead of reporting a failure to the user.
      if (isClosed(pc)) return;
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await setOffer({
          callId,
          offerSdp: pc.localDescription?.sdp ?? offer.sdp ?? "",
        });
      } catch (err) {
        if (isClosed(pc)) return;
        toast.error("Call failed", { description: messageOf(err, "No audio offer") });
        if (pcRef.current === pc) hangUp();
      }
    })();
  }, [role, callId, setOffer, openMicrophone, hangUp]);

  // Callee: answer as soon as the caller's offer is on the document.
  useEffect(() => {
    if (role !== "callee" || !call?.offerSdp) return;
    const pc = pcRef.current;
    if (!pc || answeredFor.current === pc) return;
    answeredFor.current = pc;
    void (async () => {
      await openMicrophone(pc);
      if (isClosed(pc)) return;
      try {
        await pc.setRemoteDescription({ type: "offer", sdp: call.offerSdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await answerCall({
          callId,
          answerSdp: pc.localDescription?.sdp ?? answer.sdp ?? "",
        });
      } catch (err) {
        if (isClosed(pc)) return;
        toast.error("Could not answer", { description: messageOf(err, "Try again") });
        if (pcRef.current === pc) hangUp();
      }
    })();
  }, [role, call?.offerSdp, callId, answerCall, openMicrophone, hangUp]);

  // Caller: adopt the answer once the callee accepts.
  useEffect(() => {
    const pc = pcRef.current;
    if (role !== "caller" || !pc || !call?.answerSdp) return;
    if (remoteAnswerFor.current === pc) return;
    remoteAnswerFor.current = pc;
    void pc
      .setRemoteDescription({ type: "answer", sdp: call.answerSdp })
      .catch(() => toast.error("Audio handshake failed", { description: "Hang up and call again." }));
  }, [role, call?.answerSdp]);

  // Trickle the other side's ICE candidates as they arrive.
  useEffect(() => {
    const pc = pcRef.current;
    if (!pc || !call) return;
    if (iceApplied.current.pc !== pc) {
      iceApplied.current = { pc, count: 0 };
    }
    const remote = call.ice.filter((entry) => entry.from !== myId);
    for (; iceApplied.current.count < remote.length; iceApplied.current.count += 1) {
      const entry = remote[iceApplied.current.count];
      void pc
        .addIceCandidate({
          candidate: entry.candidate,
          sdpMid: entry.sdpMid ?? undefined,
          sdpMLineIndex: entry.sdpMLineIndex ?? undefined,
        })
        .catch(() => undefined);
    }
  }, [call, myId]);

  // Terminal states close the card on both sides (the other party hung up or
  // declined while this one was still ringing).
  const status = call?.status;
  useEffect(() => {
    if (!status) return;
    if (status === "ended" || status === "declined") {
      toast.info(status === "declined" ? "Call declined" : "Call ended", {
        description: peerTag,
      });
      pcRef.current?.close();
      localRef.current?.getTracks().forEach((track) => track.stop());
      closedRef.current = true;
      onClose();
    }
  }, [status, peerTag, onClose]);

  // Connected timer.
  useEffect(() => {
    const answeredAt = call?.answeredAt;
    if (!answeredAt) return;
    const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - answeredAt) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [call?.answeredAt]);

  // Nobody picked up: end cleanly instead of ringing forever.
  useEffect(() => {
    if (status !== "ringing") return;
    const id = window.setTimeout(() => {
      toast.info("No answer", { description: `${peerTag} didn't pick up.` });
      hangUp();
    }, RING_TIMEOUT_MS);
    return () => window.clearTimeout(id);
  }, [status, peerTag, hangUp]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !next;
    });
  };

  const connected = Boolean(call?.answeredAt);
  const label = !call
    ? "Connecting…"
    : call.status === "active"
      ? connected
        ? "Connected · encrypted peer-to-peer"
        : "Connecting audio…"
      : role === "caller"
        ? "Ringing…"
        : "Answering…";

  return (
    <div
      role="dialog"
      aria-label={`Voice call with ${peerTag}`}
      className="fixed right-4 bottom-4 z-[80] w-[min(21rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-primary/40 bg-card shadow-2xl"
    >
      <div className="flex items-center gap-3 border-b border-border/70 bg-primary/10 px-4 py-3">
        <span
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary",
            !connected && "animate-pulse",
          )}
        >
          <Phone className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="truncate font-mono text-sm font-semibold text-primary">{peerTag}</p>
          <p className="truncate font-mono text-[10px] text-muted-foreground">{label}</p>
        </div>
        <span className="ml-auto shrink-0 font-mono text-xs tabular-nums text-foreground">
          {clock(seconds)}
        </span>
      </div>

      {micBlocked && (
        <p className="border-b border-border/60 bg-[var(--neon-2)]/10 px-4 py-2 text-[11px] leading-4 text-[var(--neon-2)]">
          Microphone unavailable — you can hear the other side, but they cannot
          hear you.
        </p>
      )}

      <div className="flex items-center justify-center gap-2 p-3">
        <Button
          variant={muted ? "default" : "outline"}
          className="h-9 flex-1"
          onClick={toggleMute}
          aria-pressed={muted}
        >
          {muted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
          {muted ? "Unmute" : "Mute"}
        </Button>
        <Button variant="destructive" className="h-9 flex-1" onClick={hangUp}>
          <PhoneOff className="size-4" /> Hang up
        </Button>
      </div>

      {/* Remote audio sink. Hidden by design — the call card is the UI. */}
      <audio ref={audioRef} autoPlay playsInline className="hidden" />
    </div>
  );
}
