const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, shell,
  protocol, net, dialog, clipboard } = require("electron");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const fs = require("fs");
const path = require("path");
const { readClipboardImage, removeTempImage } = require("./clipboard-image");
const { createAiBridge } = require("./ai-bridge");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "todo-asset",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

const RELEASES_API = "https://api.github.com/repos/moonstarWng/TodoWidget/releases/latest";
const UPDATE_HEADERS = {
  "User-Agent": "TodoWidget-updater",
  Accept: "application/vnd.github+json",
};
let updateAsset = null;
let updateVersion = "";
let downloadedUpdate = "";

function broadcastUpdate(status) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) sendToWindow(win, "update-status", status);
  }
}

function parseVersion(text) {
  return String(text || "")
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map((piece) => Number(piece));
}

function compareVersion(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  const total = Math.max(a.length, b.length);
  for (let index = 0; index < total; index += 1) {
    const x = a[index] || 0;
    const y = b[index] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

async function checkUpdate() {
  if (!app.isPackaged) return { status: "dev" };
  try {
    broadcastUpdate({ status: "checking" });
    const response = await net.fetch(RELEASES_API, { headers: UPDATE_HEADERS });
    if (!response.ok) {
      throw new Error(`GitHub 返回 ${response.status}`);
    }
    const release = await response.json();
    const version = String(release.tag_name || "").replace(/^[vV]/, "");
    if (!version) throw new Error("发布里没有版本号");
    if (compareVersion(version, app.getVersion()) <= 0) {
      updateAsset = null;
      return { status: "latest", version };
    }
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const exact = `待办清单-${version}.exe`;
    const setupExact = `TodoWidget2-Setup-${version}.exe`;
    const asset = assets.find((item) => item.name === exact)
      || assets.find((item) => item.name === setupExact)
      || assets.find((item) => /^待办清单-.*\.exe$/i.test(item.name || ""))
      || assets.find((item) => /^TodoWidget2-Setup-.*\.exe$/i.test(item.name || ""));
    if (!asset) throw new Error("发布里没有找到程序文件");
    updateAsset = asset;
    updateVersion = version;
    return {
      status: "available",
      version,
      url: asset.browser_download_url,
      size: asset.size,
    };
  } catch (err) {
    log("update check failed:", err.message);
    broadcastUpdate({ status: "error", message: err.message });
    return { status: "error", message: err.message };
  }
}

async function downloadUpdate() {
  if (!app.isPackaged) return { status: "dev" };
  if (!updateAsset || !updateVersion) {
    const checked = await checkUpdate();
    if (checked.status !== "available") return checked;
  }
  const folder = path.join(app.getPath("temp"), "todo-update");
  const dest = path.join(folder, updateAsset.name || `待办清单-${updateVersion}.exe`);
  try {
    await fs.promises.mkdir(folder, { recursive: true });
    const response = await net.fetch(updateAsset.browser_download_url, {
      headers: { "User-Agent": UPDATE_HEADERS["User-Agent"] },
    });
    if (!response.ok) throw new Error(`下载返回 ${response.status}`);
    const total = Number(response.headers.get("content-length") || 0);
    const stream = fs.createWriteStream(dest);
    const reader = response.body.getReader();
    let seen = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      stream.write(Buffer.from(value));
      seen += value.length;
      if (total) {
        broadcastUpdate({
          status: "downloading",
          percent: Math.min(100, Math.round((seen / total) * 100)),
        });
      }
    }
    await new Promise((resolve, reject) => {
      stream.end(resolve);
      stream.on("error", reject);
    });
    const stat = await fs.promises.stat(dest);
    if (stat.size < 1024 * 1024) throw new Error("下载的文件不完整");
    const header = Buffer.alloc(2);
    const handle = await fs.promises.open(dest, "r");
    await handle.read(header, 0, 2, 0);
    await handle.close();
    if (header.toString("latin1") !== "MZ") throw new Error("下载到的不是程序文件");
    downloadedUpdate = dest;
    return { status: "downloaded", version: updateVersion };
  } catch (err) {
    log("update download failed:", err.message);
    try {
      if (fs.existsSync(dest)) fs.rmSync(dest, { force: true });
    } catch (cleanupError) {
      log("update cleanup failed:", cleanupError.message);
    }
    broadcastUpdate({ status: "error", message: err.message });
    return { status: "error", message: err.message };
  }
}

/**
 * 判断安装目录是否可写（旧版装在 Program Files 时不可写）
 * @param {string} dir 安装目录
 * @returns {boolean}
 */
function installDirWritable(dir) {
  const probe = path.join(dir, `.todo-write-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(probe, "1");
    fs.rmSync(probe, { force: true });
    return true;
  } catch (err) {
    return false;
  }
}

function installUpdate() {
  if (!app.isPackaged) return { status: "dev" };
  if (!downloadedUpdate || !fs.existsSync(downloadedUpdate)) {
    const message = "没有下载好的更新，请先检查并下载";
    broadcastUpdate({ status: "error", message });
    return { status: "error", message };
  }

  // 便携版：直接替换自身 exe，不经过安装程序
  const portable = process.env.PORTABLE_EXECUTABLE_FILE || "";
  if (portable && !/Setup-.*\.exe$/i.test(downloadedUpdate)) {
    const old = portable + ".old";
    try {
      if (fs.existsSync(old)) fs.rmSync(old, { force: true });
      fs.renameSync(portable, old);
      fs.copyFileSync(downloadedUpdate, portable);
    } catch (err) {
      try {
        if (!fs.existsSync(portable)) fs.renameSync(old, portable);
      } catch (restoreError) {
        log("update restore failed:", restoreError.message);
      }
      const message = `替换新版本失败：${err.message}`;
      broadcastUpdate({ status: "error", message });
      return { status: "error", message };
    }
    const command = `ping -n 4 127.0.0.1 >nul & start "" "${portable}"`;
    try {
      spawn("cmd", ["/c", command], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
    } catch (err) {
      log("update restart failed:", err.message);
    }
    setTimeout(() => quitApp(), 300);
    return { status: "installing" };
  }

  // 安装版（NSIS）：/S 静默安装到当前用户目录，装完自动重启
  const exe = app.getPath("exe");
  const dir = path.dirname(exe);
  if (!installDirWritable(dir)) {
    // 旧版装在 Program Files（所有用户）：静默装不进去，退回普通安装程序
    const message = "当前安装目录不可写，正在打开安装程序，请按提示完成升级";
    broadcastUpdate({ status: "error", message });
    try {
      spawn(downloadedUpdate, [], { detached: true, stdio: "ignore" }).unref();
    } catch (err) {
      log("update open installer failed:", err.message);
      const failed = `打开安装程序失败：${err.message}`;
      broadcastUpdate({ status: "error", message: failed });
      return { status: "error", message: failed };
    }
    setTimeout(() => quitApp(), 300);
    return { status: "installing", message };
  }

  const command = `ping -n 3 127.0.0.1 >nul & start "" /wait "${downloadedUpdate}" /S /currentuser & start "" "${exe}"`;
  try {
    spawn("cmd", ["/d", "/s", "/c", command], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }).unref();
  } catch (err) {
    const message = `启动静默升级失败：${err.message}`;
    broadcastUpdate({ status: "error", message });
    return { status: "error", message };
  }
  setTimeout(() => quitApp(), 500);
  return { status: "installing" };
}

const REPO_ROOT = path.join(__dirname, "..");
const SHADOW_MARGIN = 24;
const MIN_CONTENT_W = 270;
const MIN_CONTENT_H = 220;
const DEFAULT_W = 275;
const DEFAULT_H = 473;
// 程序图标(窗口/任务栏/托盘都用它); exe 自身的图标由 electron-builder 的 win.icon 决定
let APP_ICON = path.join(__dirname, "assets", "icon-256.png");
let preloadFile = path.join(__dirname, "preload.js");
let appRoot = __dirname;

let mainWindow = null;
let settingsWindow = null;
let managerWindow = null;
let ganttWindow = null;
let tray = null;
let rpc = null;
let aiBridge = null;
let dataDir = "";
const noteWindows = new Map();
const noteTimers = new Map();
let warmNoteWindow = null;
let warmNoteTimer = null;
let appHidden = false;
const pendingActivations = new Map();
const uiStarted = new Map();
const uiReadySeen = new Set();
const prewarmTimers = new Map();
let imageViewer = null;
let themeEditorWindow = null;
let themeEditorPayload = null;
let cachedState = null;
const INFO_BAR_H = 26;
let quitting = false;
let folded = false;
let saveTimer = null;
let logTrimmed = false;

// 从没有控制台的 GUI 进程、或者启动它的管道已经关闭时，往 stdout / stderr
// 写日志会抛 EPIPE。这里先兜住，否则 uncaughtException 里再写日志会无限递归。
if (process.stdout && process.stdout.on) process.stdout.on("error", () => {});
if (process.stderr && process.stderr.on) process.stderr.on("error", () => {});

function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.map(String).join(" ")}`;
  try {
    if (process.stdout && process.stdout.writable) console.log(line);
  } catch (err) {
    // 控制台已经没了，日志只写文件
  }
  try {
    const dir = app.getPath("userData");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "desktop.log");
    // 日志超过 5MB 就清掉重来，避免异常风暴把磁盘写满
    if (!logTrimmed) {
      logTrimmed = true;
      try {
        if (fs.statSync(file).size > 5 * 1024 * 1024) fs.rmSync(file, { force: true });
      } catch (err) {
        // 文件还不存在就算了
      }
    }
    fs.appendFileSync(file, line + "\n");
  } catch (err) {
    // 文件也写不了就算了，绝不能再往外抛
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 主进程里漏网的异常不要让 Electron 弹大报错框(关窗/开机时序里很容易踩到),
// 记进日志就行; 真出问题从 desktop.log 里查
process.on("uncaughtException", (err) => {
  log("uncaught exception:", (err && (err.stack || err.message)) || String(err));
});
process.on("unhandledRejection", (reason) => {
  const text = (reason && (reason.stack || reason.message)) || String(reason);
  log("unhandled rejection:", text);
});

/**
 * 给窗口发消息: 窗口或渲染进程已经销毁时安静跳过
 * @param {BrowserWindow|null} win 目标窗口
 * @param {string} channel 通道名
 * @param {...unknown} args 参数
 */
function sendToWindow(win, channel, ...args) {
  if (!win || win.isDestroyed()) return;
  const contents = win.webContents;
  if (!contents || contents.isDestroyed()) return;
  try {
    contents.send(channel, ...args);
  } catch (err) {
    log("send to window failed:", channel, err.message);
  }
}

/**
 * 便携版每次运行都解压到同一个临时目录, 再启动会被删掉;
 * 这里把前端/预加载脚本/图标复制到 userData 下固定位置,
 * 之后新开窗口都从缓存加载, 临时目录被清也不影响正在运行的程序。
 */
function prepareAppCache() {
  const cacheRoot = path.join(app.getPath("userData"), "app-cache");
  try {
    const stamp = [
      Math.floor(fs.statSync(path.join(__dirname, "dist-renderer", "index.html")).mtimeMs),
      Math.floor(fs.statSync(path.join(__dirname, "preload.js")).mtimeMs),
    ].join("-");
    const markFile = path.join(cacheRoot, ".stamp");
    let current = "";
    try {
      current = fs.readFileSync(markFile, "utf8").trim();
    } catch (err) {
      // 第一次运行还没有缓存
    }
    if (current !== stamp) {
      fs.rmSync(cacheRoot, { recursive: true, force: true });
      fs.mkdirSync(cacheRoot, { recursive: true });
      fs.cpSync(path.join(__dirname, "dist-renderer"),
                path.join(cacheRoot, "dist-renderer"), { recursive: true });
      fs.cpSync(path.join(__dirname, "preload.js"),
                path.join(cacheRoot, "preload.js"));
      fs.cpSync(path.join(__dirname, "assets"),
                path.join(cacheRoot, "assets"), { recursive: true });
      fs.writeFileSync(markFile, stamp);
    }
    appRoot = cacheRoot;
  } catch (err) {
    // 缓存失败就仍然用临时目录, 不影响启动
    log("prepare app cache failed:", err.message);
    appRoot = __dirname;
  }
  preloadFile = path.join(appRoot, "preload.js");
  APP_ICON = path.join(appRoot, "assets", "icon-256.png");
}

/**
 * 前端入口文件; 从缓存目录加载, 免得临时解压目录被删以后打不开新窗口
 * @returns {string} index.html 路径
 */
function rendererIndex() {
  return path.join(appRoot, "dist-renderer", "index.html");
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
    // 后端进程没了以后 stdin 再写会抛 EPIPE, 这里必须接住, 不然主进程直接崩
    this.proc.stdin.on("error", (err) => log("sidecar stdin error:", err.message));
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
      try {
        this.proc.stdin.write(payload);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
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
  // 收起时窗口只有顶栏那么高, 这时候存下去会把正常尺寸覆盖成一条,
  // 以后展开/下次启动就恢复不回去, 所以收起状态下不存几何。
  if (folded) return;
  const b = contentBounds(mainWindow.getBounds());
  const geom = `${b.width}x${b.height}+${b.x}+${b.y}`;
  mainWindow.__conf = { ...(mainWindow.__conf || {}), geom };
  rpc.call("set_conf", [{ geom }]).catch((err) => log("save geom failed:", err.message));
}

function scheduleSaveGeometry() {
  if (folded || !mainWindow) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveGeometryNow, 500);
}

function applyFolded(value, width) {
  if (!mainWindow) return;
  const wasFolded = folded;
  if (value && !wasFolded) saveGeometryNow();
  folded = Boolean(value);
  const bounds = mainWindow.getBounds();
  if (folded) {
    scheduleSaveGeometry();
    const conf = mainWindow.__conf || {};
    const height = Math.max(24, Number(conf.folded_height) || 40);
    // 收起后只留顶栏, 宽度跟着顶栏内容走(老版按内容量, 不留一大片空白)
    const measured = Number(width);
    const raw = Number.isFinite(measured) && measured >= 100
      ? measured
      : Math.max(1, bounds.width - SHADOW_MARGIN * 2);
    // 按前端量出来的内容宽收窄(只做个上下限兜底, 不要再抬高下限,
    // 否则收起后的横条会比内容宽出一截)
    const contentWidth = Math.max(120, Math.min(420, Math.round(raw)));
    mainWindow.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: contentWidth + SHADOW_MARGIN * 2,
      height: height + SHADOW_MARGIN * 2,
    });
  } else {
    const conf = mainWindow.__conf || {};
    const geom = parseGeom(conf.geom) || { width: DEFAULT_W, height: DEFAULT_H };
    // geom 可能被"收起时存的尺寸"污染成一条, 太小就回落到默认大小
    const width = geom.width >= 200 ? geom.width : DEFAULT_W;
    const height = geom.height >= 200 ? geom.height : DEFAULT_H;
    mainWindow.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: width + SHADOW_MARGIN * 2,
      height: height + SHADOW_MARGIN * 2,
    });
  }
  if (!mainWindow.isDestroyed()) {
    sendToWindow(mainWindow, "folded-changed", folded);
  }
}

