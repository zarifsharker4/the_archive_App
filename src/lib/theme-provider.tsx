import { useEffect } from "react";
import { applyTheme, readStoredTheme } from "@/lib/themes";
import { applyTypePreset, readStoredType } from "@/lib/typography";

/**
 * Mounts `<html data-theme>` and `<html data-type>` from localStorage and keeps
 * both in sync across tabs. Renders no UI.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    applyTheme(readStoredTheme());
    applyTypePreset(readStoredType());

    const onStorage = (e: StorageEvent) => {
      if (e.key === "archive.theme") applyTheme(readStoredTheme());
      if (e.key === "archive.type") applyTypePreset(readStoredType());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return <>{children}</>;
}