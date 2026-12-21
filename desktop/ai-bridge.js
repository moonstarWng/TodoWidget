const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const BRIDGE_FILE = "ai-bridge.json";
const MAX_BODY = 1024 * 1024;

/**
 * 递归把任务节点压成给 AI 看的结构（不带便签正文和界面样式）
 * @param {object} item 后端任务节点
 * @returns {object} 精简节点
 */
function summaryNode(item) {
  const kids = Array.isArray(item.children) ? item.children : [];
  return {
    id: item.id,
    text: item.text || "",
    done: Boolean(item.done),
    open: Boolean(item.open),
    due: item.due || "",
    created: item.created || "",
    completed: item.completed || "",
    creator: item.creator || "",
    review_status: item.review_status || "",
    pending_review: Boolean(item.pending_review),
    review_count: Number(item.review_count) || 0,
    children: kids.map(summaryNode),
  };
}

/**
 * 给 AI 用的状态摘要：清单 + 当前清单 + 待审阅数量
 * @param {object} state 后端整份状态
 * @returns {object} 精简状态
 */
function summarizeState(state) {
  const lists = (state.lists || []).map((list) => ({
    id: list.id,
    name: list.name,
    current: list.id === state.current,
    items: (list.items || []).map(summaryNode),
  }));
  return {
    current: state.current,
    review_pending: Number(state.review_pending) || 0,
    lists,
  };
}

/**
 * 在整份状态里按 id 找任务节点
 * @param {object} state 后端状态
 * @param {string} itemId 任务 id
 * @returns {object|null} 任务节点
 */
function findNode(state, itemId) {
  const walk = (items) => {
    for (const item of items || []) {
      if (item.id === itemId) return item;
      const found = walk(item.children);
      if (found) return found;
    }
    return null;
  };
  for (const list of (state && state.lists) || []) {
    const found = walk(list.items);
    if (found) return found;
  }
  return null;
}

/**
 * 把响应写成 JSON
 * @param {http.ServerResponse} res 响应
 * @param {number} status HTTP 状态码
 * @param {object} data 响应体
 */
function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