/**
 * 把窗口重新提到「置顶窗口」的最上面。
 * Windows 上别的置顶窗口（比如老版）可能压在我们上面，show/focus 后抬一次更稳。
 * @param {BrowserWindow} win 要抬的窗口
 */
function raiseTopmost(win) {
  if (!win || win.isDestroyed()) return;
  const topmost = Boolean((mainWindow && mainWindow.__conf) ? mainWindow.__conf.topmost : true);
  if (!topmost) return;
  win.setAlwaysOnTop(true, "screen-saver");
  win.moveTop();
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  appHidden = false;
  mainWindow.show();
  mainWindow.focus();
  raiseTopmost(mainWindow);
  scheduleWarmNote(800);
  schedulePrewarm("settings", 1600);
  schedulePrewarm("manager", 2400);
  schedulePrewarm("theme", 3400);
}

function quitApp() {
  quitting = true;
  if (rpc) rpc.stop();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
  app.quit();
}

function createTray() {
  const iconPath = APP_ICON;
  let image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    log("tray icon missing:", iconPath);
    return;
  }
  image = image.resize({ width: 32, height: 32 });
  tray = new Tray(image);
  tray.setToolTip("TodoWidget2");
  refreshTrayMenu();
  tray.on("click", showWindow);
}

/**
 * 按当前配置重建托盘菜单（勾选状态要跟主界面里的右键菜单保持一致）
 */
