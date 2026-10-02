import { useEffect } from "react";
import type { ThemeName } from "@/lib/themes";
import { applyTheme, readStoredTheme } from "@/lib/themes";

/**
 * Mounts <html data-theme="..."> from localStorage and keeps it in sync
 * across tabs. Renders no UI.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    applyTheme(readStoredTheme());
    const onStorage = (e: StorageEvent) => {
      if (e.key === "archive.theme") {
        applyTheme(readStoredTheme());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return <>{children}</>;
}