/**
 * 读请求体（限制 1MB，防止误发大文件）
 * @param {http.IncomingMessage} req 请求
 * @returns {Promise<object>} 解析后的 JSON
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("请求体太大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(new Error("请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

class AiBridge {
  /**
   * @param {object} options 依赖
   * @param {string} options.dataDir 数据目录（ai-bridge.json 放这里）
   * @param {(method: string, params: unknown[]) => Promise<object>} options.call 调后端 RPC
   * @param {(state: object) => void} options.onState 数据变化后广播给界面
   * @param {(msg: string) => void} options.log 日志
   * @param {string} options.mcpServer MCP 脚本路径
   * @param {string} options.version 应用版本
   */
  constructor(options) {
    this.dataDir = options.dataDir;
    this.call = options.call;
    this.onState = options.onState || (() => {});
    this.log = options.log || (() => {});
    this.mcpServer = options.mcpServer || "";
    this.version = options.version || "";
    this.server = null;
    this.port = 0;
    this.enabled = false;
    this.bridgeFile = path.join(this.dataDir, BRIDGE_FILE);
    this.token = this.loadToken();
    this.writeBridge();
  }

  /**
   * 读上次的 token（尽量让 AI 那边的连接配置跨重启还能用）
   * @returns {string} 48 位十六进制 token
   */
  loadToken() {
    try {
      const data = JSON.parse(fs.readFileSync(this.bridgeFile, "utf8"));
      if (typeof data.token === "string" && /^[0-9a-f]{48}$/.test(data.token)) {
        return data.token;
      }
    } catch (err) {
      // 第一次运行还没有 bridge 文件
    }
    return crypto.randomBytes(24).toString("hex");
  }

  /**
   * 把连接信息写到数据目录，MCP 脚本/client 从这里发现端口和 token
   */
  writeBridge() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const data = {
        version: 1,
        app: "TodoWidget2",
        app_version: this.version,
        enabled: this.enabled,
        running: Boolean(this.server) && this.port > 0,
        port: this.port,
        url: this.port ? `http://127.0.0.1:${this.port}` : "",
        token: this.token,
        mcp_server: this.mcpServer,
        pid: process.pid,
        updated_at: new Date().toISOString(),
      };
      const tmp = this.bridgeFile + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
      fs.renameSync(tmp, this.bridgeFile);
    } catch (err) {
      this.log("ai bridge write failed:", err.message);
    }
  }

  /**
   * 给设置界面的状态
   * @returns {object} 是否启用/正在监听/地址等
   */
  status() {
    return {
      enabled: this.enabled,
      running: Boolean(this.server) && this.port > 0,
      port: this.port,
      url: this.port ? `http://127.0.0.1:${this.port}` : "",
      bridge_file: this.bridgeFile,
      mcp_server: this.mcpServer,
    };
  }

  /**
   * 按配置启用/停用
   * @param {boolean} value 是否允许 AI 连接
   */
  setEnabled(value) {
    if (value) this.start();
    else this.stop();
  }

  start() {
    this.enabled = true;
    if (this.server) {
      this.writeBridge();
      return;
    }
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((err) => {
        this.log("ai bridge request failed:", err.message);
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: err.message });
        else res.end();
      });
    });
    server.on("error", (err) => {
      this.log("ai bridge listen failed:", err.message);
      this.server = null;
      this.port = 0;
      this.writeBridge();
    });
    this.server = server;
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      this.port = address && typeof address === "object" ? address.port : 0;
      this.log("ai bridge listening:", `http://127.0.0.1:${this.port}`);
      this.writeBridge();
    });
  }

  stop() {
    this.enabled = false;
    if (this.server) {
      try {
        this.server.close();
      } catch (err) {
        this.log("ai bridge close failed:", err.message);
      }
      this.server = null;
      this.port = 0;
    }
    this.writeBridge();
  }

  /**
   * 检查请求带的 token
   * @param {http.IncomingMessage} req 请求
   * @returns {boolean} token 是否正确
   */
  authorized(req) {
    const header = String(req.headers.authorization || "");
    const bearer = header.toLowerCase().startsWith("bearer ")
      ? header.slice(7).trim()
      : "";
    const token = bearer || String(req.headers["x-todo-token"] || "").trim();
    if (!token || token.length !== this.token.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(this.token));
    } catch (err) {
      return false;
    }
  }

  /**
   * 处理一次 HTTP 请求
   * @param {http.IncomingMessage} req 请求
   * @param {http.ServerResponse} res 响应
   */
  async handle(req, res) {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (!this.authorized(req)) {
      sendJson(res, 401, { ok: false, error: "token 不正确，请重新读取 ai-bridge.json" });
      return;
    }
    if (!this.enabled) {
      sendJson(res, 503, { ok: false, error: "AI 联动已关闭，请在待办清单的设置里打开" });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/ping") {
      sendJson(res, 200, {
        ok: true,
        app: "TodoWidget2",
        version: this.version,
        enabled: true,
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      const state = await this.call("state", []);
      sendJson(res, 200, { ok: true, state: summarizeState(state) });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/create") {
      const body = await readBody(req);
      const state = await this.call("ai_create", [body]);
      this.onState(state);
      sendJson(res, 200, {
        ok: true,
        created: state.created || [],
        review_pending: Number(state.review_pending) || 0,
      });
      return;
    }
    const completeMatch = /^\/api\/tasks\/([^/]+)\/complete$/.exec(url.pathname);
    if (req.method === "POST" && completeMatch) {
      const itemId = decodeURIComponent(completeMatch[1]);
      const state = await this.call("ai_complete", [itemId]);
      this.onState(state);
      const node = findNode(state, itemId);
      sendJson(res, 200, {
        ok: true,
        id: itemId,
        review_status: node ? node.review_status || "" : "",
        review_pending: Number(state.review_pending) || 0,
      });
      return;
    }
    sendJson(res, 404, { ok: false, error: "没有这个接口" });
  }
}

/**
 * 建一个 AI 联动桥（不立刻监听，由 start()/setEnabled() 决定）
 * @param {object} options 见 AiBridge 构造参数
 * @returns {AiBridge}
 */
function createAiBridge(options) {
  return new AiBridge(options);
}

module.exports = { createAiBridge, summarizeState };