function refreshTrayMenu() {
  if (!tray) return;
  const conf = (mainWindow && mainWindow.__conf) || {};
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "显示", click: showWindow },
    { label: "设置…", click: () => openSettingsWindow() },
    { label: "甘特图…", click: () => openGanttWindow() },
    { type: "separator" },
    {
      label: "总在最前",
      type: "checkbox",
      checked: Boolean(conf.topmost),
      click: () => toggleMainConf("topmost"),
    },
    {
      label: "锁定窗口大小",
      type: "checkbox",
      checked: Boolean(conf.resize_locked),
      click: () => toggleMainConf("resize_locked"),
    },
    { type: "separator" },
    { label: "退出", click: quitApp },
  ]));
}

/**
 * 从托盘切换主窗口的开关项（总在最前 / 锁定窗口大小）
 * @param {string} key conf 里的字段名
 */
async function toggleMainConf(key) {
  const conf = (mainWindow && mainWindow.__conf) || {};
  const patch = { [key]: !Boolean(conf[key]) };
  try {
    const state = await rpc.call("set_conf", [patch]);
    if (!state || !state.conf) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.__conf = state.conf;
      if (key === "topmost") {
        const topmost = Boolean(state.conf.topmost);
        mainWindow.setAlwaysOnTop(topmost, topmost ? "screen-saver" : "normal");
        if (topmost) mainWindow.moveTop();
      }
    }
    broadcastState(null, state);
    refreshTrayMenu();
  } catch (err) {
    log("tray toggle failed:", key, err.message);
  }
}

function createWindow(state) {
  const conf = (state && state.conf) || {};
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
    icon: APP_ICON,
    alwaysOnTop: Boolean(conf.topmost),
    webPreferences: {
      preload: preloadFile,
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
      sendToWindow(win, "note:main-focus");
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
      .loadFile(rendererIndex())
      .catch((err) => log("load renderer failed:", err.message));
  }
  mainWindow.once("ready-to-show", () => {
    log("main window shown:", launchAt ? Date.now() - launchAt : 0, "ms");
    mainWindow.show();
    raiseTopmost(mainWindow);
    if (foldedStart) sendToWindow(mainWindow, "folded-changed", true);
  });
  mainWindow.webContents.on("did-fail-load", (_e, code, desc) => {
    log("renderer load failed:", code, desc);
  });
}

/**
 * 延迟预热一个隐藏的弹窗（打开时直接 show，不用等渲染进程启动）
 * @param {string} name settings / manager / theme
 * @param {number} delay 延迟毫秒
 */
function schedulePrewarm(name, delay) {
  clearTimeout(prewarmTimers.get(name));
  prewarmTimers.set(name, setTimeout(() => {
    if (quitting || appHidden) return;
    if (name === "settings" && !settingsWindow) openSettingsWindow(false);
    else if (name === "manager" && !managerWindow) openManagerWindow(false);
    else if (name === "theme" && !themeEditorWindow) openThemeEditorWindow(null, false);
  }, delay));
}

/**
 * 打开设置窗口
 * @param {boolean} visible false 时只预热，不显示
 */
function openSettingsWindow(visible = true) {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (!visible) return;
    const shownAt = Date.now();
    const topmost = Boolean(mainWindow && mainWindow.__conf ? mainWindow.__conf.topmost : true);
    settingsWindow.setAlwaysOnTop(topmost, topmost ? "screen-saver" : "normal");
    settingsWindow.show();
    settingsWindow.focus();
    if (topmost) settingsWindow.moveTop();
    log("settings shown (warm):", Date.now() - shownAt, "ms");
    return;
  }
  const startedAt = Date.now();
  if (visible) {
    uiStarted.set("settings", startedAt);
    uiReadySeen.delete("settings");
  }
  const width = 560 + SHADOW_MARGIN * 2;
  const height = 500 + SHADOW_MARGIN * 2;
  // 设置窗口摆在屏幕中间（主窗口所在那块屏），不跟着主窗口位置走
  const { x, y } = centeredOn(workAreaFor(mainWindow), width, height);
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
    icon: APP_ICON,
    alwaysOnTop: true,
    webPreferences: {
      preload: preloadFile,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  settingsWindow.setMenuBarVisibility(false);
  settingsWindow.setMenu(null);
  log("settings window created:", Date.now() - startedAt, "ms");
  settingsWindow.webContents.on("dom-ready", () => {
    log("settings dom-ready:", Date.now() - startedAt, "ms");
  });
  settingsWindow.webContents.on("did-finish-load", () => {
    log("settings did-finish-load:", Date.now() - startedAt, "ms");
  });
  const index = rendererIndex();
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const settingsHash = process.env.TODO_SETTINGS_EDITOR === "1" && visible
    ? "settings?editor=1" : "settings";
  if (devUrl) {
    settingsWindow.loadURL(devUrl + "#" + settingsHash).catch((err) =>
      log("load settings failed:", err.message));
  } else {
    settingsWindow.loadFile(index, { hash: settingsHash }).catch((err) =>
      log("load settings failed:", err.message));
  }
  settingsWindow.once("ready-to-show", () => {
    if (settingsWindow) {
      const topmost = Boolean(mainWindow && mainWindow.__conf ? mainWindow.__conf.topmost : true);
      settingsWindow.setAlwaysOnTop(topmost, topmost ? "screen-saver" : "normal");
      if (visible) {
        settingsWindow.show();
        if (topmost) settingsWindow.moveTop();
        log("settings shown:", Date.now() - startedAt, "ms");
      } else {
        log("settings prewarmed:", Date.now() - startedAt, "ms");
      }
    }
  });
  settingsWindow.on("closed", () => {
    settingsWindow = null;
    closeThemeEditorWindow();
    schedulePrewarm("settings", 1000);
  });
}

/**
 * 关掉配色编辑器窗口（设置窗口关了也一起关）
 */
function closeThemeEditorWindow() {
  if (themeEditorWindow && !themeEditorWindow.isDestroyed()) {
    themeEditorWindow.close();
  }
  themeEditorWindow = null;
}

/**
 * 打开配色编辑器：单独一个窗口，摆到设置窗口所在的屏幕上
 * @param {object} payload {theme: 已有配色或 null}
 * @param {boolean} visible false 时只预热，不显示
 */
