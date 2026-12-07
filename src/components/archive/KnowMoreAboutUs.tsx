import { ArrowUpRight, ChevronDown, Compass, Hourglass } from "lucide-react";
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
 * The three creator cards are not rendered at all until the section is opened,
 * so there is no flash of hidden content on load and nothing extra in the DOM
 * for a guest who never opens it. Opening it reveals the cards once, in a
 * black-and-red panel that matches The Archive and the portfolio, with a
 * staggered GPU-friendly entrance (opacity + transform only).
 *
 * Everything the cards show (name, tags, monogram, portfolio destination) comes
 * from `@/lib/know-more-about-us`, so adding, renaming or publishing a
 * portfolio is a config edit only.
 *
 * A card with a live portfolio is a real link that opens its page in a new tab
 * (the bundled `public/portfolio/index.html` for Zarif, linked exactly as it
 * ships and never modified). A card whose portfolio is still being written
 * opens a styled placeholder dialog — never a blank page or a dead link.
 */

const CARD_CLASS = cn(
  "group relative flex h-full w-full flex-col gap-3 overflow-hidden rounded-2xl border p-4 text-left",
  "border-[#3a0a12] bg-[#0a0405] text-[#f8ecee]",
  "transition-[transform,border-color,box-shadow,background-color] duration-300 ease-out",
  "hover:-translate-y-0.5 hover:border-[#ff3b47]/70 hover:bg-[#120608]",
  "hover:shadow-[0_18px_44px_-24px_rgba(255,20,40,0.85)]",
  "active:translate-y-0 active:bg-[#1a070a]",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff3b47]/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black",
  "sm:p-5",
);

function CardFace({ creator }: { creator: CreatorCard }) {
  const live = creator.portfolio.status === "live";

  return (
    <>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#ff3b47]/70 to-transparent"
      />
      <div className="flex items-start justify-between gap-2">
        <span
          className="grid size-10 shrink-0 place-items-center rounded-xl border border-[#ff3b47]/40 bg-[#ff3b47]/10 font-mono text-xs font-bold tracking-[0.12em] text-[#ff6b74]"
          aria-hidden
        >
          {creator.monogram}
        </span>
        <span
          className={cn(
            "shrink-0 rounded-full border px-2 py-0.5 font-mono text-[8px] font-bold uppercase tracking-[0.18em]",
            live
              ? "border-[#ff3b47]/50 bg-[#ff3b47]/10 text-[#ff7a84]"
              : "border-[#331118] bg-[#140708] text-[#a8838a]",
          )}
        >
          {live ? "Portfolio live" : "Coming soon"}
        </span>
      </div>

      <div className="min-w-0">
        <p className="text-sm font-black leading-tight tracking-tight text-[#fdf4f5]">
          {creator.name}
        </p>
        <p className="mt-1 font-mono text-[10px] leading-4 text-[#a8838a]">
          {creator.role}
        </p>
      </div>

      <ul className="flex flex-wrap gap-1">
        {creator.tags.map((tag) => (
          <li
            key={tag}
            className="rounded-full border border-[#331118] bg-[#140708] px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#c49aa0]"
          >
            {tag}
          </li>
        ))}
      </ul>

      <span className="mt-auto flex items-center justify-between gap-2 border-t border-[#2a0810] pt-2.5 font-mono text-[10px] font-bold uppercase leading-4 tracking-[0.16em] text-[#ff6b74]">
        <span className="min-w-0">{creator.portfolio.cta}</span>
        {live ? (
          <ArrowUpRight
            className="size-3.5 shrink-0 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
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
      <DialogContent className="border-[#3a0a12] bg-[#080406] text-[#f6e9ea] sm:max-w-md">
        {creator && portfolio?.status === "coming-soon" && (
          <>
            <DialogHeader className="gap-1.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-[#ff7a84]">
                Know more about us
              </p>
              <DialogTitle className="text-lg font-black tracking-tight text-[#fdf4f5]">
                {portfolio.headline}
              </DialogTitle>
              <DialogDescription className="text-[13px] leading-6 text-[#b99a9e]">
                {portfolio.message}
              </DialogDescription>
            </DialogHeader>

            <div className="rounded-xl border border-[#331118] bg-[#120709] p-3">
              <p className="text-sm font-semibold text-[#fdf4f5]">
                {creator.name}
              </p>
              <ul className="mt-2 flex flex-wrap gap-1">
                {creator.tags.map((tag) => (
                  <li
                    key={tag}
                    className="rounded-full border border-[#331118] bg-[#0a0405] px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#c49aa0]"
                  >
                    {tag}
                  </li>
                ))}
              </ul>
            </div>

            <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[#8c6f73]">
              <Hourglass className="size-3 shrink-0" aria-hidden /> Reserved spot
              · nothing is broken
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function KnowMoreAboutUs({ className }: { className?: string }) {
  // Closed on every load: the cards must never render before a deliberate tap.
  const [open, setOpen] = useState(false);
  // The card whose placeholder is open. Null closes the dialog.
  const [comingSoon, setComingSoon] = useState<CreatorCard | null>(null);

  return (
    <section className={cn("w-full", className)} aria-labelledby="km-heading">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="know-more-about-us-cards"
        className={cn(
          "group flex w-full cursor-pointer items-center gap-3 rounded-2xl border px-3.5 py-3 text-left",
          "border-[#3a0a12] bg-[#0a0405] transition-colors duration-300",
          "hover:border-[#ff3b47]/55 hover:bg-[#120608]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff3b47]/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black",
          "sm:px-4",
        )}
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-[#ff3b47]/40 bg-[#ff3b47]/10 text-[#ff6b74]">
          <Compass className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span
            id="km-heading"
            className="block font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-[#f6e9ea]"
          >
            Know more about us
          </span>
          <span className="mt-0.5 block truncate text-[11px] text-[#a8838a]">
            {open
              ? "The three behind The Archive"
              : "Three creators · portfolios & credits"}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-[#ff6b74] transition-transform duration-300",
            open && "rotate-180",
          )}
        />
      </button>

      {/* Mounted only after the explicit open — no hidden cards, no load flash. */}
      {open && (
        <div id="know-more-about-us-cards" className="mt-2.5">
          <ul role="list" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {CREATOR_CARDS.map((creator, index) => (
              <li
                key={creator.id}
                className="km-reveal min-w-0"
                style={{ animationDelay: `${index * 80}ms` }}
              >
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
        </div>
      )}

      <ComingSoonDialog
        creator={comingSoon}
        onClose={() => setComingSoon(null)}
      />
    </section>
  );
}
