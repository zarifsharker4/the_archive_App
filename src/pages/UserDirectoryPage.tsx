import { TagAvatar, MetricChip } from "@/components/archive/bits";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { BadgeCheck, Loader2, MessageSquare, Search, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

interface DirectoryEntry {
  _id: string;
  tag: string;
  name?: string;
  displayName: string;
  image?: string;
  verified: boolean;
}

/** User Directory — every reachable @tag, with a straight path into DMs. */
export function UserDirectoryPage() {
  const directory = useQuery(api.profile.listDirectory) as
    | DirectoryEntry[]
    | undefined;
  const [q, setQ] = useState("");
  const needle = q.trim();

  /**
   * Search runs in Convex, not over the truncated list in the browser: the
   * server resolves the exact handle/email through its indexes and then scans
   * every visible member, so a verified account can be found by its @tag, its
   * display name or its email name even when it sits past the first page.
   */
  const search = useQuery(
    api.profile.searchMembers,
    needle ? { q: needle } : "skip",
  ) as DirectoryEntry[] | undefined;
  const filtered: DirectoryEntry[] = needle ? (search ?? []) : (directory ?? []);
  const loading = needle ? search === undefined : directory === undefined;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 pb-10 pt-6">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-black tracking-tight sm:text-2xl">
          <Users className="size-5 text-primary" /> User Directory
        </h1>
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
          {loading
            ? "syncing…"
            : needle
              ? `${filtered.length} match${filtered.length === 1 ? "" : "es"} for “${needle.replace(/^@/, "")}”`
              : `${filtered.length} reachable account${filtered.length === 1 ? "" : "s"}`}
        </p>
      </header>

      <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by @tag or name"
          className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none"
        />
      </div>

      {loading ? (
        <div className="flex h-40 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <p className="text-sm font-medium">No accounts match that search</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Blocked and quarantined accounts never appear here.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {filtered.map((u) => (
            <li
              key={u._id}
              className="glass glass-hover flex flex-wrap items-center gap-3 rounded-xl p-3"
            >
              {u.image ? (
                <img
                  src={u.image}
                  alt=""
                  className="size-10 shrink-0 rounded-full border border-border object-cover"
                />
              ) : (
                <TagAvatar tag={u.tag} className="size-10 text-xs" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-sm font-semibold text-primary">
                  {u.tag}
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  <MetricChip>{u.displayName}</MetricChip>
                  {u.verified && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] text-primary">
                      <BadgeCheck className="size-3" /> verified
                    </span>
                  )}
                </span>
              </span>
              <Button asChild size="sm" variant="outline" className="font-semibold">
                <Link to={`/dashboard/messages/${encodeURIComponent(u.tag)}`}>
                  <MessageSquare className="size-3.5" /> Message
                </Link>
              </Button>
              <Button asChild size="sm" variant="ghost">
                <Link to={`/dashboard/u/${encodeURIComponent(u.tag)}`}>Profile</Link>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