function openThemeEditorWindow(payload, visible = true) {
  themeEditorPayload = payload || { theme: null };
  if (visible) {
    uiStarted.set("theme", Date.now());
    uiReadySeen.delete("theme");
  }
  if (themeEditorWindow && !themeEditorWindow.isDestroyed()) {
    if (!visible) return;
    const shownAt = Date.now();
    const sendPayload = () => {
      if (themeEditorWindow && !themeEditorWindow.isDestroyed()) {
        sendToWindow(themeEditorWindow, "theme:payload", themeEditorPayload);
      }
    };
    if (themeEditorWindow.webContents.isLoading()) {
      themeEditorWindow.webContents.once("did-finish-load", sendPayload);
    } else {
      sendPayload();
    }
    const topmost = Boolean(mainWindow && mainWindow.__conf ? mainWindow.__conf.topmost : true);
    themeEditorWindow.setAlwaysOnTop(topmost, topmost ? "screen-saver" : "normal");
    themeEditorWindow.show();
    themeEditorWindow.focus();
    if (topmost) themeEditorWindow.moveTop();
    log("theme shown (warm):", Date.now() - shownAt, "ms");
    return;
  }
  const width = 710 + SHADOW_MARGIN * 2;
  const height = 620 + SHADOW_MARGIN * 2;
  const base = settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : mainWindow;
  // 跟主线一样: 按「从哪个窗口打开」所在的那块屏幕居中
  const { x, y } = centeredOn(workAreaFor(base), width, height);
  themeEditorWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    parent: base || undefined,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    icon: APP_ICON,
    alwaysOnTop: true,
    webPreferences: {
      preload: preloadFile,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  themeEditorWindow.setMenuBarVisibility(false);
  themeEditorWindow.setMenu(null);
  const index = rendererIndex();
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    themeEditorWindow.loadURL(devUrl + "#theme").catch((err) =>
      log("load theme editor failed:", err.message));
  } else {
    themeEditorWindow.loadFile(index, { hash: "theme" }).catch((err) =>
      log("load theme editor failed:", err.message));
  }
  themeEditorWindow.once("ready-to-show", () => {
    if (themeEditorWindow) {
      const topmost = Boolean(mainWindow && mainWindow.__conf ? mainWindow.__conf.topmost : true);
      themeEditorWindow.setAlwaysOnTop(topmost, topmost ? "screen-saver" : "normal");
      if (visible) {
        themeEditorWindow.show();
        if (topmost) themeEditorWindow.moveTop();
      }
    }
  });
  themeEditorWindow.on("closed", () => {
    themeEditorWindow = null;
    schedulePrewarm("theme", 1200);
  });
}

function broadcastState(sender, result) {
  if (!result || !Array.isArray(result.lists)) return;
  cachedState = result;
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents === sender) continue;
    sendToWindow(win, "state-changed", result);
  }
}

/**
 * AI 联动接口改了数据：更新缓存并推给所有窗口
 * @param {object} result 后端返回的最新状态
 */
function applyExternalState(result) {
  if (!result || !Array.isArray(result.lists)) return;
  if (mainWindow && result.conf) mainWindow.__conf = result.conf;
  broadcastState(null, result);
}

/**
 * 启动 AI 联动桥（监听本机回环地址，把连接信息写进数据目录）
 * @param {object} state 启动时的后端状态
 */
function startAiBridge(state) {
  if (aiBridge) return;
  const conf = (state && state.conf) || {};
  aiBridge = createAiBridge({
    dataDir,
    call: (method, params) => rpc.call(method, params, 30000),
    onState: applyExternalState,
    log,
    mcpServer: path.join(__dirname, "mcp-server.js"),
    version: (state && state.version) || app.getVersion(),
  });
  aiBridge.setEnabled(conf.ai_enabled !== false);
}

/**
 * 当前显示器的工作区：传了窗口就按窗口所在的屏，否则主屏
 * @param {BrowserWindow} win 参考窗口
 */
function workAreaFor(win) {
  if (win && !win.isDestroyed()) {
    const b = win.getBounds();
    return screen.getDisplayNearestPoint({
      x: Math.round(b.x + b.width / 2),
      y: Math.round(b.y + b.height / 2),
    }).workArea;
  }
  return screen.getPrimaryDisplay().workArea;
}

/**
 * 在屏幕中间摆一个窗口
 * @param {object} area 显示器工作区
 * @param {number} width 窗口宽
 * @param {number} height 窗口高
 */
function centeredOn(area, width, height) {
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
  };
}

/**
 * 打开清单管理窗口
 * @param {boolean} visible false 时只预热，不显示
 */
function openManagerWindow(visible = true) {
  if (managerWindow && !managerWindow.isDestroyed()) {
    if (!visible) return;
    const shownAt = Date.now();
    const topmost = Boolean(mainWindow && mainWindow.__conf ? mainWindow.__conf.topmost : true);
    managerWindow.setAlwaysOnTop(topmost, topmost ? "screen-saver" : "normal");
    managerWindow.show();
    managerWindow.focus();
    if (topmost) managerWindow.moveTop();
    log("manager shown (warm):", Date.now() - shownAt, "ms");
    return;
  }
  if (visible) {
    uiStarted.set("manager", Date.now());
    uiReadySeen.delete("manager");
  }
  const width = 480 + SHADOW_MARGIN * 2;
  const height = 400 + SHADOW_MARGIN * 2;
  const { x, y } = centeredOn(workAreaFor(mainWindow), width, height);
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
    icon: APP_ICON,
    alwaysOnTop: true,
    webPreferences: {
      preload: preloadFile,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  managerWindow.setMenuBarVisibility(false);
  managerWindow.setMenu(null);
  const index = rendererIndex();
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    managerWindow.loadURL(devUrl + "#manage")
      .catch((err) => log("load manager failed:", err.message));
  } else {
    managerWindow.loadFile(index, { hash: "manage" })
      .catch((err) => log("load manager failed:", err.message));
  }
  managerWindow.once("ready-to-show", () => {
    if (managerWindow) {
      const topmost = Boolean(mainWindow && mainWindow.__conf ? mainWindow.__conf.topmost : true);
      managerWindow.setAlwaysOnTop(topmost, topmost ? "screen-saver" : "normal");
      if (visible) {
        managerWindow.show();
        if (topmost) managerWindow.moveTop();
      }
    }
  });
  managerWindow.on("closed", () => {
    managerWindow = null;
    schedulePrewarm("manager", 1000);
  });
}

/**
 * 打开甘特图窗口：整段历史任务的周期，按日 / 周 / 月 / 年查看
 * 这个窗口内容多，不预热，用完关掉就释放
 */
