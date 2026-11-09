import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  Ban,
  Loader2,
  Search,
  ShieldOff,
  Tag,
  UserCheck,
  UserCog,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * Master Controls → Member Administration.
 *
 * One panel for the three member-level powers that have no other home:
 *   • remove a member's @tag (account survives, handle is released);
 *   • restrict / ban / restore access (quarantine, fully reversible);
 *   • promote / demote a Co-Owner.
 *
 * Every call is re-authorised server-side in `convex/masterAdmin.ts`; this
 * component is only rendered inside the Master-only route.
 */
export function MasterMemberAdmin() {
  const members = useQuery(api.masterAdmin.listMembers);
  const removeTag = useMutation(api.masterAdmin.removeMemberTag);
  const setAccess = useMutation(api.masterAdmin.setMemberAccess);
  const setCoOwner = useMutation(api.masterAdmin.setCoOwner);

  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const visible = useMemo(() => {
    const list = members ?? [];
    const needle = query.trim().toLowerCase().replace(/^@+/, "");
    if (!needle) return list;
    return list.filter((member) =>
      `${member.tag ?? ""} ${member.email ?? ""} ${member.name ?? ""}`
        .toLowerCase()
        .includes(needle),
    );
  }, [members, query]);

  const run = async (
    key: string,
    action: () => Promise<unknown>,
    success: string,
  ) => {
    if (busy) return;
    setBusy(key);
    try {
      await action();
      toast.success(success);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <UserCog className="size-4 text-primary" />
        Member Administration
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          master only
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Strip a member&apos;s @tag, restrict or ban access (reversible — nothing
        is deleted, and you can restore from Quarantined Accounts), and promote
        Co-Owners. The Dungeon Master account is protected from every one of these
        commands.
      </p>

      <div className="mt-3 flex items-center gap-2 rounded-xl border border-border bg-background/60 px-3 py-2">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search @tag, name or email…"
          aria-label="Search members"
          className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground"
        />
      </div>

      {members === undefined ? (
        <div className="flex h-20 items-center justify-center text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
        </div>
      ) : visible.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
          No member matches that search.
        </p>
      ) : (
        <ul className="mt-3 max-h-96 space-y-2 overflow-y-auto pr-1">
          {visible.map((member) => {
            const key = member._id;
            const locked = member.isOwner || member.isMe;
            return (
              <li
                key={key}
                className="rounded-xl border border-border bg-card/60 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-muted">
                    <Users className="size-3.5 text-muted-foreground" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-semibold">
                        {member.tag ?? "(no tag)"}
                      </span>
                      {member.isOwner && (
                        <span className="rounded-full bg-amber-500/15 px-1.5 py-px font-mono text-[9px] uppercase text-amber-500">
                          master
                        </span>
                      )}
                      {member.isCoOwner && !member.isOwner && (
                        <span className="rounded-full bg-primary/15 px-1.5 py-px font-mono text-[9px] uppercase text-primary">
                          co-owner
                        </span>
                      )}
                      {member.quarantined && (
                        <span className="rounded-full bg-destructive/15 px-1.5 py-px font-mono text-[9px] uppercase text-destructive">
                          {member.quarantineReason ?? "restricted"}
                        </span>
                      )}
                      {member.proUnlocked && (
                        <span className="rounded-full bg-[var(--neon-2)]/15 px-1.5 py-px font-mono text-[9px] uppercase text-[var(--neon-2)]">
                          pro
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground">
                      {member.email ?? "no email on file"}
                    </span>
                  </span>
                </div>

                {!locked && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    <ActionButton
                      icon={Tag}
                      label="Remove tag"
                      disabled={!member.tag || busy === key}
                      onClick={() => {
                        if (
                          !member.tag ||
                          !window.confirm(
                            `Release ${member.tag}? The account and its data stay, but the handle is freed for anyone to claim.`,
                          )
                        ) {
                          return;
                        }
                        void run(
                          key,
                          () => removeTag({ tag: member.tag! }),
                          `@${(member.tag ?? "").replace(/^@/, "")} released`,
                        );
                      }}
                    />

                    {member.quarantined ? (
                      <ActionButton
                        icon={UserCheck}
                        label="Restore"
                        tone="emerald"
                        disabled={busy === key}
                        onClick={() =>
                          void run(
                            key,
                            () =>
                              setAccess({
                                tag: member.tag ?? "",
                                action: "clear",
                              }),
                            "Access restored",
                          )
                        }
                      />
                    ) : (
                      <>
                        <ActionButton
                          icon={ShieldOff}
                          label="Restrict"
                          tone="amber"
                          disabled={!member.tag || busy === key}
                          onClick={() =>
                            void run(
                              key,
                              () =>
                                setAccess({
                                  tag: member.tag ?? "",
                                  action: "restrict",
                                }),
                              "Member restricted",
                            )
                          }
                        />
                        <ActionButton
                          icon={Ban}
                          label="Ban"
                          tone="danger"
                          disabled={!member.tag || busy === key}
                          onClick={() => {
                            if (
                              !window.confirm(
                                `Ban ${member.tag ?? "this member"}? They are signed out, hidden everywhere, and their Premium is revoked. The Master can restore them from Quarantined Accounts.`,
                              )
                            ) {
                              return;
                            }
                            void run(
                              key,
                              () =>
                                setAccess({
                                  tag: member.tag ?? "",
                                  action: "ban",
                                }),
                              "Member banned",
                            );
                          }}
                        />
                      </>
                    )}

                    <ActionButton
                      icon={UserCog}
                      label={member.isCoOwner ? "Demote Co-Owner" : "Promote to Co-Owner"}
                      tone="primary"
                      disabled={!member.tag || busy === key}
                      onClick={() =>
                        void run(
                          key,
                          () =>
                            setCoOwner({
                              tag: member.tag ?? "",
                              promote: !member.isCoOwner,
                            }),
                          member.isCoOwner
                            ? "Co-Owner demoted"
                            : "Promoted to Co-Owner (access PIN 1395)",
                        )
                      }
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ActionButton({
  icon: Icon,
  label,
  onClick,
  disabled,
  tone = "neutral",
}: {
  icon: typeof Tag;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "neutral" | "primary" | "emerald" | "amber" | "danger";
}) {
  const tones = {
    neutral: "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground",
    primary: "border-primary/50 bg-primary/10 text-primary hover:bg-primary/20",
    emerald:
      "border-emerald-500/50 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20",
    amber: "border-amber-500/50 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20",
    danger:
      "border-destructive/50 bg-destructive/10 text-destructive hover:bg-destructive/20",
  } as const;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1.5 font-mono text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        tones[tone],
      )}
    >
      <Icon className="size-3" aria-hidden />
      {label}
    </button>
  );
}
