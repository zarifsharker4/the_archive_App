"use strict";

/**
 * The only bridge between the sandboxed renderer and the desktop shell.
 *
 * It deliberately exposes four things and nothing else — no Node, no ipc
 * surface, no arbitrary channel. Everything here matches the shape declared
 * for `window.archiveDesktop` in `src/lib/platform.ts`.
 */

const { contextBridge, ipcRenderer } = require("electron");

/** Renderer-side subscribers of the native application menu. */
const menuListeners = new Set();

ipcRenderer.on("menu", (_event, command) => {
  if (typeof command !== "string") return;
  for (const listener of Array.from(menuListeners)) {
    try {
      listener(command);
    } catch {
      // One failing handler must never stop the rest of the menu bus.
    }
  }
});

/** Build identity, merged over the local fallbacks if IPC is unavailable. */
let versions = {
  app: "",
  electron: process.versions.electron || "",
  chrome: process.versions.chrome || "",
  node: process.versions.node || "",
};

try {
  const fromMain = ipcRenderer.sendSync("archive:versions");
  if (fromMain && typeof fromMain === "object") {
    versions = { ...versions, ...fromMain };
  }
} catch {
  // The dialog still renders — it just shows "version unavailable offline".
}

contextBridge.exposeInMainWorld("archiveDesktop", {
  kind: "electron",
  versions,
  onMenuCommand(listener) {
    if (typeof listener !== "function") return undefined;
    menuListeners.add(listener);
    return () => menuListeners.delete(listener);
  },
  setZoom(factor) {
    ipcRenderer.send("archive:zoom", Number(factor));
  },
  openExternal(url) {
    ipcRenderer.send("archive:open-external", String(url));
  },
});