function openGanttWindow() {
  if (ganttWindow && !ganttWindow.isDestroyed()) {
    const topmost = mainWindow && mainWindow.__conf ? Boolean(mainWindow.__conf.topmost) : true;
    ganttWindow.setAlwaysOnTop(topmost, topmost ? "screen-saver" : "normal");
    ganttWindow.show();
    ganttWindow.focus();
    if (topmost) ganttWindow.moveTop();
    return;
  }
  const width = 1120;
  const minWidth = 860;
  const minHeight = 480;
  // 默认就用窗口允许的最低高度，需要时再拉高
  const height = minHeight;
  const { x, y } = centeredOn(workAreaFor(mainWindow), width, height);
  const topmost = mainWindow && mainWindow.__conf ? Boolean(mainWindow.__conf.topmost) : true;
  // 加载阶段页面的底色：先跟着当前配色，避免露出一圈深色底
  const cachedBg = cachedState && cachedState.palette ? cachedState.palette.bg : "";
  const themeBg = typeof cachedBg === "string" && cachedBg ? cachedBg : "";
  const ganttHash = themeBg ? `gantt?bg=${encodeURIComponent(themeBg)}` : "gantt";
  ganttWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth,
    minHeight,
    parent: mainWindow || undefined,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    // Windows 下透明窗口别再开系统缩放，否则会退化成黑色底板；右下角有自绘 grip
    resizable: false,
    maximizable: false,
    minimizable: true,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: topmost,
    icon: APP_ICON,
    webPreferences: {
      preload: preloadFile,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  ganttWindow.setMenuBarVisibility(false);
  ganttWindow.setMenu(null);
  const index = rendererIndex();
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    ganttWindow.loadURL(devUrl + "#" + ganttHash)
      .catch((err) => log("load gantt failed:", err.message));
  } else {
    ganttWindow.loadFile(index, { hash: ganttHash })
      .catch((err) => log("load gantt failed:", err.message));
  }
  ganttWindow.once("ready-to-show", () => {
    if (!ganttWindow) return;
    const front = mainWindow && mainWindow.__conf ? Boolean(mainWindow.__conf.topmost) : true;
    ganttWindow.setAlwaysOnTop(front, front ? "screen-saver" : "normal");
    ganttWindow.show();
    if (front) ganttWindow.moveTop();
  });
  ganttWindow.on("closed", () => {
    ganttWindow = null;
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

/**
 * 从缓存的状态里找一条任务（便签几何用，避免开窗前还要等一次 RPC）
 * @param {string} itemId 任务 id
 */
function findCachedItem(itemId) {
  if (!cachedState || !Array.isArray(cachedState.lists)) return null;
  const walk = (items) => {
    for (const item of items || []) {
      if (item.id === itemId) return item;
      const found = walk(item.children);
      if (found) return found;
    }
    return null;
  };
  for (const list of cachedState.lists) {
    const found = walk(list.items);
    if (found) return found;
  }
  return null;
}

function scheduleNoteGeometry(itemId, win) {
  clearTimeout(noteTimers.get(itemId));
  noteTimers.set(itemId, setTimeout(() => {
    if (!win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    const pos = `${bounds.x + SHADOW_MARGIN},${bounds.y + SHADOW_MARGIN}`;
    const size = `${Math.max(1, bounds.width - SHADOW_MARGIN * 2)}x${Math.max(1, bounds.height - SHADOW_MARGIN * 2)}`;
    rpc.call("set_note_meta", [itemId, { pos, size }])
      .then((state) => {
        if (state && Array.isArray(state.lists)) cachedState = state;
      })
      .catch((err) => log("save note geom failed:", err.message));
  }, 500));
}

/**
 * 便签窗口的层级规则: 钉住时一直置顶；没钉住时只在它是当前窗口时置顶，
 * 不然会被默认置顶的主窗口压住，根本看不见。
 * @param {BrowserWindow} win 便签窗口
 * @param {boolean} pinned 是否钉住
 */
function bindNoteTopmost(win, pinned) {
  win.__notePinned = Boolean(pinned);
  if (win.__noteTopmostBound) return;
  win.__noteTopmostBound = true;
  win.on("focus", () => {
    if (win.isDestroyed()) return;
    win.setAlwaysOnTop(true, "screen-saver");
  });
  win.on("blur", () => {
    if (win.isDestroyed()) return;
    const keep = Boolean(win.__notePinned);
    win.setAlwaysOnTop(keep, keep ? "screen-saver" : "normal");
  });
}

/**
 * 便签窗口的公共参数（正式开窗和预热窗都用这一套）
 * @param {object} bounds 位置和大小
 * @param {boolean} pinned 是否钉在最前；只有点了图钉才一直置顶
 */
function noteWindowOptions(bounds, pinned = false) {
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    icon: APP_ICON,
    alwaysOnTop: Boolean(pinned),
    webPreferences: {
      preload: preloadFile,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  };
}

/**
 * 把便签窗口登记进 noteWindows，并接上几何保存
 * @param {string} itemId 任务 id
 * @param {BrowserWindow} win 窗口
 */
function registerNoteWindow(itemId, win) {
  noteWindows.set(itemId, win);
  win.on("move", () => scheduleNoteGeometry(itemId, win));
  win.on("resize", () => scheduleNoteGeometry(itemId, win));
  win.on("closed", () => {
    noteWindows.delete(itemId);
    clearTimeout(noteTimers.get(itemId));
    noteTimers.delete(itemId);
    scheduleWarmNote(600);
  });
}

/**
 * 提前把便签窗口的渲染进程拉起来（隐藏），双击时直接显示，不用等进程启动
 */
function createWarmNoteWindow() {
  if (quitting || appHidden || !app.isReady()) return;
  if (warmNoteWindow && !warmNoteWindow.isDestroyed()) return;
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow(noteWindowOptions({
    x: area.x + 80,
    y: area.y + 80,
    width: 448,
    height: 368,
  }));
  win.setMenuBarVisibility(false);
  win.setMenu(null);
  warmNoteWindow = win;
  win.on("closed", () => {
    if (warmNoteWindow === win) warmNoteWindow = null;
  });
  const index = rendererIndex();
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const loaded = devUrl
    ? win.loadURL(devUrl + "#note/__warm__")
    : win.loadFile(index, { hash: "note/__warm__" });
  loaded.catch((err) => log("load warm note failed:", err.message));
}

/**
 * 过一会儿再预热一个便签窗口（当前没有预热窗时）
 * @param {number} delay 延迟毫秒
 */
function scheduleWarmNote(delay = 800) {
  clearTimeout(warmNoteTimer);
  warmNoteTimer = setTimeout(() => {
    if (!appHidden && !quitting) createWarmNoteWindow();
  }, delay);
}

function openNoteWindow(itemId) {
  const openedAt = Date.now();
  uiStarted.set("note", openedAt);
  uiReadySeen.delete("note");
  const existing = noteWindows.get(itemId);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return;
  }
  const item = findCachedItem(itemId);
  // 缓存里已经能看到这条任务被删了，就不开空窗
  if (cachedState && !item) return;
  const pinned = Boolean(item && item.note_pinned);
  const size = parseNoteSize(item && item.note_size);
  const mainBounds = mainWindow ? mainWindow.getBounds() : null;
  const wanted = parseNotePos(item && item.note_pos) || {
    x: mainBounds ? mainBounds.x + 40 : 220,
    y: mainBounds ? mainBounds.y + 80 : 200,
  };
  // 旧数据可能记的是别的分辨率/显示器上的位置，夹回当前屏幕里再开
  const area = screen.getDisplayNearestPoint({
    x: wanted.x + Math.round(size.width / 2),
    y: wanted.y + Math.round(size.height / 2),
  }).workArea;
  size.width = Math.min(size.width, Math.max(280, area.width - 40));
  size.height = Math.min(size.height, Math.max(180, area.height - 40));
  const width = size.width + SHADOW_MARGIN * 2;
  const height = size.height + SHADOW_MARGIN * 2;
  const pos = {
    x: Math.max(area.x + 4, Math.min(wanted.x - SHADOW_MARGIN, area.x + area.width - width - 4)),
    y: Math.max(area.y + 4, Math.min(wanted.y - SHADOW_MARGIN, area.y + area.height - height - 4)),
  };

  // 有预热窗就直接用：渲染进程已经在跑了，双击后马上能显示
  const warm = warmNoteWindow;
  if (warm && !warm.isDestroyed()) {
    warmNoteWindow = null;
    warm.setBounds({ x: pos.x, y: pos.y, width, height });
    registerNoteWindow(itemId, warm);
    bindNoteTopmost(warm, pinned);
    const payload = { id: itemId };
    pendingActivations.set(warm.webContents.id, payload);
    const activate = () => {
      if (warm.isDestroyed()) return;
      sendToWindow(warm, "note:activate", payload);
      const hash = "#note/" + encodeURIComponent(itemId);
      warm.webContents.executeJavaScript(
        `history.replaceState(null, "", ${JSON.stringify(hash)})`
      ).catch(() => undefined);
    };
    if (warm.webContents.isLoading()) warm.webContents.once("did-finish-load", activate);
    else activate();
    warm.show();
    warm.focus();
    // 打开时先摆在最上面(不然会被置顶的主窗口压住), 失焦后再按钉住状态决定
    warm.setAlwaysOnTop(true, "screen-saver");
    warm.moveTop();
    log("note window shown (warm):", itemId, Date.now() - openedAt, "ms");
    scheduleWarmNote(1000);
    return;
  }

  const win = new BrowserWindow(noteWindowOptions({ x: pos.x, y: pos.y, width, height }, pinned));
  win.setMenuBarVisibility(false);
  win.setMenu(null);
  registerNoteWindow(itemId, win);
  bindNoteTopmost(win, pinned);
  const index = rendererIndex();
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    win.loadURL(devUrl + "#note/" + encodeURIComponent(itemId))
      .catch((err) => log("load note failed:", err.message));
  } else {
    win.loadFile(index, { hash: "note/" + encodeURIComponent(itemId) })
      .catch((err) => log("load note failed:", err.message));
  }
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) {
      // 先置顶显示, 失焦时再按钉住状态把没钉住的放下去
      win.setAlwaysOnTop(true, "screen-saver");
      win.show();
      win.moveTop();
    }
    log("note window shown:", itemId, Date.now() - openedAt, "ms");
  });
}

