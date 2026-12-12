import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { Plus, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useAccounts } from "@/lib/account-context";
import {
  ACCOUNT_LABELS,
  PRESET_AVATARS,
  type AccountLabel,
} from "@/lib/accounts";
import { cn } from "@/lib/utils";
import { SlotAvatar } from "./bits";

/**
 * "+ Add Account" modal (Specification Section 8).
 *
 * Captures the three inputs the spec calls for: account username/tag name, a
 * profile picture (preset retro icon or custom image URL), and an account
 * label (Main / Alt / Personal / Testing).
 *
 * Adding a slot stores the name, avatar and label locally. Signing into that
 * account later binds the live Convex Auth session to the slot, after which
 * the card grid switches with 1 tap.
 */
export function AddAccountModal() {
  const { addOpen, setAddOpen, addSlot, accounts, refresh } = useAccounts();

  const [tag, setTag] = useState("");
  const [label, setLabel] = useState<AccountLabel>("Alt");
  const [avatar, setAvatar] = useState(PRESET_AVATARS[0].id);
  const [customUrl, setCustomUrl] = useState("");
  const [useCustom, setUseCustom] = useState(false);

  useEffect(() => {
    if (!addOpen) {
      // Reset form state when modal closes
      const timer = setTimeout(() => {
        setTag("");
        setLabel("Alt");
        setAvatar(PRESET_AVATARS[0].id);
        setCustomUrl("");
        setUseCustom(false);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [addOpen, setTag, setLabel, setAvatar, setCustomUrl, setUseCustom]);

  // Lock background scroll while the sheet is open (touch bleed-through guard).
  useBodyScrollLock(addOpen);

  if (!addOpen) return null;

  const cleanTag = tag.trim().startsWith("@") ? tag.trim() : `@${tag.trim()}`;
  const validTag = /^@[A-Za-z0-9_]{2,32}$/.test(cleanTag);
  const customValid = useCustom && /^https?:\/\/\S+$/.test(customUrl.trim());
  const canSave = validTag && (!useCustom || customValid);

  const submit = () => {
    if (!canSave) return;
    const id = `${cleanTag}:${label}:${Date.now()}`;
    addSlot({
      id,
      tag: cleanTag,
      label,
      avatar: useCustom ? customUrl.trim() : avatar,
    });
    setAddOpen(false);
    refresh();
    toast.success(`${cleanTag} added as ${label}`, {
      description:
        "Sign in as that account once and it becomes a 1-tap switch from the grid.",
    });
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-account-title"
    >
      <div className="glass max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl p-5 sm:rounded-2xl">
        <h2
          id="add-account-title"
          className="flex items-center gap-2 text-lg font-bold"
        >
          <UserPlus className="size-5 text-primary" />
          Add Account
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Name a slot for another account. Sessions are stored on this device
          only — switching stays offline.
        </p>

        {/* 1 — Account Username / Tag Name */}
        <div className="mt-4">
          <label
            htmlFor="acct-tag"
            className="text-xs font-semibold uppercase tracking-widest text-muted-foreground"
          >
            Account Username / Tag Name
          </label>
          <input
            id="acct-tag"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            placeholder="neo"
            autoFocus
            className={cn(
              "mt-1.5 w-full rounded-lg border bg-background px-3 py-2.5 font-mono text-sm outline-none",
              tag && !validTag ? "border-destructive" : "border-border focus:border-primary",
            )}
          />
          {tag && !validTag && (
            <p className="mt-1 text-[11px] text-destructive">
              2–32 letters, numbers or underscores. The @ is added for you.
            </p>
          )}
        </div>

        {/* 2 — Profile Picture / Avatar picker */}
        <div className="mt-4">
          <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Profile Picture
          </span>

          <div className="mt-2 flex items-center gap-3 rounded-xl border border-border bg-background/60 p-3">
            <SlotAvatar
              tag={cleanTag || "@new"}
              avatar={useCustom ? customUrl || "" : avatar}
              label={label}
              className="size-14 text-base"
            />
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              {useCustom
                ? "Custom image URL"
                : PRESET_AVATARS.find((p) => p.id === avatar)?.label}
            </p>
            <button
              type="button"
              onClick={() => setUseCustom((v) => !v)}
              className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold transition-colors hover:border-primary/50 hover:text-primary"
            >
              {useCustom ? "Use presets" : "Use URL"}
            </button>
          </div>

          {useCustom ? (
            <input
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://…/avatar.png"
              aria-label="Avatar image URL"
              className={cn(
                "mt-2 w-full rounded-lg border bg-background px-3 py-2.5 text-sm outline-none",
                customUrl && !/^https?:\/\/\S+$/.test(customUrl.trim())
                  ? "border-destructive"
                  : "border-border focus:border-primary",
              )}
            />
          ) : (
            <div className="mt-2 grid grid-cols-8 gap-1.5">
              {PRESET_AVATARS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setAvatar(p.id)}
                  aria-label={p.label}
                  aria-pressed={avatar === p.id}
                  title={p.label}
                  className={cn(
                    "flex aspect-square items-center justify-center rounded-lg border text-base transition-colors",
                    avatar === p.id
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-card/60 text-muted-foreground hover:border-primary/40",
                  )}
                >
                  {p.glyph}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 3 — Account Label */}
        <div className="mt-4">
          <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Account Label
          </span>
          <div className="mt-2 grid grid-cols-4 gap-1.5">
            {ACCOUNT_LABELS.map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLabel(l)}
                aria-pressed={label === l}
                className={cn(
                  "rounded-lg border py-2 text-xs font-semibold transition-colors",
                  label === l
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-card/60 text-muted-foreground hover:border-primary/40",
                )}
              >
                {l}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={() => setAddOpen(false)}
            className="flex-1 rounded-lg border border-border px-3 py-2.5 text-sm font-semibold transition-colors hover:bg-muted"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSave}
            onClick={submit}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <Plus className="size-4" /> Add account
          </button>
        </div>

        {accounts.length > 0 && (
          <p className="mt-3 text-center text-[11px] text-muted-foreground">
            {accounts.length} slot{accounts.length > 1 ? "s" : ""} saved on this
            device
          </p>
        )}
      </div>
    </div>
  );
}