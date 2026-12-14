import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Download, ShieldCheck } from "lucide-react";

/**
 * The download block at the very bottom of the web app.
 *
 * Both entries are ordinary links with a `download` attribute, so a phone
 * browser saves the file instead of opening it. The URLs point at the rolling
 * `apk-latest` release, which is overwritten by every new build, so the newest
 * file is always the one behind the same link.
 *
 * The Vecna entry is not rendered at all unless the server says the signed-in
 * account is the Dungeon Master: `api.downloads.links` returns `vecna: null`
 * for everyone else, so the URL never reaches their browser.
 */
export function DownloadFooter() {
  const links = useQuery(api.downloads.links, {});

  return (
    <section
      aria-label="Download the apps"
      className="mx-auto flex w-full max-w-2xl flex-col items-center gap-2 px-5 py-6 text-center"
    >
      <a
        href={links?.archive ?? "https://github.com/zarifsharker4/the_archive_App/releases/download/apk-latest/TheArchive-android.apk"}
        download="TheArchive-android.apk"
        rel="noopener"
        className="inline-flex items-center justify-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-primary/20"
      >
        <Download className="size-4" />
        Download The Archive APK
      </a>

      {links?.vecna && (
        <a
          href={links.vecna}
          download="Vecna-debug.apk"
          rel="noopener"
          className="inline-flex items-center justify-center gap-1.5 text-[11px] font-medium text-muted-foreground underline transition-colors hover:text-primary"
          title="Dungeon Master only"
        >
          <ShieldCheck className="size-3" />
          Download Vecna APK
        </a>
      )}

      <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground/70">
        android · newest build
      </p>
    </section>
  );
}

export default DownloadFooter;
