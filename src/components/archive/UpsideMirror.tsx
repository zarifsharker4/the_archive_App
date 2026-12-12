import { useQuery } from "convex/react";
import {
  ArrowLeftRight,
  Check,
  Ghost,
  RotateCcw,
  Save,
  Sparkles,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * UPSIDE MIRROR — the shadow profile that travels beside the standard one.
 *
 * A member's normal identity lives in Convex (tag, name, picture, bio). The
 * mirror is the other side of the same person: a second handle, a second
 * display name and a short shadow note, kept device-local so it can be shaped
 * without touching the public profile or its records.
 *
 * Switching only changes which side is *displayed* here. No route, entitlement,
 * coin rule or message is rewritten: the standard account stays exactly as it
 * was, and `Switch back` restores it in one tap.
 */

export interface MirrorProfile {
  handle: string;
  displayName: string;
  sigil: string;
  note: string;
  createdAt: number;
}

const KEY_PREFIX = "archive.upside-mirror.v1:";
const ACTIVE_PREFIX = "archive.upside-mirror.active.v1:";

function keyFor(prefix: string, account: string): string {
  const clean = (account || "guest")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_.:-]/g, "")
    .slice(0, 96);
  return prefix + (clean || "guest");
}

export function readMirror(account: string): MirrorProfile | null {
  try {
    const raw = localStorage.getItem(keyFor(KEY_PREFIX, account));
    if (!raw) return null;
    const row = JSON.parse(raw) as Partial<MirrorProfile>;
    if (!row || typeof row !== "object") return null;
    const handle = String(row.handle ?? "").trim().slice(0, 32);
    if (!handle) return null;
    return {
      handle,
      displayName: String(row.displayName ?? "").trim().slice(0, 48),
      sigil: String(row.sigil ?? "🜏").slice(0, 4),
      note: String(row.note ?? "").trim().slice(0, 280),
      createdAt:
        typeof row.createdAt === "number" && Number.isFinite(row.createdAt)
          ? row.createdAt
          : Date.now(),
    };
  } catch {
    return null;
  }
}

export function mirrorIsActive(account: string): boolean {
  try {
    return localStorage.getItem(keyFor(ACTIVE_PREFIX, account)) === "1";
  } catch {
    return false;
  }
}

export function setMirrorActive(account: string, active: boolean): void {
  try {
    if (active) localStorage.setItem(keyFor(ACTIVE_PREFIX, account), "1");
    else localStorage.removeItem(keyFor(ACTIVE_PREFIX, account));
  } catch {
    /* private mode */
  }
}

const SIGILS = ["🜏", "☾", "⚸", "🝮", "⛧", "◈", "🜃"];

