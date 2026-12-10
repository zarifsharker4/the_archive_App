import { useQuery } from "convex/react";
import { Link } from "react-router";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { isOwnerEmail, isOwnerTag } from "@/lib/owner";
import {
  Bot,
  Brain,
  ChevronRight,
  Clock3,
  Clapperboard,
  FolderLock,
  NotebookPen,
  Shield,
  Sparkles,
  Terminal,
  Wand2,
} from "lucide-react";

/**
 * Workspace — the fifth bottom-nav tab.
 *
 * It gathers the making/editing tools that used to be scattered across the rail
 * and The Grid: Archive Studio, Cerebro Studio, the Z Code terminal and the
 * supporting utilities. Every entry points at a mounted route.
 */

const TOOLS = [
  {
    to: "/dashboard/tools/studio",
    label: "Archive Studio",
    note: "Files, PDFs, conversions and share-ready exports",
    icon: Wand2,
  },
  {
    to: "/dashboard/tools/cerebro",
    label: "Cerebro Studio",
    note: "Frame-accurate video, audio, text and overlay editing",
    icon: Clapperboard,
  },
  {
    to: "/dashboard/tools/zcode",
    label: "Z Code",
    note: "Free terminal for every account · Harrington add-on",
    icon: Terminal,
  },
  {
    to: "/dashboard/tools/notebook",
    label: "Notebook",
    note: "Notes, voice dictation and AI cleanup",
    icon: NotebookPen,
  },
  {
    to: "/dashboard/ai",
    label: "AI Hub",
    note: "Archive AI · Henderson AI · Harrington AI",
    icon: Bot,
  },
  {
    to: "/dashboard/tools/shield",
    label: "Stego Shield",
    note: "Hide a payload inside an ordinary image",
    icon: Shield,
  },
  // Vecna's Clock moved here from The Grid: custom timers, background music
  // and the focus barrier that seals rooms such as Zcode while it runs.
  {
    to: "/dashboard/tools/vecna-clock",
    label: "Vecna's Clock",
    note: "Custom timer · background music · focus barrier",
    icon: Clock3,
  },
  // The Vault sits directly below the Workspace tools: device-local, PIN- and
  // biometric-locked files that never leave this device.
  // Learn sits above the Vault: Morse and chess with a coach, 20 coins/day.
  {
    to: "/dashboard/learn",
    label: "Learn",
    note: "Morse code and chess with a coach · 20 coins/day",
    icon: Brain,
  },
  {
    to: "/dashboard/vault",
    label: "Vault",
    note: "PIN, fingerprint or face locked · files stay on this device",
    icon: FolderLock,
  },
] as const;

export function WorkspaceHub() {
  const { user } = useAuth();
  // Learn is Master Owner only: no tile, no route listing for anyone else.
  const me = useQuery(api.referrals.me);
  const isMaster = isOwnerTag(user?.tag) || isOwnerEmail(user?.email) || !!me?.isOwner;
  const tools = TOOLS.filter((tool) => tool.to !== "/dashboard/learn" || isMaster);
  return (
    <div className="mx-auto w-full max-w-4xl pb-6">
      <header className="mb-4">
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
          <Sparkles className="size-5 text-primary" /> Workspace
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Your making tools: studios, the terminal, the Notebook and Vecna's Clock.
        </p>
      </header>

      <div className="grid gap-2 sm:grid-cols-2">
        {tools.map(({ to, label, note, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="group flex items-center gap-3 rounded-2xl border border-border p-3 transition-colors hover:border-primary/60 hover:bg-primary/5"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
              <Icon className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold">{label}</span>
              <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                {note}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-primary" />
          </Link>
        ))}
      </div>
    </div>
  );
}
