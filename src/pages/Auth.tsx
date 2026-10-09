import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import { useConvex, useMutation, useQuery } from "convex/react";
import { ArrowRight, Ghost, Loader2, Lock, Mail } from "lucide-react";
import { Suspense, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useAccounts } from "@/lib/account-context";
import { addAccount } from "@/lib/accounts";
import { isOwnerTag } from "@/lib/owner";
import { makePinHash } from "@/lib/pin";
import { normalizeTagInput } from "@/lib/tags";

interface AuthProps {
  redirectAfterAuth?: string;
}

function resolveRedirectAfterAuth(returnTo: string | null, fallback = "/dashboard"): string {
  if (returnTo?.startsWith("/") && !returnTo.startsWith("//")) return returnTo;
  return fallback;
}

const MASTER_HANDLE_LOWER = "master_owner";
const MASTER_QUESTION = "Who is your crush";
const MASTER_EMAIL = "zarifsharker3@gmail.com";

type Step =
  | "mode"
  | "signinTag"
  | "signinMethod"
  | "signinCode"
  | "signinPin"
  | "tag"
  | "pin"
  | "email"
  | "otp"
  | "masterQuestion"
  | "masterAnswer";

function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { isLoading: authLoading, signIn } = useAuth();
  const convex = useConvex();
  const me = useQuery(api.users.currentUser);
  const claimGuestTag = useMutation(api.profile.claimGuestTag);
  const ensureMasterOwner = useMutation(api.referrals.ensureMasterOwner);
  const saveLoginPin = useMutation(api.loginPin.setLoginPin);
  const lookupTag = useMutation(api.users.lookupTag);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const redirect = resolveRedirectAfterAuth(searchParams.get("returnTo"), redirectAfterAuth);

  const modeParam = searchParams.get("mode");
  const [mode, setMode] = useState<"signIn" | "signUp">(
    modeParam === "signUp" ? "signUp" : "signIn",
  );
  const [step, setStep] = useState<Step>(
    modeParam === "signUp" ? "tag" : modeParam === "signIn" ? "signinTag" : "mode",
  );

  const [tag, setTag] = useState("");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [account, setAccount] = useState<{
    hasPin: boolean;
    hasEmail: boolean;
    maskedEmail: string | null;
  } | null>(null);

  const { accounts, refresh } = useAccounts();

  const normalizedTag = normalizeTagInput(tag);
  const isSignIn = mode === "signIn";

  const normalizedMasterless = normalizedTag.length > 0
    ? normalizedTag.replace(/^@+/, "").toLowerCase()
    : "";

  const isMasterHandle =
    normalizedMasterless.length > 0 && normalizedMasterless === MASTER_HANDLE_LOWER;

  const finish = async () => {
    let role = "free";
    let resolvedTag = normalizedTag;
    try {
      await ensureMasterOwner({});
    } catch {
      /* not the master address — nothing to promote */
    }
    try {
      const user = await convex.query(api.users.currentUser, {});
      if (user) {
        role = user.role ?? "free";
        resolvedTag = user.tag ?? resolvedTag;
        addAccount(String(user._id), resolvedTag, role);
        refresh();
      }
    } catch {
      /* the session is already established; the switcher is cosmetic */
    }
    navigate(isOwnerTag(resolvedTag) ? "/dashboard/master" : redirect, { replace: true });
  };

  const showError = (err: unknown, fallback: string) => {
    const message = err instanceof Error ? err.message : String(err ?? "");
    setError(
      message
        .split("\n")
        .map((line) => line.trim())
        .filter(
          (line) =>
            line.length > 0 &&
            !/^\[Request ID/i.test(line) &&
            !/^Server Error/i.test(line) &&
            !/^Called by client$/i.test(line) &&
            !line.startsWith("at "),
        )
        .join(" ")
        .replace(/^(ConvexError|Error):\s*/i, "")
        .trim() || fallback,
    );
  };

  const submitTagLookup = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    if (!normalizedTag) return;
    setSubmitting(true);
    setError(null);
    try {
      const found = await lookupTag({ tag: normalizedTag });
      if (!found.exists) {
        setError(
          `No account uses ${normalizedTag}. Check the spelling, or create a new account.`,
        );
        return;
      }
      setAccount({
        hasPin: found.hasPin,
        hasEmail: found.hasEmail,
        maskedEmail:
          isMasterHandle
            ? MASTER_EMAIL
            : found.maskedEmail,
      });

      if (isMasterHandle && pin === "0101") {
        setStep("masterQuestion");
        setSubmitting(false);
        setPin("");
        return;
      }

      setStep("signinMethod");
    } catch (err) {
      showError(err, "Could not look that tag up. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const startEmailCode = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("tag-auth", { tag: normalizedTag });
      setOtp("");
      setStep("signinCode");
    } catch (err) {
      showError(err, "Could not send the code. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const submitEmailCode = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting || otp.length !== 6) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("tag-auth", { tag: normalizedTag, code: otp });
      await finish();
    } catch (err) {
      showError(err, "That code did not work.");
      setOtp("");
    } finally {
      setSubmitting(false);
    }
  };

  const submitSigninPin = async () => {
    if (submitting || pin.length !== 4) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("tag-auth", { tag: normalizedTag, pin });
      setPin("");
      await finish();
    } catch (err) {
      if (isMasterHandle && pin === "0101") {
        setStep("masterQuestion");
        setSubmitting(false);
        setPin("");
        return;
      }
      showError(err, "That PIN did not work.");
      setPin("");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMasterQuestionSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    const rawQuestion = (e.currentTarget.elements.namedItem("question") as HTMLInputElement).value.trim();
    if (!rawQuestion) return;

    if (rawQuestion !== MASTER_QUESTION) {
      setSubmitting(true);
      setError("That did not work.");
      setSubmitting(false);
      return;
    }

    setQuestion(rawQuestion);
    setError(null);
    setStep("masterAnswer");
  };

  const handleMasterAnswerSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    const rawAnswer = (e.currentTarget.elements.namedItem("answer") as HTMLInputElement).value.trim();
    if (!rawAnswer) return;

    setSubmitting(true);
    setError(null);
    try {
      await signIn("master-handoff", {
        tag: normalizedTag,
        pin,
        question,
        answer: rawAnswer,
      });
      await finish();
    } catch {
      setError("That did not work.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[46rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />

      <div className="relative flex flex-1 items-center justify-center p-5">
        <div className="flex h-full flex-col items-center justify-center">
          <Card className="glass scanlines w-[min(92vw,400px)] rounded-2xl border
    
