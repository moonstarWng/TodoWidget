import { _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page } from "playwright";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

export const DESKTOP = path.resolve(__dirname, "..");
export const REPO = path.resolve(DESKTOP, "..");
const SEED = path.join(__dirname, "seed_db.py");

export type Seed = {
  listId: string;
  secondId: string;
  today: string;
  prevMonth: string;
  lastYear: string;
  noteText: string;
  imageText: string;
  imageToken: string;
  todayText: string;
  prevText: string;
  yearText: string;
  groupText: string;
};

export type Harness = {
  app: ElectronApplication;
  page: Page;
  dir: string;
  db: string;
  conf: string;
  seed: Seed;
};

export async function launchApp(): Promise<Harness> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todo-e2e-"));
  const db = path.join(dir, "test.db");
  const conf = path.join(dir, "conf.json");
  const data = path.join(dir, "data");
  const raw = execFileSync("py", ["-3", SEED, db, conf, data], {
    cwd: REPO,
    encoding: "utf8",
  });
  const line = raw.trim().split(/\r?\n/).pop() || "{}";
  const seed = JSON.parse(line) as Seed;
  return openApp(dir, seed);
}

/**
 * 用已有数据目录再开一次（模拟重启后数据/窗口状态是否还在）。
 * @param harness 之前那次启动的现场
 */
export async function relaunchApp(harness: Harness): Promise<Harness> {
  await stopApp(harness);
  return openApp(harness.dir, harness.seed);
}

async function openApp(dir: string, seed: Seed): Promise<Harness> {
  const db = path.join(dir, "test.db");
  const conf = path.join(dir, "conf.json");
  const data = path.join(dir, "data");
  // 用 Electron 自带的 node 跑 playwright 时环境里会有 ELECTRON_RUN_AS_NODE，
  // 被测应用继承到就会退化成 node、启动失败，这里统一去掉
  const baseEnv = { ...process.env };
  delete baseEnv.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [".", `--user-data-dir=${path.join(dir, "profile")}`],
    cwd: DESKTOP,
    env: {
      ...baseEnv,
      TODO_DB: db,
      TODO_CONF: conf,
      TODO_DATA_DIR: data,
      TODO_OPEN_SETTINGS: "0",
      TODO_OPEN_MANAGER: "0",
      TODO_OPEN_NOTE: "",
      TODO_SETTINGS_EDITOR: "0",
      TODO_TEST_UPDATE: "0",
      TODO_TEST_NO_SHELL: "1",
      TODO_TEST_NO_SINGLE: "1",
    },
  });
  const page = await app.firstWindow();
  await page.waitForSelector(".frame", { timeout: 30000 });
  return { app, page, dir, db, conf, seed };
}

/**
 * 只关掉程序，保留数据目录（接着用 relaunchApp 重启）。
 * @param harness 启动现场
 */
export async function stopApp(harness: Harness) {
  try {
    await harness.app.close();
  } catch {
    /* 已经关掉就算了 */
  }
}

export async function closeApp(harness: Harness) {
  try {
    await harness.app.close();
  } catch {
    /* 已经关掉就算了 */
  }
  try {
    fs.rmSync(harness.dir, { recursive: true, force: true });
  } catch {
    /* 临时目录删不掉也不影响结论 */
  }
}

export async function waitForWindow(
  app: ElectronApplication,
  hash: string
): Promise<Page> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find((win) => win.url().includes(hash));
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`没等到窗口 ${hash}`);
}

export async function getState(page: Page): Promise<any> {
  return page.evaluate(async () => (window as any).todoApi.invoke("bootstrap"));
}

export function findItem(state: any, text: string): any {
  const walk = (items: any[]): any => {
    for (const item of items) {
      if (item.text === text) return item;
      const found = walk(item.children || []);
      if (found) return found;
    }
    return null;
  };
  for (const list of state.lists || []) {
    const found = walk(list.items || []);
    if (found) return found;
  }
  return null;
}

export function rowByText(page: Page, text: string) {
  return page
    .locator(".row")
    .filter({ has: page.locator(".text", { hasText: new RegExp(`^${escapeRe(text)}$`) }) })
    .first();
}

export function escapeRe(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function setConf(page: Page, values: Record<string, unknown>) {
  return page.evaluate(
    async (patch) => (window as any).todoApi.invoke("set_conf", patch),
    values
  );
}

export async function findItemId(page: Page, text: string): Promise<string> {
  const state = await getState(page);
  const walk = (items: any[]): string => {
    for (const item of items) {
      if (item.text === text) return item.id;
      const found = walk(item.children || []);
      if (found) return found;
    }
    return "";
  };
  for (const list of state.lists || []) {
    const found = walk(list.items || []);
    if (found) return found;
  }
  return "";
}

/**
 * 双击任务打开便签并等窗口出来（便签窗口可能是预热窗复用，不会有 window 事件）
 * @param h 启动现场
 * @param text 任务文字
 */
export async function openNoteWindowByText(
  h: Harness,
  text: string
): Promise<Page> {
  const id = await findItemId(h.page, text);
  const promise = waitForWindow(h.app, "#note/" + encodeURIComponent(id));
  await rowByText(h.page, text).locator(".text").dblclick();
  const note = await promise;
  await note.waitForSelector(".note-frame", { timeout: 20000 });
  return note;
}
