import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Link, useParams } from "react-router";
import { DropDialog } from "@/components/archive/DropDialog";
import { QrShare } from "@/components/archive/QrShare";
import type { Post } from "@/components/archive/DropGrid";

/**
 * Drop detail view (Specification Section 6.3).
 *
 * The destination a tapped push notification resolves to: `/dashboard/drop/:id`.
 * Loads the single drop and opens it directly in the existing detail dialog, so
 * the follower can preview or download immediately.
 */
export function DropDetailPage() {
  const { postId } = useParams<{ postId: string }>();
  const valid = !!postId && /^[a-zA-Z0-9_]+$/.test(postId);
  const post = useQuery(
    api.posts.getByIdPublic,
    valid ? { id: postId as Id<"posts"> } : "skip",
  );

  if (!postId || !/^[a-zA-Z0-9_]+$/.test(postId)) {
    return (
      <div className="px-4 py-8">
        <p className="text-sm text-muted-foreground">That drop link is malformed.</p>
        <Link
          to="/dashboard"
          className="mt-3 inline-flex items-center gap-1.5 text-sm text-primary"
        >
          <ArrowLeft className="size-4" /> Back to the Grid
        </Link>
      </div>
    );
  }

  if (post === undefined) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (post === null) {
    return (
      <div className="px-4 py-8">
        <p className="text-sm text-muted-foreground">
          This drop is no longer available — it may have been burned, purged, or
          hidden.
        </p>
        <Link
          to="/dashboard"
          className="mt-3 inline-flex items-center gap-1.5 text-sm text-primary"
        >
          <ArrowLeft className="size-4" /> Back to the Grid
        </Link>
      </div>
    );
  }

  return (
    <div className="px-4 py-6">
      <Link
        to="/dashboard"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
      >
        <ArrowLeft className="size-4" /> Back to the Grid
      </Link>
      {/* Section 4: scannable QR for this drop's share link. Rendered above the
          dialog so the code stays reachable once the drop sheet is closed. */}
      <QrShare
        path={`/dashboard/drop/${post._id}`}
        label="Share this drop"
        className="mb-4"
      />
      <DropDialog
        post={post as Post}
        onClose={() => {
          window.history.replaceState(null, "", "/dashboard");
        }}
      />
    </div>
  );
}