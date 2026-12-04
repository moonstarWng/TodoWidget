const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, shell,
  protocol, net, dialog } = require("electron");
const { autoUpdater } = require("electron-updater");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const fs = require("fs");
const path = require("path");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "todo-asset",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;

function broadcastUpdate(status) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("update-status", status);
  }
}

autoUpdater.on("update-available", (info) => {
  broadcastUpdate({ status: "available", version: info.version });
});
autoUpdater.on("update-not-available", (info) => {
  broadcastUpdate({ status: "latest", version: info.version });
});
autoUpdater.on("update-downloaded", (info) => {
  broadcastUpdate({ status: "downloaded", version: info.version });
});
autoUpdater.on("download-progress", (progress) => {
  broadcastUpdate({ status: "downloading", percent: Math.round(progress.percent) });
});
autoUpdater.on("error", (err) => {
  broadcastUpdate({ status: "error", message: err.message });
});

const REPO_ROOT = path.join(__dirname, "..");
const SHADOW_MARGIN = 16;
const MIN_CONTENT_W = 270;
const MIN_CONTENT_H = 220;
const DEFAULT_W = 275;
const DEFAULT_H = 473;

let mainWindow = null;
let settingsWindow = null;
let managerWindow = null;
let tray = null;
let rpc = null;
let dataDir = "";
const noteWindows = new Map();
const noteTimers = new Map();
let quitting = false;
let folded = false;
let saveTimer = null;

