import { expect, test } from "@playwright/test";
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import {
  closeApp,
  findItem,
  getState,
  launchApp,
  rowByText,
  setConf,
  waitForWindow,
} from "./helpers";

test("启动、后端连接、时间隔板、已完成天/月/年收纳", async () => {
  const h = await launchApp();
  try {
    await expect(h.page.locator(".title")).toHaveText("测试清单");
    await expect(h.page.locator(".banner")).toHaveCount(0);
    const separators = await h.page.locator(".sep").allTextContents();
    expect(separators.some((text) => text.includes("今天"))).toBeTruthy();

    await h.page.locator(".tab", { hasText: "已完成" }).click();
    await expect(h.page.locator(".gsep").first()).toBeVisible();

    const year = h.seed.lastYear.slice(0, 4);
    const yearName = h.page.locator(".gsep .gname", { hasText: year }).first();
    await expect(yearName).toHaveText(year);
    await yearName.click();

    const month = h.seed.lastYear.slice(0, 7);
    const monthName = h.page.locator(".gsep .gname", { hasText: month }).first();
    await expect(monthName).toBeVisible();
    await monthName.click();

    const dayName = h.page.locator(".gsep .gname", { hasText: h.seed.lastYear });
    await expect(dayName.first()).toBeVisible();
  } finally {
    await closeApp(h);
  }
});

test("切主题即时生效，设置窗口不挡主界面", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    const settingsWin = await h.app.browserWindow(settings);
    await settingsWin.evaluate((win) => win.setPosition(920, 80));

    await settings.locator('.theme-cell[title^="浅色"]').click();
    await expect
      .poll(async () => h.page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()))
      .toBe("#f7f8fa");
    expect(settings.isClosed()).toBe(false);

    const before = await getState(h.page);
    await rowByText(h.page, h.seed.todayText).locator(".box").click();
    await expect
      .poll(async () => (await getState(h.page)).counts.done)
      .toBe(before.counts.done + 1);
  } finally {
    await closeApp(h);
  }
});

test("折叠 / 展开改窗口高度", async () => {
  const h = await launchApp();
  try {
    const mainWin = await h.app.browserWindow(h.page);
    await h.page.locator(".fold").click();
    await expect
      .poll(async () => (await mainWin.evaluate((win) => win.getBounds())).height)
      .toBeLessThan(160);
    await expect(h.page.locator(".rows")).toHaveCount(0);

    await h.page.locator(".fold").click();
    await expect
      .poll(async () => (await mainWin.evaluate((win) => win.getBounds())).height)
      .toBeGreaterThan(450);
  } finally {
    await closeApp(h);
  }
});

test("手动模式拖拽排序生效", async () => {
  const h = await launchApp();
  try {
    await setConf(h.page, { sort_mode_pending: "manual" });
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    await h.page.waitForTimeout(400);

    const source = rowByText(h.page, h.seed.todayText);
    const target = rowByText(h.page, h.seed.yearText);
    const sourceBox = await source.locator(".text").boundingBox();
    const targetBox = await target.locator(".text").boundingBox();
    expect(sourceBox && targetBox).toBeTruthy();
    if (!sourceBox || !targetBox) return;

    await h.page.mouse.move(sourceBox.x + 4, sourceBox.y + sourceBox.height / 2);
    await h.page.mouse.down();
    await h.page.mouse.move(
      targetBox.x + 4,
      targetBox.y + targetBox.height * 0.8,
      { steps: 12 }
    );
    await h.page.mouse.up();
    await h.page.waitForTimeout(800);

    const state = await getState(h.page);
    const list = state.lists.find((item: any) => item.id === state.current);
    const texts = list.items.filter((item: any) => !item.done).map((item: any) => item.text);
    const moved = texts.indexOf(h.seed.todayText);
    const anchor = texts.indexOf(h.seed.yearText);
    expect(moved).toBeGreaterThan(anchor);
  } finally {
    await closeApp(h);
  }
});

test("便签：保存、钉住、主窗口焦点关闭未钉住", async () => {
  const h = await launchApp();
  try {
    const openNote = async () => {
      const promise = h.app.waitForEvent("window", { timeout: 15000 });
      await rowByText(h.page, h.seed.noteText).locator(".text").dblclick();
      const note = await promise;
      await note.waitForSelector(".note-frame");
      return note;
    };

    let note = await openNote();
    await expect(note.locator(".note-text")).toHaveValue(/便签内容/);
    await note.locator(".note-text").fill("新的便签内容");
    await note.waitForTimeout(900);

    const noteData = await h.page.evaluate(async (text) => {
      const api = (window as any).todoApi;
      const state = await api.invoke("bootstrap");
      const walk = (items: any[]): any => {
        for (const item of items) {
          if (item.text === text) return item;
          const found = walk(item.children || []);
          if (found) return found;
        }
        return null;
      };
      let id = "";
      for (const list of state.lists) {
        const found = walk(list.items);
        if (found) { id = found.id; break; }
      }
      return api.invoke("get_note", id);
    }, h.seed.noteText);
    expect(noteData.text).toContain("新的便签内容");

    await note.locator(".note-btn.close").click();
    await expect.poll(() => note.isClosed()).toBe(true);

    note = await openNote();
    await expect(note.locator(".note-text")).toHaveValue(/新的便签内容/);
    const noteWin = await h.app.browserWindow(note);
    const mainWin = await h.app.browserWindow(h.page);
    await noteWin.evaluate((win) => win.setPosition(920, 80));
    const focusMain = async () => {
      await h.page.locator(".rows").click({ position: { x: 300, y: 20 } });
      await mainWin.evaluate((win) => win.focus());
    };
    const pinBtn = note.locator(".note-head .note-btn").first();
    await pinBtn.click();
    await expect(pinBtn).toHaveAttribute("title", "取消钉住");
    await note.waitForTimeout(300);
    await focusMain();
    await h.page.waitForTimeout(600);
    expect(note.isClosed()).toBe(false);

    await pinBtn.click();
    await expect(pinBtn).toHaveAttribute("title", "钉在最前");
    await note.waitForTimeout(400);
    await focusMain();
    await expect.poll(() => note.isClosed(), { timeout: 8000 }).toBe(true);
  } finally {
    await closeApp(h);
  }
});