export function UpsideMirror() {
  const { user } = useAuth();
  const me = useQuery(api.profile.getMe);
  const account = user?.tag ?? user?.email ?? "guest";
  const [mirror, setMirror] = useState<MirrorProfile | null>(null);
  const [active, setActiveState] = useState(false);
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [sigil, setSigil] = useState(SIGILS[0]);
  const [note, setNote] = useState("");

  // Hydrate from storage once the account key is known. The drafts start from
  // the saved mirror, so editing never blanks a field the member already wrote.
  useEffect(() => {
    const saved = readMirror(account);
    setMirror(saved);
    setActiveState(mirrorIsActive(account));
    if (saved) {
      setHandle(saved.handle);
      setDisplayName(saved.displayName);
      setSigil(saved.sigil);
      setNote(saved.note);
    }
  }, [account]);

  const save = () => {
    const cleanHandle = handle.trim().replace(/^@+/, "").slice(0, 32);
    if (!cleanHandle) {
      toast.error("The mirror needs a handle.");
      return;
    }
    const next: MirrorProfile = {
      handle: cleanHandle,
      displayName: displayName.trim().slice(0, 48) || `@${cleanHandle}`,
      sigil: sigil.slice(0, 4) || "🜏",
      note: note.trim().slice(0, 280),
      createdAt: mirror?.createdAt ?? Date.now(),
    };
    try {
      localStorage.setItem(keyFor(KEY_PREFIX, account), JSON.stringify(next));
    } catch {
      toast.error("This browser blocked storage, so the mirror cannot save.");
      return;
    }
    setMirror(next);
    toast.success("Mirror profile saved");
  };

  const switchSide = (to: "standard" | "mirror") => {
    if (to === "mirror" && !mirror) {
      toast.error("Create the mirror profile first.");
      return;
    }
    setMirrorActive(account, to === "mirror");
    setActiveState(to === "mirror");
    toast.success(
      to === "mirror"
        ? "Showing the Upside Mirror identity"
        : "Showing the standard identity",
    );
  };

  const resetMirror = () => {
    if (!window.confirm("Erase the mirror profile on this device?")) return;
    try {
      localStorage.removeItem(keyFor(KEY_PREFIX, account));
      localStorage.removeItem(keyFor(ACTIVE_PREFIX, account));
    } catch {
      /* ignore */
    }
    setMirror(null);
    setActiveState(false);
    setHandle("");
    setDisplayName("");
    setNote("");
    setSigil(SIGILS[0]);
    toast.success("Mirror profile erased");
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-3 pb-10 pt-4">
      <header>
        <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
          the other side of you
        </p>
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
          <Ghost className="size-5 text-primary" aria-hidden /> Upside Mirror
        </h1>
        <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
          A shadow profile that sits beside your standard one. Shape it here,
          then switch between the two faces without changing a single record,
          coin or message.
        </p>
      </header>

      <section className="grid gap-3 sm:grid-cols-2" aria-label="Profile pair">
        <div
          className={cn(
            "rounded-2xl border p-4 transition-colors",
            !active ? "border-primary/60 bg-primary/5" : "border-border bg-card/40",
          )}
        >
          <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.22em] text-muted-foreground">
            <Users className="size-3" aria-hidden /> standard profile
            {!active && <span className="ml-auto text-primary">active</span>}
          </p>
          <p className="mt-2 truncate font-mono text-lg font-bold">
            {me?.tag ?? user?.tag ?? "…"}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {me?.name ?? "Your public face"}
          </p>
          <p className="mt-2 line-clamp-3 text-[11px] leading-5 text-muted-foreground">
            {me?.role ? `role · ${me.role}` : "Standard member profile"}
          </p>
          <button
            type="button"
            disabled={!active}
            onClick={() => switchSide("standard")}
            className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            <ArrowLeftRight className="size-3" aria-hidden /> Use standard
          </button>
        </div>

        <div
          className={cn(
            "rounded-2xl border p-4 transition-colors",
            active ? "border-[var(--neon-2)]/60 bg-[var(--neon-2)]/5" : "border-border bg-card/40",
          )}
        >
          <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.22em] text-muted-foreground">
            <Ghost className="size-3" aria-hidden /> upside mirror
            {active && <span className="ml-auto text-[var(--neon-2)]">active</span>}
          </p>
          <p className="mt-2 truncate font-mono text-lg font-bold">
            {mirror ? `${mirror.sigil} @${mirror.handle}` : "no mirror yet"}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {mirror ? mirror.displayName : "Create the shadow below"}
          </p>
          <p className="mt-2 line-clamp-3 text-[11px] leading-5 text-muted-foreground">
            {mirror?.note || "A short shadow note appears here."}
          </p>
          <button
            type="button"
            disabled={active || !mirror}
            onClick={() => switchSide("mirror")}
            className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
          >
            <ArrowLeftRight className="size-3" aria-hidden /> Use mirror
          </button>
        </div>
      </section>

      {mirror && (
        <p className="rounded-xl border border-border/70 bg-background/60 px-3 py-2 font-mono text-[10px] leading-5 text-muted-foreground">
          updated {timeAgo(mirror.createdAt)} · device only · the standard
          profile, its tag and every record are untouched
        </p>
      )}

      <section className="space-y-3 rounded-2xl border border-border bg-card/50 p-4">
        <h2 className="flex items-center gap-2 text-sm font-bold">
          <Sparkles className="size-4 text-primary" aria-hidden /> Shape the mirror
        </h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              mirror handle
            </span>
            <input
              value={handle}
              onChange={(event) => setHandle(event.target.value.slice(0, 32))}
              placeholder="shadow_handle"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-primary/70"
            />
          </label>
          <label className="space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              display name
            </span>
            <input
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value.slice(0, 48))}
              placeholder="How the mirror signs off"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
            />
          </label>
        </div>

        <div className="space-y-1">
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            sigil
          </span>
          <div className="flex flex-wrap gap-1.5">
            {SIGILS.map((glyph) => (
              <button
                key={glyph}
                type="button"
                onClick={() => setSigil(glyph)}
                aria-pressed={sigil === glyph}
                className={cn(
                  "grid size-9 cursor-pointer place-items-center rounded-lg border text-base transition-colors",
                  sigil === glyph
                    ? "border-primary/70 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/40",
                )}
              >
                {glyph}
              </button>
            ))}
          </div>
        </div>

        <label className="block space-y-1">
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            shadow note
          </span>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value.slice(0, 280))}
            rows={3}
            placeholder="What this side of you is for…"
            className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
          />
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={save}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
          >
            <Save className="size-3.5" /> Save mirror
          </button>
          {mirror && (
            <button
              type="button"
              onClick={resetMirror}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/40 px-3 py-2 font-mono text-xs text-destructive/80 transition-colors hover:text-destructive"
            >
              <RotateCcw className="size-3.5" /> Erase mirror
            </button>
          )}
          <Link
            to={`/dashboard/u/${(me?.tag ?? user?.tag ?? "").replace(/^@/, "")}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <Check className="size-3.5" /> View standard profile
          </Link>
        </div>
      </section>
    </div>
  );
}
