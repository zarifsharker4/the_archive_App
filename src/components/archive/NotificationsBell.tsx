import { useQuery } from "convex/react";
import { Bell, UserCheck, UserPlus, Users } from "lucide-react";
import { api } from "@/convex/_generated/api";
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
        className="max-h-[70dvh] w-72 overflow-y-auto p-0"
      >
        <div className="border-b border-border/70 px-3 py-2">
          <p className="text-xs font-bold tracking-tight">Notifications</p>
          <p className="mt-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            Follows &amp; following only
          </p>
        </div>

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
