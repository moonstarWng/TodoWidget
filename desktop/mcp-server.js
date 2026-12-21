#!/usr/bin/env node
/**
 * TodoWidget2 MCP 服务（stdio）
 *
 * AI 客户端通过它读写正在运行的「待办清单」：
 * - 读取清单和任务树
 * - 基于一个任务新建任务 / 子任务
 * - 把任务勾成完成（只会进入「待审阅」，由用户最终确认）
 *
 * 连接信息从数据目录的 ai-bridge.json 里读，端口和 token 每次启动都会更新，
 * 所以这里每次工具调用都重新读一遍文件。
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const SERVER_INFO = { name: "todo-widget", version: "1.0.0" };

const TOOLS = [
  {
    name: "todo_get_state",
    description:
      "读取待办清单的当前状态：所有清单和任务树（含清单 id/名字、任务 id、完成状态、待审阅标记）。"
      + "每个项目对应一个已有清单；先看清单名挑对项目，再看任务 id 建子任务或勾完成。",
    inputSchema: {
      type: "object",
      properties: {
        include_done: {
          type: "boolean",
          description: "是否包含已完成/已勾选的任务，默认 true",
        },
      },
    },
  },
  {
    name: "todo_create_tasks",
    description:
      "新建任务或子任务。可以一次建一整棵任务树（tasks 里嵌套 subtasks）。"
      + "每个项目用 TodoWidget 里对应的已有清单：建根任务时传 list_name（清单名）"
      + "或 list_id；建子任务时传 parent_id。都不传才落到当前清单根层。"
      + "AI 建出来的任务会带 creator=ai 标记。",
    inputSchema: {
      type: "object",
      required: ["tasks"],
      properties: {
        list_id: { type: "string", description: "放到哪个清单（清晰 id），默认当前清单" },
        list_name: {
          type: "string",
          description: "放到哪个清单（按清单名匹配，如项目名）；没传 list_id 时生效，都不传用当前清单",
        },
        parent_id: { type: "string", description: "父任务 id，建子任务时传" },
        tasks: {
          type: "array",
          description: "要建的任务树",
          items: {
            type: "object",
            required: ["text"],
            properties: {
              text: { type: "string", description: "任务内容" },
              note: { type: "string", description: "便签正文，可选" },
              due: { type: "string", description: "预期完成日期 YYYY-MM-DD，可选" },
              subtasks: {
                type: "array",
                description: "子任务，结构和 tasks 的元素相同",
                items: { type: "object" },
              },
            },
          },
        },
      },
    },
  },
  {
    name: "todo_complete_task",
    description:
      "把任务勾成完成。默认自动通过；如果用户在设置里切到「手动审批」，"
      + "任务会先标成「待审阅」，由用户在待办清单里点通过或驳回。"
      + "开始任务时先规划建好任务树，每完成一步就勾掉对应任务。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", description: "任务 id" },
      },
    },
  },
];

/**
 * 可能存放 ai-bridge.json 的目录（按优先级）
 * @returns {string[]} 目录列表
 */
function bridgeCandidates() {
  const explicit = String(process.env.TODO_AI_BRIDGE || "").trim();
  if (explicit) return [explicit];
  const dirs = [];
  const override = String(process.env.TODO_DATA_DIR || "").trim();
  if (override) dirs.push(override);
  const appData = process.env.APPDATA || process.env.LOCALAPPDATA || "";
  if (appData) {
    const base = path.join(appData, "TodoWidget");
    try {
      const picked = fs.readFileSync(path.join(base, "location.txt"), "utf8").trim();
      if (picked) dirs.push(picked);
    } catch (err) {
      // 没有指针文件就用默认目录
    }
    dirs.push(base);
  }
  dirs.push(path.join(os.homedir(), "AppData", "Roaming", "TodoWidget"));
  const unique = [];
  for (const dir of dirs) {
    const file = path.join(dir, "ai-bridge.json");
    if (!unique.includes(file)) unique.push(file);
  }
  return unique.filter((file) => {
    try {
      return fs.statSync(file).isFile();
    } catch (err) {
      return false;
    }
  });
}

/**
 * 读当前有效的桥接信息
 * @returns {object} ai-bridge.json 内容
 */
function bridgeInfo() {
  const files = bridgeCandidates();
  if (!files.length) {
    throw new Error("找不到 ai-bridge.json：请先启动待办清单（Electron 版）");
  }
  let data = null;
  for (const file of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object") {
        data = parsed;
        break;
      }
    } catch (err) {
      // 换下一个候选
    }
  }
  if (!data) throw new Error("ai-bridge.json 读不出来，请重启待办清单");
  if (!data.enabled) {
    throw new Error("AI 联动已关闭：请在待办清单的设置里打开");
  }
  if (!data.url || !data.token) {
    throw new Error("待办清单还没准备好 AI 连接，请稍等或重启程序");
  }
  return data;
}

/**
 * 调待办清单的本地 HTTP 接口
 * @param {string} method HTTP 方法
 * @param {string} route 路径
 * @param {object} body 请求体
 * @returns {Promise<object>} 响应 JSON
 */
