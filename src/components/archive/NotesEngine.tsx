import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  Eye,
  Flame,
  Ghost,
  Ghost as GhostIcon,
  Plus,
  ShieldOff,
  Timer,
  Trash2,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Burn Notes + Ghost / Decoy Mode (Specification Section 9).
 *
 * Burn Notes self-destruct on first read and/or at a hard 24-hour expiry; the
 * destructive read is transactional server-side so a second reader can never
 * recover the body.
 *
 * Ghost Mode is a purely local decoy: it renders a convincing dummy dashboard
 * of placeholder notes so that someone glancing at the screen under duress
 * sees nothing sensitive. The real UI is untouched underneath.
 */

export function NotesEngine() {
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

// ── Ghost / Decoy Mode ─────────────────────────────────────────────────────

// ── Ghost / Decoy mode state ───────────────────────────────────────────────
// A push-based store (no full-page reload): toggling the decoy swaps the shell
// in place, so the app never appears to hang while the page reloads.
const GHOST_KEY = "archive.ghost";
const GHOST_EVENT = "archive:ghost-mode";

/**
 * In-memory mirror of the flag.
 *
 * localStorage is unavailable in private windows and in some sandboxed
 * iframes. When that write failed, the toggle used to dispatch its event and
 * then read back `false` — the button appeared to do nothing, which is what
 * "the decoy dashboard freezes" looked like. The decoy now flips from memory
 * whether or not storage is writable.
 */
let ghostMemory = false;

export function ghostModeOn(): boolean {
  try {
    const raw = localStorage.getItem(GHOST_KEY);
    if (raw !== null) ghostMemory = raw === "1";
  } catch {
    /* storage unavailable — fall back to memory */
  }
  return ghostMemory;
}

export function setGhostMode(on: boolean): void {
  ghostMemory = on;
  try {
    localStorage.setItem(GHOST_KEY, on ? "1" : "0");
  } catch {
    /* private mode */
  }
  try {
    window.dispatchEvent(new Event(GHOST_EVENT));
  } catch {
    /* a listener crashed: the flag is already flipped */
  }
}

export function subscribeGhostMode(listener: () => void): () => void {
  window.addEventListener(GHOST_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(GHOST_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

const DECOY_NOTES = [
  { title: "Grocery list", body: "Milk, eggs, coffee beans, oat milk.", tag: "shopping" },
  { title: "Standup notes", body: "Shipped the login fix. Next: pagination pass.", tag: "work" },
  { title: "Book ideas", body: "Three novels set in a flooded metro system.", tag: "ideas" },
  { title: "Gym log", body: "Bench 60kg x5, squat 80kg x3, rows 3x12.", tag: "health" },
  { title: "Wifi password", body: "Ask the neighbour for the 5GHz one.", tag: "home" },
];

const DECOY_DROPS = [
  "invoice-jan.pdf",
  "sunset-photo.jpg",
  "notes-v3.apk",
  "budget.xlsx",
  "resume-final.pdf",
  "album-art.png",
];

export function GhostMode() {
  const on = useSyncExternalStore(subscribeGhostMode, ghostModeOn, () => false);

  return (
    <section
      className={cn(
        "rounded-2xl border p-4 sm:p-5",
        on ? "border-emerald-500/50 bg-emerald-500/10" : "border-border bg-card/50",
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-xl border",
            on
              ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-600"
              : "border-border bg-muted text-muted-foreground",
          )}
        >
          {on ? <GhostIcon className="size-5" /> : <ShieldOff className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            Ghost / Decoy Mode
            {on && (
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-white">
                active
              </span>
            )}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {on
              ? "The app is showing a dummy dashboard. Your real data is untouched behind it."
              : "Under duress, flip this and the whole app renders a convincing decoy dashboard of placeholder notes."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          onClick={() => setGhostMode(!on)}
          className={cn(
            "shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold transition-opacity hover:opacity-90",
            on
              ? "bg-emerald-600 text-white"
              : "border border-border bg-muted text-foreground",
          )}
        >
          {on ? "Exit decoy" : "Activate decoy"}
        </button>
      </div>
    </section>
  );
}

/** The convincing dummy dashboard rendered in place of the real app. */
export function GhostDashboard() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-3 pb-10 pt-4">
      <header className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted">
          <Ghost className="size-5 text-muted-foreground" />
        </span>
        <div>
          <h1 className="text-xl font-bold tracking-tight">My Space</h1>
          <p className="font-mono text-xs text-muted-foreground">
            5 notes · 12 files
          </p>
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        {DECOY_NOTES.map((n) => (
          <article
            key={n.title}
            className="rounded-2xl border border-border bg-card/70 p-4"
          >
            <div className="flex items-center gap-2">
              <h2 className="min-w-0 flex-1 truncate text-sm font-bold">
                {n.title}
              </h2>
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                {n.tag}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">{n.body}</p>
            <p className="mt-2 font-mono text-[10px] text-muted-foreground/70">
              edited recently
            </p>
          </article>
        ))}
      </div>

      <section>
        <h2 className="mb-2 text-sm font-bold">Recent files</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {DECOY_DROPS.map((f) => (
            <div
              key={f}
              className="truncate rounded-xl border border-border bg-card/60 px-3 py-2.5 font-mono text-xs"
            >
              {f}
            </div>
          ))}
        </div>
      </section>

      {/* Discreet owner escape hatch: without it, entering the decoy stranded
          the session in the dummy shell until localStorage was cleared. */}
      <footer className="flex items-center justify-between border-t border-border/60 pt-3 font-mono text-[10px] text-muted-foreground/60">
        <span>local session · sync paused</span>
        <button
          type="button"
          onClick={() => setGhostMode(false)}
          className="transition-colors hover:text-foreground"
        >
          exit decoy
        </button>
      </footer>
    </div>
  );
}