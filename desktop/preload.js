const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("todoApi", {
  invoke: (method, ...args) => ipcRenderer.invoke("rpc", method, ...args),
  resize: (width, height) => ipcRenderer.invoke("window:resize", width, height),
  minimize: () => ipcRenderer.invoke("window:minimize"),
  hide: () => ipcRenderer.invoke("window:hide"),
  quit: () => ipcRenderer.invoke("window:quit"),
  setTopmost: (value) => ipcRenderer.invoke("window:topmost", value),
  setFolded: (value) => ipcRenderer.invoke("window:folded", value),
  onFolded: (callback) => ipcRenderer.on("folded-changed", (_event, value) => callback(value)),
  openSettings: () => ipcRenderer.invoke("window:open-settings"),
  openManager: () => ipcRenderer.invoke("window:open-manager"),
  openNote: (itemId) => ipcRenderer.invoke("window:open-note", itemId),
  pickNoteImage: () => ipcRenderer.invoke("note:pick-image"),
  pickThemeImage: () => ipcRenderer.invoke("theme:pick-image"),
  onMainFocus: (callback) => ipcRenderer.on("note:main-focus", () => callback()),
  closeWindow: () => ipcRenderer.invoke("window:close"),
  onStateChanged: (callback) => ipcRenderer.on("state-changed", (_event, state) => callback(state)),
  openExternal: (url) => ipcRenderer.invoke("app:open-external", url),
  getPlatform: () => process.platform,
});
