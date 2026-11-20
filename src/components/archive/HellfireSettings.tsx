import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { convexErrorMessage } from "@/lib/convex-wire";
import { cn } from "@/lib/utils";
import { useMutation, useQuery } from "convex/react";
import {
  Check,
  Crown,
  Loader2,
  LogOut,
  Shield,
  ShieldOff,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/**
 * HELLFIRE — members, roles and ownership.
 *
 * The hierarchy this panel drives:
 *
 *   • Owner  — created the Hellfire. The only role that can appoint or remove
 *              Admins, and the only one that can hand the Hellfire over.
 *   • Admin  — moderates: adds members, removes ordinary members, retracts any
 *              message and renames the room. An Admin can never appoint
 *              another Admin, and can never remove one.
 *   • Member — reads, writes, and may leave.
 *
 * Every action here is re-checked on the server (`convex/messages.ts`); this
 * screen only hides what the caller cannot do so the buttons match the rules.
 */
export function HellfireSettings({
  groupId,
  open,
  onClose,
  onLeft,
}: {
  groupId: Id<"dmGroups">;
  open: boolean;
  onClose: () => void;
  onLeft: () => void;
}) {
  const group = useQuery(
    api.messages.getGroup,
    open ? { groupId } : "skip",
  );
  const directory = useQuery(api.profile.listDirectory);
  const rename = useMutation(api.messages.renameGroup);
  const addMembers = useMutation(api.messages.addGroupMembers);
  const removeMember = useMutation(api.messages.removeGroupMember);
  const promote = useMutation(api.messages.promoteGroupAdmin);
  const demote = useMutation(api.messages.demoteGroupAdmin);
  const transfer = useMutation(api.messages.transferGroupOwnership);
  const leave = useMutation(api.messages.leaveGroup);

  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const role = group?.myRole ?? "member";
  const isOwner = role === "owner";
  const canManage = isOwner || role === "admin";

  const memberIds = new Set(group?.members.map((m) => m._id) ?? []);
  const candidates = (directory ?? []).filter(
    (u) => u.tag && !memberIds.has(u._id),
  );

  const act = async (
    key: string,
    run: () => Promise<unknown>,
    success: string,
  ) => {
    setBusy(key);
    try {
      await run();
      toast.success(success);
    } catch (err) {
      toast.error(convexErrorMessage(err, "That action failed"));
    } finally {
      setBusy(null);
    }
  };

  const togglePicked = (id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submitMembers = async () => {
    if (picked.size === 0) return;
    const tags = (directory ?? [])
      .filter((u) => picked.has(u._id))
      .map((u) => u.tag ?? "")
      .filter(Boolean);
    await act(
      "add",
      () => addMembers({ groupId, memberTags: tags }),
      "Members added",
    );
    setPicked(new Set());
    setAdding(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="glass max-h-[85dvh] w-[calc(100vw-2rem)] max-w-md overflow-y-auto rounded-2xl">
        <DialogHeader className="space-y-1 text-left">
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <Shield className="size-4 text-primary" />
            {group?.name ?? "Hellfire"}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Owner controls admins and can transfer the Hellfire. Admins moderate
            members and messages, but cannot appoint another admin.
          </DialogDescription>
        </DialogHeader>

        {group === undefined ? (
          <div className="flex h-24 items-center justify-center text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : group === null ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            This Hellfire is no longer available to you.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-muted/30 p-3">
              <p className="mb-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                your role
              </p>
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                {isOwner ? (
                  <Crown className="size-3.5 text-primary" />
                ) : role === "admin" ? (
                  <Shield className="size-3.5 text-primary" />
                ) : null}
                {isOwner ? "Owner" : role === "admin" ? "Admin" : "Member"}
              </p>
            </div>

            {/* Rename — owner and admins */}
            {canManage && (
              <div className="space-y-1.5">
                <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  name
                </p>
                <div className="flex gap-2">
                  <Input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder={group.name}
                    maxLength={60}
                    className="h-9 flex-1 text-sm"
                    aria-label="Hellfire name"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9"
                    disabled={!name.trim() || busy === "rename"}
                    onClick={() =>
                      void act(
                        "rename",
                        () => rename({ groupId, name: name.trim() }),
                        "Hellfire renamed",
                      ).then(() => setName(""))
                    }
                  >
                    {busy === "rename" ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Check className="size-3.5" />
                    )}
                  </Button>
                </div>
              </div>
            )}

            {/* Members */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  members ({group.members.length})
                </p>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setAdding((value) => !value)}
                    className="flex items-center gap-1 font-mono text-[10px] font-semibold text-primary hover:underline"
                  >
                    <UserPlus className="size-3" />
                    {adding ? "close" : "add"}
                  </button>
                )}
              </div>

              {adding && (
                <div className="rounded-xl border border-border bg-muted/20 p-2">
                  {candidates.length === 0 ? (
                    <p className="px-1 py-2 text-[11px] text-muted-foreground">
                      Everyone on the grid is already here.
                    </p>
                  ) : (
                    <div className="max-h-40 space-y-0.5 overflow-y-auto">
                      {candidates.map((candidate) => (
                        <button
                          key={candidate._id}
                          type="button"
                          onClick={() => togglePicked(candidate._id)}
                          aria-pressed={picked.has(candidate._id)}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-mono text-[11px]",
                            picked.has(candidate._id)
                              ? "bg-primary/10 text-primary"
                              : "hover:bg-muted/60",
                          )}
                        >
                          <span className="truncate">{candidate.tag}</span>
                          <span
                            className={cn(
                              "ml-auto size-3.5 shrink-0 rounded-full border",
                              picked.has(candidate._id)
                                ? "border-primary bg-primary"
                                : "border-border",
                            )}
                          />
                        </button>
                      ))}
                    </div>
                  )}
                  <Button
                    size="sm"
                    className="mt-2 w-full"
                    disabled={picked.size === 0 || busy === "add"}
                    onClick={() => void submitMembers()}
                  >
                    {busy === "add" ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : null}
                    Add {picked.size > 0 ? picked.size : ""} member
                    {picked.size === 1 ? "" : "s"}
                  </Button>
                </div>
              )}

              <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border">
                {group.members.map((member) => {
                  const targetIsOwner = member.role === "owner";
                  const targetIsAdmin = member.role === "admin";
                  const canRemove =
                    !targetIsOwner &&
                    (isOwner || (role === "admin" && !targetIsAdmin));
                  return (
                    <li
                      key={member._id}
                      className="flex items-center gap-2 bg-card/40 px-2.5 py-2"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-[11px] font-semibold">
                            {member.tag || "(no tag)"}
                          </span>
                          {targetIsOwner && (
                            <Crown className="size-3 shrink-0 text-primary" />
                          )}
                          {targetIsAdmin && (
                            <Shield className="size-3 shrink-0 text-primary" />
                          )}
                        </span>
                        <span className="block font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                          {member.role}
                        </span>
                      </span>

                      {isOwner && !targetIsOwner && (
                        <>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-7"
                            disabled={busy === `role:${member._id}`}
                            aria-label={
                              targetIsAdmin ? "Remove admin" : "Make admin"
                            }
                            title={
                              targetIsAdmin
                                ? "Remove admin role"
                                : "Make this member an admin"
                            }
                            onClick={() =>
                              void act(
                                `role:${member._id}`,
                                () =>
                                  targetIsAdmin
                                    ? demote({
                                        groupId,
                                        memberId: member._id,
                                      })
                                    : promote({
                                        groupId,
                                        memberId: member._id,
                                      }),
                                targetIsAdmin
                                  ? "Admin removed"
                                  : "Admin appointed",
                              )
                            }
                          >
                            {busy === `role:${member._id}` ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : targetIsAdmin ? (
                              <ShieldOff className="size-3.5" />
                            ) : (
                              <Shield className="size-3.5" />
                            )}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-7"
                            disabled={busy === `transfer:${member._id}`}
                            aria-label="Transfer ownership"
                            title="Transfer ownership of this Hellfire"
                            onClick={() =>
                              void act(
                                `transfer:${member._id}`,
                                () =>
                                  transfer({
                                    groupId,
                                    memberId: member._id,
                                  }),
                                "Ownership transferred",
                              )
                            }
                          >
                            {busy === `transfer:${member._id}` ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Crown className="size-3.5" />
                            )}
                          </Button>
                        </>
                      )}

                      {canRemove && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-7 text-muted-foreground hover:text-destructive"
                          disabled={busy === `remove:${member._id}`}
                          aria-label="Remove from Hellfire"
                          title="Remove from this Hellfire"
                          onClick={() =>
                            void act(
                              `remove:${member._id}`,
                              () =>
                                removeMember({
                                  groupId,
                                  memberId: member._id,
                                }),
                              "Member removed",
                            )
                          }
                        >
                          {busy === `remove:${member._id}` ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="size-3.5" />
                          )}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            <Button
              variant="outline"
              className="w-full gap-2 text-destructive hover:text-destructive"
              disabled={isOwner || busy === "leave"}
              onClick={() =>
                void act("leave", () => leave({ groupId }), "You left the Hellfire").then(
                  () => {
                    onClose();
                    onLeft();
                  },
                )
              }
            >
              {busy === "leave" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <LogOut className="size-4" />
              )}
              Leave Hellfire
            </Button>
            {isOwner && (
              <p className="text-center text-[10px] leading-4 text-muted-foreground">
                As the owner you cannot leave — transfer ownership to another
                member first.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
