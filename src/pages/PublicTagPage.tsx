import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Link, useParams, useSearchParams } from "react-router";
import { CircleHelp, Loader2 } from "lucide-react";
import { DropGrid } from "@/components/archive/DropGrid";
import { DropDialog } from "@/components/archive/DropDialog";
import { GuestDrop } from "@/lib/drops";
import { type Post } from "@/components/archive/DropGrid";
import { Id } from "@/convex/_generated/dataModel";
import { motion } from "framer-motion";
import { Link as RouterLink } from "react-router";


// Public guest drops are not real Convex `posts` rows, but we render them
// through the same grid/dialog components. We build a compatible Post shape
// here so the existing UI works for guests without any account.
function asPost(d: GuestDrop): Post {
  const a = d.attachment;
  return {
    _id: d._id as unknown as Id<"posts">,
    _creationTime: d.createdAt,
    ownerId: "placeholder" as unknown as Id<"users">,
    ownerTag: d.toTag,
    fileName: a?.fileName ?? "drop",
    mime: a?.mime ?? "application/octet-stream",
    caption: d.body,
    originalSize: a?.originalSize ?? 0,
    compressedSize: a?.compressedSize ?? 0,
    thumb: a?.thumb,
    storageId: a?.storageId as Id<"_storage"> | undefined,
    payload: a?.payload,
    pinHash: a?.pinHash,
    onDeviceOnly: a?.onDeviceOnly ?? false,
    reserved: false,
    createdAt: d.createdAt,
    mine: false,
  };
}

/**
 * Public tag page (Section 6, points 41–45):
 *   /public/:tag
 *
 * A guest (no login) can view, preview, and download public guest drops for a
 * tag. PIN-locked drops are shown but their payload is not downloadable without
 * the PIN (kept on the uploader's device).
 */
export default function PublicTagPage() {
  const { tag = "" } = useParams<{ tag: string }>();
  const [params] = useSearchParams();
  const normalized = tag.startsWith("@") ? tag : `@${tag}`;
  const qTag = params.get("tag") ?? normalized;

  const drops = useQuery(
    api.guestDrops.listByTag,
    qTag.startsWith("@") && qTag.length >= 3 ? { tag: qTag } : "skip",
  );

  const selected =
    typeof window !== "undefined" && params.get("open") ? params.get("open") : null;

  const postForDialog =
    selected && drops
      ? (drops.find((d) => d._id === selected) as GuestDrop | undefined)
      : undefined;

  return (
    <div className="relative min-h-dvh overflow-x-clip bg-background text-foreground">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-50" />
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[26rem] w-[48rem] -translate-x-1/2 rounded-full bg-primary/10 blur-[120px]" />

      <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Link to="/" className="flex items-center gap-2.5">
          <img
            src="/the-archive-badge.svg"
            alt="The Archive"
            className="size-9 rounded-xl"
          />
          <span className="text-lg font-black tracking-tight">
            The <span className="neon-cyan text-primary">Archive</span>
          </span>
        </Link>              <RouterLink
                to="/"
                className="font-mono text-xs text-muted-foreground transition-colors hover:text-primary"
              >
                back to the drop zone →
              </RouterLink>
      </header>

      <section className="relative z-10 mx-auto max-w-6xl px-5 pb-20 pt-14">
        <div className="mx-auto max-w-3xl text-center">
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="mx-auto mb-5 w-fit rounded-full border border-primary/30 bg-primary/5 px-3 py-1 font-mono text-[11px] tracking-[0.25em] text-primary uppercase"
          >
            public guest vault · no account
          </motion.p>
          <motion.h1
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-4xl font-black leading-[1.05] tracking-tight sm:text-6xl"
          >
            drops for{" "}
            <span className="text-gradient-neon">{qTag || "…"}</span>
          </motion.h1>
          <p className="mx-auto mt-4 max-w-xl text-balance text-sm leading-7 text-muted-foreground sm:text-base">
            Guests can preview and download these files without signing in.
            PIN-locked drops stay encrypted — only the uploader's device can
            open them.
          </p>

          {/* Public guest search */}
          <div className="mt-8 flex flex-col items-center gap-3">
            <div className="w-full max-w-sm rounded-xl border border-border bg-muted/30 px-3 py-2">
              <input
                value={qTag}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v.startsWith("@") || v === "") {
                    window.history.replaceState(
                      null,
                      "",
                      `/public/${encodeURIComponent(v)}`,
                    );
                  }
                }}
                placeholder="@any public tag"
                className="min-w-0 flex-1 bg-transparent outline-none font-mono text-sm placeholder:text-muted-foreground"
              />
              <div className="mt-0.5 flex items-center justify-end gap-2">
                <RouterLink
                  to={`/public/${encodeURIComponent(normalized)}`}
                  className="font-mono text-[10px] text-muted-foreground hover:text-primary"
                >
                  clear
                </RouterLink>
              </div>
            </div>
            <p className="text-center font-mono text-[10px] text-muted-foreground">
              Any tag, any device — type to fetch the public guest drops.
            </p>
          </div>
        </div>

        {/* State */}
        {drops === undefined ? (
          <div className="mx-auto mt-8 flex h-40 items-center justify-center">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : drops.length === 0 ? (
          <div className="mx-auto mt-10 flex flex-col items-center gap-3 text-center">
            <CircleHelp className="size-8 text-muted-foreground/60" />
            <p className="text-sm font-medium">No public guest drops yet</p>
            <p className="max-w-xs text-xs text-muted-foreground">
              This tag hasn't received any public drops, or it doesn't have a
              Nina inbox yet. Try the{" "}
              <RouterLink
                to="/"
                className="text-primary hover:underline"
              >
                drop zone
              </RouterLink>{" "}
              to send the first one.
            </p>
          </div>
        ) : (
          <div className="mx-auto mt-8 max-w-5xl">
            <div className="mb-3 flex items-center justify-between">
              <p className="font-mono text-[11px] text-muted-foreground">
                {drops.length} public drop{drops.length !== 1 ? "s" : ""}
              </p>
              <p className="font-mono text-[11px] text-muted-foreground">
                preview · download · no login
              </p>
            </div>
    <DropGrid
      posts={drops.map((d) => asPost(d))}
      onSelect={(post) => {
                const params = new URLSearchParams(window.location.search);
                params.set("open", post._id);
                window.history.replaceState(null, "", `?${params}`);
              }}
            />

            {postForDialog ? (
              <PublicDropDialog drop={postForDialog} />
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * Public dialog — guest preview + download. PIN-locked drops show the unlock
 * input but the payload stays non-downloadable without the hash-revealed file
 * (kept on Device A). Public unencrypted drops download directly.
 */
function PublicDropDialog({ drop }: { drop: GuestDrop }) {
  return (
    <DropDialog
      post={asPost(drop)}
      onClose={() => {
        window.history.replaceState(null, "", window.location.pathname);
      }}
    />
  );
}
