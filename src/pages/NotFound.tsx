import { Button } from "@/components/ui/button";
import { motion } from "framer-motion";
import { Ghost, Home } from "lucide-react";
import { Link } from "react-router";

export default function NotFound() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4 }}
      className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-background p-6 text-foreground"
    >
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-50" />
      <div className="pointer-events-none absolute left-1/2 top-1/3 h-72 w-72 -translate-x-1/2 rounded-full bg-[var(--neon-2)]/12 blur-[100px]" />

      <div className="glass scanlines relative rounded-2xl px-10 py-12 text-center">
        <span className="glow-pink mx-auto mb-6 flex size-14 items-center justify-center rounded-2xl bg-[var(--neon-2)]/12">
          <Ghost className="size-7 text-[var(--neon-2)]" />
        </span>
        <h1 className="font-mono text-6xl font-black tracking-tighter text-primary neon-cyan">
          404
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          This sector of the grid is empty.
        </p>
        <Button asChild className="mt-7 font-semibold">
          <Link to="/">
            <Home className="size-4" /> Back to base
          </Link>
        </Button>
      </div>
    </motion.div>
  );
}
