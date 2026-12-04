import { expect, test } from "@playwright/test";
import fs from "fs";
import {
  closeApp,
  getState,
  launchApp,
  relaunchApp,
  rowByText,
  setConf,
  stopApp,
  waitForWindow,
} from "./helpers";

async function openNote(h: Awaited<ReturnType<typeof launchApp>>, text: string) {
  const promise = h.app.waitForEvent("window", { timeout: 15000 });
  await rowByText(h.page, text).locator(".text").dblclick();
  const note = await promise;
  await note.waitForSelector(".note-frame");
  return note;
}

function viewerWindows(h: Awaited<ReturnType<typeof launchApp>>) {
  return h.app.windows().filter((win) => win.url().includes("#view"));
}

test("便签编辑态直接显示图片，点开看图窗口，重复点不叠窗口", async () => {
  const h = await launchApp();
  try {
    const note = await openNote(h, h.seed.imageText);
    await expect(note.locator(".note-thumb")).toHaveCount(1);

    await note.locator(".note-thumb").click();
    const viewer = await waitForWindow(h.app, "#view");
    await viewer.waitForSelector(".viewer-frame");
    await expect(viewer.locator(".viewer-size")).toHaveText("200 × 120");
    await expect(viewer.locator(".viewer-name")).toHaveText("seed-view.png");
    // 按 Esc 会当场关窗，CDP 常常来不及回包，这里忽略这个报错
    await viewer.keyboard.press("Escape").catch(() => undefined);
    await expect.poll(() => viewer.isClosed(), { timeout: 5000 }).toBe(true);

    // 连着触发两次也只留一个看图窗口，不会叠出第二个
    for (let i = 0; i < 2; i += 1) {
      await h.page.evaluate(
        (token) => (window as any).todoApi.viewImage(token),
        h.seed.imageToken
      );
      await h.page.waitForTimeout(200);
    }
    await h.page.waitForTimeout(900);
    const views = viewerWindows(h);
    expect(views.length).toBe(1);
    const current = views[0];
    await current.keyboard.press("Escape").catch(() => undefined);
    await expect.poll(() => current.isClosed(), { timeout: 5000 }).toBe(true);
  } finally {
    await closeApp(h);
  }
});

test("便签预览态单击图片放大", async () => {
  const h = await launchApp();
  try {
    const note = await openNote(h, h.seed.imageText);
    await note.locator(".note-btn", { hasText: "预览" }).click();
    const image = note.locator(".note-img");
    await expect(image).toBeVisible();
    await image.click();

    const viewer = await waitForWindow(h.app, "#view");
    await viewer.waitForSelector(".viewer-frame");
    await expect(viewer.locator(".viewer-size")).toHaveText("200 × 120");
    await viewer.locator(".viewer-close").click();
    await expect.poll(() => viewer.isClosed(), { timeout: 5000 }).toBe(true);
  } finally {
    await closeApp(h);
  }
});

test("隐藏到托盘再显示，界面内容还在", async () => {
  const h = await launchApp();
  try {
    const mainWin = await h.app.browserWindow(h.page);
    await mainWin.evaluate((win) => win.hide());
    await h.page.waitForTimeout(400);
    expect(await mainWin.evaluate((win) => win.isVisible())).toBe(false);

    await mainWin.evaluate((win) => win.show());
    await h.page.waitForTimeout(400);
    await expect(h.page.locator(".title")).toHaveText("测试清单");
    await expect(h.page.locator(".row").first()).toBeVisible();
  } finally {
    await closeApp(h);
  }
});

test("钉住的便签重启后不会自动弹出来", async () => {
  const h = await launchApp();
  let second = h;
  try {
    const state = await getState(h.page);
    const list = state.lists.find((item: any) => item.id === state.current);
    const target = list.items.find((item: any) => item.text === h.seed.noteText);
    await h.page.evaluate(
      async (id) => (window as any).todoApi.invoke("set_note_meta", id, { pinned: true }),
      target.id
    );

    second = await relaunchApp(h);
    await second.page.waitForTimeout(1500);
    expect(second.app.windows().length).toBe(1);
    const again = await getState(second.page);
    const listAgain = again.lists.find((item: any) => item.id === again.current);
    const pinned = listAgain.items.find((item: any) => item.text === h.seed.noteText);
    expect(pinned.note_pinned).toBe(true);
  } finally {
    await closeApp(second);
  }
});

test("配置文件坏掉时回退到 .bak，程序照常启动", async () => {
  const h = await launchApp();
  let second = h;
  try {
    await setConf(h.page, { show_stat: false });
    expect(fs.existsSync(h.conf + ".bak")).toBe(true);
    await stopApp(h);
    fs.writeFileSync(h.conf, "{ 这不是 JSON", "utf8");

    second = await relaunchApp(h);
    await expect(second.page.locator(".title")).toHaveText("测试清单");
    const state = await getState(second.page);
    expect(state.conf.show_stat).toBe(true);
  } finally {
    await closeApp(second);
  }
});

test("关掉统计后主界面不再显示统计", async () => {
  const h = await launchApp();
  try {
    await expect(h.page.locator(".stat")).toHaveCount(1);
    await setConf(h.page, { show_stat: false });
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    await expect(h.page.locator(".stat")).toHaveCount(0);
  } finally {
    await closeApp(h);
  }
});

test("清单管理底栏和提示不会被内容挤出窗口", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openManager());
    const manager = await waitForWindow(h.app, "#manage");
    await manager.waitForSelector(".manager-frame");
    await expect(manager.locator(".manager-note")).toBeInViewport();
    await expect(manager.locator(".manager-foot")).toBeInViewport();

    const foot = await manager.locator(".manager-foot").boundingBox();
    const inner = await manager.evaluate(() => window.innerHeight);
    expect(foot).toBeTruthy();
    if (foot) expect(foot.y + foot.height).toBeLessThanOrEqual(inner + 1);
  } finally {
    await closeApp(h);
  }
});

test("关于页有 GitHub 项目主页链接", async () => {  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    await settings.locator(".settings-tab", { hasText: "关于与更新" }).click();
    await expect(settings.getByText("GitHub 项目主页")).toBeVisible();
  } finally {
    await closeApp(h);
  }
});

test("换配色时主窗口不会跳回旧位置", async () => {
  const h = await launchApp();
  try {
    const mainWin = await h.app.browserWindow(h.page);
    await mainWin.evaluate((win) => win.setPosition(120, 160));
    await h.page.waitForTimeout(500);
    const before = await mainWin.evaluate((win) => win.getBounds());

    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    await settings.locator('.theme-cell[title^="浅色"]').click();
    await h.page.waitForTimeout(700);
    await expect
      .poll(async () => h.page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()))
      .toBe("#f7f8fa");

    const after = await mainWin.evaluate((win) => win.getBounds());
    expect(after.x).toBe(before.x);
    expect(after.y).toBe(before.y);
    expect(after.width).toBe(before.width);
    expect(after.height).toBe(before.height);
  } finally {
    await closeApp(h);
  }
});
