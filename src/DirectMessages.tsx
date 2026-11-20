import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useNavigate } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";

/** Cerebro screen for `/dashboard/messages` and `/dashboard/messages/:tag`.
 *
 * Bare, dependency-free view driven by the Convex `messages` table. The UI is
 * intentionally retro terminalscript: list tiles, mono type, and a header.
 * "Cerebro" is the product name for direct messages — one-to-one, and the
 * threads listed here are only ever real @tag conversations (Hellfire groups
 * live in the chat panel).
 */
export function DirectMessages() {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const threads = useQuery(api.messages.listConversations);
  const me = useQuery(api.users.currentUser);

  if (threads === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <div className="animate-pulse text-sm text-muted-foreground">Reading Cerebro…</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col pb-2">
      <header className="flex items-center justify-between border-b border-border/70 px-3 py-2">
        <div className="flex items-center gap-2 font-mono text-sm">
          <span className="text-primary">CEREBRO</span>
          <span className="text-muted-foreground">/</span>
          <span className="font-medium">Threads</span>
        </div>
        <span className="font-mono text-[11px] text-muted-foreground">
          {isAuthenticated ? `signed in as ${me?.tag ?? "account"}` : "signed out"}
        </span>
      </header>

      <main className="flex-1 space-y-2 overflow-y-auto px-3">
        {threads.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm text-muted-foreground">No Cerebro threads yet.</p>
            <p className="mt-1 font-mono text-[11px] text-muted-foreground">
              Message a @tag and the thread will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {threads.map((t) => (
              <button
                key={t.otherId}
                onClick={() => navigate(`/dashboard/messages/${t.otherTag}`)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl border border-border/60 px-3 py-2 text-left transition-colors",
                  "hover:border-primary/50",
                  t.unread && "border-primary/50 bg-primary/5",
                )}
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                  {t.otherImage ? (
                    <img src={t.otherImage} alt="" className="size-9 rounded-lg object-cover" />
                  ) : (
                    <span className="flex size-9 items-center justify-center">
                      <span className="font-bold text-sm">{t.otherTag?.[0] ?? "?"}</span>
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-semibold">{t.otherTag}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {t.unread ? "· unread" : ""}
                    </span>
                  </div>
                  <p className="truncate font-mono text-[12px] text-muted-foreground">
                    {t.lastText ? t.lastText.substring(0, 80) : (t.lastFileName ?? "attachment")}
                  </p>
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  {new Date(t.lastAt).toLocaleString()}
                </div>
              </button>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
