import { formatBytes } from "@/lib/format";
import { saveBlob } from "@/lib/zip";
import { Download, Loader2, Radar, Send, Unplug } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * Radar Drop — serverless WebRTC peer-to-peer transfer (directive #8).
 *
 * Two devices on the same network exchange one tiny signaling blob by any
 * channel they like (QR, chat, USB stick) and then stream files directly to
 * each other over an encrypted RTCDataChannel. No server touches the bytes.
 */

const CHUNK_SIZE = 16 * 1024; // safe for all browsers (under the 64KB cap)

type Role = "idle" | "hosting" | "joining";

interface RemoteMeta {
  id: string;
  name: string;
  size: number;
}

function newPeer(): RTCPeerConnection {
  // LAN-only: no STUN/TURN. Peers discover each other via host candidates.
  return new RTCPeerConnection({ iceServers: [] });
}

async function gatherComplete(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return;
  await new Promise<void>((resolve) => {
    const done = () => {
      pc.removeEventListener("icegatheringstatechange", onChange);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === "complete") done();
    };
    pc.addEventListener("icegatheringstatechange", onChange);
    // Safety net: resolve after 2s even if gathering stalls.
    setTimeout(done, 2000);
  });
}

export function RadarDrop() {
  const [role, setRole] = useState<Role>("idle");
  const [localSignal, setLocalSignal] = useState("");
  const [remoteSignal, setRemoteSignal] = useState("");
  const [status, setStatus] = useState("Offline — create or join a radar link.");
  const [connected, setConnected] = useState(false);
  const [progress, setProgress] = useState<{ name: string; sent: number; total: number } | null>(null);
  const [incoming, setIncoming] = useState<RemoteMeta | null>(null);
  const [received, setReceived] = useState<{ name: string; url: string; size: number } | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const receivedRef = useRef<{ name: string; url: string; size: number } | null>(null);

  // Mirror the latest received bundle for the unmount cleanup — the local
  // state is gone by the time the cleanup runs.
  useEffect(() => {
    receivedRef.current = received;
  });

  // Leaving the page must tear the peer connection down (and release the
  // object URL); otherwise the socket stays open in the background and the
  // blob URL leaks for the lifetime of the tab.
  useEffect(() => {
    return () => {
      pcRef.current?.close();
      pcRef.current = null;
      dcRef.current = null;
      if (receivedRef.current) URL.revokeObjectURL(receivedRef.current.url);
    };
  }, []);
  const rxRef = useRef<{ meta: RemoteMeta | null; chunks: ArrayBuffer[]; received: number }>({
    meta: null,
    chunks: [],
    received: 0,
  });

  const wireChannel = (dc: RTCDataChannel) => {
    dcRef.current = dc;
    dc.binaryType = "arraybuffer";
    dc.onopen = () => {
      setConnected(true);
      setStatus("Radar link established — send a file.");
    };
    dc.onclose = () => {
      setConnected(false);
      setStatus("Radar link closed.");
    };
    dc.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        try {
          const meta = JSON.parse(ev.data) as RemoteMeta;
          rxRef.current = { meta, chunks: [], received: 0 };
          setIncoming(meta);
          setProgress({ name: meta.name, sent: 0, total: meta.size });
        } catch {
          /* ignore control noise */
        }
        return;
      }
      const chunk = ev.data as ArrayBuffer;
      const rx = rxRef.current;
      if (!rx.meta) return;
      rx.chunks.push(chunk);
      rx.received += chunk.byteLength;
      setProgress({ name: rx.meta.name, sent: rx.received, total: rx.meta.size });
      if (rx.received >= rx.meta.size) {
        const meta = rx.meta;
        const blob = new Blob(rx.chunks);
        const url = URL.createObjectURL(blob);
        setReceived({ name: meta.name, url, size: blob.size });
        setIncoming(null);
        rxRef.current = { meta: null, chunks: [], received: 0 };
        // Peer-to-peer bytes never touch a server: the file lands on this
        // device directly (and can then be dropped to cloud storage through
        // the composer if the receiver wants it anywhere else).
        void (async () => {
          try {
            saveBlob(blob, meta.name);
            toast.success(`${meta.name} received — saved to your device`);
          } catch {
            toast.error("Received file could not be saved");
          }
        })();
      }
    };
  };

  const host = async () => {
    try {
      const pc = newPeer();
      pcRef.current = pc;
      wireChannel(pc.createDataChannel("radar"));
      await pc.setLocalDescription(await pc.createOffer());
      await gatherComplete(pc);
      setLocalSignal(JSON.stringify(pc.localDescription));
      setRole("hosting");
      setStatus("Offer ready — send it to the other device, then paste their answer.");
    } catch {
      toast.error("WebRTC unavailable in this browser");
    }
  };

  const join = async () => {
    try {
      const offer = JSON.parse(remoteSignal) as RTCSessionDescriptionInit;
      const pc = newPeer();
      pcRef.current = pc;
      pc.ondatachannel = (e) => wireChannel(e.channel);
      await pc.setRemoteDescription(offer);
      await pc.setLocalDescription(await pc.createAnswer());
      await gatherComplete(pc);
      setLocalSignal(JSON.stringify(pc.localDescription));
      setRole("joining");
      setStatus("Answer ready — send it back to the host.");
    } catch {
      toast.error("That offer blob could not be read");
    }
  };

  const acceptAnswer = async () => {
    try {
      const answer = JSON.parse(remoteSignal) as RTCSessionDescriptionInit;
      await pcRef.current?.setRemoteDescription(answer);
      setStatus("Answer accepted — connecting…");
    } catch {
      toast.error("That answer blob could not be read");
    }
  };

  const sendFile = async (file: File) => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== "open") {
      toast.error("No open radar link");
      return;
    }
    setProgress({ name: file.name, sent: 0, total: file.size });
    dc.send(JSON.stringify({ id: crypto.randomUUID(), name: file.name, size: file.size }));
    const buf = await file.arrayBuffer();
    for (let offset = 0; offset < buf.byteLength; offset += CHUNK_SIZE) {
      const slice = buf.slice(offset, offset + CHUNK_SIZE);
      while (dc.bufferedAmount > 4 * 1024 * 1024) {
        await new Promise((r) => setTimeout(r, 30));
      }
      dc.send(slice);
      setProgress({ name: file.name, sent: Math.min(offset + CHUNK_SIZE, buf.byteLength), total: buf.byteLength });
    }
    toast.success(`${file.name} sent peer-to-peer`);
  };

  const reset = () => {
    pcRef.current?.close();
    pcRef.current = null;
    dcRef.current = null;
    setRole("idle");
    setLocalSignal("");
    setRemoteSignal("");
    setConnected(false);
    setStatus("Offline — create or join a radar link.");
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-xl font-black tracking-tight sm:text-2xl">
          <Radar className="size-5 text-primary" /> Radar Drop
        </h1>
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
          serverless P2P · same-network devices · bytes never touch a server
        </p>
      </header>

      <div
        className={`mb-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
          connected
            ? "border-primary/40 bg-primary/10 text-primary"
            : "border-border bg-muted/20 text-muted-foreground"
        }`}
      >
        {connected ? <Radar className="size-4 animate-pulse" /> : <Unplug className="size-4" />}
        <span className="font-mono">{status}</span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {/* Step 1 — create or join */}
        <div className="glass rounded-2xl p-4">
          <p className="mb-3 text-sm font-bold">1 · Open the link</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void host()}
              disabled={role === "hosting" || connected}
              className="flex-1 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              Host
            </button>
            <button
              type="button"
              onClick={() => setRole("joining")}
              disabled={role === "joining" || connected}
              className="flex-1 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
            >
              Join
            </button>
          </div>
          {(role === "hosting" || role === "joining") && (
            <textarea
              value={remoteSignal}
              onChange={(e) => setRemoteSignal(e.target.value)}
              placeholder={
                role === "joining"
                  ? "Paste the host's offer blob here…"
                  : "Paste the joiner's answer blob here…"
              }
              className="mt-3 min-h-20 w-full resize-none rounded-lg border border-border bg-input/60 p-2 font-mono text-[10px] outline-none focus:border-primary"
            />
          )}
          {role === "joining" && (
            <button
              type="button"
              onClick={() => void join()}
              disabled={!remoteSignal.trim()}
              className="mt-2 w-full rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-bold text-primary disabled:opacity-40"
            >
              Generate answer
            </button>
          )}
          {role === "hosting" && remoteSignal.trim() && (
            <button
              type="button"
              onClick={() => void acceptAnswer()}
              className="mt-2 w-full rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-bold text-primary"
            >
              Accept answer
            </button>
          )}
        </div>

        {/* Step 2 — exchange signal */}
        <div className="glass rounded-2xl p-4">
          <p className="mb-3 text-sm font-bold">2 · Swap the blob</p>
          {localSignal ? (
            <>
              <textarea
                readOnly
                value={localSignal}
                onClick={(e) => e.currentTarget.select()}
                className="min-h-20 w-full resize-none rounded-lg border border-border bg-input/60 p-2 font-mono text-[10px]"
              />
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(localSignal);
                  toast.success("Blob copied — send it to the other device");
                }}
                className="mt-2 w-full rounded-xl border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:text-primary"
              >
                Copy my blob
              </button>
            </>
          ) : (
            <p className="text-xs leading-5 text-muted-foreground">
              Host on one device, join on the other. Copy each side's blob over
              to the other screen (chat, QR, notes — anything). Once both sides
              accept, the radar link opens and files stream directly.
            </p>
          )}
        </div>
      </div>

      {/* Step 3 — transfer */}
      <div className="glass mt-4 rounded-2xl p-4">
        <p className="mb-3 text-sm font-bold">3 · Stream files</p>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={!connected}
          className="glow-cyan flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <Send className="size-4" /> Send a file directly
        </button>
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void sendFile(f);
            e.target.value = "";
          }}
        />
        {progress && (
          <div className="mt-3">
            <div className="mb-1 flex justify-between font-mono text-[10px] text-muted-foreground">
              <span className="truncate">{progress.name}</span>
              <span>
                {formatBytes(progress.sent)} / {formatBytes(progress.total)}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{ width: `${progress.total ? (progress.sent / progress.total) * 100 : 0}%` }}
              />
            </div>
          </div>
        )}
        {incoming && !received && (
          <p className="mt-2 flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> receiving {incoming.name}…
          </p>
        )}
        {received && (
          <a
            href={received.url}
            download={received.name}
            className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-bold text-primary"
          >
            <Download className="size-3.5" /> Download {received.name} ({formatBytes(received.size)})
          </a>
        )}
        <button
          type="button"
          onClick={reset}
          className="mt-3 w-full rounded-lg px-3 py-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:text-destructive"
        >
          tear down the link
        </button>
      </div>
    </div>
  );
}