test("清单管理：隐藏后主界面看不到，恢复后回来", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openManager());
    const manager = await waitForWindow(h.app, "#manage");
    await manager.waitForSelector(".manager-frame");

    const row = manager
      .locator(".manager-row")
      .filter({ hasText: "测试清单" })
      .first();
    await row.locator("button.mini", { hasText: "隐藏" }).click();
    await expect
      .poll(async () => (await getState(h.page)).hidden_count)
      .toBe(1);
    const hiddenState = await getState(h.page);
    expect(hiddenState.lists.some((item: any) => item.name === "测试清单")).toBe(false);
    await expect(manager.locator(".manager-group-title", { hasText: "已隐藏" })).toBeVisible();

    const hiddenRow = manager
      .locator(".manager-row")
      .filter({ hasText: "测试清单" })
      .first();
    await hiddenRow.locator("button.mini", { hasText: "恢复" }).click();
    await expect
      .poll(async () => (await getState(h.page)).hidden_count)
      .toBe(0);
    const restored = await getState(h.page);
    expect(restored.lists.some((item: any) => item.name === "测试清单")).toBe(true);
  } finally {
    await closeApp(h);
  }
});

test("后端进程被杀后能自动重连并继续操作", async () => {
  const h = await launchApp();
  try {
    const marker = path.basename(h.dir);
    const command = `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${marker}*' -and $_.Name -match 'python|py' } | Select-Object -ExpandProperty ProcessId"`;
    const output = execSync(command, { encoding: "utf8" }).trim();
    const pids = output.split(/\s+/).filter(Boolean);
    expect(pids.length).toBeGreaterThan(0);
    for (const pid of pids) {
      try {
        execSync(`taskkill /PID ${pid} /T /F`, { stdio: "ignore" });
      } catch {
        /* 已经被杀了 */
      }
    }

    await expect
      .poll(async () => h.page.evaluate(async () => {
        try {
          await (window as any).todoApi.invoke("ping");
          return true;
        } catch {
          return false;
        }
      }), { timeout: 20000 })
      .toBe(true);

    const before = await getState(h.page);
    await rowByText(h.page, h.seed.todayText).locator(".box").click();
    await expect
      .poll(async () => (await getState(h.page)).counts.done)
      .toBe(before.counts.done + 1);
  } finally {
    await closeApp(h);
  }
});

test("页面刷新后 IPC 仍然连着（不再出现后端未连接）", async () => {
  const h = await launchApp();
  try {
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    await expect(h.page.locator(".title")).toHaveText("测试清单");
    const ping = await h.page.evaluate(async () => (window as any).todoApi.invoke("ping"));
    expect(ping.ok).toBe(true);
  } finally {
    await closeApp(h);
  }
});

test("配置保存会留 .bak 备份", async () => {
  const h = await launchApp();
  try {
    await setConf(h.page, { show_stat: false });
    const backup = h.conf + ".bak";
    expect(fs.existsSync(backup)).toBe(true);
    const oldConf = JSON.parse(fs.readFileSync(backup, "utf8"));
    const newConf = JSON.parse(fs.readFileSync(h.conf, "utf8"));
    expect(oldConf.show_stat).toBe(true);
    expect(newConf.show_stat).toBe(false);
  } finally {
    await closeApp(h);
  }
});

test("开发版检查更新给出提示，不会崩溃", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    await settings.locator(".settings-tab", { hasText: "关于与更新" }).click();
    await settings.locator("button.ghost", { hasText: "检查更新" }).click();
    await expect(settings.locator(".note", { hasText: "开发版不检查更新" })).toBeVisible();
  } finally {
    await closeApp(h);
  }
});

test("新建自定义配色并立即生效", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    await settings.locator("button.ghost", { hasText: "新建配色" }).click();
    const editor = await waitForWindow(h.app, "#theme");
    await editor.waitForSelector(".theme-frame");
    await expect(editor.locator(".theme-tab")).toHaveCount(3);
    await editor.locator(".theme-text").fill("测试配色");
    await editor.locator(".theme-btn.primary", { hasText: "保存" }).click();
    await expect.poll(() => editor.isClosed(), { timeout: 8000 }).toBe(true);

    const state = await getState(h.page);
    expect(state.conf.themes.length).toBe(1);
    expect(String(state.conf.theme)).toMatch(/^custom:/);
    await expect
      .poll(async () => h.page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()))
      .toBe("#1b1d24");
  } finally {
    await closeApp(h);
  }
});
