import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { Download, Store, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * Cerebro's community template marketplace.
 *
 * Browse → preview the recipe → apply it to the timeline, or publish the
 * current edit as a template other members can start from. Templates carry the
 * *structure* of an edit (tracks, trims, grades, matte, effects) and never the
 * media: object URLs point at the author's device, so applying a template to
 * your own footage is the intended workflow.
 */
interface CerebroMarketplaceProps {
  /** Serialise the current timeline; called only when publishing. */
  getPayload: () => string;
  /** Replace the timeline with a template's clips. */
  onApply: (payload: string) => void;
}

export function CerebroMarketplace({ getPayload, onApply }: CerebroMarketplaceProps) {
  const { user } = useAuth();
  const [tab, setTab] = useState<"browse" | "mine" | "publish">("browse");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const community = useQuery(api.cerebroTemplates.list, { limit: 30 });
  const mine = useQuery(api.cerebroTemplates.mine, {});
  const publishTemplate = useMutation(api.cerebroTemplates.publish);
  const removeTemplate = useMutation(api.cerebroTemplates.remove);
  const recordUse = useMutation(api.cerebroTemplates.recordUse);

  const rows = tab === "mine" ? mine : community;
  const loading = rows === undefined;

  const apply = async (id: string, payload: string, templateName: string) => {
    try {
      onApply(payload);
      await recordUse({ id: id as never });
      toast.success(`“${templateName}” applied to the timeline`);
      setPreviewId(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not apply that template.");
    }
  };

  const publish = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const result = await publishTemplate({
        name: name.trim(),
        description: description.trim(),
        payload: getPayload(),
      });
      toast.success(`Published “${name.trim()}” · ${result.clipCount} clips`);
      setName("");
      setDescription("");
      setTab("mine");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not publish that template.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await removeTemplate({ id: id as never });
      toast.success("Template deleted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete that template.");
    }
  };

  const cards = (
    <div className="grid gap-2 sm:grid-cols-2">
      {(rows ?? []).map((row) => {
        const open = previewId === row.id;
        return (
          <article
            key={row.id}
            className={cn(
              "rounded-xl border bg-background/50 p-3 transition-colors",
              open ? "border-primary/60" : "border-border hover:border-primary/40",
            )}
          >
            <div className="flex items-start gap-2">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-primary/30 bg-primary/10 text-primary">
                <Store className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{row.name}</p>
                <p className="truncate font-mono text-[10px] text-muted-foreground">
                  {row.authorTag} · {row.clipCount} clips · {row.uses} uses
                </p>
              </div>
              {row.mine && (
                <button
                  type="button"
                  onClick={() => void remove(row.id)}
                  className="cursor-pointer rounded-md border border-border p-1 text-muted-foreground hover:border-destructive/50 hover:text-destructive"
                  aria-label={`Delete ${row.name}`}
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </div>
            {row.description && (
              <p className="mt-2 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                {row.description}
              </p>
            )}
            <div className="mt-2 flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPreviewId(open ? null : row.id)}
                aria-expanded={open}
              >
                {open ? "Hide" : "Preview"}
              </Button>
              <Button
                size="sm"
                className="glow-cyan"
                onClick={() => void apply(row.id, row.payload, row.name)}
              >
                <Download className="size-3.5" /> Apply
              </Button>
            </div>
            {open && (
              <pre className="mt-2 max-h-32 overflow-auto rounded-lg border border-border bg-black/50 p-2 font-mono text-[9px] leading-4 text-muted-foreground">
                {describePayload(row.payload)}
              </pre>
            )}
          </article>
        );
      })}
      {!loading && (rows ?? []).length === 0 && (
        <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          {tab === "mine"
            ? "You have not published a template yet."
            : "No community templates yet — be the first."}
        </p>
      )}
      {loading && (
        <p className="p-3 font-mono text-[11px] text-muted-foreground">loading…</p>
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-sm font-bold">
          <Store className="size-4 text-primary" /> Template marketplace
        </span>
        <div className="flex gap-1">
          {(["browse", "mine", "publish"] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className={cn(
                "cursor-pointer rounded-lg border px-2 py-1 font-mono text-[10px] uppercase tracking-wide transition-colors",
                tab === id
                  ? "border-primary/60 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {id === "browse" ? "Community" : id === "mine" ? "My uploads" : "Publish"}
            </button>
          ))}
        </div>
        <Badge variant="outline" className="ml-auto font-mono text-[9px]">
          structure only · no media uploads
        </Badge>
      </div>

      {tab === "publish" ? (
        <div className="rounded-xl border border-border bg-background/50 p-3">
          {!user ? (
            <p className="text-xs text-muted-foreground">
              Sign in to publish your timeline as a community template.
            </p>
          ) : (
            <div className="space-y-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Template name (e.g. Hawkins Cold Open)"
                aria-label="Template name"
                maxLength={60}
                className="w-full rounded-lg border border-border bg-input/60 px-2.5 py-1.5 text-xs outline-none focus:border-primary"
              />
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What is this look for? (optional)"
                aria-label="Template description"
                maxLength={280}
                rows={2}
                className="w-full resize-none rounded-lg border border-border bg-input/60 px-2.5 py-1.5 text-xs outline-none focus:border-primary"
              />
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => void publish()} disabled={!name.trim() || busy}>
                  <Upload className="size-3.5" /> {busy ? "Publishing…" : "Publish current edit"}
                </Button>
                <span className="font-mono text-[10px] text-muted-foreground">
                  tracks, trims, grades & effects — media stays on your device
                </span>
              </div>
            </div>
          )}
        </div>
      ) : (
        cards
      )}
    </div>
  );
}

/** Human-readable preview of a template payload. */
function describePayload(payload: string): string {
  try {
    const parsed = JSON.parse(payload) as {
      clips?: { track?: string; name?: string; duration?: number }[];
    };
    const clips = parsed.clips ?? [];
    return clips
      .slice(0, 12)
      .map(
        (clip) =>
          `${clip.track ?? "video"} · ${clip.name ?? "clip"} · ${Math.round(
            ((clip.duration ?? 0) / 30) * 10,
          ) / 10}s`,
      )
      .join("\n");
  } catch {
    return "unreadable payload";
  }
}