function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.map(String).join(" ")}`;
  console.log(line);
  try {
    const dir = app.getPath("userData");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "desktop.log"), line + "\n");
  } catch (err) {
    console.error("log failed", err);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class RpcClient {
  constructor(spec) {
    this.spec = spec;
    this.proc = null;
    this.buffer = "";
    this.nextId = 0;
    this.pending = new Map();
    this.stopping = false;
    this.restarts = 0;
  }

  start() {
    if (this.stopping) return;
    log("starting sidecar:", this.spec.command, this.spec.args.join(" "));
    this.proc = spawn(this.spec.command, this.spec.args, {
      cwd: this.spec.cwd,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => this.onData(chunk));
    this.proc.stderr.setEncoding("utf8");
    this.proc.stderr.on("data", (chunk) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim()) log("sidecar:", line);
      }
    });
    this.proc.on("error", (err) => log("sidecar spawn error:", err.message));
    this.proc.on("exit", (code, signal) => {
      log("sidecar exited:", code, signal);
      this.proc = null;
      for (const [, item] of this.pending) {
        clearTimeout(item.timer);
        item.reject(new Error("backend exited"));
      }
      this.pending.clear();
      if (!this.stopping) {
        this.restarts += 1;
        const delay = Math.min(5000, 500 * this.restarts);
        setTimeout(() => this.start(), delay);
      }
    });
  }

  onData(chunk) {
    this.buffer += chunk;
    let index = this.buffer.indexOf("\n");
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (line) this.handleLine(line);
      index = this.buffer.indexOf("\n");
    }
  }

  handleLine(line) {
    let message = null;
    try {
      message = JSON.parse(line);
    } catch (err) {
      log("bad sidecar json:", line.slice(0, 200));
      return;
    }
    const item = this.pending.get(message.id);
    if (!item) return;
    clearTimeout(item.timer);
    this.pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error));
    else item.resolve(message.result);
  }

  call(method, params = [], timeout = 30000) {
    if (!this.proc) return Promise.reject(new Error("backend not running"));
    const id = ++this.nextId;
    const payload = JSON.stringify({ id, method, params }) + "\n";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`backend timeout: ${method}`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(payload);
    });
  }

  stop() {
    this.stopping = true;
    if (this.proc) {
      try {
        this.proc.stdin.end();
      } catch (err) {
        log("sidecar stdin end failed:", err.message);
      }
      try {
        this.proc.kill();
      } catch (err) {
        log("sidecar kill failed:", err.message);
      }
      this.proc = null;
    }
  }
}

function backendSpec() {
  if (app.isPackaged) {
    const args = [];
    if (process.env.TODO_DB) args.push("--db", process.env.TODO_DB);
    if (process.env.TODO_CONF) args.push("--conf", process.env.TODO_CONF);
    return {
      command: path.join(process.resourcesPath, "backend", "todo-backend.exe"),
      args,
      cwd: process.resourcesPath,
    };
  }
  const python = process.env.TODO_PYTHON || "py";
  const args = ["-3", "-m", "todoweb.rpc"];
  if (process.env.TODO_DB) args.push("--db", process.env.TODO_DB);
  if (process.env.TODO_CONF) args.push("--conf", process.env.TODO_CONF);
  return { command: python, args, cwd: REPO_ROOT };
}

function parseGeom(geom) {
  const match = /^(\d+)x(\d+)\+(-?\d+)\+(-?\d+)$/.exec(String(geom || ""));
  if (!match) return null;
  return {
    width: Number(match[1]),
    height: Number(match[2]),
    x: Number(match[3]),
    y: Number(match[4]),
  };
}

function defaultPosition(width, height) {
  const area = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(area.x + area.width - width - 60),
    y: Math.round(area.y + 80),
  };
}

function contentBounds(bounds) {
  return {
    width: Math.max(1, bounds.width - SHADOW_MARGIN * 2),
    height: Math.max(1, bounds.height - SHADOW_MARGIN * 2),
    x: bounds.x + SHADOW_MARGIN,
    y: bounds.y + SHADOW_MARGIN,
  };
}

function saveGeometryNow() {
  if (!mainWindow) return;
  const b = contentBounds(mainWindow.getBounds());
  const geom = `${b.width}x${b.height}+${b.x}+${b.y}`;
  rpc.call("set_conf", [{ geom }]).catch((err) => log("save geom failed:", err.message));
}

function scheduleSaveGeometry() {
  if (folded || !mainWindow) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveGeometryNow, 500);
}

function applyFolded(value) {
  if (!mainWindow) return;
  const wasFolded = folded;
  if (value && !wasFolded) saveGeometryNow();
  folded = Boolean(value);
  const bounds = mainWindow.getBounds();
  if (folded) {
    scheduleSaveGeometry();
    const conf = mainWindow.__conf || {};
    const height = Math.max(24, Number(conf.folded_height) || 40);
    mainWindow.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: height + SHADOW_MARGIN * 2,
    });
  } else {
    const conf = mainWindow.__conf || {};
    const geom = parseGeom(conf.geom) || { width: DEFAULT_W, height: DEFAULT_H };
    mainWindow.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: geom.width + SHADOW_MARGIN * 2,
      height: geom.height + SHADOW_MARGIN * 2,
    });
  }
  if (!mainWindow.isDestroyed()) {
    mainWindow.webContents.send("folded-changed", folded);
  }
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function quitApp() {
  quitting = true;
  if (rpc) rpc.stop();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
  app.quit();
}

function createTray() {
  const iconPath = path.join(__dirname, "assets", "icon.png");
  let image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    log("tray icon missing:", iconPath);
    return;
  }
  image = image.resize({ width: 32, height: 32 });
  tray = new Tray(image);
  tray.setToolTip("待办清单");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "显示", click: showWindow },
    { type: "separator" },
    { label: "退出", click: quitApp },
  ]));
  tray.on("click", showWindow);
}

function createWindow(state) {
  const conf = state.conf || {};
  mainWindow = new BrowserWindow({
    width: SHADOW_MARGIN * 2 + DEFAULT_W,
    height: SHADOW_MARGIN * 2 + DEFAULT_H,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: Boolean(conf.topmost),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.__conf = conf;
  mainWindow.setMenuBarVisibility(false);
  mainWindow.setMenu(null);

  const geom = parseGeom(conf.geom) || { width: DEFAULT_W, height: DEFAULT_H };
  const foldedStart = Boolean(conf.collapsed);
  const height = foldedStart
    ? Math.max(24, Number(conf.folded_height) || 40) + SHADOW_MARGIN * 2
    : geom.height + SHADOW_MARGIN * 2;
  const width = geom.width + SHADOW_MARGIN * 2;
  const position = (geom.x !== undefined && geom.x !== 0) || geom.y
    ? { x: geom.x - SHADOW_MARGIN, y: geom.y - SHADOW_MARGIN }
    : defaultPosition(width, height);
  folded = foldedStart;
  mainWindow.setBounds({
    x: position.x,
    y: position.y,
    width,
    height,
  });

  mainWindow.on("move", scheduleSaveGeometry);
  mainWindow.on("resize", scheduleSaveGeometry);
  mainWindow.on("focus", () => {
    for (const win of noteWindows.values()) {
      if (!win.isDestroyed()) win.webContents.send("note:main-focus");
    }
  });
  mainWindow.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl).catch((err) => log("load dev url failed:", err.message));
  } else {
    mainWindow
      .loadFile(path.join(__dirname, "dist-renderer", "index.html"))
      .catch((err) => log("load renderer failed:", err.message));
  }
  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    if (foldedStart) mainWindow.webContents.send("folded-changed", true);
  });
  mainWindow.webContents.on("did-fail-load", (_e, code, desc) => {
    log("renderer load failed:", code, desc);
  });
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  const width = 560 + SHADOW_MARGIN * 2;
  const height = 500 + SHADOW_MARGIN * 2;
  let x;
  let y;
  if (mainWindow) {
    const b = mainWindow.getBounds();
    x = Math.round(b.x + b.width / 2 - width / 2);
    y = Math.round(b.y + b.height / 2 - height / 2);
  } else {
    const area = screen.getPrimaryDisplay().workArea;
    x = Math.round(area.x + (area.width - width) / 2);
    y = Math.round(area.y + (area.height - height) / 2);
  }
  const area = screen.getDisplayNearestPoint({ x, y }).workArea;
  x = Math.max(area.x + 8, Math.min(x, area.x + area.width - width - 8));
  y = Math.max(area.y + 8, Math.min(y, area.y + area.height - height - 8));
  settingsWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    parent: mainWindow || undefined,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: true,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  settingsWindow.setMenuBarVisibility(false);
  settingsWindow.setMenu(null);
  const index = path.join(__dirname, "dist-renderer", "index.html");
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const settingsHash = process.env.TODO_SETTINGS_EDITOR === "1"
    ? "settings?editor=1" : "settings";
  if (devUrl) {
    settingsWindow.loadURL(devUrl + "#" + settingsHash).catch((err) =>
      log("load settings failed:", err.message));
  } else {
    settingsWindow.loadFile(index, { hash: settingsHash }).catch((err) =>
      log("load settings failed:", err.message));
  }
  settingsWindow.once("ready-to-show", () => {
    if (settingsWindow) settingsWindow.show();
  });
  settingsWindow.on("closed", () => {
    settingsWindow = null;
  });
}

function broadcastState(sender, result) {
  if (!result || !Array.isArray(result.lists)) return;
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents === sender) continue;
    win.webContents.send("state-changed", result);
  }
}

function openManagerWindow() {
  if (managerWindow && !managerWindow.isDestroyed()) {
    managerWindow.show();
    managerWindow.focus();
    return;
  }
  const width = 440 + SHADOW_MARGIN * 2;
  const height = 460 + SHADOW_MARGIN * 2;
  let x;
  let y;
  if (mainWindow) {
    const b = mainWindow.getBounds();
    x = Math.round(b.x + b.width / 2 - width / 2);
    y = Math.round(b.y + b.height / 2 - height / 2);
  } else {
    const area = screen.getPrimaryDisplay().workArea;
    x = Math.round(area.x + (area.width - width) / 2);
    y = Math.round(area.y + (area.height - height) / 2);
  }
  const area = screen.getDisplayNearestPoint({ x, y }).workArea;
  x = Math.max(area.x + 8, Math.min(x, area.x + area.width - width - 8));
  y = Math.max(area.y + 8, Math.min(y, area.y + area.height - height - 8));
  managerWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    parent: mainWindow || undefined,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  managerWindow.setMenuBarVisibility(false);
  managerWindow.setMenu(null);
  const index = path.join(__dirname, "dist-renderer", "index.html");
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    managerWindow.loadURL(devUrl + "#manage")
      .catch((err) => log("load manager failed:", err.message));
  } else {
    managerWindow.loadFile(index, { hash: "manage" })
      .catch((err) => log("load manager failed:", err.message));
  }
  managerWindow.once("ready-to-show", () => {
    if (managerWindow) managerWindow.show();
  });
  managerWindow.on("closed", () => {
    managerWindow = null;
  });
}

function parseNoteSize(value) {
  const match = /^(\d+)x(\d+)$/.exec(String(value || ""));
  if (!match) return { width: 400, height: 320 };
  return {
    width: Math.max(280, Number(match[1])),
    height: Math.max(180, Number(match[2])),
  };
}

function parseNotePos(value) {
  const match = /^(-?\d+),(-?\d+)$/.exec(String(value || ""));
  if (!match) return null;
  return { x: Number(match[1]), y: Number(match[2]) };
}

function scheduleNoteGeometry(itemId, win) {
  clearTimeout(noteTimers.get(itemId));
  noteTimers.set(itemId, setTimeout(() => {
    if (!win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    const pos = `${bounds.x + SHADOW_MARGIN},${bounds.y + SHADOW_MARGIN}`;
    const size = `${Math.max(1, bounds.width - SHADOW_MARGIN * 2)}x${Math.max(1, bounds.height - SHADOW_MARGIN * 2)}`;
    rpc.call("set_note_meta", [itemId, { pos, size }])
      .catch((err) => log("save note geom failed:", err.message));
  }, 500));
}

async function openNoteWindow(itemId) {
  const existing = noteWindows.get(itemId);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return;
  }
  let note = null;
  try {
    note = await rpc.call("get_note", [itemId]);
  } catch (err) {
    log("get note failed:", err.message);
    return;
  }
  if (!note) return;
  const size = parseNoteSize(note.size);
  const mainBounds = mainWindow ? mainWindow.getBounds() : null;
  const pos = parseNotePos(note.pos) || {
    x: mainBounds ? mainBounds.x + 40 : 220,
    y: mainBounds ? mainBounds.y + 80 : 200,
  };
  const width = size.width + SHADOW_MARGIN * 2;
  const height = size.height + SHADOW_MARGIN * 2;
  const win = new BrowserWindow({
    x: pos.x - SHADOW_MARGIN,
    y: pos.y - SHADOW_MARGIN,
    width,
    height,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.setMenu(null);
  noteWindows.set(itemId, win);
  win.on("move", () => scheduleNoteGeometry(itemId, win));
  win.on("resize", () => scheduleNoteGeometry(itemId, win));
  win.on("closed", () => {
    noteWindows.delete(itemId);
    clearTimeout(noteTimers.get(itemId));
    noteTimers.delete(itemId);
  });
  const index = path.join(__dirname, "dist-renderer", "index.html");
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const suffix = process.env.TODO_NOTE_PREVIEW === "1" ? "?preview=1" : "";
  if (devUrl) {
    win.loadURL(devUrl + "#note/" + encodeURIComponent(itemId) + suffix)
      .catch((err) => log("load note failed:", err.message));
  } else {
    win.loadFile(index, { hash: "note/" + encodeURIComponent(itemId) + suffix })
      .catch((err) => log("load note failed:", err.message));
  }
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });
}

function closeNoteWindows() {
  for (const win of [...noteWindows.values()]) {
    if (!win.isDestroyed()) win.close();
  }
  noteWindows.clear();
}

async function start() {
  rpc = new RpcClient(backendSpec());
  rpc.start();
  let state = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      state = await rpc.call("bootstrap", [], 60000);
      break;
    } catch (err) {
      if (attempt === 39) log("bootstrap failed:", err.message);
      await sleep(300);
    }
  }
  if (!state) {
    app.quit();
    return;
  }
  try {
    dataDir = await rpc.call("data_dir", []);
  } catch (err) {
    log("data dir failed:", err.message);
  }
  protocol.handle("todo-asset", async (request) => {
    try {
      const url = new URL(request.url);
      const rel = decodeURIComponent(url.pathname || "").replace(/^\/+/, "");
      const root = path.resolve(dataDir || ".");
      const full = path.resolve(root, rel);
      if (!dataDir || !(full === root || full.startsWith(root + path.sep))) {
        return new Response("forbidden", { status: 403 });
      }
      const buffer = await fs.promises.readFile(full);
      const ext = path.extname(full).toLowerCase();
      const mime = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".bmp": "image/bmp",
      }[ext] || "application/octet-stream";
      return new Response(buffer, { headers: { "content-type": mime } });
    } catch (err) {
      return new Response("not found", { status: 404 });
    }
  });
  log("backend ready, lists:", state.lists.length, "version:", state.version);
  createWindow(state);
  createTray();
  if (process.env.TODO_OPEN_SETTINGS === "1") {
    setTimeout(openSettingsWindow, 800);
  }
  if (process.env.TODO_OPEN_MANAGER === "1") {
    setTimeout(openManagerWindow, 800);
  }
  if (process.env.TODO_OPEN_NOTE) {
    setTimeout(() => openNoteWindow(process.env.TODO_OPEN_NOTE), 800);
  }
}

const NO_BROADCAST = new Set([
  "bootstrap", "state", "ping", "get_note", "set_note", "set_note_meta",
]);

ipcMain.handle("rpc", async (event, method, ...args) => {
  try {
    const result = await rpc.call(method, args,
      method === "bootstrap" ? 60000 : 30000);
    if (!NO_BROADCAST.has(method)) broadcastState(event.sender, result);
    return result;
  } catch (err) {
    log("rpc failed:", method, err.message);
    throw new Error(err.message);
  }
});

function windowOf(event) {
  return BrowserWindow.fromWebContents(event.sender);
}

ipcMain.handle("window:resize", (event, width, height) => {
  const win = windowOf(event);
  if (!win) return;
  const isSettings = win === settingsWindow;
  const isNote = [...noteWindows.values()].includes(win);
  const minWidth = (isSettings ? 400 : isNote ? 280 : MIN_CONTENT_W) + SHADOW_MARGIN * 2;
  const minHeight = (isSettings ? 300 : isNote ? 180 : MIN_CONTENT_H) + SHADOW_MARGIN * 2;
  win.setBounds({
    width: Math.max(minWidth, Math.round(width)),
    height: Math.max(minHeight, Math.round(height)),
  });
});

ipcMain.handle("window:minimize", (event) => {
  const win = windowOf(event);
  if (win) win.minimize();
});

ipcMain.handle("window:hide", (event) => {
  const win = windowOf(event);
  if (!win) return;
  if (win === mainWindow) closeNoteWindows();
  win.hide();
  if (win === mainWindow && settingsWindow) settingsWindow.hide();
  if (win === mainWindow && managerWindow) managerWindow.hide();
});

ipcMain.handle("window:open-manager", () => {
  openManagerWindow();
});

ipcMain.handle("window:open-note", (_event, itemId) => {
  openNoteWindow(String(itemId));
});

ipcMain.handle("note:pick-image", async (event) => {
  const win = windowOf(event);
  const result = await dialog.showOpenDialog(win || mainWindow, {
    title: "选择图片",
    properties: ["openFile"],
    filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp"] }],
  });
  if (result.canceled || !result.filePaths.length) return "";
  try {
    return await rpc.call("add_note_image", [result.filePaths[0]]);
  } catch (err) {
    log("add note image failed:", err.message);
    return "";
  }
});

ipcMain.handle("theme:pick-image", async (event) => {
  const win = windowOf(event);
  const result = await dialog.showOpenDialog(win || mainWindow, {
    title: "选择背景图片",
    properties: ["openFile"],
    filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp"] }],
  });
  if (result.canceled || !result.filePaths.length) return "";
  try {
    return await rpc.call("add_theme_image", [result.filePaths[0]]);
  } catch (err) {
    log("add theme image failed:", err.message);
    return "";
  }
});

ipcMain.handle("window:close", (event) => {
  const win = windowOf(event);
  if (win) win.close();
});

ipcMain.handle("window:open-settings", () => {
  openSettingsWindow();
});

ipcMain.handle("window:quit", quitApp);

ipcMain.handle("window:topmost", (event, value) => {
  const win = windowOf(event);
  if (win) win.setAlwaysOnTop(Boolean(value));
});

ipcMain.handle("window:folded", (event, value) => {
  const win = windowOf(event);
  if (win === mainWindow) applyFolded(value);
});

ipcMain.handle("app:open-external", (_event, url) => {
  const text = String(url || "");
  if (!/^https?:\/\//i.test(text)) return;
  shell.openExternal(text).catch((err) => log("open external failed:", err.message));
});

ipcMain.handle("app:info", () => ({
  packaged: app.isPackaged,
  version: app.getVersion(),
}));

ipcMain.handle("app:autostart-get", () => {
  if (!app.isPackaged) return false;
  try {
    return Boolean(app.getLoginItemSettings().openAtLogin);
  } catch (err) {
    log("autostart read failed:", err.message);
    return false;
  }
});

ipcMain.handle("app:autostart-set", (_event, value) => {
  if (!app.isPackaged) return false;
  try {
    app.setLoginItemSettings({ openAtLogin: Boolean(value) });
    return Boolean(app.getLoginItemSettings().openAtLogin);
  } catch (err) {
    log("autostart write failed:", err.message);
    return false;
  }
});

ipcMain.handle("update:check", async () => {
  if (!app.isPackaged) return { status: "dev" };
  try {
    await autoUpdater.checkForUpdates();
    return { status: "checking" };
  } catch (err) {
    log("update check failed:", err.message);
    broadcastUpdate({ status: "error", message: err.message });
    return { status: "error", message: err.message };
  }
});

ipcMain.handle("update:download", async () => {
  if (!app.isPackaged) return { status: "dev" };
  try {
    await autoUpdater.downloadUpdate();
    return { status: "downloading" };
  } catch (err) {
    log("update download failed:", err.message);
    broadcastUpdate({ status: "error", message: err.message });
    return { status: "error", message: err.message };
  }
});

ipcMain.handle("update:install", () => {
  if (app.isPackaged) autoUpdater.quitAndInstall();
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app.on("before-quit", () => {
    quitting = true;
    if (rpc) rpc.stop();
  });
  app.on("window-all-closed", () => {
    /* 托盘常驻，不自动退出 */
  });
  app.whenReady().then(start).catch((err) => {
    log("startup failed:", err.stack || err.message);
    app.quit();
  });
}
