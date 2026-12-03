import { useQuery } from "convex/react";
import { useMemo } from "react";
import { api } from "@/convex/_generated/api";
import { THEMES, type ThemeMeta } from "@/lib/themes";

/**
 * The theme registry with Master-renamed labels merged in.
 *
 * `src/lib/themes.ts` stays the source of truth for ids, palettes and flags;
 * Master Controls can only override the display label + tagline (see
 * `convex/themeOverrides.ts`). Falls back to the shipped registry while the
 * overrides query is loading or when nothing has been renamed.
 */
export function useThemeGallery(): ThemeMeta[] {
  const overrides = useQuery(api.themeOverrides.list);

  return useMemo(() => {
    if (!overrides || overrides.length === 0) return THEMES;
    const byId = new Map(overrides.map((row) => [row.themeId, row]));
    return THEMES.map((theme) => {
      const override = byId.get(theme.id);
      if (!override) return theme;
      return {
        ...theme,
        label: override.label || theme.label,
        tagline: override.tagline || theme.tagline,
      };
    });
  }, [overrides]);
}
