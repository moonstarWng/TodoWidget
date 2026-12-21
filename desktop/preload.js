const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("todoApi", {
  invoke: (method, ...args) => ipcRenderer.invoke("rpc", method, ...args),
  resize: (width, height, x, y) =>
    ipcRenderer.invoke("window:resize", width, height, x, y),
  minimize: () => ipcRenderer.invoke("window:minimize"),
  hide: () => ipcRenderer.invoke("window:hide"),
  quit: () => ipcRenderer.invoke("window:quit"),
  setTopmost: (value) => ipcRenderer.invoke("window:topmost", value),
  setFolded: (value, width) => ipcRenderer.invoke("window:folded", value, width || 0),
  onFolded: (callback) => ipcRenderer.on("folded-changed", (_event, value) => callback(value)),
  openSettings: () => ipcRenderer.invoke("window:open-settings"),
  openThemeEditor: (payload) => ipcRenderer.invoke("window:open-theme-editor", payload),
  getThemePayload: () => ipcRenderer.invoke("theme:payload"),
  getSnapshot: () => ipcRenderer.invoke("state:snapshot"),
  getNoteActivation: () => ipcRenderer.invoke("note:activation"),
  onNoteActivate: (callback) => ipcRenderer.on("note:activate", (_event, payload) => callback(payload)),
  notifyReady: (name) => ipcRenderer.send("ui:ready", name),
  onThemePayload: (callback) => ipcRenderer.on("theme:payload", (_event, payload) => callback(payload)),
  openManager: () => ipcRenderer.invoke("window:open-manager"),
  openGantt: () => ipcRenderer.invoke("window:open-gantt"),
  openNote: (itemId) => ipcRenderer.invoke("window:open-note", itemId),
  pickNoteImage: () => ipcRenderer.invoke("note:pick-image"),
  pickNoteFile: () => ipcRenderer.invoke("note:pick-file"),
  pickNoteFolder: () => ipcRenderer.invoke("note:pick-folder"),
  statFiles: (paths) => ipcRenderer.invoke("files:stat", paths),
  openPath: (target) => ipcRenderer.invoke("app:open-path", target),
  showInFolder: (target) => ipcRenderer.invoke("app:show-in-folder", target),
  getFilePath: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch (err) {
      return "";
    }
  },
  viewImage: (relPath) => ipcRenderer.invoke("note:view-image", relPath),
  pasteNoteImage: () => ipcRenderer.invoke("note:paste-image"),
  pickThemeImage: () => ipcRenderer.invoke("theme:pick-image"),
  onMainFocus: (callback) => ipcRenderer.on("note:main-focus", () => callback()),
  notifyMainClick: () => ipcRenderer.invoke("notes:main-click"),
  closeWindow: () => ipcRenderer.invoke("window:close"),
  onStateChanged: (callback) => ipcRenderer.on("state-changed", (_event, state) => callback(state)),
  openExternal: (url) => ipcRenderer.invoke("app:open-external", url),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  getAiStatus: () => ipcRenderer.invoke("ai:status"),
  getAutostart: () => ipcRenderer.invoke("app:autostart-get"),
  setAutostart: (value) => ipcRenderer.invoke("app:autostart-set", value),
  checkUpdate: () => ipcRenderer.invoke("update:check"),
  downloadUpdate: () => ipcRenderer.invoke("update:download"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  onUpdateStatus: (callback) => ipcRenderer.on("update-status", (_event, status) => callback(status)),
  popupMenu: (items, position) => ipcRenderer.invoke("menu:popup", items, position),
  onMenuAction: (callback) => ipcRenderer.on("menu:action", (_event, id) => callback(id)),
  getPlatform: () => process.platform,
});
