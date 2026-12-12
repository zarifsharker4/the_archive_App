import { Copy, Check } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { isOwnerTag } from "@/lib/owner";
import { toast } from "sonner";
import { useState } from "react";

/**
 * TagCopy — privileged tag copy button.
 *
 * ONLY Dungeon Masters and Co-Owners can click to copy @usernames to clipboard.
 * Standard and guest users see a non-clickable tag indicator.
 *
 * Usage:
 *   <TagCopy tag="@zarif_sarker" />
 */

interface TagCopyProps {
  tag: string;
  className?: string;
  showIcon?: boolean;
}

export function TagCopy({ tag, className, showIcon = true }: TagCopyProps) {
  const { user } = useAuth();
  const [copied, setCopied] = useState(false);

  // Check if user is Dungeon Master or Co-Owner. `isOwnerTag` is
  // case-insensitive and tolerates a missing "@" — the previous literal
  // comparison ("Zarif_Sarker" with no "@") never matched a real stored tag.
  const isMaster = isOwnerTag(user?.tag);
  const isCoOwner = user?.isSecondaryOwner === true || user?.role === "secondary_owner";
  const canCopy = isMaster || isCoOwner;

  const handleCopy = async () => {
    if (!canCopy) return;
    try {
      await navigator.clipboard.writeText(tag);
      setCopied(true);
      toast.success("Tag copied!");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Copy failed");
    }
  };

  return (
    <span
      className={className}
      style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
    >
      {showIcon && (
        <span
          className={`cursor-pointer transition-colors hover:text-primary ${canCopy ? "opacity-100" : "opacity-0"}`}
          onClick={handleCopy}
          title={canCopy ? "Click to copy tag" : "Only owners can copy tags"}
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </span>
      )}
      <span
        className={`font-mono text-xs ${canCopy ? "cursor-pointer hover:underline" : "cursor-not-allowed"}`}
        onClick={canCopy ? handleCopy : undefined}
        title={canCopy ? "Click to copy tag" : "Only Dungeon Masters and Co-Owners can copy tags"}
      >
        {tag}
      </span>
    </span>
  );
}
