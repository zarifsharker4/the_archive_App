import { useAppLogo } from "@/hooks/use-app-logo";
import { cn } from "@/lib/utils";

interface AppLogoProps {
  className?: string;
  alt?: string;
  /** Decorative marks are hidden from screen readers (the wordmark sits beside them). */
  decorative?: boolean;
}

/**
 * The app mark, everywhere. Reads the live logo (uploaded by a Dungeon Master
 * or the bundled default) so headers, the sidebar, the menubar, the drawer, the
 * landing page and the sign-in card can never drift out of sync.
 */
export function AppLogo({ className, alt = "The Archive", decorative = true }: AppLogoProps) {
  const { src } = useAppLogo();

  return (
    <img
      src={src}
      alt={decorative ? "" : alt}
      aria-hidden={decorative || undefined}
      draggable={false}
      // Uploads are not always square; fill the rounded frame instead of skewing.
      className={cn("object-cover", className)}
    />
  );
}
