import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarShortcut,
  MenubarTrigger,
} from "@/components/ui/menubar";
import { useAuth } from "@/hooks/use-auth";
import { useComposer } from "@/components/archive/composer-context";
import { useDesktopMenu } from "@/hooks/use-platform";
import { isModuleHidden } from "@/lib/module-visibility";
import { getAppInfo, type AppInfo } from "@/lib/native-app";
import { applyZoom } from "@/lib/native-bridge";
import { CircleHelp, Grid3X3, PanelRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";

/**
 * The desktop GUI's top menu bar — the chrome that makes the browser bundle
 * feel like installed software on Windows, macOS and Linux.
 *
 * It renders only inside the desktop shell (the wrapper in `AppShell` hides it
 * below 1024px, where the mobile bottom bar takes over) and drives the same
 * command bus as Electron's native application menu, so `Ctrl+N` means "New
 * Drop" whether it arrived from the OS menu, an accelerator pressed with focus
 * in another window, or a click right here.
 *
 * Mount contract: must stay inside `ComposerProvider` + `BrowserRouter`, since
 * File → New Drop and every Go entry use them.
 */
interface DesktopMenubarProps {
  railCollapsed: boolean;
  chatOpen: boolean;
  onToggleRail: () => void;
  onToggleChat: () => void;
  /** Shell-level controls parked on the right of the bar (status, mute, lock). */
  actions?: ReactNode;
}

type DialogKind = "about" | "shortcuts" | null;

const isMac =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad/i.test(navigator.userAgent);/** `Mod` is ⌘ on macOS and Ctrl everywhere else — shown as typed, not both. */
const MOD = isMac ? "⌘" : "Ctrl";

/** `Mod+N` → `⌘N` (macOS) or `Ctrl+N` (Windows / Linux). */
function modLabel(keys: string): string {
  const label = keys.replace(/^Mod\+/, "");
  if (isMac) {
    return `⌘${label.replace(/^Shift\+/, "⇧").replace(/^Alt\+/, "⌥")}`;
  }
  return `Ctrl+${label}`;
}

/**
 * Editing helpers for the Edit menu.
 *
 * `document.execCommand` is deprecated but still the only synchronous way to
 * act on the element that owns the caret; it is what Chromium's own menus use.
 * Paste goes through the async clipboard API first because `execCommand("paste")`
 * is blocked outside a privileged (Electron) context.
 */
function activeEditable():
  | HTMLInputElement
  | HTMLTextAreaElement
  | HTMLElement
  | null {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el;
  if (el instanceof HTMLElement && el.isContentEditable) return el;
  return null;
}

function editCommand(command: "undo" | "redo" | "cut" | "copy" | "selectAll"): boolean {
  const target = activeEditable();
  if (!target) return false;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    target.focus();
  }
  return document.execCommand(command);
}

async function pasteCommand(): Promise<void> {
  const target = activeEditable();
  if (!target) return;
  try {
    const text = await navigator.clipboard.readText();
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? start;
      const setter = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(target),
        "value",
      )?.set;
      setter?.call(target, target.value.slice(0, start) + text + target.value.slice(end));
      const caret = start + text.length;
      target.setSelectionRange(caret, caret);
      // React tracks the native setter, so the input event is what makes the
      // controlled component re-render with the pasted text.
      target.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    if (target.isContentEditable) document.execCommand("insertText", false, text);
  } catch {
    // Clipboard permission denied (browser tab) — no silent failure needed:
    // the menu item simply did nothing, exactly like a disabled Paste.
  }
}

/** Reference table shown by Help → Keyboard Shortcuts (already display-ready). */
const SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: [MOD, "N"], label: "New drop" },
  { keys: [MOD, "R"], label: "Reload the app" },
  { keys: [MOD, "B"], label: "Show / hide the navigation rail" },
  { keys: [MOD, "Shift", "B"], label: "Show / hide the chat rail" },
  { keys: [MOD, "1"], label: "The Grid" },
  { keys: [MOD, "2"], label: "Direct messages" },
  { keys: [MOD, "3"], label: "Reserve" },
  { keys: [MOD, ","], label: "Settings" },
  { keys: [MOD, "+"], label: "Zoom in" },
  { keys: [MOD, "−"], label: "Zoom out" },
  { keys: [MOD, "0"], label: "Reset zoom" },
  { keys: [MOD, "/"], label: "This shortcuts list" },
];

