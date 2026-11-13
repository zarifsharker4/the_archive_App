import { useEffect, useRef } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";


/**
 * The mark every surface paints, resolved at runtime.
 *
 * The deployed default lives in `public/the-archive-logo.svg` (bundled, offline
 * safe). A Dungeon Master can upload a replacement from Master Controls; it is
 * stored in Convex file storage and the row in `branding` points at it. Because
 * `getLogo` is a reactive query, every mounted surface swaps the moment the
 * mutation lands — no reload, no rebuild.
 */
/**
 * Bundled fallback. Kept as a literal rather than a read of `brand.logoUrl`
 * because that module touches `process.env` for the mail sender and must stay
 * out of the browser graph.
 */
export const DEFAULT_APP_LOGO = "/the-archive-logo.svg";

export interface AppLogoState {
  /** Uploaded logo URL when one exists, otherwise the bundled default. */
  src: string;
  /** True when a Dungeon Master has replaced the bundled default. */
  custom: boolean;
  updatedAt: number | null;
  updatedBy: string | null;
  loading: boolean;
}

export function useAppLogo(): AppLogoState {
  const logo = useQuery(api.branding.getLogo);
  const url = logo?.url ?? null;

  // Keep the browser-tab icon and the iOS home-screen icon in step with the
  // chosen mark, including reverting to the bundled icon after a reset.
  const customIconApplied = useRef(false);
  useEffect(() => {
    if (logo === undefined) return;
    if (url) {
      applyDocumentIcons(url);
      customIconApplied.current = true;
    } else if (customIconApplied.current) {
      applyDocumentIcons(DEFAULT_APP_LOGO);
      customIconApplied.current = false;
    }
  }, [logo, url]);

  return {
    src: url ?? DEFAULT_APP_LOGO,
    custom: Boolean(url),
    updatedAt: logo?.updatedAt ?? null,
    updatedBy: logo?.updatedBy ?? null,
    loading: logo === undefined,
  };
}

function applyDocumentIcons(url: string): void {
  document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]').forEach((link) => {
    if (link.getAttribute("href") === url) return;
    // The uploaded file may not be SVG, so the declared type has to go too.
    link.removeAttribute("type");
    link.removeAttribute("sizes");
    link.setAttribute("href", url);
  });

  const touch = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (touch && touch.getAttribute("href") !== url) touch.setAttribute("href", url);
}
