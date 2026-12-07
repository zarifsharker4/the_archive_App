import { useMutation, useQuery } from "convex/react";
import { Radio, Send, Signal, Volume2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { useCoins } from "@/hooks/use-coins";
import { cn } from "@/lib/utils";

/**
 * HAWKINS SIGNAL — the codename-only whisper room.
 *
 * A message is signed with the codename the operator chose here; the account's
 * @tag never appears in the room. The codename is remembered per account on
 * this device, and an empty call sign is generated so nobody has to reveal a
 * real name to listen.
 */

function codenameKey(account: string): string {
  return `archive.signal.codename.v1:${account}`;
}

function readCodename(account: string): string {
  try {
    return localStorage.getItem(codenameKey(account)) ?? "";
  } catch {
    return "";
  }
}

const CALLSIGNS = [
  "nightowl",
  "static-fox",
  "harbor-9",
  "lampkeeper",
  "cassette",
  "southpaw",
];

export function HawkinsSignal() {
  const { tag } = useCoins();
  const account = tag ?? "guest";
  const messages = useQuery(api.signal.list, {});
  const send = useMutation(api.signal.send);

  const [codename, setCodename] = useState(() => readCodename(account));
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const callSign = useMemo(() => {
    if (codename.trim()) return codename.trim();
    const seed = [...account].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    return CALLSIGNS[seed % CALLSIGNS.length];
  }, [codename, account]);

  useEffect(() => {
    try {
      localStorage.setItem(codenameKey(account), codename.trim());
    } catch {
      /* private mode — the call sign lasts this session */
    }
  }, [account, codename]);

  // Keep the newest transmission in view without yanking the page.
  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages?.length]);

  const transmit = async () => {
    if (busy || !body.trim()) return;
    setBusy(true);
    try {
      await send({ codename: callSign, body });
      setBody("");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "The transmission was refused.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-10 pt-4">
      <header className="rounded-2xl border border-[#3a0a12] bg-[#0a0405] p-4 text-[#f6e9ea]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-[#ff3b47]/50 bg-[#ff3b47]/10 text-[#ff6b74]">
            <Radio className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[9px] uppercase tracking-[0.32em] text-[#ff7a84]">
              freq 87.6 · unlisted
            </p>
            <h1 className="text-xl font-black tracking-tight">Hawkins Signal</h1>
            <p className="mt-0.5 text-[11px] leading-5 text-[#b99a9e]">
              Codename only. No @tag, no display name, no real identity in the
              room.
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-[#ff5560]" aria-hidden>
            <Signal className="size-3" />
            <span className="flex gap-0.5">
              {[3, 6, 9, 12].map((height, index) => (
                <span
                  key={height}
                  className="w-1 rounded-sm bg-[#ff3b47]"
                  style={{ height, opacity: 1 - index * 0.18 }}
                />
              ))}
            </span>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-[#2a0810] pt-3">
          <label className="min-w-0 flex-1 space-y-1">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-[#ff7a84]">
              your call sign
            </span>
            <input
              value={codename}
              onChange={(event) => setCodename(event.target.value.slice(0, 24))}
              placeholder={callSign}
              aria-label="Your codename"
              className="w-full rounded-lg border border-[#3a0a12] bg-[#0d0507] px-3 py-2 font-mono text-sm text-[#f6e9ea] outline-none placeholder:text-[#8c6f73] focus:border-[#ff3b47]/70"
            />
          </label>
          <span className="pb-2 font-mono text-[9px] uppercase tracking-widest text-[#8c6f73]">
            transmitting as {callSign}
          </span>
        </div>
      </header>

      <section
        aria-label="Frequency log"
        className="overflow-hidden rounded-2xl border border-border bg-background/60"
      >
        <div
          ref={listRef}
          role="log"
          aria-live="polite"
          className="max-h-[52vh] min-h-56 space-y-2 overflow-y-auto overscroll-contain p-3"
          style={{
            backgroundImage:
              "repeating-linear-gradient(0deg, rgba(255,255,255,0.025) 0px, rgba(255,255,255,0.025) 1px, transparent 1px, transparent 3px)",
          }}
        >
          {messages === undefined ? (
            <p className="py-8 text-center font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
              tuning the frequency…
            </p>
          ) : messages.length === 0 ? (
            <p className="py-8 text-center font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
              dead air · be the first voice
            </p>
          ) : (
            messages.map((message) => {
              const mine = message.codename === callSign;
              return (
                <div
                  key={message.id}
                  className={cn(
                    "flex gap-2 rounded-lg border px-2.5 py-2",
                    mine
                      ? "border-primary/40 bg-primary/5"
                      : "border-border/70 bg-card/40",
                  )}
                >
                  <span
                    className={cn(
                      "mt-1 size-1.5 shrink-0 rounded-full",
                      mine ? "bg-primary" : "bg-muted-foreground/60",
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-baseline gap-2 font-mono text-[10px] uppercase tracking-widest">
                      <span className={mine ? "text-primary" : "text-foreground"}>
                        {message.codename}
                      </span>
                      <span className="text-muted-foreground/70">
                        {new Date(message.createdAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </p>
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-5">
                      {message.body}
                    </p>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-end gap-2 border-t border-border/70 p-2.5">
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value.slice(0, 280))}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void transmit();
              }
            }}
            rows={1}
            placeholder={`Transmit as ${callSign}…`}
            aria-label="Signal message"
            className="min-h-9 min-w-0 flex-1 resize-none rounded-lg border border-border bg-background px-3 py-2 font-mono text-[12px] outline-none focus:border-primary/70"
          />
          <button
            type="button"
            disabled={busy || !body.trim()}
            onClick={() => void transmit()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <Send className="size-3" aria-hidden /> TX
          </button>
        </div>
      </section>

      <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground/70">
        <Volume2 className="size-3" aria-hidden /> the room is public to signed-in
        accounts · your codename is stored on this device only
      </p>
    </div>
  );
}