function closeNoteWindows() {
  for (const win of [...noteWindows.values()]) {
    if (!win.isDestroyed()) win.close();
  }
  noteWindows.clear();
  if (warmNoteWindow && !warmNoteWindow.isDestroyed()) warmNoteWindow.close();
  warmNoteWindow = null;
  clearTimeout(warmNoteTimer);
  closeImageViewer();
}

/**
 * 关掉已经打开的看图窗口（重复点图片不会开出第二个）。
 */
function closeImageViewer() {
  if (imageViewer && !imageViewer.isDestroyed()) imageViewer.close();
  imageViewer = null;
}

/**
 * 大图查看窗口：深色外框 + 右上角关闭 + 底部信息条，可拖动，Esc/失焦关闭。
 * @param {string} relPath 相对于数据目录的图片路径（如 note_images/xxx.png）
 */
function openImageViewer(relPath) {
  const clean = String(relPath || "").replace(/^\/+/, "");
  if (!clean || !dataDir) return;
  const root = path.resolve(dataDir);
  const full = path.resolve(root, clean);
  if (!(full === root || full.startsWith(root + path.sep))) return;
  closeImageViewer();

  let naturalW = 480;
  let naturalH = 360;
  try {
    const size = nativeImage.createFromPath(full).getSize();
    if (size.width > 0 && size.height > 0) {
      naturalW = size.width;
      naturalH = size.height;
    }
  } catch (err) {
    log("read image size failed:", err.message);
  }

  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const limitW = Math.max(240, Math.floor(area.width * 0.8));
  const limitH = Math.max(180, Math.floor((area.height - 80) * 0.8));
  const ratio = Math.min(1, limitW / naturalW, limitH / naturalH);
  const viewW = Math.max(1, Math.round(naturalW * ratio));
  const viewH = Math.max(1, Math.round(naturalH * ratio));
  const width = viewW + 26;
  const height = viewH + 26 + INFO_BAR_H;
  const x = area.x + Math.max(0, Math.floor((area.width - width) / 2));
  const y = area.y + Math.max(0, Math.floor((area.height - height) / 2));

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    icon: APP_ICON,
    alwaysOnTop: true,
    webPreferences: {
      preload: preloadFile,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.setMenu(null);
  imageViewer = win;
  win.on("closed", () => {
    if (imageViewer === win) imageViewer = null;
  });
  win.on("blur", () => {
    if (win.isDestroyed()) return;
    setTimeout(() => {
      if (imageViewer === win && !win.isDestroyed() && !win.isFocused()) win.close();
    }, 300);
  });

  const index = rendererIndex();
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const hash = "view/" + encodeURIComponent(clean);
  if (devUrl) {
    win.loadURL(devUrl + "#" + hash)
      .catch((err) => log("load viewer failed:", err.message));
  } else {
    win.loadFile(index, { hash })
      .catch((err) => log("load viewer failed:", err.message));
  }
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) {
      win.setAlwaysOnTop(true, "screen-saver");
      win.show();
      win.moveTop();
    }
  });
}

/**
 * 猜数据目录(跟 Python 那边同一套规则), 供启动早期读配置/注册图片协议
 * @returns {string} 数据目录
 */
function resolveDataDirEarly() {
  const override = String(process.env.TODO_DATA_DIR || "").trim();
  if (override) return override;
  const base = path.join(app.getPath("appData"), "TodoWidget");
  try {
    const picked = fs.readFileSync(path.join(base, "location.txt"), "utf8").trim();
    if (picked && fs.existsSync(picked)) return picked;
  } catch (err) {
    // 没有指针文件就用默认目录
  }
  return base;
}

/**
 * 从磁盘抢先读一份配置, 窗口先按上次的位置/大小/收起状态摆出来
 * @returns {object} 配置对象
 */
function readConfEarly() {
  const explicit = String(process.env.TODO_CONF || "").trim();
  const files = explicit
    ? [explicit, explicit + ".bak"]
    : [path.join(resolveDataDirEarly(), "todo_config.json"),
       path.join(resolveDataDirEarly(), "todo_config.json.bak")];
  for (const file of files) {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (data && typeof data === "object") return data;
    } catch (err) {
      // 配置坏了就看备份
    }
  }
  return {};
}

/**
 * 注册 todo-asset 图片协议; 数据目录以后端为准, 这里先用猜到的目录
 */
function registerAssetProtocol() {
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
}

/**
 * 后端就绪后补上真实配置: 置顶状态按配置来, 再把整份状态推给界面
 * @param {object} state 后端状态
 */
function applyMainWindowState(state) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const conf = state.conf || {};
  mainWindow.__conf = conf;
  refreshTrayMenu();
  const topmost = Boolean(conf.topmost);
  mainWindow.setAlwaysOnTop(topmost, topmost ? "screen-saver" : "normal");
  if (topmost) mainWindow.moveTop();
  sendToWindow(mainWindow, "state-changed", state);
}

let launchAt = 0;

async function start() {
  launchAt = Date.now();
  const portable = process.env.PORTABLE_EXECUTABLE_FILE || "";
  log("portable exe:", portable || "(none)");
  if (portable) {
    try {
      const old = portable + ".old";
      if (fs.existsSync(old)) fs.rmSync(old, { force: true });
    } catch (err) {
      log("cleanup old update failed:", err.message);
    }
  }

  // 先把前端复制到固定目录, 之后临时解压目录被清也能继续开新窗口
  prepareAppCache();

  // 先把窗口摆出来(用本地配置), 双击后马上能看到东西;
  // 后端在后台慢慢起, 起来以后再把状态推给界面
  dataDir = resolveDataDirEarly();
  try {
    const wallpaper = path.join(dataDir, "theme_bg", "neon-maid-v1.png");
    const original = fs.existsSync(wallpaper) && fs.statSync(wallpaper).size === 62022 &&
      require("crypto").createHash("sha256").update(fs.readFileSync(wallpaper)).digest("hex") ===
        "887175f0b101aaf24c20819df4f18b8292f4d9ba193ad9db4a9fabc742eddff0";
    if (original || !fs.existsSync(wallpaper)) {
      fs.mkdirSync(path.dirname(wallpaper), { recursive: true });
      fs.copyFileSync(path.join(__dirname, "assets", "neon-maid-v1.png"), wallpaper, original ? 0 : fs.constants.COPYFILE_EXCL);
    }
  } catch (err) {
    log("Install neon maid wallpaper failed:", err.message);
  }
  registerAssetProtocol();
  createWindow({ conf: readConfEarly() });
  createTray();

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
  cachedState = state;
  try {
    dataDir = await rpc.call("data_dir", []);
  } catch (err) {
    log("data dir failed:", err.message);
  }
  log("backend ready, lists:", state.lists.length, "version:", state.version,
      "in", Date.now() - launchAt, "ms");
  startAiBridge(state);
  applyMainWindowState(state);
  scheduleWarmNote(1200);
  // 设置/清单管理/配色编辑器也提前建好隐藏窗口，打开时直接显示
  schedulePrewarm("settings", 2200);
  schedulePrewarm("manager", 3600);
  schedulePrewarm("theme", 5200);
  if (process.env.TODO_OPEN_SETTINGS === "1") {
    setTimeout(openSettingsWindow, 800);
  }
  if (process.env.TODO_OPEN_MANAGER === "1") {
    setTimeout(openManagerWindow, 800);
  }
  if (process.env.TODO_OPEN_NOTE) {
    setTimeout(() => openNoteWindow(process.env.TODO_OPEN_NOTE), 800);
  }
  if (process.env.TODO_OPEN_GANTT === "1") {
    setTimeout(openGanttWindow, 1200);
  }
  if (process.env.TODO_TEST_UPDATE === "1") {
    setTimeout(async () => {
      const result = await checkUpdate();
      log("update check result:", JSON.stringify(result));
    }, 1500);
  }
}