async function api(method, route, body) {
  const info = bridgeInfo();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(info.url + route, {
      method,
      headers: {
        authorization: `Bearer ${info.token}`,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await response.json();
    } catch (err) {
      throw new Error(`待办清单返回了非 JSON 内容（${response.status}）`);
    }
    if (!response.ok || !data || data.ok === false) {
      const reason = data && data.error ? data.error : `HTTP ${response.status}`;
      throw new Error(reason);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 去掉已完成任务（只给 AI 看未完成时用）
 * @param {object[]} items 任务节点
 * @returns {object[]} 过滤后的节点
 */
function hideDone(items) {
  return (items || [])
    .filter((item) => !item.done)
    .map((item) => ({ ...item, children: hideDone(item.children) }));
}

/**
 * 执行一个工具调用
 * @param {string} name 工具名
 * @param {object} args 参数
 * @returns {Promise<object>} 工具结果
 */
async function callTool(name, args) {
  if (name === "todo_get_state") {
    const data = await api("GET", "/api/state");
    const state = data.state;
    if (args && args.include_done === false) {
      state.lists = state.lists.map((list) => ({
        ...list,
        items: hideDone(list.items),
      }));
    }
    return { content: [{ type: "text", text: JSON.stringify(state, null, 2) }] };
  }
  if (name === "todo_create_tasks") {
    const tasks = args && args.tasks;
    if (!Array.isArray(tasks) || !tasks.length) {
      throw new Error("tasks 必须是非空数组");
    }
    const payload = { tasks };
    if (args.list_id) payload.list_id = String(args.list_id);
    if (args.list_name) payload.list_name = String(args.list_name);
    if (args.parent_id) payload.parent_id = String(args.parent_id);
    const data = await api("POST", "/api/create", payload);
    const created = data.created || [];
    const lines = created.map((item) => `- ${item.text} (${item.id})`);
    const text = `已创建 ${created.length} 个任务：\n${lines.join("\n")}`;
    return { content: [{ type: "text", text }] };
  }
  if (name === "todo_complete_task") {
    const id = args && args.id ? String(args.id) : "";
    if (!id) throw new Error("缺少任务 id");
    const data = await api("POST", `/api/tasks/${encodeURIComponent(id)}/complete`, {});
    const text = data.review_status === "pending"
      ? `已勾选任务 ${id}，已进入待审阅；用户确认后才算正式完成。`
      : `已勾选任务 ${id}，已完成（当前为自动审批，不需要再审阅）。`;
    return { content: [{ type: "text", text }] };
  }
  throw new Error(`没有这个工具: ${name}`);
}

/**
 * 写一条 JSON-RPC 消息
 * @param {object} message 消息
 */
function writeMessage(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

/**
 * 处理一条 JSON-RPC 消息
 * @param {object} message 消息
 */
async function handleMessage(message) {
  if (!message || typeof message !== "object") return;
  const id = message.id;
  const method = message.method;
  if (typeof method !== "string") return;
  // 客户端通知不需要回包
  if (id === undefined || id === null) return;
  try {
    if (method === "initialize") {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: (message.params && message.params.protocolVersion) || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }
    if (method === "ping") {
      writeMessage({ jsonrpc: "2.0", id, result: {} });
      return;
    }
    if (method === "tools/list") {
      writeMessage({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }
    if (method === "tools/call") {
      const name = message.params && message.params.name;
      const args = (message.params && message.params.arguments) || {};
      if (!TOOLS.some((tool) => tool.name === name)) {
        writeMessage({
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `没有这个工具: ${name}` },
        });
        return;
      }
      try {
        const result = await callTool(name, args);
        writeMessage({ jsonrpc: "2.0", id, result });
      } catch (err) {
        writeMessage({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: err.message }],
            isError: true,
          },
        });
      }
      return;
    }
    if (method === "shutdown") {
      writeMessage({ jsonrpc: "2.0", id, result: null });
      return;
    }
    writeMessage({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `不支持的方法: ${method}` },
    });
  } catch (err) {
    writeMessage({
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: err.message },
    });
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  // 兼容按行分隔的 JSON；遇到 Content-Length 头就按长度取
  for (;;) {
    const text = buffer.replace(/^\s+/, "");
    if (!text) {
      buffer = "";
      return;
    }
    if (/^content-length:/i.test(text)) {
      const split = text.indexOf("\r\n\r\n");
      if (split < 0) return;
      const header = text.slice(0, split);
      const match = /content-length:\s*(\d+)/i.exec(header);
      if (!match) {
        buffer = text.slice(split + 4);
        continue;
      }
      const length = Number(match[1]);
      const payload = text.slice(split + 4);
      if (Buffer.byteLength(payload, "utf8") < length) {
        buffer = text;
        return;
      }
      const body = Buffer.from(payload, "utf8").slice(0, length).toString("utf8");
      buffer = Buffer.from(payload, "utf8").slice(length).toString("utf8");
      let message = null;
      try {
        message = JSON.parse(body);
      } catch (err) {
        writeMessage({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "JSON 解析失败" },
        });
      }
      if (message) void handleMessage(message);
      continue;
    }
    const index = text.indexOf("\n");
    if (index < 0) return;
    const line = text.slice(0, index).trim();
    buffer = text.slice(index + 1);
    if (!line) continue;
    let message = null;
    try {
      message = JSON.parse(line);
    } catch (err) {
      writeMessage({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "JSON 解析失败" },
      });
    }
    if (message) void handleMessage(message);
  }
});

process.stdin.on("end", () => {
  process.exit(0);
});