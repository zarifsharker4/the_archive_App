import { motion } from "framer-motion";
import {
  ArrowRight,
  Boxes,
  CloudOff,
  FileOutput,
  Gauge,
  Ghost,
  Info,
  Loader2,
  Lock,
  MessageSquare,
  MonitorSmartphone,
  Palette,
  Play,
  ShieldCheck,
  Users,
  User,
} from "lucide-react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { GuestTagDrop } from "@/components/archive/GuestTagDrop";
import {
  markGuestEntrancePending,
  markGuestSessionActive,
} from "@/lib/guest-session";
import { toast } from "sonner";
import { useTheme } from "@/lib/theme-provider";
import { useState, useCallback } from "react";

import { relaySessionToTarget } from "@/lib/cross-domain-session";
import { AppLogo } from "@/components/AppLogo";
import { MasterBackdoor } from "@/components/archive/MasterBackdoor";
import { DownloadFooter } from "@/components/archive/DownloadFooter";

const fadeUp = {
  initial: { opacity: 0, y: 24 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-80px" },
  transition: { duration: 0.55, ease: "easeOut" as const },
};

const FEATURES = [
  {
    icon: CloudOff,
    title: "Universal cloud storage",
    body: "Every drop is mirrored to Convex cloud storage, so the file opens on any device — a second browser, another account, or a signed-out guest with the PIN.",
    accent: "cyan",
  },
  {
    icon: Gauge,
    title: "Native upload",
    body: "Every drop is uploaded as a single file straight to cloud storage.",
    accent: "pink",
  },
  {
    icon: Lock,
    title: "PIN-locked drops",
    body: "Seal any drop behind a 4-digit PIN. Receivers unlock on their device; hashes never leave the relay.",
    accent: "cyan",
  },
  {
    icon: Boxes,
    title: "Global grid",
    body: "Public drops land on an Instagram-style grid — 2 columns on mobile, 3 on desktop, instant previews.",
    accent: "pink",
  },
  {
    icon: MessageSquare,
    title: "DM file drops",
    body: "Real-time 1-on-1 chat with in-thread drops, including PIN-locked direct transfers.",
    accent: "cyan",
  },
  {
    icon: FileOutput,
    title: "Archive Studio",
    body: "Convert images, slides, PDFs, long images, video and audio in every direction — all on-device, then drop the result straight to the grid.",
    accent: "pink",
  },
  {
    icon: Users,
    title: "Requests, APKs & files",
    body: "A community board for open requests and universal file shares — uploads land in cloud storage and download from any device, with a hard 24-hour TTL.",
    accent: "cyan",
  },
  {
    icon: Ghost,
    title: "Nina Project",
    body: "Send messages and files straight to any @tag. Anonymous ghost drops land in a private inbox — guest accounts can only send outbound.",
    accent: "pink",
  },
  {
    icon: Palette,
    title: "Auto theme & ambient",
    body: "System theme syncs with your OS preference automatically. Optional ambient audio for immersive focus.",
    accent: "cyan",
  },
] as const;

const STEPS = [
  {
    n: "01",
    title: "Claim your @tag",
    body: "One handle across the grid, Cerebro and every drop. Letters and underscores only — pure keyboard identity.",
  },
  {
    n: "02",
    title: "Drop any file",
    body: "PDFs, docs, slides, media, archives. Every drop goes straight to cloud storage.",
  },
  {
    n: "03",
    title: "Share or shield",
    body: "Publish to the global grid, PIN-lock it, or shield it in your Personal Reserve — out of the feed, immune to purge.",
  },
] as const;

/** Everything a brand-new visitor should know, kept out of the hero. */
const HIGHLIGHTS = [
  ["Universal cloud storage", "drops retrieve from any device"],
  ["Global neon grid", "share files publicly or privately"],
  ["PIN-locked drops", "4-digit security for sensitive files"],
  ["Nina Project", "direct messaging & anonymous drops"],
  ["Auto theme", "syncs with your OS preference"],
  ["Guest access", "temporary demo without account creation"],
] as const;

export default function Landing() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const claimGuestTag = useMutation(api.profile.claimGuestTag);
  // Footer credits: all four author names are edited by the Dungeon Master from
  // Master Controls and read publicly here, pre-auth, on the guest splash.
  const footerCredits = useQuery(api.appSettings.getFooterCredits);
  const { autoTheme, setAutoTheme } = useTheme();
  const [guestBusy, setGuestBusy] = useState(false);

  /**
   * Carry the active session across deployment hosts (see
   * `src/lib/cross-domain-session.ts`): the token is pushed, origin-checked, to
   * any Archive window that opened us. Best-effort by design, a no-op while
   * signed out, and it never leaves a second copy of the token in storage.
   */
  const handOffSession = useCallback(() => {
    relaySessionToTarget();
  }, []);

  const goAuth = useCallback(
    (mode: "signIn" | "signUp") => {
      handOffSession();
      navigate(`/auth?returnTo=%2Fdashboard&mode=${mode}`);
    },
    [handOffSession, navigate],
  );

  // One tap into the Archive: anonymous session + an allocated @guest_* handle,
  // then straight to the Archive Command dashboard. Guest sessions are ordinary
  // Convex Auth sessions, so they survive reloads and the same handoff rules.
  //
  // First-tap hardening: the previous flow awaited the @guest_* allocation
  // before navigating and silently swallowed every failure — no spinner until
  // the auth bootstrap resolved, no feedback when an attempt failed. On a cold
  // load that became a frozen tap: the session never landed and the visitor had
  // to tap a second time. Now (a) the button shows a pending state
  // immediately, (b) the auth bootstrap is retried once on the spot, (c) the
  // idempotent handle allocation (`claimGuestTag` keeps whatever handle the
  // session already holds) runs AFTER navigation, so it can never delay or
  // block the entrance, and (d) a real failure stays on Landing with a toast
  // instead of freezing silently.
  const [guestPending, setGuestPending] = useState(false);
  const handleGuestClick = async () => {
    if (guestBusy) return;
    setGuestBusy(true);
    setGuestPending(true);
    let entered = false;
    try {
      // The very first `signIn` on a fresh page load performs the auth
      // bootstrap (provider handshake + token storage seeding). A transient
      // failure there — e.g. a WebView still opening its storage — surfaced
      // as "the first tap did nothing". Retry once before reporting failure.
      try {
        await signIn("anonymous");
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 400));
        await signIn("anonymous");
      }
      // Marks the session as created by THIS document load, so the guest
      // guard does not tear down the session it just started. Recorded before
      // any navigation so the guard can never race the sign-in; if all
      // allocation attempts below fail, the entrance gate allocates one.
      markGuestSessionActive();
      // Record that a guest entrance is in flight, so `RequireAuth` holds the
      // dashboard open for the beat between `signIn` resolving and the auth
      // provider observing the session — without this, that guard's
      // `isAuthenticated: false` snapshot bounced the fresh guest onto the
      // Sign-In page (`/auth`) instead of straight into the dashboard.
      markGuestEntrancePending();
      handOffSession();
      entered = true;
    } catch {
      // stay on landing if guest sign-in fails — say so, never go silent
      toast.error("Could not enter Guest Mode. Check your connection and tap again.");
    } finally {
      setGuestPending(false);
      setGuestBusy(false);
    }
    if (!entered) return;
    navigate("/dashboard", { replace: true });
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // The server picks the handle (`@guest_1`, `@guest_2`, …) — guest
        // mode never asks the visitor to type or choose a @tag. The users
        // row can lag the session by a beat on a cold start, so the failed
        // attempt waits and retries instead of failing the entrance.
        await claimGuestTag({});
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    }
  };

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-clip bg-background text-foreground">
      {/* Backdrop */}
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-70" />
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[30rem] w-[52rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />
      <div className="pointer-events-none absolute right-[-10rem] top-[38rem] h-96 w-96 rounded-full bg-[var(--neon-2)]/10 blur-[120px]" />

      {/* Top nav — identity only, so the hero below stays uncluttered. */}
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-5">
        <Link to="/" className="flex items-center gap-2.5">
          <AppLogo alt="The Archive" decorative={false} className="size-9 rounded-xl" />
          <span className="text-lg font-black tracking-tight">
            The <span className="neon-cyan text-primary">Archive</span>
          </span>
        </Link>
        <nav className="hidden items-center gap-6 font-mono text-xs text-muted-foreground md:flex">
          <a href="#nina" className="transition-colors hover:text-primary">NINA PROJECT</a>
          <a href="#features" className="transition-colors hover:text-primary">FEATURES</a>
          <a href="#pipeline" className="transition-colors hover:text-primary">PIPELINE</a>
          <a href="#safety" className="transition-colors hover:text-primary">SAFETY</a>
        </nav>
        <Button asChild variant="ghost" size="sm" className="font-semibold">
          <Link to="/auth?returnTo=%2Fdashboard&mode=signIn">
            Sign In
          </Link>
        </Button>
      </header>

      {/*
        Hero / top section.
        Strictly: official app name → main Launch button → the three separated
        account actions (Sign In, Create Account, Guest Account). No stats, no
        banners, no mock grid in this block.
      */}
      <section className="relative z-10 mx-auto w-full max-w-6xl px-5 pb-16 pt-10 sm:pt-16">
        <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.05 }}
            className="mb-5 w-fit rounded-full border border-primary/30 bg-primary/5 px-3 py-1 font-mono text-[11px] uppercase tracking-[0.25em] text-primary"
          >
            local-first · zero-cost · installable
          </motion.p>

          <motion.h1
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="text-5xl font-black leading-[1.02] tracking-tight sm:text-7xl"
          >
            The <span className="text-gradient-neon">Archive</span>
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1, duration: 0.6 }}
            className="mt-5 max-w-xl text-balance text-sm leading-7 text-muted-foreground sm:text-base"
          >
            Drop files. Tag them. Own them. Compress in your browser, lock with a
            PIN, and share through a global neon grid — on pure OLED black.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.18, duration: 0.6 }}
            className="mt-9"
          >
            <Button
              type="button"
              size="lg"
              className="glow-cyan px-9 text-base font-bold"
              onClick={() => navigate("/dashboard")}
            >
              <Play className="mr-2 size-5" />
              Launch Application
            </Button>
            <p className="mt-3 font-mono text-[11px] text-muted-foreground">
              Enter The Grid UI · all features unlocked
            </p>
          </motion.div>

          {/* The three account actions, cleanly separated and in order. */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.26, duration: 0.6 }}
            className="mt-10 w-full"
          >
            <div className="flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              or continue with
              <span className="h-px flex-1 bg-border" />
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="w-full font-semibold"
                onClick={() => goAuth("signIn")}
              >
                <ArrowRight className="mr-2 size-4" />
                Sign In
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="w-full font-semibold"
                onClick={() => goAuth("signUp")}
              >
                <User className="mr-2 size-4" />
                Create Account
              </Button>
              <Button
                type="button"
                size="lg"
                variant="secondary"
                className="w-full font-semibold"
                aria-busy={guestPending || undefined}
                disabled={guestBusy}
                onClick={() => void handleGuestClick()}
              >
                <span className="inline-flex">{guestPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Ghost className="mr-2 size-4" />}</span>
                Guest Account
              </Button>
            </div>

            <div className="mx-auto mt-5 flex max-w-lg items-center justify-center gap-3 rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 px-4 py-3">
              <Lock className="size-4 shrink-0 text-[var(--neon-2)]" />
              <p className="text-sm font-medium text-[var(--neon-2)]">
                <span className="font-bold">
                  Guest accounts are temporary and session-based.
                </span>{" "}
                Your handle is assigned automatically ({" "}
                <span className="font-mono font-bold">@guest_1</span>,{" "}
                <span className="font-mono font-bold">@guest_2</span>, …) and
                nothing is kept once you close the tab.
              </p>
            </div>

            <p className="mt-4 font-mono text-[11px] text-muted-foreground">
              free forever · installs as an app · converts to APK via PWABuilder
            </p>
          </motion.div>
        </div>
      </section>

      {/* Nina Project — the named feature, directly under the top section. */}
      <section id="nina" className="relative z-10 mx-auto w-full max-w-6xl px-5 pb-16">
        <motion.div
          {...fadeUp}
          className="glass glass-hover relative overflow-hidden rounded-3xl p-6 sm:p-8"
        >
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-[var(--neon-2)]/15 blur-[80px]" />
          <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center">
            <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
              <Ghost className="size-7" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-[var(--neon-2)]">
                The core module
              </p>
              <h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">
                Nina Project
              </h2>
              <p className="mt-3 max-w-2xl text-[13px] leading-6 text-muted-foreground sm:text-sm">
                Message and send files straight to any @tag, or drop anonymously
                into someone's private inbox. Outbound guest drops, PIN-locked
                attachments and read receipts all live here — every message is a
                real-time Convex subscription, so nothing needs a refresh.
              </p>
              <div className="mt-4 flex flex-wrap gap-2 font-mono text-[10px]">
                {["@tag routing", "anonymous drops", "PIN attachments", "live inbox"].map((t) => (
                  <span key={t} className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
                    {t}
                  </span>
                ))}
              </div>
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:w-48">
              <Button asChild className="w-full font-semibold">
                <Link to="/auth?returnTo=%2Fdashboard%2Fnina&mode=signIn">
                  Open Nina Project <ArrowRight className="ml-2 size-4" />
                </Link>
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full font-semibold"
                onClick={() => navigate("/dashboard/nina")}
              >
                Go to my inbox
              </Button>
            </div>
          </div>
        </motion.div>
      </section>

      {/* What you get — the short orientation list, kept out of the hero. */}
      <section className="relative z-10 mx-auto w-full max-w-6xl px-5 pb-16">
        <motion.div {...fadeUp} className="glass rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Info className="size-5 text-primary" />
              <h3 className="text-sm font-bold">Welcome to The Archive</h3>
            </div>
            <Button
              type="button"
              size="sm"
              variant={autoTheme ? "default" : "outline"}
              onClick={() => setAutoTheme(!autoTheme)}
              className="font-semibold"
            >
              {autoTheme ? "Auto Theme: ON" : "Auto Theme: OFF"}
            </Button>
          </div>
          <ul className="mt-4 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-3">
            {HIGHLIGHTS.map(([title, detail]) => (
              <li key={title} className="flex gap-2">
                <span className="text-primary">•</span>
                <span>
                  <strong className="text-foreground">{title}</strong> — {detail}
                </span>
              </li>
            ))}
          </ul>
        </motion.div>
      </section>

      {/* Features */}
      <section id="features" className="relative z-10 mx-auto w-full max-w-6xl px-5 py-16">
        <motion.h2 {...fadeUp} className="text-center text-2xl font-black tracking-tight sm:text-3xl">
          Built like a vault, <span className="text-gradient-neon">social like a grid</span>
        </motion.h2>
        <p {...fadeUp} className="mx-auto mt-3 max-w-lg text-center text-sm text-muted-foreground">
          Nine pillars, one zero-cost architecture. Nothing to subscribe to,
          nothing phoning home with your files.
        </p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <motion.div
              key={f.title}
              {...fadeUp}
              className="glass glass-hover group rounded-2xl p-5"
            >
              <span
                className={`mb-4 flex size-10 items-center justify-center rounded-xl ${
                  f.accent === "cyan"
                    ? "bg-primary/10 text-primary"
                    : "bg-[var(--neon-2)]/10 text-[var(--neon-2)]"
                }`}
              >
                <f.icon className="size-5" />
              </span>
              <h3 className="text-sm font-bold tracking-tight">{f.title}</h3>
              <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{f.body}</p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* Send a drop without an account */}
      <section className="relative z-10 mx-auto w-full max-w-4xl px-5 pb-16">
        <motion.div {...fadeUp} className="glass rounded-2xl p-5 sm:p-6">
          <h2 className="text-center text-xl font-black tracking-tight sm:text-2xl">
            Send a drop <span className="text-gradient-neon">without an account</span>
          </h2>
          <p className="mx-auto mt-2 max-w-md text-center text-[13px] leading-6 text-muted-foreground">
            Pick any @tag, attach a file and send it. No sign-up, no email, no compression, no PIN required from the sender.
          </p>
          <div className="mt-6">
            <GuestTagDrop />
          </div>
          <p className="mt-3 flex items-center justify-center gap-1.5 text-center font-mono text-[10px] text-muted-foreground">
            <CloudOff className="size-3" /> public drops can be viewed + downloaded by
            anyone at /public/@tag
          </p>
        </motion.div>
      </section>

      {/* Pipeline */}
      <section id="pipeline" className="relative z-10 mx-auto w-full max-w-6xl px-5 py-16">
        <motion.h2 {...fadeUp} className="text-center text-2xl font-black tracking-tight sm:text-3xl">
          The compression <span className="text-gradient-neon">pipeline</span>
        </motion.h2>
        <div className="mx-auto mt-10 grid max-w-4xl gap-4 sm:grid-cols-3">
          {STEPS.map((s) => (
            <motion.div key={s.n} {...fadeUp} className="glass relative rounded-2xl p-5">
              <p className="font-mono text-2xl font-black text-primary/30">{s.n}</p>
              <h3 className="mt-3 text-sm font-bold">{s.title}</h3>
              <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{s.body}</p>
            </motion.div>
          ))}
        </div>

        {/* Metric demo */}
        <motion.div {...fadeUp} className="glass mx-auto mt-8 max-w-4xl rounded-2xl p-5">
          <div className="mb-2 flex items-center justify-between font-mono text-[11px] text-muted-foreground">
            <span>lecture_notes.pdf</span>
            <span>
              
              
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <motion.div
              initial={{ width: "100%" }}
              whileInView={{ width: "28%" }}
              viewport={{ once: true }}
              transition={{ duration: 1.1, ease: "easeOut" }}
              className="h-full rounded-full bg-gradient-to-r from-[#00F0FF] to-[#7C5CFF]"
            />
          </div>
          <p className="mt-3 font-mono text-[10px] text-muted-foreground">
            No compression — every drop uploads at full size.
          </p>
        </motion.div>

        {/* Stats strip */}
        <div className="mx-auto mt-10 grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["0", "cloud bytes stored"],
            ["--", "size reduction"],
            ["4-digit", "drop PIN locks"],
            ["100%", "free stack"],
          ].map(([v, l]) => (
            <div key={l} className="glass rounded-xl px-3 py-4 text-center">
              <p className="neon-cyan font-mono text-lg font-bold text-primary">{v}</p>
              <p className="mt-1 text-[10px] leading-4 text-muted-foreground">{l}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Safety + devices */}
      <section id="safety" className="relative z-10 mx-auto w-full max-w-6xl px-5 py-16">
        <div className="grid gap-4 lg:grid-cols-2">
          <motion.div {...fadeUp} className="glass rounded-2xl p-6">
            <span className="mb-4 flex size-10 items-center justify-center rounded-xl bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
              <ShieldCheck className="size-5" />
            </span>
            <h3 className="text-base font-bold tracking-tight">A social safety net</h3>
            <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
              Follow people you trust, block accounts entirely (profile, drops
              and messages vanish both ways), or restrict senders — their
              requests land in a silenced, hidden tray instead of your face.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 font-mono text-[10px]">
              {["@follow", "@block", "@restrict", "#pin"].map((t) => (
                <span key={t} className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
                  {t}
                </span>
              ))}
            </div>
          </motion.div>
          <motion.div {...fadeUp} className="glass rounded-2xl p-6">
            <span className="mb-4 flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <MonitorSmartphone className="size-5" />
            </span>
            <h3 className="text-base font-bold tracking-tight">Every screen you own</h3>
            <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
              Touch-first bottom navigation on phones, a three-column dashboard
              with drag-and-drop on desktop, and D-pad friendly{" "}
              <span className="font-mono text-primary">:focus-visible</span>{" "}
              neon rings for TV remotes. One codebase, every viewport — and
              PWABuilder wraps it into a zero-cost APK.
            </p>
          </motion.div>
        </div>
      </section>

      {/* Hero mock / grid preview */}
      <section className="relative z-10 mx-auto w-full max-w-6xl px-5 pb-16">
        <motion.div
          {...fadeUp}
          className="glass scanlines relative mx-auto max-w-4xl overflow-hidden rounded-2xl p-3 sm:p-4"
        >
          <div className="mb-3 flex items-center gap-2 px-1">
            <span className="size-2.5 rounded-full bg-[var(--neon-2)]/70" />
            <span className="size-2.5 rounded-full bg-[#FFB800]/70" />
            <span className="size-2.5 rounded-full bg-[#00FFA3]/70" />
            <span className="ml-2 font-mono text-[10px] text-muted-foreground">
              archive://global-grid
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {MOCK_TILES.map((t, i) => (
              <div
                key={i}
                className="relative aspect-square overflow-hidden rounded-lg border border-border"
                style={{
                  background: t.img
                    ? undefined
                    : `radial-gradient(120% 120% at 20% 0%, ${t.from}2a 0%, #0B0E14 60%, ${t.to}22 100%)`,
                }}
              >
                {t.img ? (
                  <img src={t.img} alt="" className="size-full object-cover" />
                ) : (
                  <div className="flex size-full flex-col items-center justify-center gap-1.5">
                    <t.icon className="size-5" style={{ color: t.from }} />
                    <span className="px-2 font-mono text-[8px] text-muted-foreground sm:text-[9px]">
                      {t.name}
                    </span>
                  </div>
                )}
                {t.pin && (
                  <span className="absolute right-1.5 top-1.5 rounded-full bg-black/70 p-1 text-[var(--neon-2)]">
                    <Lock className="size-2.5" />
                  </span>
                )}
              </div>
            ))}
          </div>
        </motion.div>
      </section>

      {/* CTA */}
      <section className="relative z-10 mx-auto w-full max-w-6xl px-5 pb-20">
        <motion.div
          {...fadeUp}
          className="glass scanlines relative overflow-hidden rounded-3xl px-6 py-14 text-center"
        >
          <div className="pointer-events-none absolute -top-24 left-1/2 h-56 w-[36rem] -translate-x-1/2 rounded-full bg-primary/15 blur-[100px]" />
          <h2 className="relative text-3xl font-black tracking-tight sm:text-4xl">
            Your files. <span className="text-gradient-neon">Your grid.</span>
          </h2>
          <p className="relative mx-auto mt-3 max-w-md text-sm text-muted-foreground">
            Claim a tag, drop something, keep the bytes. It takes about
            twenty seconds.
          </p>
          <div className="relative mt-7 grid gap-3 sm:grid-cols-3">
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="w-full font-semibold"
              onClick={() => goAuth("signIn")}
            >
              Sign In <ArrowRight className="ml-2 size-4" />
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="w-full font-semibold"
              onClick={() => goAuth("signUp")}
            >
              Create Account <User className="ml-2 size-4" />
            </Button>
            <Button
              type="button"
              size="lg"
              variant="secondary"
              className="w-full font-semibold"
              aria-busy={guestPending || undefined}
              disabled={guestBusy}
              onClick={() => void handleGuestClick()}
            >
              {guestPending ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Ghost className="ml-2 size-4" />
              )}
              Continue as Guest
            </Button>
          </div>
        </motion.div>
      </section>

      {/* Footer — the copyright block sits last, at the very bottom of the page. */}
      <footer className="relative z-10 mt-auto border-t border-border/60">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6">
          <p className="font-mono text-[11px] text-muted-foreground">
            The Archive — local-first drops on pure OLED black
          </p>
          <p className="font-mono text-[11px] text-muted-foreground">
            IndexedDB · Convex relay · offline-ready
          </p>
        </div>
        {/* Downloads — the last thing on the page, so it is always reachable
            by scrolling down. The Vecna entry is decided server-side. */}
        <DownloadFooter />
        <div className="border-t border-border/40 px-5 py-7">
          <p className="mx-auto max-w-2xl text-center text-[11px] leading-relaxed">
            <span className="block font-semibold text-foreground">
              All Rights Reserved
            </span>
            <span className="mt-2 block text-muted-foreground">
              Master author and creator: {footerCredits?.masterAuthor ?? "Zarif Sarker"}
            </span>
            <span className="mt-1 block text-muted-foreground">
              Co-author 1: {footerCredits?.coAuthor1 ?? "Tawhid Ahmed Doha"}
            </span>
            <span className="mt-1 block text-muted-foreground">
              Co-author 2: {footerCredits?.coAuthor2 ?? "Ozayer ibne abedin"}
            </span>
            <span className="mt-1 block text-muted-foreground">
              Co-author 3: {footerCredits?.coAuthor3 ?? "Co-Creator 4"}
            </span>
          </p>
          <div className="mt-6 flex justify-center">
            <MasterBackdoor />
          </div>
        </div>
      </footer>
    </div>
  );
}

