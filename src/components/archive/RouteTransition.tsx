import type { ReactNode } from "react";
import { useLocation } from "react-router";

/**
 * RouteTransition — the one entrance animation for every routed view.
 *
 * It is a keyed wrapper, so a navigation swaps the child and replays a 170ms
 * fade-and-lift. The animation uses `opacity` and `transform` only (see
 * `.archive-route-in` in `index.css`), so it never triggers layout or paint of
 * the page behind it. There is deliberately no exit animation: the old view
 * leaves at once, which is what makes navigation feel instant instead of
 * keeping a dead screen visible for a beat.
 *
 * `prefers-reduced-motion` removes it entirely in CSS, so this component needs
 * no JavaScript check and adds no listener.
 */
export function RouteTransition({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <div key={pathname} className="archive-route-in min-h-full">
      {children}
    </div>
  );
}
