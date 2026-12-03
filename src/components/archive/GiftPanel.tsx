import { useMutation, useQuery } from "convex/react";
import { Gift, Loader2, Send, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Send Gifts — a Grid feature.
 *
 * The catalog is client-side metadata; the server owns the ids and re-validates
 * the choice (`convex/economy.ts`). Every sent and received gift carries the
 * fixed attribution line so a gift never reads like an ordinary message.
 */

const GIFTS = [
  { id: "bread", label: "Bread / Roti", native: "রুটি", emoji: "🍞" },
  { id: "banana", label: "Banana", native: "কলা", emoji: "🍌" },
  { id: "rose", label: "Rose", native: "", emoji: "🌹" },
  { id: "coin-pouch", label: "Coin pouch", native: "", emoji: "💰" },
  { id: "star", label: "Lucky star", native: "", emoji: "⭐" },
] as const;

export const GIFT_CAPTION = "Sent by Mystery Box or Gift — we don't know why";

function giftMeta(id: string) {
  return GIFTS.find((g) => g.id === id) ?? GIFTS[0];
}

export function GiftPanel() {
  const [tag, setTag] = useState("");
  const [gift, setGift] = useState<string>("bread");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const send = useMutation(api.economy.sendGift);
  const inbox = useQuery(api.economy.giftsInbox);
  const sent = useQuery(api.economy.giftsSent);

  const submit = async () => {
    if (!tag.trim()) {
      toast.error("Enter the @tag to send a gift to.");
      return;
    }
    setBusy(true);
    try {
      const result = await send({ toTag: tag.trim(), gift, message: message.trim() });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Gift sent to ${result.to}`, { description: GIFT_CAPTION });
      setMessage("");
      setTag("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The gift could not be sent.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-3 pb-6">
      <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Gift className="size-4 text-primary" /> Send Gifts
        </h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Send a bread/roti, a banana, or something playful with a message. Gifts
          arrive with the Archive attribution line, not as ordinary mail.
        </p>

        <label className="mt-3 block font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Recipient @tag
        </label>
        <input
          value={tag}
          onChange={(event) => setTag(event.target.value)}
          placeholder="@friend"
          className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-sm outline-none focus:border-primary/60"
        />

        <p className="mt-3 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Gift
        </p>
        <div className="mt-1 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
          {GIFTS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setGift(item.id)}
              aria-pressed={gift === item.id}
              className={cn(
                "cursor-pointer rounded-xl border px-2 py-2 text-center transition-colors",
                gift === item.id
                  ? "border-primary/60 bg-primary/10"
                  : "border-border bg-card/40 hover:border-primary/40",
              )}
            >
              <span className="block text-lg leading-none">{item.emoji}</span>
              <span className="mt-1 block truncate text-[10px] font-semibold">
                {item.label}
              </span>
              {item.native && (
                <span className="block truncate text-[9px] text-muted-foreground">
                  {item.native}
                </span>
              )}
            </button>
          ))}
        </div>

        <label className="mt-3 block font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Message (optional)
        </label>
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          rows={2}
          maxLength={280}
          placeholder="A line to send with it…"
          className="mt-1 w-full resize-none rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-primary/60"
        />

        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="font-mono text-[9px] text-muted-foreground">{GIFT_CAPTION}</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Send className="size-3.5" />
            )}
            Send gift
          </button>
        </div>
      </section>

      <section className="glass rounded-2xl p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-primary" /> Received
        </h2>
        {inbox === undefined ? (
          <p className="mt-2 text-xs text-muted-foreground">Loading…</p>
        ) : inbox.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] text-muted-foreground">
            No gifts yet. When someone sends one it lands here with its message.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {inbox.map((entry) => {
              const meta = giftMeta(entry.gift);
              return (
                <li
                  key={entry._id}
                  className="flex items-start gap-2 rounded-xl border border-border bg-card/40 px-3 py-2"
                >
                  <span className="text-lg leading-none">{meta.emoji}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-semibold">
                      {meta.label}
                      {meta.native ? ` (${meta.native})` : ""} · from{" "}
                      <span className="font-mono">{entry.fromTag}</span>
                    </span>
                    {entry.message && (
                      <span className="mt-0.5 block break-words text-[11px] text-foreground/90">
                        “{entry.message}”
                      </span>
                    )}
                    <span className="mt-0.5 block font-mono text-[9px] text-muted-foreground">
                      {entry.caption} · {timeAgo(entry.createdAt)}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="glass rounded-2xl p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Send className="size-4 text-primary" /> Sent
        </h2>
        {sent === undefined ? (
          <p className="mt-2 text-xs text-muted-foreground">Loading…</p>
        ) : sent.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">Nothing sent yet.</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {sent.map((entry) => {
              const meta = giftMeta(entry.gift);
              return (
                <li
                  key={entry._id}
                  className="flex items-center gap-2 truncate text-[11px] text-muted-foreground"
                >
                  <span>{meta.emoji}</span>
                  <span className="truncate">
                    → <span className="font-mono text-foreground">{entry.toTag}</span>
                    {entry.message ? ` · “${entry.message}”` : ""}
                  </span>
                  <span className="ml-auto shrink-0 font-mono text-[9px]">
                    {timeAgo(entry.createdAt)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
