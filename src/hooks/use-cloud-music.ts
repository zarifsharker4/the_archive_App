import { api } from "@/convex/_generated/api";
import {
  registerCustomTracks,
  registerTrackOverrides,
  setCloudTrackUrls,
} from "@/lib/music-vault";
import { useQuery } from "convex/react";
import { useEffect, useRef } from "react";
import { getAmbientEngine } from "@/lib/audio";

/**
 * Keep the frontend catalogue in sync with the cloud masters.
 *
 * `music.list` returns one `{trackId, url}` per uploaded master. Those URLs are
 * written into the module-level registry in `lib/music-vault` that
 * `trackAssetUrl()` reads, so the background player, the download engine and
 * the ambient bed all pick the real cloud file up without prop-drilling a map
 * through every component.
 *
 * Mounted in the app shell (once) and in the Music tab (so a freshly uploaded
 * master is reflected the moment the master uploads it). The query is reactive,
 * so a replacement upload swaps the URL live.
 */
export function useCloudMusicLibrary() {
  const library = useQuery(api.music.list);
  // Dungeon Master edits and deletions, applied on top of the catalogue at read
  // time. Subscribed here (not only in the Music tab) so a renamed or deleted
  // track is reflected by the player, the ambient bed and every list at once.
  const overrides = useQuery(api.music.overrides);
  const lastCount = useRef(-1);

  useEffect(() => {
    if (!overrides) return;
    registerTrackOverrides(overrides);
  }, [overrides]);

  useEffect(() => {
    if (!library) return;
    // Owner-added tracks first: findTrack() and the player resolve sources
    // from the module maps, so the registry must be current before anything
    // reacts to the new library snapshot.
    registerCustomTracks(library);
    const changed = setCloudTrackUrls(
      library.map((row) => ({ trackId: row.trackId, url: row.url })),
    );
    // A no-choice device is sitting on the bundled loop until the real master
    // is known — restart it once, and only when the set of masters changed.
    if (changed && lastCount.current !== library.length) {
      getAmbientEngine().refreshDefaultSource();
    }
    lastCount.current = library.length;
  }, [library]);

  return library;
}
