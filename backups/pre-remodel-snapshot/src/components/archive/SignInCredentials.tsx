import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { api } from "@/convex/_generated/api";
import { convexErrorMessage } from "@/lib/convex-wire";
import { cn } from "@/lib/utils";
import { useMutation, useQuery } from "convex/react";
import { Check, KeyRound, Loader2, Mail, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

/**
 * SIGN-IN CREDENTIALS — view and change the email sign-in factors.
 *
 * Any signed-in account can set (or rotate) its 4-digit PIN and its Secret
 * Word here at any time. Accounts that predate the email flow — including the
 * existing regular accounts — see this card already expanded after their next
 * Google or GitHub sign-in, which is the prompt to set both up.
 *
 * Neither value is ever displayed back: both are stored as salted hashes
 * server-side and can only be replaced, never read. The card reports whether
 * each one exists and when it was last written.
 */
export function SignInCredentials() {
  const status = useQuery(api.emailPinAuth.credentialStatus);
  const setup = useMutation(api.emailPinAuth.setupCredentials);

  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [secretWord, setSecretWord] = useState("");
  const [busy, setBusy] = useState(false);

  // Prompt, don't nag: the editor opens itself once for an account that has
  // never set these up, and stays closed afterwards.
  useEffect(() => {
    if (!status) return;
    if (!status.hasPin || !status.hasSecretWord) setOpen(true);
  }, [status]);

  const pinValid = /^\d{4}$/.test(pin);
  const wordValid = /^\S{2,32}$/.test(secretWord.trim());
  const canSave = pinValid && wordValid && !busy;

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    try {
      await setup({ pin, secretWord: secretWord.trim() });
      toast.success("Email sign-in is ready", {
        description: "Use your email, PIN and Secret Word next time you sign in.",
      });
      setPin("");
      setSecretWord("");
      setOpen(false);
    } catch (err) {
      toast.error(convexErrorMessage(err, "Could not save those credentials"));
    } finally {
      setBusy(false);
    }
  };

  if (status === undefined) return null;
  if (status === null) return null;
  if (status.isGuest) return null;

  const ready = status.hasPin && status.hasSecretWord;

  return (
    <section className="glass space-y-3 rounded-2xl p-4" aria-label="Sign-in credentials">
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-xl border",
            ready
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border bg-muted/40 text-muted-foreground",
          )}
        >
          <KeyRound className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Email sign-in</p>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            {ready
              ? "Your email, PIN and Secret Word can sign you in without Google or GitHub."
              : "Set a PIN and a Secret Word so you can sign in with just your email."}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
            <span
              className={cn(
                "rounded-full px-1.5 py-px",
                status.hasPin
                  ? "bg-primary/15 text-primary"
                  : "bg-muted text-muted-foreground",
              )}
            >
              PIN {status.hasPin ? "•••• set" : "not set"}
            </span>
            <span
              className={cn(
                "rounded-full px-1.5 py-px",
                status.hasSecretWord
                  ? "bg-primary/15 text-primary"
                  : "bg-muted text-muted-foreground",
              )}
            >
              Secret Word {status.hasSecretWord ? "set" : "not set"}
            </span>
            {status.email && (
              <span className="flex items-center gap-1 rounded-full bg-muted px-1.5 py-px text-muted-foreground">
                <Mail className="size-2.5" />
                {status.email}
              </span>
            )}
          </div>
        </div>
        <Button
          size="sm"
          variant={ready ? "outline" : "default"}
          className="h-8 shrink-0 text-xs"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Close" : ready ? "Change" : "Set up"}
        </Button>
      </div>

      {open && (
        <div className="space-y-3 border-t border-border/70 pt-3">
          <div className="space-y-1.5">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              new PIN (4 digits)
            </p>
            <div className="flex justify-center">
              <InputOTP maxLength={4} value={pin} onChange={setPin}>
                <InputOTPGroup>
                  <InputOTPSlot index={0} />
                  <InputOTPSlot index={1} />
                  <InputOTPSlot index={2} />
                  <InputOTPSlot index={3} />
                </InputOTPGroup>
              </InputOTP>
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              secret word (one word)
            </p>
            <Input
              value={secretWord}
              onChange={(event) => setSecretWord(event.target.value)}
              placeholder="e.g. hawkins"
              maxLength={32}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="font-mono text-sm"
            />
            <p className="text-[11px] leading-5 text-muted-foreground">
              One word only — not a sentence. You will type it exactly like this
              every time you sign in with email.
            </p>
          </div>
          <Button className="w-full gap-2" disabled={!canSave} onClick={() => void save()}>
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ShieldCheck className="size-4" />
            )}
            Save PIN and Secret Word
          </Button>
          {ready && (
            <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <Check className="size-3" />
              You can change these whenever you want; the old ones stop working
              immediately.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