const MOCK_TILES = [
  { name: "thesis_final.pdf", icon: Boxes, from: "#FF3355", to: "#7C5CFF", pin: true },
  {
    name: "lab_setup.jpg",
    icon: Gauge,
    from: "#00F0FF",
    to: "#0066FF",
    img:
      "data:image/svg+xml;utf8," +
      encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><defs><radialGradient id='g' cx='30%' cy='20%'><stop offset='0' stop-color='#00F0FF' stop-opacity='0.55'/><stop offset='1' stop-color='#0B0E14'/></radialGradient></defs><rect width='300' height='300' fill='url(#g)'/><circle cx='220' cy='210' r='46' fill='none' stroke='var(--neon-2)' stroke-width='5'/><path d='M40 70 L150 70 L150 150 L40 150 Z' fill='none' stroke='#00F0FF' stroke-width='5'/><path d='M60 250 L260 250' stroke='#7C5CFF' stroke-width='6'/></svg>`,
      ),
  },
  { name: "slides_week4", icon: FileOutput, from: "#FFB800", to: "var(--neon-2)" },
  { name: "dataset.zip", icon: Boxes, from: "#7C8DA6", to: "#33415C" },
  {
    name: "neon_drops.mp4",
    icon: Gauge,
    from: "var(--neon-2)",
    to: "#7C5CFF",
    img:
      "data:image/svg+xml;utf8," +
      encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><defs><radialGradient id='g' cx='70%' cy='30%'><stop offset='0' stop-color='var(--neon-2)' stop-opacity='0.5'/><stop offset='1' stop-color='#05070B'/></radialGradient></defs><rect width='300' height='300' fill='url(#g)'/><path d='M30 220 Q120 120 270 180' stroke='#00F0FF' stroke-width='6' fill='none'/><path d='M30 250 Q150 170 270 220' stroke='var(--neon-2)' stroke-width='4' fill='none' opacity='0.7'/><circle cx='80' cy='80' r='22' fill='none' stroke='#00F0FF' stroke-width='5'/></svg>`,
      ),
  },
  { name: "pin_locked.rar", icon: Lock, from: "var(--neon-2)", to: "#33415C", pin: true },
];
