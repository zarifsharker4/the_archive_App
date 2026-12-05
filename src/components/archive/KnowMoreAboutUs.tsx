import { ArrowUpRight, Compass } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The slot directly under Beyond the Gate on The Grid.
 *
 * It opens the bundled portfolio page — `public/portfolio/index.html`, a single
 * self-contained file (CSS, rising-particle canvas and the Web Audio Sound
 * toggle inside it) — in a new tab, so The Archive stays exactly where it was
 * and returning is simply closing the tab. The portfolio also carries its own
 * "Open the gate to the archive" links back into the app.
 */
export function KnowMoreAboutUsButton({ className }: { className?: string }) {
  return (
    <a
      href="/portfolio/index.html"
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "flex h-10 items-center justify-center gap-2 rounded-lg border border-primary/45 bg-primary/10 px-4 font-mono text-[10px] font-bold uppercase tracking-[0.3em] text-primary transition-colors hover:border-primary/80 hover:bg-primary/15",
        className,
      )}
    >
      <Compass className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">Know More About Us</span>
      <ArrowUpRight className="size-3 shrink-0" aria-hidden />
    </a>
  );
}
