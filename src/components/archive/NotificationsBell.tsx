import { useMutation, useQuery } from "convex/react";
import { Bell, Check, Flame, UserCheck, UserPlus, Users, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { timeAgo } from "@/lib/format";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * Header notifications — follow activity only.
 *
 * Feed/drop activity and Archive-Coin receipts are deliberately excluded: the
 * spec wants this surface to answer exactly two questions, "who followed me?"
 * and "who do I follow?".
 */
export function NotificationsBell({ className }: { className?: string }) {
  const { user } = useAuth();
  const tag = user?.tag;
  const following = useQuery(api.push.followingList);
  const followers = useQuery(
    api.push.followerList,
    tag ? { tag } : "skip",
  );

  const followingCount = following?.length ?? 0;
  // Hawkins Club invitations arrive here: a closed club has no other channel
  // to reach an invited account, and the bell is where a member looks first.
  const clubInvite = useQuery(api.club.myInvite);
  const acceptClub = useMutation(api.club.accept);
  const declineClub = useMutation(api.club.decline);
  const [clubBusy, setClubBusy] = useState(false);

  const answerClub = async (join: boolean) => {
    if (clubBusy) return;
    setClubBusy(true);
    try {
      if (join) await acceptClub({});
      else await declineClub({});
    } catch {
      /* the club card reports its own state on the next read */
    } finally {
      setClubBusy(false);
    }
  };

  const followerCount = followers?.length ?? 0;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Notifications · ${followerCount} followers, ${followingCount} following`}
          className={cn("relative size-8 shrink-0 text-muted-foreground", className)}
        >
          <Bell className="size-4" />
          {followerCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid min-w-3.5 place-items-center rounded-full bg-primary px-1 font-mono text-[8px] font-bold text-primary-foreground">
              {followerCount > 9 ? "9+" : followerCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="archive-scroll max-h-[70dvh] w-72 overflow-y-auto p-0"
      >
        <div className="border-b border-border/70 px-3 py-2">
          <p className="text-xs font-bold tracking-tight">Notifications</p>
          <p className="mt-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            Club invitations &amp; follows
          </p>
        </div>

        {clubInvite && (
          <div className="border-b border-[#ff3b47]/30 bg-[#12070a] px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] font-bold text-[#f6e9ea]">
              <Flame className="size-3.5 text-[#ff6b74]" /> Join Hawkins Club
            </p>
            <p className="mt-0.5 text-[10px] leading-4 text-[#b99a9e]">
              {clubInvite.fromTag} invited you. Accepting opens the club and its
              Hellfire chat in Cerebro.
            </p>
            <div className="mt-1.5 flex gap-1.5">
              <button
                type="button"
                disabled={clubBusy}
                onClick={() => void answerClub(true)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[#ff3b47] px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-wider text-black transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <Check className="size-3" /> Accept &amp; join
              </button>
              <button
                type="button"
                disabled={clubBusy}
                onClick={() => void answerClub(false)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[#3a0a12] px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-[#b99a9e] transition-colors hover:text-[#f6e9ea] disabled:opacity-40"
              >
                <X className="size-3" /> Decline
              </button>
            </div>
          </div>
        )}

        <div className="px-3 py-2">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold">
            <UserPlus className="size-3.5 text-primary" /> Follows
            <span className="ml-auto font-mono text-[10px] text-muted-foreground">
              {followerCount}
            </span>
          </p>
          {followers === undefined ? (
            <p className="mt-1.5 text-[11px] text-muted-foreground">Loading…</p>
          ) : followers.length === 0 ? (
            <p className="mt-1.5 rounded-lg border border-dashed border-border px-2 py-3 text-center text-[10px] text-muted-foreground">
              No one has followed you yet.
            </p>
          ) : (
            <ul className="mt-1.5 space-y-1">
              {followers.slice(0, 20).map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center gap-2 rounded-lg border border-border/70 bg-card/40 px-2 py-1"
                >
                  <UserPlus className="size-3 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                    {entry.tag}
                  </span>
                  <span className="shrink-0 font-mono text-[9px] text-muted-foreground">
                    {timeAgo(entry.since)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-border/70 px-3 py-2">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold">
            <UserCheck className="size-3.5 text-primary" /> Following
            <span className="ml-auto font-mono text-[10px] text-muted-foreground">
              {followingCount}
            </span>
          </p>
          {following === undefined ? (
            <p className="mt-1.5 text-[11px] text-muted-foreground">Loading…</p>
          ) : following.length === 0 ? (
            <p className="mt-1.5 rounded-lg border border-dashed border-border px-2 py-3 text-center text-[10px] text-muted-foreground">
              You aren&apos;t following anyone yet.
            </p>
          ) : (
            <ul className="mt-1.5 space-y-1">
              {following.slice(0, 20).map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center gap-2 rounded-lg border border-border/70 bg-card/40 px-2 py-1"
                >
                  <UserCheck className="size-3 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                    {entry.tag}
                  </span>
                  <span className="shrink-0 font-mono text-[9px] text-muted-foreground">
                    {timeAgo(entry.since)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center gap-1.5 border-t border-border/70 px-3 py-1.5 font-mono text-[9px] text-muted-foreground">
          <Users className="size-3" />
          Post and coin activity never appears here.
        </div>
      </PopoverContent>
    </Popover>
  );
}
