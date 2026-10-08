import { motion } from "framer-motion";
import {
  ArrowRight,
  Boxes,
  CloudOff,
  FileOutput,
  Gauge,
  Ghost,
  Lock,
  MessageSquare,
  MonitorSmartphone,
  Palette,
  ShieldCheck,
  Users,
  Zap,
  User,
  Play,
  Info,
  Headphones,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Link, useNavigate } from "react-router";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { GuestTagDrop } from "@/components/archive/GuestTagDrop";
import { useTheme } from "@/lib/theme-provider";
import { useState, useEffect, useRef, useCallback } from "react";

import {
  captureActiveSession,
  relaySessionToTarget,
  consumeBootstrapReceipt,
} from "@/lib/cross-domain-session";
import { exportActiveSessionSnapshot } from "@/lib/accounts";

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
    title: "JSZip pipeline",
    body: "Every drop compresses in-browser (DEFLATE L9) before commit. Watch the live 50–80% savings meter.",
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
    title: "Slide → PDF studio",
    body: "Combine slides and screenshots into one formatted PDF on shared lab PCs, then drop it straight to the grid.",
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
    title: "The Nina Project",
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
    body: "One handle across the grid, DMs and every drop. Letters and underscores only — pure keyboard identity.",
  },
  {
    n: "02",
    title: "Drop any file",
    body: "PDFs, docs, slides, media, archives. JSZip compresses in-browser, then the bytes go straight to cloud storage.",
  },
  {
    n: "03",
    title: "Share or shield",
    body: "Publish to the global grid, PIN-lock it, or shield it in your Personal Reserve — out of the feed, immune to purge.",
  },
] as const;

