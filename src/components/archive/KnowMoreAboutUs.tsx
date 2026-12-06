import { ArrowUpRight, Compass, Hourglass } from "lucide-react";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CREATOR_CARDS, type CreatorCard } from "@/lib/know-more-about-us";
import { cn } from "@/lib/utils";

/**
 * KNOW MORE ABOUT US — the slot directly under Beyond the Gate on The Grid.
 *
 * Three credit cards, one per creator. Everything they show (name, tags,
 * monogram, portfolio destination) comes from `@/lib/know-more-about-us`, so
 * adding, renaming or publishing a portfolio is a config edit only.
 *
 * A card with a live portfolio is a real link that opens its page in a new tab
 * (the bundled `public/portfolio/index.html` for Zarif Sharker, untouched and
 * linked exactly as it ships). A card whose portfolio is still being written
 * opens a styled placeholder dialog in the same theme — never a blank page or a
 * dead link. Both card types share one markup and one set of hover / focus /
 * press states, so publishing a portfolio changes nothing visually.
 */

const CARD_CLASS = cn(
  "group flex h-full w-full flex-col gap-3 rounded-2xl border border-border bg-card/50 p-4 text-left transition-colors",
  "hover:border-primary/60 hover:bg-primary/5 active:bg-primary/10",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
  "sm:p-5",
);

function CardFace({ creator }: { creator: CreatorCard }) {
  const live = creator.portfolio.status === "live";

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <span
          className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 font-mono text-xs font-bold tracking-[0.12em] text-primary"
          aria-hidden
        >
          {creator.monogram}
        </span>
        <span
          className={cn(
            "shrink-0 rounded-full border px-2 py-0.5 font-mono text-[8px] font-bold uppercase tracking-[0.18em]",
            live
              ? "border-primary/45 bg-primary/10 text-primary"
              : "border-border bg-muted/40 text-muted-foreground",
          )}
        >
          {live ? "Portfolio live" : "Coming soon"}
        </span>
      </div>

      <div className="min-w-0">
        <p className="text-sm font-black leading-tight tracking-tight text-foreground">
          {creator.name}
        </p>
        <p className="mt-1 font-mono text-[10px] leading-4 text-muted-foreground">
          {creator.role}
        </p>
      </div>

      <ul className="flex flex-wrap gap-1">
        {creator.tags.map((tag) => (
          <li
            key={tag}
            className="rounded-full border border-border/80 bg-muted/40 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground"
          >
            {tag}
          </li>
        ))}
      </ul>

      <span className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 font-mono text-[10px] font-bold uppercase leading-4 tracking-[0.16em] text-primary">
        <span className="min-w-0">{creator.portfolio.cta}</span>
        {live ? (
          <ArrowUpRight
            className="size-3.5 shrink-0 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
            aria-hidden
          />
        ) : (
          <Hourglass className="size-3.5 shrink-0" aria-hidden />
        )}
      </span>
    </>
  );
}

function ComingSoonDialog({
  creator,
  onClose,
}: {
  creator: CreatorCard | null;
  onClose: () => void;
}) {
  const portfolio = creator?.portfolio;

  return (
    <Dialog
      open={Boolean(creator)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="border-primary/40 bg-card sm:max-w-md">
        {creator && portfolio?.status === "coming-soon" && (
          <>
            <DialogHeader className="gap-1.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
                Know more about us
              </p>
              <DialogTitle className="text-lg font-black tracking-tight">
                {portfolio.headline}
              </DialogTitle>
              <DialogDescription className="text-[13px] leading-6">
                {portfolio.message}
              </DialogDescription>
            </DialogHeader>

            <div className="rounded-xl border border-border bg-muted/30 p-3">
              <p className="text-sm font-semibold text-foreground">
                {creator.name}
              </p>
              <ul className="mt-2 flex flex-wrap gap-1">
                {creator.tags.map((tag) => (
                  <li
                    key={tag}
                    className="rounded-full border border-border/80 bg-background/60 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground"
                  >
                    {tag}
                  </li>
                ))}
              </ul>
            </div>

            <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
              <Hourglass className="size-3 shrink-0" aria-hidden />
              Reserved spot · nothing is broken
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function KnowMoreAboutUs({ className }: { className?: string }) {
  // The card whose placeholder is open. Null closes the dialog.
  const [comingSoon, setComingSoon] = useState<CreatorCard | null>(null);

  return (
    <section
      aria-labelledby="know-more-about-us-heading"
      className={cn("w-full", className)}
    >
      <div className="mb-2.5 flex items-center justify-center gap-2">
        <Compass className="size-3.5 shrink-0 text-primary" aria-hidden />
        <h2
          id="know-more-about-us-heading"
          className="font-mono text-[10px] font-bold uppercase tracking-[0.3em] text-muted-foreground"
        >
          Know more about us
        </h2>
      </div>

      <ul role="list" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {CREATOR_CARDS.map((creator) => (
          <li key={creator.id} className="min-w-0">
            {creator.portfolio.status === "live" ? (
              <a
                href={creator.portfolio.href}
                target="_blank"
                rel="noopener noreferrer"
                className={CARD_CLASS}
              >
                <CardFace creator={creator} />
                <span className="sr-only">Opens in a new tab.</span>
              </a>
            ) : (
              <button
                type="button"
                onClick={() => setComingSoon(creator)}
                aria-haspopup="dialog"
                className={CARD_CLASS}
              >
                <CardFace creator={creator} />
                <span className="sr-only">
                  Opens a notice that this portfolio is coming soon.
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>

      <ComingSoonDialog
        creator={comingSoon}
        onClose={() => setComingSoon(null)}
      />
    </section>
  );
}
