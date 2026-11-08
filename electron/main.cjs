"use strict";

/**
 * The Archive — Electron desktop shell (Windows / macOS / Linux).
 *
 * The renderer is the same `dist/` bundle the APK and IPA ship, served over a
 * privileged custom scheme instead of `file://`:
 *
 *   • `file://` cannot serve the app's absolute `/assets/…` URLs or let
 *     BrowserRouter keep `/dashboard/messages` in the address bar — every
 *     internal link would 404 or resolve to a filesystem path.
 *   • `archive://` is registered as a *standard + secure* origin, so history,
 *     fetch, localStorage and relative URLs behave exactly like http, and the
 *     whole app runs from the local disk with the network switched off.
 *
 * `electron/preload.cjs` exposes a narrow `window.archiveDesktop` bridge (the
 * menu-command bus and zoom); the renderer never gets Node access.
 */

const { app, BrowserWindow, Menu, ipcMain, protocol, shell } = require("electron");
const path = require("node:path");

const APP_NAME = "The Archive";
const APP_SCHEME = "archive";
const APP_HOST = "bundle";
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

// Themes, Music, UI & Scaling Presets: the packaged renderer starts a vault track from a
// real click, but Chromium still applies its autoplay policy to the media
// element after a source swap. This switch only governs the app's own window;
// it is applied before `app.ready` so it takes effect on the first document.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

// The offline file server lives next door in a module with no Electron
// imports, so `scripts/verify-native.ts` can test its behaviour directly.
const { serveArchive } = require("./serve-archive.cjs");

// Must run before `app.ready`: a standard scheme is what makes the address
// bar, history API and origin checks treat `archive://bundle` like https.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: false,
    },
  },
]);

const isMac = process.platform === "darwin";

/** Forwards a renderer command (see src/lib/native-bridge.ts). */
function command(win, name) {
  return () => {
    if (win && !win.isDestroyed()) win.webContents.send("menu", name);
  };
}

/**
 * The native application menu.
 *
 * It owns every accelerator on the desktop shell — the renderer deliberately
 * does not register its own when `window.archiveDesktop` exists, so a
 * keystroke is handled exactly once no matter where focus sits.
 */
function buildMenu(win) {
  const send = command(win);
  const template = [
    ...(isMac ? [{ role: "appMenu" }] : []),
    {
      label: "File",
      submenu: [
        { label: "New Drop", accelerator: "CmdOrCtrl+N", click: send("new-drop") },
        { type: "separator" },
        {
          label: "Reload",
          accelerator: "CmdOrCtrl+R",
          click: () => {
            if (win && !win.isDestroyed()) win.webContents.reloadIgnoringCache();
          },
        },
        ...(isMac
          ? []
          : [{ type: "separator" }, { role: "quit", label: "Exit" }]),
      ],
    },
    {
      // Clipboard commands use Electron's built-in roles, which reach the
      // focused field no matter which window has focus — something
      // `document.execCommand` cannot do from a menu click.
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Toggle Navigation Rail",
          accelerator: "CmdOrCtrl+B",
          click: send("toggle-rail"),
        },
        {
          label: "Toggle Chat Rail",
          accelerator: "CmdOrCtrl+Shift+B",
          click: send("toggle-chat"),
        },
        { type: "separator" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "resetZoom" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Go",
      submenu: [
        {
          label: "The Grid",
          accelerator: "CmdOrCtrl+1",
          click: send("go-dashboard"),
        },
        {
          label: "Direct Messages",
          accelerator: "CmdOrCtrl+2",
          click: send("go-messages"),
        },
        {
          label: "Reserve",
          accelerator: "CmdOrCtrl+3",
          click: send("go-reserve"),
        },
        // Community is hidden from every navigation surface while it is listed
        // in src/lib/module-visibility.ts. The `go-community` handler remains
        // wired in DesktopMenubar, so restoring the module also restores it here.
        { type: "separator" },
        { label: "Themes, Music, UI & Scaling Presets", click: send("go-themes") },
        { label: "Profile", click: send("go-profile") },
        {
          label: "Settings",
          accelerator: "CmdOrCtrl+,",
          click: send("go-settings"),
        },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Keyboard Shortcuts",
          accelerator: "CmdOrCtrl+/",
          click: send("shortcuts"),
        },
        { label: "About The Archive", click: send("about") },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024, // the desktop layout's own breakpoint (see use-platform)
    minHeight: 640,
    backgroundColor: "#000000",
    show: false,
    title: APP_NAME,
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // Background audio must keep playing (and Media Session position must
      // keep advancing) after the window is minimised; Chromium otherwise
      // throttles timers and media in a hidden window.
      backgroundThrottling: false,
    },
  });

  // A renderer that never signals `ready-to-show` (failed bundle load, GPU
  // reset) would otherwise leave an invisible, running window forever.
  const revealTimer = setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  }, 4000);

  mainWindow.once("ready-to-show", () => {
    clearTimeout(revealTimer);
    mainWindow.show();
  });
  mainWindow.on("closed", () => {
    clearTimeout(revealTimer);
    mainWindow = null;
  });

  buildMenu(mainWindow);
  mainWindow.loadURL(`${APP_ORIGIN}/index.html`);
  return mainWindow;
}

// ── Renderer-facing IPC (see electron/preload.cjs) ─────────────────────────
ipcMain.on("archive:versions", (event) => {
  event.returnValue = {
    app: app.getVersion(),
    electron: process.versions.electron || "",
    chrome: process.versions.chrome || "",
    node: process.versions.node || "",
  };
});

ipcMain.on("archive:zoom", (event, factor) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const value = Number(factor);
  if (!Number.isFinite(value)) return;
  win.webContents.setZoomFactor(Math.min(3, Math.max(0.5, value)));
});

ipcMain.on("archive:open-external", (_event, url) => {
  // Only ever hand http(s) to the OS browser — never a custom scheme.
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    void shell.openExternal(url);
  }
});

app.setAppUserModelId("com.thearchive.app");

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    protocol.handle(APP_SCHEME, (request) => serveArchive(request));

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });

    app.on("web-contents-created", (_event, contents) => {
      // No popup windows: links to somewhere else open in the OS browser.
      contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
        return { action: "deny" };
      });
      contents.on("will-navigate", (event, url) => {
        if (url.startsWith(`${APP_ORIGIN}/`)) return; // SPA route change
        event.preventDefault();
        if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
      });
    });

    createWindow();
  });

  app.on("window-all-closed", () => {
    if (!isMac) app.quit();
  });
}