export default function Landing() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const claimGuestTag = useMutation(api.profile.claimGuestTag);
  const { autoTheme, setAutoTheme } = useTheme();
  const [audioEnabled, setAudioEnabled] = useState(false);

  // One tap into the Archive: anonymous session + an allocated @guest_* handle,
  // then straight to the Archive Command dashboard.
  const handleGuestClick = async () => {
    try {
      await signIn("anonymous");
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await claimGuestTag({});
          break;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }
      navigate("/dashboard", { replace: true });
    } catch {
      // stay on landing if guest sign-in fails
    }
  };

  /**
   * Standard sign-in handler.
   *
   * After sign-in completes, we silently seed the new deployment host's session
   * on the current origin so the user can move between domains without another
   * login. This is best-effort: if the target page is not open yet, the relay
   * payload is still captured by the target domain on its next load via the
   * bootstrap listener installed in `CrossDomainSessionBootstrap`.
   */
  const handleSignInComplete = useCallback(() => {
    // Capture the active source-side session and relay it to the new host.
    const captured = captureActiveSession();
    if (captured) {
      relaySessionToTarget();
    }

    // In parallel, export a portable snapshot for cross-device storage sync.
    // This is useful when the same user signs in on a second browser: the
    // exported snapshot can be re-imported on that browser without repeating
    // the OTP/pin flow.
    const snapshot = exportActiveSessionSnapshot();
    if (snapshot) {
      try {
        localStorage.setItem("archive.session.export.v1", JSON.stringify(snapshot));
      } catch {
        /* ignore private-mode storage failures */
      }
    }

    // Mark any bootstrap receipt as consumed so we do not re-trigger migration
    // logic on the current origin.
    consumeBootstrapReceipt();
  }, []);

  return (
    <div className="relative min-h-dvh overflow-x-clip bg-background text-foreground">
      {/* Backdrop */}
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-70" />
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[30rem] w-[52rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />
      <div className="pointer-events-none absolute right-[-10rem] top-[38rem] h-96 w-96 rounded-full bg-[var(--neon-2)]/10 blur-[120px]" />

      {/* Onboarding Banner */}
      <div className="relative z-20 mx-auto max-w-6xl px-5 py-4">
        <div className="glass rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-start gap-4">
            <Info className="size-5 text-primary shrink-0" />
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold">Welcome to The Archive PWA</h3>
              <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                <li>• <strong className="text-foreground">Universal cloud storage</strong> — drops retrieve from any device</li>
                <li>• <strong className="text-foreground">Global neon grid</strong> — share files publicly or privately</li>
                <li>• <strong className="text-foreground">PIN-locked drops</strong> — 4-digit security for sensitive files</li>
                <li>• <strong className="text-foreground">The Nina Project</strong> — direct messaging &amp; anonymous drops</li>
                <li>• <strong className="text-foreground">Auto theme</strong> — syncs with your OS preference</li>
                <li>• <strong className="text-foreground">Guest access</strong> — temporary demo without account creation</li>
              </ul>
            </div>
            <div className="shrink-0">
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
          </div>
        </div>
      </div>

      {/* Nav */}
      <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Link to="/" className="flex items-center gap-2.5">
          <img
            src="/the-archive-badge.svg"
            alt="The Archive"
            className="size-9 rounded-xl"
          />            <span className="text-lg font-black tracking-tight">
            The <span className="neon-cyan text-primary">Archive PWA</span>
          </span>
        </Link>
        <nav className="hidden items-center gap-6 font-mono text-xs text-muted-foreground sm:flex">
          <a href="#features" className="transition-colors hover:text-primary">FEATURES</a>
          <a href="#pipeline" className="transition-colors hover:text-primary">PIPELINE</a>
          <a href="#safety" className="transition-colors hover:text-primary">SAFETY</a>
        </nav>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleGuestClick}
            className="font-semibold"
          >
            Continue as @guest
          </Button>
          <Button asChild className="font-semibold">
            <Link to="/auth?returnTo=%2Fdashboard&mode=signIn">
              Launch <ArrowRight className="size-4" />
            </Link>
          </Button>
        </div>
      </header>

      {/* Hero */}
      <section className="relative z-10 mx-auto max-w-6xl px-5 pb-20 pt-14 sm:pt-20">
        <div className="mx-auto max-w-3xl text-center">
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.1 }}
            className="mx-auto mb-5 w-fit rounded-full border border-primary/30 bg-primary/5 px-3 py-1 font-mono text-[11px] tracking-[0.25em] text-primary uppercase"
          >
            local-first · zero-cost · PWA
          </motion.p>
          <motion.h1
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="text-5xl font-black leading-[1.02] tracking-tight sm:text-7xl"
          >
            Drop files.
            <br />
            <span className="text-gradient-neon">Tag them. Own them.</span>
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12, duration: 0.6 }}
            className="mx-auto mt-6 max-w-xl text-balance text-sm leading-7 text-muted-foreground sm:text-base"
          >
            The Archive compresses every file in your browser, keeps the bytes in a
            device-side vault, and shares only metadata through the relay. A
            global neon grid, PIN-locked drops, DMs and a slide-to-PDF studio —
            on pure OLED black.
          </motion.p>
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.22, duration: 0.6 }}
            className="mt-8 flex flex-wrap items-center justify-center gap-3"
          >
            <Button
              type="button"
              size="lg"
              variant="default"
              className="glow-cyan font-bold"
              onClick={handleGuestClick}
            >
              Continue as @guest
            </Button>
            <div className="flex items-center gap-2">
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="font-semibold"
              onClick={() => {
                navigate("/auth?returnTo=%2Fdashboard&mode=signIn");
                handleSignInComplete();
              }}
            >
              Sign In <ArrowRight className="size-4" />
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="font-semibold"
              onClick={() => {
                navigate("/auth?returnTo=%2Fdashboard&mode=signUp");
                handleSignInComplete();
              }}
            >
              Sign Up <User className="size-4" />
            </Button>
            </div>

          {/* Launch Application Button */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6, duration: 0.5 }}
            className="mt-8"
          >
            <Button
              type="button"
              size="lg"
              variant="default"
              className="glow-cyan font-bold text-base px-8"
              onClick={() => navigate("/dashboard")}
            >
              <Play className="size-5 mr-2" />
              Launch Application
            </Button>
            <p className="mt-3 text-center font-mono text-[11px] text-muted-foreground">
              Enter The Grid UI · All features unlocked
            </p>
          </motion.div>
          </motion.div>
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.4 }}
            className="mt-5 font-mono text-[11px] text-muted-foreground"
          >
            free forever · installs as an app · converts to APK via PWABuilder
          </motion.p>

          {/* Guest PIN Notice */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5, duration: 0.5 }}
            className="mt-6 flex max-w-lg items-center justify-center gap-3 rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 px-4 py-3"
          >
            <Lock className="size-4 shrink-0 text-[var(--neon-2)]" />
            <p className="text-sm font-medium text-[var(--neon-2)]">
              <span className="font-bold">Guest accounts are temporary and session-based.</span> Default Guest PIN: <span className="font-mono font-bold">5555</span>
            </p>
          </motion.div>
        </div>

        {/* Guest drop: upload to any tag without an account (directive #1) */}
        <div id="guest-drop" className="relative z-10 mt-12">
          <GuestTagDrop />
          <p className="mt-3 flex items-center justify-center gap-1.5 text-center font-mono text-[10px] text-muted-foreground">
            <CloudOff className="size-3" /> public drops can be viewed + downloaded by anyone at /public/@tag
          </p>
        </div>

        {/* Hero mock */}
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.35, duration: 0.7 }}
          className="glass scanlines relative mx-auto mt-14 max-w-4xl overflow-hidden rounded-2xl p-3 sm:p-4"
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
                  // eslint-disable-next-line @next/next/no-img-element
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

        {/* Stats strip */}
        <div className="mx-auto mt-10 grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["0", "cloud bytes stored"],
            ["50–80%", "typical size cut"],
            ["4-digit", "drop PIN locks"],
            ["100%", "free stack"],
          ].map(([v, l]) => (
            <div key={l} className="glass rounded-xl px-3 py-4 text-center">
              <p className="font-mono text-lg font-bold text-primary neon-cyan">{v}</p>
              <p className="mt-1 text-[10px] leading-4 text-muted-foreground">{l}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Features */}
      <section id="features" className="relative z-10 mx-auto max-w-6xl px-5 py-16">
        <motion.h2 {...fadeUp} className="text-center text-2xl font-black tracking-tight sm:text-3xl">
          Built like a vault, <span className="text-gradient-neon">social like a grid</span>
        </motion.h2>
        <p {...fadeUp} className="mx-auto mt-3 max-w-lg text-center text-sm text-muted-foreground">
          Six pillars, one zero-cost architecture. Nothing to subscribe to,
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

      {/* Pipeline */}
      <section id="pipeline" className="relative z-10 mx-auto max-w-6xl px-5 py-16">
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
              <span className="line-through">24.1 MB</span>{" "}
              <span className="text-primary">6.8 MB</span> · −72%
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
            JSZip · DEFLATE level 9 · runs before state commit, in your browser
          </p>
        </motion.div>
      </section>

      {/* Safety + devices */}
      <section id="safety" className="relative z-10 mx-auto max-w-6xl px-5 py-16">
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
              neon rings for TV remotes. One PWA, every viewport — and PWABuilder
              wraps it into a zero-cost APK.
            </p>
          </motion.div>
        </div>
      </section>

      {/* CTA */}
      <section className="relative z-10 mx-auto max-w-6xl px-5 pb-24">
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
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Button
              type="button"
              size="lg"
              variant="default"
              className="glow-cyan relative font-bold"
              onClick={handleGuestClick}
            >
              Continue as @guest
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="font-semibold"
              onClick={() => {
                navigate("/auth?returnTo=%2Fdashboard&mode=signIn");
                handleSignInComplete();
              }}
            >
              Sign In <ArrowRight className="size-4" />
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="font-semibold"
              onClick={() => {
                navigate("/auth?returnTo=%2Fdashboard&mode=signUp");
                handleSignInComplete();
              }}
            >
              Sign Up <User className="size-4" />
            </Button>
          </div>
        </motion.div>
      </section>

      <footer className="relative z-10 border-t border-border/60 py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5">
          <p className="font-mono text-[11px] text-muted-foreground">
            The Archive — local-first drops on pure OLED black
          </p>
          <p className="font-mono text-[11px] text-muted-foreground">
            IndexedDB · JSZip · Convex relay · PWA
          </p>
        </div>
        {/* Footer Credits */}
        <div className="mt-6 border-t border-border/40 px-5 pb-6">
          <p className="mx-auto max-w-2xl text-center text-[11px] leading-relaxed">
            <span className="block font-semibold text-foreground">All rights reserved by</span>
            <span className="block mt-2 text-muted-foreground">
              Main owner and creator: Zarif Sarker
            </span>
            <span className="block mt-1 text-muted-foreground">
              Advisor 1: Tawhid Ahmed Doha
            </span>
            <span className="block mt-1 text-muted-foreground">
              Advisor 2: Ozayer ibne abedin
            </span>
          </p>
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
