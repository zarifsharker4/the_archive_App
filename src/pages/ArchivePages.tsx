import { AppShell } from "@/components/archive/AppShell";
import { DropDialog } from "@/components/archive/DropDialog";
import { GridHub } from "@/components/archive/GridHub";
import { DropGrid, type Post } from "@/components/archive/DropGrid";
import { ChatPanel } from "@/components/archive/ChatPanel";
import { GhostInbox } from "@/components/archive/GhostInbox";
import { ProfileView } from "@/components/archive/ProfileView";
import { ReserveView } from "@/components/archive/ReserveView";
import { SlideToPdf } from "@/components/archive/SlideToPdf";
import { useComposer } from "@/components/archive/composer-context";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useQuery } from "convex/react";
import { Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";

// Authenticated The Archive shell (onboarding gate + composer + nav).
export function AppDashboard() {
  return <AppShell />;
}

// ── The Grid (formerly The Feed) ────────────────────────────────────────────
export function FeedPage() {
  const { openComposer } = useComposer();
  const { user } = useAuth();
  const feed = useQuery(api.posts.listFeed);
  const [selected, setSelected] = useState<Post | null>(null);

  const profileTo = user?.tag
    ? `/dashboard/u/${encodeURIComponent(user.tag)}`
    : "/dashboard/settings";

  return (
    <div className="px-4 py-6 sm:px-6">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black tracking-tight sm:text-2xl">
            The <span className="neon-cyan text-primary">Grid</span>
          </h1>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            {feed === undefined
              ? "syncing…"
              : `${feed.length} live drop${feed.length === 1 ? "" : "s"} · universal cloud storage`}
          </p>
        </div>
        <Button onClick={() => openComposer()} className="font-semibold">
          <Sparkles className="size-4" /> Drop a file
        </Button>
      </header>

      {/* Every top-level action as a responsive grid button, with the square
          "The Feed" tile opening the upload / sharing hub. */}
      <GridHub />

      {feed === undefined ? (
        <div className="flex h-64 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : feed.length === 0 ? (
        <Empty className="rounded-2xl border border-dashed border-border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Sparkles className="size-6 text-primary" />
            </EmptyMedia>
            <EmptyTitle>The Grid is empty</EmptyTitle>
            <EmptyDescription>
              Be the first to drop a file. Everything compresses in-browser and
              is stored in the cloud so any device can retrieve it.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => openComposer()} className="font-semibold">
              <Sparkles className="size-4" /> New Drop
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <DropGrid posts={feed} onSelect={setSelected} />
      )}

      <DropDialog post={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

// ── Messages ────────────────────────────────────────────────────────────────
export function MessagesPage() {
  const { tag } = useParams();
  // Desktop renders chat side-by-side in the right rail, so the center route
  // only shows on mobile — except for /messages/:tag deep links.
  return (
    <div className={tag ? "" : "lg:hidden"}>
      <ChatPanel variant="page" initialTag={tag ?? null} />
    </div>
  );
}

// ── Profile (@tag) ──────────────────────────────────────────────────────────
export function ProfilePage() {
  const { tag = "" } = useParams();
  return <ProfileView tag={tag} />;
}

// ── Personal Reserve (#pin) ─────────────────────────────────────────────────
export function ReservePage() {
  return <ReserveView />;
}

// ── The Nina Project (direct messaging + anonymous ghost drops) ───────────
export function GhostInboxPage() {
  return <GhostInbox />;
}

// ── Slide → PDF studio ──────────────────────────────────────────────────────
export function PdfToolPage() {
  const { openComposer } = useComposer();
  return <SlideToPdf onSendToFeed={(file) => openComposer({ file })} />;
}
