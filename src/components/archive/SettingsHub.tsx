import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { BadgeCheck, Copy, Crown, KeyRound, Link2, Plus, Repeat, Shield, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ThemeSwitcher } from "@/components/archive/ThemeSwitcher";
import { UpsideDownView } from "@/components/archive/UpsideDownView";
import {
  addAccount,
  forgetAccount,
  listAccounts,
  switchAccount,
  type SwitchAccount,
} from "@/lib/accounts";
import { timeAgo } from "@/lib/format";
import { TagAvatar } from "./bits";
import { cn } from "@/lib/utils";

type Mode = "standard" | "pro";

export function SettingsHub() {
  const me = useQuery(api.referrals.me);
  const profile = useQuery(api.profile.getMe);
  const ensureOwnerRole = useMutation(api.referrals.ensureOwnerRole);
  const [mode, setMode] = useState<Mode>(() =>
    localStorage.getItem("archive.mode") === "pro" ? "pro" : "standard",
  );

  // Keep the signed-in account in the switcher registry.
  useEffect(() => {
    if (me?.ownerId) addAccount(me.ownerId, me.tag ?? "anonymous");
  }, [me?.ownerId, me?.tag]);

  // The owner tag always carries full admin rights.
  useEffect(() => {
    if (me?.isOwner && profile && profile.role !== "admin") {
      void ensureOwnerRole({}).catch(() => undefined);
    }
  }, [me?.isOwner, profile, ensureOwnerRole]);

  const pick = (next: Mode) => {
    localStorage.setItem("archive.mode", next);
    setMode(next);
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-3 pb-8 pt-4">
      <header>
        <h1 className="text-xl font-bold tracking-tight">Settings</h1>
        <p className="font-mono text-xs text-muted-foreground">
          {me?.tag ?? "…"} · {me?.isOwner ? "MASTER OWNER" : "standard account"}
        </p>
      </header>

      {/* Appearance */}
      <section className="glass rounded-2xl p-4 sm:p-5">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="text-sm font-semibold">Appearance</h2>
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            7 themes
          </span>
        </div>
        <ThemeSwitcher />
      </section>

      {/* Dual mode */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Mode</h2>
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            standard / pro
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <ModeCard
            active={mode === "standard"}
            onClick={() => pick("standard")}
            icon={Users}
            title="Use Standard"
            blurb="Unlimited free account switching across all your normal accounts."
            accent="cyan"
          />
          <ModeCard
            active={mode === "pro"}
            onClick={() => pick("pro")}
            icon={Shield}
            title="Use Pro"
            blurb={
              me?.proUnlocked
                ? "Pro unlocked. PIN-gated access to the Upside Down."
                : "Locked. Requires a single-use Pro referral link."
            }
            accent="pink"
          />
        </div>
      </section>

      {mode === "standard" ? (
        <AccountSwitcher currentId={me?.ownerId} currentTag={me?.tag} />
      ) : (
        <ProPanel unlocked={!!me?.proUnlocked} />
      )}

      {me?.isOwner && <OwnerPanel />}
    </div>
  );
}

function ModeCard({
  active,
  onClick,
  icon: Icon,
  title,
  blurb,
  accent,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Users;
  title: string;
  blurb: string;
  accent: "cyan" | "pink";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex items-start gap-3 rounded-2xl border p-4 text-left transition-all",
        active
          ? "border-primary/70 bg-primary/10"
          : "border-border bg-card/50 hover:border-primary/40",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border",
          accent === "cyan"
            ? "border-primary/40 bg-primary/10 text-primary"
            : "border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]",
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{blurb}</span>
      </span>
    </button>
  );
}

function AccountSwitcher({
  currentId,
  currentTag,
}: {
  currentId?: string;
  currentTag?: string | null;
}) {
  const [accounts, setAccounts] = useState<SwitchAccount[]>(() => listAccounts());

  useEffect(() => {
    setAccounts(listAccounts());
  }, [currentId]);

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Repeat className="size-4 text-primary" />
          Account switcher
        </h2>
        <button
          type="button"
          onClick={() => {
            if (!currentId) return;
            addAccount(currentId, currentTag ?? "anonymous");
            setAccounts(listAccounts());
            toast.success("Saved for 1-tap switching");
          }}
          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          <Plus className="size-3" />
          Add current
        </button>
      </div>
      <p className="mb-3 font-mono text-[10px] text-muted-foreground">
        Unlimited free accounts. Sessions are snapshotted locally — switching never
        hits the network.
      </p>

      {accounts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
          No saved accounts yet. Add this one, then sign in as another to build your
          switcher.
        </p>
      ) : (
        <div className="space-y-2">
          {accounts.map((acct) => {
            const isCurrent = acct.id === currentId;
            return (
              <div
                key={acct.id}
                className="flex items-center gap-3 rounded-xl border border-border bg-card/60 px-3 py-2"
              >
                <TagAvatar tag={acct.tag || "@ghost"} className="size-8 text-[10px]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs">
                    {acct.tag || "@ghost"}
                  </p>
                  <p className="font-mono text-[10px] text-muted-foreground">
                    used {timeAgo(acct.lastUsedAt)}
                  </p>
                </div>
                {isCurrent ? (
                  <span className="font-mono text-[10px] uppercase tracking-widest text-primary">
                    active
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => switchAccount(acct.id)}
                    className="rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 font-mono text-[11px] text-primary transition-colors hover:bg-primary/20"
                  >
                    Switch
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    forgetAccount(acct.id);
                    setAccounts(listAccounts());
                  }}
                  aria-label="Forget account"
                  className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ProPanel({ unlocked }: { unlocked: boolean }) {
  const [code, setCode] = useState("");
  const redeem = useMutation(api.referrals.redeemReferral);
  const [busy, setBusy] = useState(false);

  if (unlocked) {
    return (
      <section className="space-y-3">
        <UpsideDownView />
      </section>
    );
  }

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <KeyRound className="size-4 text-[var(--neon-2)]" />
        Pro is locked
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Pro access is granted by a single-use referral link from the master owner. Each
        link dies the second it is redeemed — ask for a fresh one each time.
      </p>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.trim())}
          placeholder="paste referral token"
          aria-label="Pro referral token"
          className="flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary"
        />
        <button
          type="button"
          disabled={busy || code.length < 16}
          onClick={async () => {
            setBusy(true);
            try {
              await redeem({ token: code });
              toast.success("Pro unlocked — set your PIN on the next step");
              setCode("");
            } catch (err) {
              toast.error(
                err instanceof Error ? err.message : "Could not redeem that link",
              );
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
        >
          {busy ? "Redeeming…" : "Redeem link"}
        </button>
      </div>
      <p className="mt-2 font-mono text-[10px] text-muted-foreground">
        Tip: opening <Link className="text-primary underline" to="/unlock">/unlock?token=…</Link>{" "}
        works too — the token is filled in for you.
      </p>
    </section>
  );
}

function OwnerPanel() {
  const generate = useMutation(api.referrals.generateReferral);
  const history = useQuery(api.referrals.listReferrals);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <section className="glass rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Crown className="size-4 text-[var(--neon-2)]" />
        Master owner panel
        <BadgeCheck className="size-3.5 text-[var(--neon-2)]" />
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Visible only to @Zarif_Sarker. Each button mints one single-use Pro referral
        link; it expires permanently the moment it is redeemed.
      </p>

      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const res = await generate({});
            setLink(`${window.location.origin}${res.url}`);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed");
          } finally {
            setBusy(false);
          }
        }}
        className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-50"
      >
        <Link2 className="size-3.5" />
        {busy ? "Generating…" : "Generate Pro referral link"}
      </button>

      {link && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
          <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
            {link}
          </code>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(link);
              toast.success("Copied");
            }}
            aria-label="Copy link"
            className="rounded-md border border-border p-1.5 text-muted-foreground hover:text-primary"
          >
            <Copy className="size-3.5" />
          </button>
        </div>
      )}

      {history && history.length > 0 && (
        <div className="mt-4 space-y-1.5">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            recent links
          </p>
          {history.map((h) => (
            <div
              key={h._id}
              className="flex items-center justify-between rounded-lg border border-border/70 bg-card/50 px-3 py-1.5 font-mono text-[11px]"
            >
              <span className="text-muted-foreground">
                {timeAgo(h.createdAt)}
              </span>
              {h.redeemed ? (
                <span className="text-destructive">
                  burned · {h.redeemedTag ?? "unknown"}
                </span>
              ) : (
                <span className="text-primary">live · unredeemed</span>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}