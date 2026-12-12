import { RoleBadge, TagAvatar } from "@/components/archive/bits";
import { QrShare } from "@/components/archive/QrShare";
import { profilePath } from "@/lib/qr";
import { useComposer } from "@/components/archive/composer-context";
import { DropDialog } from "@/components/archive/DropDialog";
import { DropGrid, type Post } from "@/components/archive/DropGrid";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";

import { isGuestTag } from "@/lib/guest-session";
import { isValidTag, sanitizeTagInput } from "@/lib/tags";
import { useMutation, useQuery } from "convex/react";
import {
  Ban,
  EyeOff,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  ShieldCheck,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export function ProfileView({ tag }: { tag: string }) {
  const { openComposer } = useComposer();

  const state = useQuery(api.social.getSocialState, { tag });
  const profile = useQuery(api.profile.getByTag, { tag });
  const drops = useQuery(api.posts.listByTag, { tag });
  const toggleFollow = useMutation(api.social.toggleFollow);
  const toggleBlock = useMutation(api.social.toggleBlock);
  const toggleRestrict = useMutation(api.social.toggleRestrict);

  const [selected, setSelected] = useState<Post | null>(null);
  const [editing, setEditing] = useState(false);

  if (state === undefined || drops === undefined) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (state === null || !profile) {
    return (
      <div className="px-4 py-16 text-center sm:px-6">
        <p className="font-mono text-sm text-muted-foreground">
          {tag || "invalid tag"} — no such user on the grid
        </p>
      </div>
    );
  }

  if (state.blockedMe && !state.isSelf) {
    return (
      <div className="px-4 py-16 text-center sm:px-6">
        <Ban className="mx-auto mb-3 size-8 text-muted-foreground" />
        <p className="text-sm font-medium">This profile is unavailable</p>
        <p className="mt-1 text-xs text-muted-foreground">
          You can't view drops or message this account.
        </p>
      </div>
    );
  }

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  return (
    <div className="px-4 py-6 sm:px-6">
      {/* Identity card */}
      <div className="glass scanlines relative overflow-hidden rounded-2xl p-5 sm:p-6">
        <div className="pointer-events-none absolute -right-16 -top-16 size-48 rounded-full bg-primary/10 blur-3xl" />
        <div className="flex flex-wrap items-start gap-4">
          <TagAvatar
            tag={profile.tag ?? tag}
            image={profile.image}
            className="size-16 text-base sm:size-20"
          />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-mono text-lg font-bold text-primary neon-cyan sm:text-xl">
              {profile.tag ?? tag}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {/* Tier badge — Co-Owner is visually distinct from Pro and Master. */}
              <RoleBadge user={profile} />
            </div>
            {profile.name && (
              <p className="mt-1 truncate text-sm text-muted-foreground">{profile.name}</p>
            )}
            {profile.bio ? (
              <p className="mt-2 max-w-prose text-sm leading-6 text-foreground/85">
                {profile.bio}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Section 4: scannable QR for this profile's share link. */}
            <QrShare
              path={profilePath(profile.tag ?? tag)}
              label="Share profile"
            />
            {state.isSelf ? (
              <>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing(true)}>
                  <Pencil className="size-3.5" /> Edit
                </Button>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openComposer()}>
                  New drop
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant={state.isFollowing ? "secondary" : "default"}
                  className="gap-1.5 font-semibold"
                  onClick={() =>
                    act(
                      () => toggleFollow({ tag }),
                      state.isFollowing ? "Unfollowed" : "Following",
                    )
                  }
                >
                  {state.isFollowing ? (
                    <><UserMinus className="size-3.5" /> Unfollow</>
                  ) : (
                    <><UserPlus className="size-3.5" /> Follow</>
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={() =>
                    act(
                      () => toggleRestrict({ tag }),
                      state.restrictedByMe ? "Restriction lifted" : "Sender restricted",
                    )
                  }
                >
                  <EyeOff className="size-3.5" />
                  {state.restrictedByMe ? "Unrestrict" : "Restrict"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={() => openComposer({ dmTag: profile.tag ?? tag })}
                >
                  <MessageSquare className="size-3.5" /> DM
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon" variant="ghost" className="size-8" aria-label="More actions">
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="bg-popover">
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() =>
                        act(
                          () => toggleBlock({ tag }),
                          state.blockedByMe ? "Unblocked" : "Blocked — profile and messages hidden",
                        )
                      }
                    >
                      <Ban className="size-4" />
                      {state.blockedByMe ? "Unblock" : "Block"}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </div>
        </div>

        {/* Stats */}
        <div className="mt-5 flex gap-6 border-t border-border/70 pt-4 font-mono text-xs">
          <span><b className="text-sm text-foreground">{state.drops}</b> <span className="text-muted-foreground">drops</span></span>
          <span><b className="text-sm text-foreground">{state.followers}</b> <span className="text-muted-foreground">followers</span></span>
          <span><b className="text-sm text-foreground">{state.following}</b> <span className="text-muted-foreground">following</span></span>
          {state.isSelf && (
            <span className="ml-auto hidden text-muted-foreground sm:inline">
              vault: local · relay: metadata-only
            </span>
          )}
        </div>
      </div>

      {/* Grid */}
      <h2 className="mb-3 mt-6 text-sm font-bold tracking-tight">
        {state.isSelf ? "Your drops" : `Drops by ${profile.tag ?? tag}`}
      </h2>
      {drops.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs text-muted-foreground">
          {state.isSelf
            ? "No drops yet — hit the + button to publish your first file."
            : "No public drops yet."}
        </p>
      ) : (
        <DropGrid posts={drops} onSelect={setSelected} />
      )}

      <DropDialog post={selected} onClose={() => setSelected(null)} />
      <EditProfileDialog
        open={editing}
        onOpenChange={setEditing}
        currentTag={profile.tag ?? tag}
        currentBio={profile.bio ?? ""}
        lockedTag={isGuestTag(profile.tag ?? tag)}
      />
    </div>
  );
}

function EditProfileDialog({
  open,
  onOpenChange,
  currentTag,
  currentBio,
  lockedTag,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  currentTag: string;
  /** Guest handles are server-assigned and cannot be renamed. */
  lockedTag?: boolean;
  currentBio: string;
}) {
  const updateProfile = useMutation(api.profile.updateProfile);
  const [tag, setTag] = useState(currentTag);
  const [bio, setBio] = useState(currentBio);
  const [busy, setBusy] = useState(false);

  // Seed the form when the dialog opens and whenever the underlying profile
  // changes — adjusted during render instead of a synchronous setState in an
  // effect, so no committed pass shows a previous session's draft.
  const seed = `${currentTag}\u0000${currentBio}`;
  const [seeded, setSeeded] = useState(open ? seed : null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSeeded(seed);
      setTag(currentTag);
      setBio(currentBio);
    }
  } else if (open && seeded !== seed) {
    setSeeded(seed);
    setTag(currentTag);
    setBio(currentBio);
  }

  const normalized = tag ? (tag.startsWith("@") ? tag : `@${tag}`).replace(/[^@a-zA-Z_]/g, "") : "";
  const valid = isValidTag(normalized) && normalized !== "";

  const save = async () => {
    setBusy(true);
    try {
      // A locked (guest) handle is never sent: the server refuses a guest tag
      // change outright, and the field is read-only in the UI.
      await updateProfile(lockedTag ? { bio } : { tag: normalized, bio });
      toast.success("Profile updated");
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass max-w-sm rounded-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-primary" /> Edit identity
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block font-mono text-[11px] text-muted-foreground">
              @TAG
            </label>
            <Input
              value={tag}
              onChange={(e) => setTag(sanitizeTagInput(e.target.value))}
              className="font-mono"
              spellCheck={false}
              readOnly={lockedTag}
              disabled={lockedTag}
            />
            <p className={`mt-1 text-[11px] ${valid ? "text-muted-foreground" : "text-destructive"}`}>
              {lockedTag
                ? "Guest handles are assigned automatically and cannot be changed."
                : valid
                  ? normalized
                  : "letters and underscores only, starts with @"}
            </p>
          </div>
          <div>
            <label className="mb-1.5 block font-mono text-[11px] text-muted-foreground">
              BIO
            </label>
            <Textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={280}
              className="min-h-20 resize-none bg-muted/40 text-sm"
              placeholder="Lab vendor. Zero-cloud evangelist."
            />
            <p className="mt-1 text-right font-mono text-[10px] text-muted-foreground">
              {bio.length}/280
            </p>
          </div>
          <Button
            className="w-full font-semibold"
            disabled={(!valid && !lockedTag) || busy}
            onClick={() => void save()}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : "Save"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
