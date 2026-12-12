import { ArrowLeft, Ghost } from "lucide-react";
import { motion } from "framer-motion";
import { useNavigate } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { TicTacToe404 } from "@/components/archive/TicTacToe404";

/**
 * The 404 — the Upside Down, with the AI Tic-Tac-Toe mini-game.
 *
 * Every unknown public route lands here. The page keeps its quiet crimson
 * vignette, faint scanline, error number and one wide horizontal button back
 * into the product; the game sits beneath the button as a self-contained card, so
 * the page layout itself is unchanged.
 *
 * The button's destination follows the session:
 *   • signed in  → the dashboard / account area
 *   • signed out → the entry landing where a visitor can sign in, create an
 *                  account or continue as a guest
 */
export default function NotFound() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();

  const backToTheArchive = () => {
    navigate(isAuthenticated ? "/dashboard" : "/");
  };

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background text-foreground">
      {/* Crimson vignette — the Upside Down pressure from the edges. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            "radial-gradient(115% 85% at 50% 8%, transparent 38%, rgba(120,0,20,0.42) 100%)",
        }}
      />
      {/* Faint CRT scanline, kept almost subliminal. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0 opacity-[0.06]"
        style={{
          backgroundImage:
            "repeating-linear-gradient(0deg, rgba(255,255,255,0.5) 0px, rgba(255,255,255,0.5) 1px, transparent 1px, transparent 4px)",
        }}
      />

      <header className="relative z-10 flex items-center gap-3 px-5 py-6 sm:px-8">
        <span className="flex size-10 items-center justify-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <Ghost className="size-5" aria-hidden />
        </span>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.32em] text-primary/80">
            the other side
          </p>
          <p className="text-sm font-bold tracking-tight">
            Hawkins Lab — The Archive
          </p>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-8 px-5 pb-20 text-center sm:px-8">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: "easeOut" }}
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.5em] text-primary/70">
            signal lost
          </p>
          <h1 className="mt-2 text-[6.5rem] font-black leading-none tracking-tighter text-gradient-neon sm:text-[9rem]">
            404
          </h1>
          <p className="mt-2 font-mono text-[11px] uppercase tracking-[0.3em] text-destructive">
            this route never existed
          </p>
          <p className="mx-auto mt-4 max-w-md text-sm leading-6 text-muted-foreground">
            The page you asked for is not on this side. Your drops, messages and
            session are exactly where you left them.
          </p>
        </motion.div>

        <motion.button
          type="button"
          onClick={backToTheArchive}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.12, duration: 0.4, ease: "easeOut" }}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.985 }}
          aria-label="Back to The Archive"
          className="group relative flex h-14 w-full max-w-md cursor-pointer items-center justify-center gap-3 overflow-hidden rounded-xl border border-rose-500/60 bg-gradient-to-b from-[#2a0309] to-[#0a0103] px-6 font-mono text-sm font-bold uppercase tracking-[0.22em] text-rose-50 shadow-[0_0_0_1px_rgba(255,40,80,0.15),0_18px_50px_-12px_rgba(220,20,60,0.65)] transition-colors hover:border-rose-400 hover:from-[#3a0410] hover:to-[#120106] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70"
        >
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-rose-300/70 to-transparent"
          />
          <ArrowLeft
            className="size-4 shrink-0 text-rose-300 transition-transform group-hover:-translate-x-1"
            aria-hidden
          />
          Back to The Archive
        </motion.button>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.45, ease: "easeOut" }}
          className="w-full"
        >
          <TicTacToe404 />
        </motion.div>

        <p className="font-mono text-[10px] uppercase tracking-[0.28em] text-muted-foreground/60">
          Hawkins Lab — The Archive
        </p>
      </main>
    </div>
  );
}