const NO_BROADCAST = new Set([
  "bootstrap", "state", "ping", "get_note", "set_note", "set_note_meta",
]);

ipcMain.handle("rpc", async (event, method, ...args) => {
  try {
    const result = await rpc.call(method, args,
      method === "bootstrap" ? 60000 : 30000);
    if (result && Array.isArray(result.lists)) cachedState = result;
    if (mainWindow && result && result.conf) mainWindow.__conf = result.conf;
    // 主界面里改了置顶/锁定大小，托盘菜单的勾选状态也要跟着变
    if (method === "set_conf" || method === "reset_conf") {
      refreshTrayMenu();
      if (aiBridge && result && result.conf) {
        aiBridge.setEnabled(result.conf.ai_enabled !== false);
      }
    }
    if (method === "reset_conf" && result && result.conf && mainWindow) {
      // 配置重置后把窗口也摆回默认：展开、大小回到默认、置顶按默认来
      applyFolded(false);
      mainWindow.setAlwaysOnTop(Boolean(result.conf.topmost), result.conf.topmost ? "screen-saver" : "normal");
      if (result.conf.topmost) mainWindow.moveTop();
      closeThemeEditorWindow();
    }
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

ipcMain.handle("window:resize", (event, width, height, x, y) => {
  const win = windowOf(event);
  if (!win) return;
  const isSettings = win === settingsWindow;
  const isNote = [...noteWindows.values()].includes(win);
  const isManager = win === managerWindow;
  const isTheme = win === themeEditorWindow;
  const minWidth = (isSettings ? 400 : isNote ? 280 : isManager ? 380
    : isTheme ? 620 : MIN_CONTENT_W) + SHADOW_MARGIN * 2;
  const minHeight = (isSettings ? 300 : isNote ? 180 : isManager ? 240
    : isTheme ? 420 : MIN_CONTENT_H) + SHADOW_MARGIN * 2;
  const nextWidth = Math.max(minWidth, Math.round(width));
  const nextHeight = Math.max(minHeight, Math.round(height));
  const bounds = { width: nextWidth, height: nextHeight };
  // 拖左边时右边要钉住：宽度被最小值截断后按右边界反推 x，窗口不能整体跑偏
  if (Number.isFinite(x)) {
    const right = Math.round(x) + Math.round(width);
    bounds.x = right - nextWidth;
  }
  if (Number.isFinite(y)) {
    const bottom = Math.round(y) + Math.round(height);
    bounds.y = bottom - nextHeight;
  }
  win.setBounds(bounds);
});

ipcMain.handle("window:minimize", (event) => {
  const win = windowOf(event);
  if (win) win.minimize();
});

ipcMain.handle("window:hide", (event) => {
  const win = windowOf(event);
  if (!win) return;
  if (win === mainWindow) {
    appHidden = true;
    closeNoteWindows();
  }
  win.hide();
  if (win === mainWindow && settingsWindow) settingsWindow.hide();
  if (win === mainWindow && managerWindow) managerWindow.hide();
  if (win === mainWindow && ganttWindow) ganttWindow.hide();
  if (win === mainWindow || win === settingsWindow) closeThemeEditorWindow();
});

ipcMain.handle("window:open-manager", () => {
  openManagerWindow();
});

ipcMain.handle("window:open-gantt", () => {
  openGanttWindow();
});

ipcMain.handle("window:open-note", (_event, itemId) => {
  openNoteWindow(String(itemId));
});

ipcMain.handle("notes:main-click", () => {
  for (const win of noteWindows.values()) {
    sendToWindow(win, "note:main-focus");
  }
});

ipcMain.handle("note:view-image", (_event, relPath) => {
  openImageViewer(relPath);
});

/**
 * 读剪贴板里的图片并存进数据目录，返回便签相对路径。
 * 剪贴板里没有图片时返回空串，前端照常走默认粘贴。
 */
ipcMain.handle("note:paste-image", async () => {
  try {
    const found = await readClipboardImage(log);
    if (!found) return "";
    try {
      const token = await rpc.call("add_note_image", [found.source]);
      return token || "";
    } finally {
      removeTempImage(found.temp, log);
    }
  } catch (err) {
    log("paste image failed:", err.message);
    return "";
  }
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

/**
 * 便签里选文件：可以多选，返回绝对路径数组（取消时返回空数组）
 * @param {object} event ipc 事件
 */
ipcMain.handle("note:pick-file", async (event) => {
  const win = windowOf(event);
  const result = await dialog.showOpenDialog(win || mainWindow, {
    title: "选择文件",
    properties: ["openFile", "multiSelections"],
  });
  if (result.canceled) return [];
  return result.filePaths;
});

/**
 * 便签里选文件夹，返回带结尾分隔符的绝对路径（取消时返回空串）
 * @param {object} event ipc 事件
 */
ipcMain.handle("note:pick-folder", async (event) => {
  const win = windowOf(event);
  const result = await dialog.showOpenDialog(win || mainWindow, {
    title: "选择文件夹",
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths.length) return "";
  const dir = result.filePaths[0];
  return /[\\/]$/.test(dir) ? dir : dir + path.sep;
});

/**
 * 批量看路径还在不在，预览里的文件胶囊据此变灰/加删除线
 * @param {Array<string>} targets 绝对路径列表
 */
ipcMain.handle("files:stat", (_event, targets) => {
  const out = {};
  if (!Array.isArray(targets)) return out;
  for (const target of targets.slice(0, 200)) {
    const text = String(target || "");
    if (!text) continue;
    try {
      const stat = fs.statSync(text);
      out[text] = { exists: true, isDir: stat.isDirectory() };
    } catch (err) {
      // 取不到就算不存在（网络盘没连、文件被删都是这个结果），不需要逐条报错
      out[text] = { exists: false, isDir: /[\\/]$/.test(text) };
    }
  }
  return out;
});

/**
 * 只接受绝对路径：渲染进程传进来的都是识别出来的本机路径
 * @param {string} value 待检查的路径
 */
function absoluteTarget(value) {
  const text = String(value || "");
  if (!text) return "";
  return path.isAbsolute(text) ? text : "";
}

ipcMain.handle("app:open-path", async (_event, value) => {
  const target = absoluteTarget(value);
  if (!target) return { ok: false, error: "路径无效" };
  if (process.env.TODO_TEST_NO_SHELL === "1") {
    log("open path (test):", target);
    return { ok: true };
  }
  const error = await shell.openPath(target);
  if (error) {
    log("open path failed:", target, error);
    return { ok: false, error: "文件可能被移动或删除" };
  }
  return { ok: true };
});

ipcMain.handle("app:show-in-folder", async (_event, value) => {
  const target = absoluteTarget(value);
  if (!target) return { ok: false, error: "路径无效" };
  if (process.env.TODO_TEST_NO_SHELL === "1") {
    log("show in folder (test):", target);
    return { ok: true };
  }
  try {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      const error = await shell.openPath(target);
      return error ? { ok: false, error: "文件夹打不开" } : { ok: true };
    }
    shell.showItemInFolder(target);
    return { ok: true };
  } catch (err) {
    log("show in folder failed:", target, err.message);
    return { ok: false, error: "文件可能被移动或删除" };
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

/**
 * 弹出系统右键菜单: 不受窗口大小/边界限制
 * 不传 position 时出现在鼠标旁边; 传了就固定在 (x, y) 下拉
 * 菜单项被点击后把 id 回传给渲染进程执行对应动作
 * @param {object} event ipc 事件
 * @param {Array} items 菜单项 [{id, label, enabled, type, checked}]
 * @param {{x: number, y: number}|null} position 窗口内的弹出位置
 */
ipcMain.handle("menu:popup", (event, items, position) => {
  const win = windowOf(event);
  if (!win || win.isDestroyed() || !Array.isArray(items)) return;
  const template = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    if (item.type === "separator") {
      template.push({ type: "separator" });
      continue;
    }
    template.push({
      label: String(item.label || ""),
      enabled: item.enabled !== false,
      type: item.type === "checkbox" ? "checkbox" : "normal",
      checked: Boolean(item.checked),
      click: () => {
        if (!win.isDestroyed()) {
          sendToWindow(win, "menu:action", String(item.id || ""));
        }
      },
    });
  }
  if (!template.length) return;
  const menu = Menu.buildFromTemplate(template);
  const options = { window: win };
  if (position && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.y))) {
    options.x = Math.round(Number(position.x));
    options.y = Math.round(Number(position.y));
  }
  menu.popup(options);
});

ipcMain.handle("window:open-settings", () => {
  openSettingsWindow();
});

ipcMain.handle("window:open-theme-editor", (_event, payload) => {
  openThemeEditorWindow(payload);
});

ipcMain.handle("theme:payload", () => themeEditorPayload);

ipcMain.handle("note:activation", (event) => {
  const payload = pendingActivations.get(event.sender.id) || null;
  pendingActivations.delete(event.sender.id);
  return payload;
});

ipcMain.on("ui:ready", (_event, name) => {
  const key = String(name || "");
  if (!key || uiReadySeen.has(key)) return;
  const started = uiStarted.get(key);
  if (!started) return;
  uiReadySeen.add(key);
  log("ui ready:", key, Date.now() - started, "ms");
});

ipcMain.handle("state:snapshot", () => cachedState);

ipcMain.handle("window:quit", quitApp);

ipcMain.handle("window:topmost", (event, value) => {
  const win = windowOf(event);
  if (!win) return;
  const isNote = [...noteWindows.values()].includes(win);
  if (isNote) {
    // 便签: 钉住就一直置顶; 取消钉住立刻放下去, 点图钉就能看出区别
    win.__notePinned = Boolean(value);
    win.setAlwaysOnTop(Boolean(value), value ? "screen-saver" : "normal");
    if (value) win.moveTop();
    return;
  }
  win.setAlwaysOnTop(Boolean(value), value ? "screen-saver" : "normal");
  if (value) win.moveTop();
});

ipcMain.handle("window:folded", (event, value, width) => {
  const win = windowOf(event);
  if (win === mainWindow) applyFolded(value, width);
});

ipcMain.handle("app:open-external", (_event, url) => {
  const text = String(url || "");
  if (!/^https?:\/\//i.test(text)) return;
  if (process.env.TODO_TEST_NO_SHELL === "1") {
    log("open external (test):", text);
    return;
  }
  shell.openExternal(text).catch((err) => log("open external failed:", err.message));
});

/**
 * 把文字放进剪贴板（“复制完整路径”用），页面里的 navigator.clipboard
 * 在 file:// 下不一定可用，统一走主进程
 * @param {string} value 要复制的文字
 */
ipcMain.handle("clipboard:write", (_event, value) => {
  try {
    clipboard.writeText(String(value || ""));
    return true;
  } catch (err) {
    log("clipboard write failed:", err.message);
    return false;
  }
});

ipcMain.handle("app:info", () => ({
  packaged: app.isPackaged,
  version: app.getVersion(),
}));

ipcMain.handle("ai:status", () => (aiBridge ? aiBridge.status() : {
  enabled: false,
  running: false,
  port: 0,
  url: "",
  bridge_file: "",
  mcp_server: "",
}));

/**
 * 开机自启要指到「用户双击的那个 exe」：便携版每次运行都解压到临时目录，
 * 用 process.execPath 会随临时目录失效，所以优先用 PORTABLE_EXECUTABLE_FILE。
 */
function autostartPath() {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

ipcMain.handle("app:autostart-get", () => {
  if (!app.isPackaged) return false;
  try {
    return Boolean(app.getLoginItemSettings({ path: autostartPath() }).openAtLogin);
  } catch (err) {
    log("autostart read failed:", err.message);
    return false;
  }
});

ipcMain.handle("app:autostart-set", (_event, value) => {
  if (!app.isPackaged) return false;
  try {
    const path = autostartPath();
    app.setLoginItemSettings({ openAtLogin: Boolean(value), path });
    return Boolean(app.getLoginItemSettings({ path }).openAtLogin);
  } catch (err) {
    log("autostart write failed:", err.message);
    return false;
  }
});

ipcMain.handle("update:check", () => checkUpdate());
ipcMain.handle("update:download", () => downloadUpdate());
ipcMain.handle("update:install", () => installUpdate());

/**
 * 全局单实例锁文件: 不管用哪个 --user-data-dir 启动, 都只能有一个实例
 * @returns {string} 锁文件路径
 */
function instanceLockFile() {
  return path.join(app.getPath("appData"), "TodoWidget2", "instance.lock");
}

/**
 * 进程还在不在(用来清理上次崩溃留下的锁)
 * @param {number} pid 进程号
 * @returns {boolean} 是否还活着
 */
function processAlive(pid) {
  if (!pid || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // 没权限看这个进程, 说明它还在
    return err.code === "EPERM";
  }
}

/**
 * 抢全局单实例锁; 抢不到说明已经有一份在跑
 * @returns {boolean} 是否抢到
 */
function acquireInstanceLock() {
  const file = instanceLockFile();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const old = Number(String(fs.readFileSync(file, "utf8")).trim());
    if (processAlive(old)) return false;
  } catch (err) {
    if (err.code !== "ENOENT") log("read instance lock failed:", err.message);
  }
  try {
    fs.writeFileSync(file, String(process.pid), "utf8");
  } catch (err) {
    // 锁文件写不了就别挡住启动
    log("write instance lock failed:", err.message);
    return true;
  }
  app.on("will-quit", () => {
    try {
      const pid = Number(String(fs.readFileSync(file, "utf8")).trim());
      if (pid === process.pid) fs.rmSync(file, { force: true });
    } catch (err) {
      // 锁文件已经没了就不用管
    }
  });
  return true;
}

/**
 * 第二份被挡下时的提示: 弹个信息框再退出, 免得看着像双击没反应
 */
function warnAlreadyRunning() {
  const show = () => {
    dialog.showMessageBox({
      type: "info",
      title: "待办清单",
      message: "已经有一个「待办清单」在运行了",
      detail: "不能同时开两个。可以点右下角托盘里的图标，或者直接切到已经打开的那一份。",
      buttons: ["知道了"],
      noLink: true,
      icon: nativeImage.createFromPath(APP_ICON),
    }).then(() => app.quit()).catch(() => app.quit());
  };
  if (app.isReady()) show();
  else app.whenReady().then(show).catch(() => app.quit());
}

const gotElectronLock = process.env.TODO_TEST_NO_SINGLE === "1"
  ? true
  : app.requestSingleInstanceLock();
const gotGlobalLock = process.env.TODO_TEST_NO_SINGLE === "1"
  ? true
  : (gotElectronLock ? acquireInstanceLock() : false);
if (!gotElectronLock || !gotGlobalLock) {
  log("another instance is running, quit");
  warnAlreadyRunning();
} else {
  app.on("second-instance", showWindow);
  app.on("before-quit", () => {
    quitting = true;
    if (aiBridge) aiBridge.stop();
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
