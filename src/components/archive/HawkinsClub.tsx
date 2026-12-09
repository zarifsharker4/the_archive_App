import { useMutation, useQuery } from "convex/react";
import { Flame, Loader2, Lock, LogIn, MessagesSquare, ShieldCheck, UserMinus, UserPlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";

/**
 * HAWKINS CLUB — invite-only.
 *
 * Nothing about the club is readable without membership: no member list, no
 * Hellfire, no count. A non-member only ever sees "Invite only", or the single
 * invitation addressed to their own account.
 *
 * The club's group chat is the **Hellfire** conversation in Cerebro. Its
 * membership is kept equal to this member list by `convex/club.ts`, so the
 * existing Cerebro group chat is the only door and it checks membership on
 * every read and write.
 */
export function HawkinsClub() {
  const status = useQuery(api.club.myStatus);
  const members = useQuery(
    api.club.members,
    status?.member ? {} : "skip",
  );
  const invites = useQuery(api.club.invites, status?.master ? {} : "skip");
  const accept = useMutation(api.club.accept);
  const decline = useMutation(api.club.decline);
  const sendInvite = useMutation(api.club.invite);
  const removeMember = useMutation(api.club.removeMember);
  const ensureHellfire = useMutation(api.club.ensureHellfire);

  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);

  // The Master Owner's visit is what creates the club's Hellfire group. It is
  // idempotent, and it runs only for the Master Owner.
  useEffect(() => {
    if (!status?.master) return;
    ensureHellfire().catch(() => {
      /* the page still renders; the member list is the retry signal */
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.master]);

  if (status === undefined) {
    return (
      <div className="mx-auto flex w-full max-w-2xl items-center gap-2 px-3 py-10 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Opening Hawkins Club…
      </div>
    );
  }

  const header = (
    <header>
      <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
        invite only · hawkins
      </p>
      <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
        <Flame className="size-5 text-[#ff6b74]" aria-hidden /> Hawkins Club
      </h1>
      <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
        A closed room for invited members. Its group chat, <b>Hellfire</b>, lives
        inside Cerebro and is visible only to this club.
      </p>
    </header>
  );

  // ── No invitation, no membership ────────────────────────────────────────
  if (!status.member && !status.invite) {
    return (
      <div className="mx-auto w-full max-w-2xl space-y-4 px-3 pb-10 pt-4">
        {header}
        <section className="rounded-2xl border border-border bg-card/40 p-5 text-center">
          <span className="mx-auto grid size-11 place-items-center rounded-xl border border-[#ff3b47]/40 bg-[#ff3b47]/10 text-[#ff6b74]">
            <Lock className="size-5" aria-hidden />
          </span>
          <p className="mt-3 text-sm font-bold">Invite only</p>
          <p className="mx-auto mt-1 max-w-md text-[11px] leading-5 text-muted-foreground">
            Hawkins Club opens by invitation from the Master Owner. Nothing here —
            not the member list, not Hellfire — is readable without one.
          </p>
          <Link
            to="/dashboard"
            className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
          >
            Back to The Grid
          </Link>
        </section>
      </div>
    );
  }

  const onAccept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await accept({});
      toast.success("Welcome to Hawkins Club", {
        description: "Hellfire is now open in Cerebro → Messages.",
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The invitation failed.");
    } finally {
      setBusy(false);
    }
  };

  const onDecline = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await decline({});
      toast.info("Invitation declined");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  };

  const onInvite = async () => {
    if (busy || !tag.trim()) return;
    setBusy(true);
    try {
      const result = await sendInvite({ tag });
      toast.success(result.alreadySent ? "Invitation already pending" : "Invitation sent", {
        description: `${tag.trim()} sees "Join Hawkins Club" in Notifications.`,
      });
      setTag("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That invitation failed.");
    } finally {
      setBusy(false);
    }
  };

  const onRemove = async (userId: Id<"users">, memberTag: string) => {
    setBusy(true);
    try {
      await removeMember({ userId });
      toast.success(`${memberTag} removed from Hawkins Club`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That member could not be removed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-3 pb-10 pt-4">
      {header}

      {/* ── Invitation card ──────────────────────────────────────────── */}
      {!status.member && status.invite && (
        <section className="rounded-2xl border border-[#ff3b47]/50 bg-[#12070a] p-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#ff7a84]">
            invitation
          </p>
          <p className="mt-1 text-sm font-bold text-[#f6e9ea]">Join Hawkins Club</p>
          <p className="mt-0.5 text-[11px] leading-5 text-[#b99a9e]">
            {status.invite.fromTag} invited you. Accepting adds you to the club and
            opens Hellfire in Cerebro.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onAccept()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#ff3b47] px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-black transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <LogIn className="size-3.5" aria-hidden /> Accept &amp; join
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onDecline()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#3a0a12] px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-[#b99a9e] transition-colors hover:text-[#f6e9ea] disabled:opacity-40"
            >
              <X className="size-3.5" aria-hidden /> Decline
            </button>
          </div>
        </section>
      )}

      {status.member && (
        <>
          {/* ── Hellfire door ─────────────────────────────────────────── */}
          <section className="rounded-2xl border border-[#ff3b47]/40 bg-[#12070a] p-4">
            <div className="flex items-start gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-[#ff3b47]/50 bg-[#ff3b47]/10 text-[#ff6b74]">
                <Flame className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-[#f6e9ea]">Hellfire</p>
                <p className="mt-0.5 text-[11px] leading-5 text-[#b99a9e]">
                  The club&apos;s private group chat. It sits in Cerebro → Messages
                  for members and the Master Owner only.
                </p>
              </div>
            </div>
            <Link
              to="/dashboard/messages"
              className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#ff3b47]/50 bg-[#ff3b47]/10 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[#ff6b74] transition-colors hover:bg-[#ff3b47]/20"
            >
              <MessagesSquare className="size-3.5" aria-hidden /> Open Hellfire in Cerebro
            </Link>
          </section>

          {/* ── Master Owner controls ────────────────────────────────── */}
          {status.master && (
            <section className="space-y-2.5 rounded-2xl border border-border bg-card/40 p-4">
              <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                <ShieldCheck className="size-3" aria-hidden /> master controls
              </p>
              <div className="flex gap-2">
                <input
                  value={tag}
                  onChange={(event) => setTag(event.target.value.slice(0, 40))}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void onInvite();
                  }}
                  placeholder="@tag to invite"
                  aria-label="Invite a @tag"
                  className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-primary/70"
                />
                <button
                  type="button"
                  disabled={busy || !tag.trim()}
                  onClick={() => void onInvite()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  <UserPlus className="size-3.5" aria-hidden /> Invite
                </button>
              </div>

              {invites && invites.length > 0 && (
                <div>
                  <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                    pending · {invites.length}
                  </p>
                  <ul className="mt-1 space-y-1">
                    {invites.map((entry) => (
                      <li
                        key={entry.id}
                        className="flex items-center gap-2 rounded-lg border border-border/70 bg-background/40 px-2.5 py-1.5"
                      >
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                          {entry.toTag}
                        </span>
                        <span className="shrink-0 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                          waiting
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {/* ── Members ──────────────────────────────────────────────── */}
          <section className="space-y-2 rounded-2xl border border-border bg-card/40 p-4">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              members · {(members?.length ?? 0) + 1}
            </p>
            <ul className="space-y-1">
              <li className="flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-2.5 py-1.5">
                <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                  Master Owner
                  <span className="ml-1.5 rounded-full border border-primary/40 px-1.5 py-0.5 text-[8px] uppercase tracking-wider text-primary">
                    master
                  </span>
                </span>
              </li>
              {members?.map((member) => (
                <li
                  key={member.userId}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border border-border/70 bg-background/40 px-2.5 py-1.5",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                    {member.tag}
                  </span>
                  {status.master && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onRemove(member.userId, member.tag)}
                      aria-label={`Remove ${member.tag} from Hawkins Club`}
                      className="shrink-0 cursor-pointer rounded-md border border-border p-1 text-muted-foreground transition-colors hover:text-destructive disabled:opacity-40"
                    >
                      <UserMinus className="size-3" aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {members === undefined && (
              <p className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                <Loader2 className="size-3 animate-spin" aria-hidden /> reading members…
              </p>
            )}
          </section>
        </>
      )}

      <p className="rounded-xl border border-border/70 bg-muted/20 px-3 py-2 font-mono text-[10px] leading-5 text-muted-foreground">
        Hawkins Club is not listed anywhere for accounts without an invitation.
        Declining or being removed closes Hellfire for that account on the next
        read.
      </p>
    </div>
  );
}
