import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/convex/_generated/api";
import { cn } from "@/lib/utils";
import { useMutation, useQuery } from "convex/react";
import { Bell, Check, EyeOff, Loader2, Settings2, ShieldCheck, Zap } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/**
 * NINA PROJECT / GHOST INBOX — Inbox Settings.
 *
 * Renaming the module never changes its route or its data: `GhostInbox` remains
 * the component behind both `/dashboard/nina` and the legacy
 * `/dashboard/ghost` aliases. These controls are the missing receiver-side
 * settings surface:
 *
 *   • Anonymous drops on/off — enforced server-side in `ghost.send`, so turning
 *     it off actually refuses new drops instead of only hiding them.
 *   • New-drop badge — whether unread drops count as new.
 *   • Auto mark read — opening a drop clears its unread flag automatically.
 *   • Hide seen — keep already-opened drops out of the list.
 *
 * The values live in Convex (`inboxSettings`), so they survive reloads, session
 * hand-offs and Single Session Mode instead of resetting with localStorage.
 */

type SettingsKey = "acceptAnonymous" | "notifyOnMessage" | "autoMarkRead" | "hideSeen";

const CONTROLS: {
  key: SettingsKey;
  label: string;
  description: string;
  icon: typeof Bell;
}[] = [
  {
    key: "acceptAnonymous",
    label: "Accept anonymous drops",
    description:
      "Allow anonymous text and file drops from /ghost links. Turn this off to refuse new anonymous deliveries server-side.",
    icon: ShieldCheck,
  },
  {
    key: "notifyOnMessage",
    label: "Mark new drops as unread",
    description:
      "Show the unread count for drops you have not opened yet. Turn it off if you only want a quiet log.",
    icon: Bell,
  },
  {
    key: "autoMarkRead",
    label: "Auto-mark drops as read",
    description:
      "Opening a drop clears its unread flag immediately instead of leaving it for a manual mark.",
    icon: Zap,
  },
  {
    key: "hideSeen",
    label: "Hide opened drops",
    description:
      "Keep already-opened drops out of the list. They remain stored until you delete them.",
    icon: EyeOff,
  },
];

export function InboxSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const settings = useQuery(api.inboxSettings.get);
  const save = useMutation(api.inboxSettings.save);
  const [busy, setBusy] = useState<SettingsKey | null>(null);

  const values = settings ?? {
    acceptAnonymous: true,
    notifyOnMessage: true,
    autoMarkRead: false,
    hideSeen: false,
  };

  const toggle = async (key: SettingsKey) => {
    if (busy || settings === undefined) return;
    setBusy(key);
    try {
      await save({ [key]: !values[key] });
      toast.success("Inbox settings saved");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not save that setting.",
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Settings2 className="size-4" /> Nina Project · Ghost Inbox settings
            </span>
          </DialogTitle>
          <DialogDescription>
            Receiver-side controls for the anonymous inbox. Saved to your
            account, so they follow you across devices and sessions.
          </DialogDescription>
        </DialogHeader>

        {settings === undefined ? (
          <div className="flex h-32 items-center justify-center text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : (
          <div className="space-y-2">
            {CONTROLS.map((control) => {
              const Icon = control.icon;
              const active = values[control.key];
              return (
                <div
                  key={control.key}
                  className="flex items-start gap-3 rounded-xl border border-border bg-card/40 p-3"
                >
                  <span
                    className={cn(
                      "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border",
                      active
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border bg-muted/40 text-muted-foreground",
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{control.label}</p>
                    <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
                      {control.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={active}
                    aria-label={control.label}
                    disabled={busy !== null}
                    onClick={() => void toggle(control.key)}
                    className={cn(
                      "relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50",
                      active
                        ? "border-primary/60 bg-primary/30"
                        : "border-border bg-muted",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 flex size-4.5 items-center justify-center rounded-full bg-background text-primary shadow transition-all",
                        active ? "left-[22px]" : "left-0.5",
                      )}
                    >
                      {busy === control.key ? (
                        <Loader2 className="size-2.5 animate-spin" />
                      ) : active ? (
                        <Check className="size-2.5" />
                      ) : null}
                    </span>
                  </button>
                </div>
              );
            })}

            <p className="pt-1 text-center font-mono text-[10px] text-muted-foreground">
              {settings.persisted
                ? "Saved to your account"
                : "Using the default settings until you change one"}
            </p>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => onOpenChange(false)}
            >
              Done
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Header trigger used by the Nina Project page. */
export function InboxSettingsButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-8 gap-1.5 text-xs"
      onClick={onOpen}
      aria-label="Open Nina Project inbox settings"
    >
      <Settings2 className="size-3.5" /> Inbox settings
    </Button>
  );
}
