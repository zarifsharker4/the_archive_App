import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  Eye,
  Flame,
  Plus,
  Timer,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { coinTierOf } from "@/hooks/use-coins";
import { useAuth } from "@/hooks/use-auth";
import { NOTEPAD_PRICE, chargeNoteSave, TIER_LABEL } from "@/lib/economy";
import { timeAgo } from "@/lib/format";

/**
 * Burn Notes (Specification Section 9).
 *
 * Burn Notes self-destruct on first read and/or at a hard 24-hour expiry; the
 * destructive read is transactional server-side so a second reader can never
 * recover the body.
 *
 * The legacy Ghost / Decoy Mode was removed permanently when Privacy Shield
 * (Panic Lock 2.0) became the single duress countermeasure: it now replaces
 * the screen with a fake developer view from Settings, and no decoy
 * dashboard or decoy UI survives anywhere in the app.
 */

export function NotesEngine() {
  const { user } = useAuth();
  const tier = coinTierOf(user);
  const notePrice = NOTEPAD_PRICE[tier];
  const notes = useQuery(api.notes.listBurnNotes);
  const create = useMutation(api.notes.createBurnNote);
  const read = useMutation(api.notes.readBurnNote);
  const burnNow = useMutation(api.notes.burnNow);
  const del = useMutation(api.notes.deleteBurnNote);

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [burnOnRead, setBurnOnRead] = useState(true);
  const [hours, setHours] = useState(8);
  const [busy, setBusy] = useState(false);

  const live = (notes ?? []).filter((n) => !n.destroyed);
  const tombstones = (notes ?? []).filter((n) => n.destroyed);

  // The destructive read returns the body exactly once, inside its response.
  const [reveal, setReveal] = useState<{
    id: string;
    title: string;
    body: string;
    reason: string;
  } | null>(null);

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Flame className="size-4 text-destructive" />
        Hellfire Burn Notes
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Notes that destroy themselves on first read and/or after a hard 24-hour
        expiry. The expiry can never be extended.
      </p>

      {/* Composer */}
      <div className="mt-4 space-y-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title"
          aria-label="Burn note title"
          className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
        />
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write it. It will not survive being read."
          aria-label="Burn note body"
          rows={3}
          className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
        />

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
            <input
              type="checkbox"
              checked={burnOnRead}
              onChange={(e) => setBurnOnRead(e.target.checked)}
              className="size-4 accent-[var(--destructive)]"
            />
            Burn on first read
          </label>
          <span className="font-mono text-[10px] text-muted-foreground">
            save cost {notePrice} coins · {TIER_LABEL[tier]}
          </span>
          <label className="flex items-center gap-2 text-xs font-semibold">
            <Timer className="size-3.5 text-muted-foreground" />
            Expire after
            <select
              value={hours}
              onChange={(e) => setHours(Number(e.target.value))}
              className="rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-xs outline-none focus:border-primary"
            >
              {[1, 4, 8, 12, 24].map((h) => (
                <option key={h} value={h}>
                  {h}h
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={busy || !title.trim() || !body.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const charge = chargeNoteSave(user?.tag, tier);
                if (!charge.ok) {
                  toast.error(charge.reason ?? "Not enough Archive Coins");
                  return;
                }
                await create({ title, body, burnOnRead, expiresInHours: hours });
                setTitle("");
                setBody("");
                toast.success("Burn note armed");
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not create");
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs font-bold text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-40"
          >
            <Plus className="size-3.5" /> Arm note
          </button>
        </div>
      </div>

      {/* One-time reveal: this content is gone from the database already */}
      {reveal && (
        <div className="mt-4 rounded-xl border-2 border-destructive/60 bg-background p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Flame className="size-4 shrink-0 text-destructive" />
            <p className="min-w-0 flex-1 truncate text-sm font-bold">
              {reveal.title}
            </p>
            <span className="shrink-0 rounded-full bg-destructive/15 px-2 py-0.5 font-mono text-[10px] uppercase text-destructive">
              {reveal.reason}
            </span>
            <button
              type="button"
              onClick={() => setReveal(null)}
              className="shrink-0 rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
          {reveal.body ? (
            <p className="mt-2 whitespace-pre-wrap text-sm">{reveal.body}</p>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">
              This note was already destroyed.
            </p>
          )}
          <p className="mt-2 text-[11px] text-destructive">
            This was the only time the content leaves the database.
          </p>
        </div>
      )}

      {/* Live notes */}
      <div className="mt-5 space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Armed ({live.length})
        </h3>
        {notes === undefined ? (
          <p className="text-xs text-muted-foreground">Loading…</p>
        ) : live.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground">
            No armed notes.
          </p>
        ) : (
          live.map((n) => (
            <div
              key={n._id}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/60 p-3"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                {n.title}
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {n.burnOnRead ? "burns on read" : "survives read"} ·{" "}
                {n.expiresAt
                  ? `expires ${timeAgo(n.expiresAt).replace("ago", "left")}`
                  : "no expiry"}
              </span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await read({ id: n._id });
                    if (res.destroyed) {
                      toast.warning(`Burned — ${res.reason}`);
                      // Shown exactly once; the server has already wiped it.
                      setReveal({
                        id: res._id,
                        title: res.title,
                        body: res.body,
                        reason: res.reason,
                      });
                    }
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Failed");
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/20"
              >
                <Eye className="size-3" /> Read once
              </button>
              <button
                type="button"
                onClick={() => void burnNow({ id: n._id })}
                aria-label="Burn now"
                className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:text-destructive"
              >
                <Flame className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void del({ id: n._id })}
                aria-label="Delete note"
                className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))
        )}
      </div>

      {/* Tombstones */}
      {tombstones.length > 0 && (
        <div className="mt-5 space-y-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Burned ({tombstones.length})
          </h3>
          {tombstones.map((n) => (
            <div
              key={n._id}
              className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-3 py-2"
            >
              <span className="min-w-0 flex-1 truncate text-xs line-through opacity-60">
                {n.title}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {n.destroyedReason} · {n.destroyedAt ? timeAgo(n.destroyedAt) : ""}
              </span>
              <button
                type="button"
                onClick={() => void del({ id: n._id })}
                aria-label="Remove tombstone"
                className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