export function DesktopMenubar({
  railCollapsed,
  chatOpen,
  onToggleRail,
  onToggleChat,
  actions,
}: DesktopMenubarProps) {
  const { openComposer } = useComposer();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);

  const profileTo = user?.tag
    ? `/dashboard/u/${encodeURIComponent(user.tag)}`
    : "/dashboard";

  // One handler table for every surface: the in-app menus above and Electron's
  // native application menu (relayed through src/lib/native-bridge).
  useDesktopMenu({
    "new-drop": () => openComposer(),
    reload: () => window.location.reload(),
    "zoom-in": () => applyZoom("in"),
    "zoom-out": () => applyZoom("out"),
    "zoom-reset": () => applyZoom("reset"),
    "go-dashboard": () => navigate("/dashboard"),
    "go-messages": () => navigate("/dashboard/messages"),
    "go-reserve": () => navigate("/dashboard/reserve"),
    "go-community": () => navigate("/dashboard/community"),
    "go-themes": () => navigate("/dashboard/themes"),
    "go-settings": () => navigate("/dashboard/settings"),
    "go-profile": () => navigate(profileTo),
    "toggle-rail": onToggleRail,
    "toggle-chat": onToggleChat,
    about: () => setDialog("about"),
    shortcuts: () => setDialog("shortcuts"),
  });

  useEffect(() => {
    let alive = true;
    getAppInfo()
      .then((value) => {
        if (alive) setInfo(value);
      })
      .catch(() => {
        /* identity is cosmetic — the menu still works without it */
      });
    return () => {
      alive = false;
    };
  }, []);

  const shellLabel =
    info === null
      ? ""
      : info.source === "electron"
        ? `Desktop · Electron ${info.version}`
        : info.source === "capacitor"
          ? `${info.name} · native ${info.build}`
          : "The Archive · web";

  return (
    <div
      className="archive-menubar flex h-10 shrink-0 items-center gap-1.5 border-b border-border/70 bg-sidebar/70 px-2"
      data-menubar=""
    >
      <Link
        to="/dashboard"
        aria-label="The Archive — dashboard"
        className="flex shrink-0 items-center gap-1.5 pr-1"
      >
        <img src="/the-archive-badge.svg" alt="" aria-hidden className="size-5 rounded-md" />
        <span className="hidden text-xs font-black tracking-tight xl:inline">
          The Archive
        </span>
      </Link>

      <Menubar className="h-7 gap-0.5 border-none bg-transparent p-0 shadow-none">
        <MenubarMenu>
          <MenubarTrigger
            data-menu-trigger
            className="cursor-default rounded px-2 py-1 text-xs font-medium data-[state=open]:bg-primary/12"
          >
            File
          </MenubarTrigger>
          <MenubarContent align="start" className="min-w-56">
            <MenubarItem onSelect={() => openComposer()}>
              New Drop
              <MenubarShortcut>{modLabel("Mod+N")}</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem onSelect={() => window.location.reload()}>
              Reload
              <MenubarShortcut>{modLabel("Mod+R")}</MenubarShortcut>
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        <MenubarMenu>
          <MenubarTrigger
            data-menu-trigger
            className="cursor-default rounded px-2 py-1 text-xs font-medium data-[state=open]:bg-primary/12"
          >
            Edit
          </MenubarTrigger>
          <MenubarContent align="start" className="min-w-56">
            <MenubarItem
              // Keep DOM focus in the field being edited, or the command
              // would land on the menu itself.
              onSelect={(event) => {
                event.preventDefault();
                editCommand("undo");
              }}
            >
              Undo
              <MenubarShortcut>{isMac ? "⌘Z" : "Ctrl+Z"}</MenubarShortcut>
            </MenubarItem>
            <MenubarItem
              onSelect={(event) => {
                event.preventDefault();
                editCommand("redo");
              }}
            >
              Redo
              <MenubarShortcut>{isMac ? "⌘⇧Z" : "Ctrl+Y"}</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem
              onSelect={(event) => {
                event.preventDefault();
                editCommand("cut");
              }}
            >
              Cut
              <MenubarShortcut>{isMac ? "⌘X" : "Ctrl+X"}</MenubarShortcut>
            </MenubarItem>
            <MenubarItem
              onSelect={(event) => {
                event.preventDefault();
                editCommand("copy");
              }}
            >
              Copy
              <MenubarShortcut>{isMac ? "⌘C" : "Ctrl+C"}</MenubarShortcut>
            </MenubarItem>
            <MenubarItem
              onSelect={(event) => {
                event.preventDefault();
                void pasteCommand();
              }}
            >
              Paste
              <MenubarShortcut>{isMac ? "⌘V" : "Ctrl+V"}</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem
              onSelect={(event) => {
                event.preventDefault();
                editCommand("selectAll");
              }}
            >
              Select All
              <MenubarShortcut>{isMac ? "⌘A" : "Ctrl+A"}</MenubarShortcut>
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        <MenubarMenu>
          <MenubarTrigger
            data-menu-trigger
            className="cursor-default rounded px-2 py-1 text-xs font-medium data-[state=open]:bg-primary/12"
          >
            View
          </MenubarTrigger>
          <MenubarContent align="start" className="min-w-60">
            <MenubarCheckboxItem
              checked={!railCollapsed}
              onCheckedChange={onToggleRail}
              onSelect={(event) => event.preventDefault()}
            >
              Navigation Rail
              <MenubarShortcut>{modLabel("Mod+B")}</MenubarShortcut>
            </MenubarCheckboxItem>
            <MenubarCheckboxItem
              checked={chatOpen}
              onCheckedChange={onToggleChat}
              onSelect={(event) => event.preventDefault()}
            >
              Chat Rail
              <MenubarShortcut>{modLabel("Mod+Shift+B")}</MenubarShortcut>
            </MenubarCheckboxItem>
            <MenubarSeparator />
            <MenubarItem onSelect={() => applyZoom("in")}>
              Zoom In
              <MenubarShortcut>{isMac ? "⌘+" : "Ctrl++"}</MenubarShortcut>
            </MenubarItem>
            <MenubarItem onSelect={() => applyZoom("out")}>
              Zoom Out
              <MenubarShortcut>{isMac ? "⌘-" : "Ctrl+-"}</MenubarShortcut>
            </MenubarItem>
            <MenubarItem onSelect={() => applyZoom("reset")}>
              Reset Zoom
              <MenubarShortcut>{isMac ? "⌘0" : "Ctrl+0"}</MenubarShortcut>
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        <MenubarMenu>
          <MenubarTrigger
            data-menu-trigger
            className="cursor-default rounded px-2 py-1 text-xs font-medium data-[state=open]:bg-primary/12"
          >
            Go
          </MenubarTrigger>
          <MenubarContent align="start" className="min-w-56">
            <MenubarItem onSelect={() => navigate("/dashboard")}>
              <Grid3X3 className="size-3.5" aria-hidden /> The Grid
              <MenubarShortcut>{modLabel("Mod+1")}</MenubarShortcut>
            </MenubarItem>
            <MenubarItem onSelect={() => navigate("/dashboard/messages")}>
              Direct Messages
              <MenubarShortcut>{modLabel("Mod+2")}</MenubarShortcut>
            </MenubarItem>
            <MenubarItem onSelect={() => navigate("/dashboard/reserve")}>
              Reserve
              <MenubarShortcut>{modLabel("Mod+3")}</MenubarShortcut>
            </MenubarItem>
            {!isModuleHidden("community") && (
              <MenubarItem onSelect={() => navigate("/dashboard/community")}>
                Community
                <MenubarShortcut>{modLabel("Mod+4")}</MenubarShortcut>
              </MenubarItem>
            )}
            <MenubarSeparator />
            <MenubarItem onSelect={() => navigate("/dashboard/themes")}>
              Themes, Music, UI & Scaling Presets
            </MenubarItem>
            <MenubarItem onSelect={() => navigate(profileTo)}>Profile</MenubarItem>
            <MenubarItem onSelect={() => navigate("/dashboard/settings")}>
              Settings
              <MenubarShortcut>{modLabel("Mod+,")}</MenubarShortcut>
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        <MenubarMenu>
          <MenubarTrigger
            data-menu-trigger
            className="cursor-default rounded px-2 py-1 text-xs font-medium data-[state=open]:bg-primary/12"
          >
            Help
          </MenubarTrigger>
          <MenubarContent align="start" className="min-w-52">
            <MenubarItem onSelect={() => setDialog("shortcuts")}>
              Keyboard Shortcuts
              <MenubarShortcut>{modLabel("Mod+/")}</MenubarShortcut>
            </MenubarItem>
            <MenubarItem onSelect={() => setDialog("about")}>About The Archive</MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {actions}
        <span
          className="hidden max-w-64 truncate font-mono text-[10px] text-muted-foreground xl:inline"
          title={shellLabel}
        >
          {shellLabel}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setDialog("shortcuts")}
          className="h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <PanelRight className="size-3.5" aria-hidden />
          <CircleHelp className="size-3.5" aria-hidden />
          Shortcuts
        </Button>
      </div>

      <Dialog open={dialog === "shortcuts"} onOpenChange={(open) => setDialog(open ? "shortcuts" : null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>
              Desktop shortcuts work in the installed app and in a browser tab.
            </DialogDescription>
          </DialogHeader>
          <ul className="grid gap-1.5">
            {SHORTCUTS.map((shortcut) => (
              <li
                key={shortcut.keys.join("+")}
                className="flex items-center justify-between gap-4 text-sm"
              >
                <span className="min-w-0 truncate text-muted-foreground">
                  {shortcut.label}
                </span>
                <KbdGroup className="shrink-0">
                  {shortcut.keys.map((part) => (
                    <Kbd key={part}>{part}</Kbd>
                  ))}
                </KbdGroup>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "about"} onOpenChange={(open) => setDialog(open ? "about" : null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <img src="/the-archive-badge.svg" alt="" aria-hidden className="size-7 rounded-lg" />
              {info?.name ?? "The Archive"}
            </DialogTitle>
            <DialogDescription>
              {shellLabel || "The Archive"}
              {info ? ` · build ${info.build}` : ""}
            </DialogDescription>
          </DialogHeader>
          <p className="text-xs leading-5 text-muted-foreground">
            Every asset, font, script and style in this build ships inside the
            binary — the app opens and runs with no network. Drops, messages and
            profiles sync through your Archive workspace when a connection is
            available, and queue locally until it returns.
          </p>
          <p className="font-mono text-[11px] text-muted-foreground">
            {info ? `v${info.version}` : "version unavailable offline"}
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
