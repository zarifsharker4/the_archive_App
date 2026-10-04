import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Bell, BellOff, UserCheck, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { timeAgo } from "@/lib/format";
import { TagAvatar } from "./bits";

/**
 * Follow / Unfollow system (Specification Section 6.1).
 *
 * The graph itself lives in `convex/social.ts` (toggleFollow + getSocialState);
 * this component is the surface: a 1-tap follow control and the two
 * directories (my following list, and a profile's followers).
 */

export function FollowButton({
  tag,
  isFollowing,
  isSelf,
  blocked,
  size = "sm",
}: {
  tag: string;
  isFollowing: boolean;
  isSelf: boolean;
  blocked?: boolean;
  size?: "sm" | "md";
}) {
  const toggle = useMutation(api.social.toggleFollow);
  const [busy, setBusy] = useState(false);

  if (isSelf) return null;

  return (
    <button
      type="button"
      disabled={busy || blocked}
      onClick={async () => {
        setBusy(true);
        try {
          const res = await toggle({ tag });
          toast.success(res.following ? `Following @${tag.replace(/^@/, "")}` : "Unfollowed");
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Could not update follow");
        } finally {
          setBusy(false);
        }
      }}
      className={
        "inline-flex items-center gap-1.5 rounded-lg border px-3 font-semibold transition-colors disabled:opacity-50 " +
        (size === "md" ? "py-2.5 text-sm" : "py-1.5 text-xs") +
        (isFollowing
          ? " border-border bg-muted text-muted-foreground hover:text-foreground"
          : " border-primary/60 bg-primary/10 text-primary hover:bg-primary/20")
      }
    >
      {isFollowing ? <UserCheck className="size-3.5" /> : <UserPlus className="size-3.5" />}
      {busy ? "Sending Radio Tower Signal into the Forest..." : isFollowing ? "Following" : "Follow"}
    </button>
  );
}

/** "Who I follow" — also the list that receives drop notifications. */
export function FollowingDirectory() {
  const following = useQuery(api.push.followingList);

  return (
    <section className="glass rounded-2xl p-4">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Bell className="size-4 text-primary" />
        Following
        {following && (
          <span className="font-mono text-xs text-muted-foreground">
            {following.length}
          </span>
        )}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Every account here gets a browser notification the moment one of them
        drops a file into The Archive.
      </p>

      {following === undefined ? (
        <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
      ) : following.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground">
          You aren't following anyone yet. Open a profile and tap Follow —
          their drops will land on this device instantly.
        </p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {following.map((f) => (
            <li
              key={f.id}
              className="flex items-center gap-3 rounded-xl border border-border bg-card/60 px-3 py-2"
            >
              <TagAvatar tag={f.tag} className="size-7 text-[10px]" />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                {f.tag}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                since {timeAgo(f.since)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A profile's followers. */
export function FollowerDirectory({ tag }: { tag: string }) {
  const followers = useQuery(api.push.followerList, { tag });

  return (
    <section className="glass rounded-2xl p-4">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Users className="size-4 text-primary" />
        Followers
        {followers && (
          <span className="font-mono text-xs text-muted-foreground">
            {followers.length}
          </span>
        )}
      </h2>

      {followers === undefined ? (
        <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
      ) : followers.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground">
          No followers yet.
        </p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {followers.map((f) => (
            <li
              key={f.id}
              className="flex items-center gap-3 rounded-xl border border-border bg-card/60 px-3 py-2"
            >
              <TagAvatar tag={f.tag} className="size-7 text-[10px]" />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                {f.tag}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Bell icon reflecting this account's live push registration state. */
export function PushStatusIcon({ on }: { on: boolean }) {
  return on ? (
    <Bell className="size-4 text-primary" aria-label="Push notifications on" />
  ) : (
    <BellOff
      className="size-4 text-muted-foreground"
      aria-label="Push notifications off"
    />
  );
}