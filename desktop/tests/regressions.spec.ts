import { expect, test } from "@playwright/test";
import fs from "fs";
import path from "path";
import {
  closeApp,
  findItemId,
  getState,
  launchApp,
  openNoteWindowByText,
  relaunchApp,
  rowByText,
  setConf,
  stopApp,
  waitForWindow,
} from "./helpers";

async function openNote(h: Awaited<ReturnType<typeof launchApp>>, text: string) {
  return openNoteWindowByText(h, text);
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

test("便签里的文件路径：预览成胶囊、缺失变灰、右键移除", async () => {
  const h = await launchApp();
  try {
    const file = path.join(h.dir, "测试文件.txt");
    fs.writeFileSync(file, "x");
    const missing = path.join(h.dir, "不存在.pdf");

    const note = await openNote(h, h.seed.noteText);
    await note.locator(".note-btn", { hasText: "编辑" }).click();
    await note.locator(".note-text").fill(`- 文件：${file}\n- 缺失：${missing}`);
    await note.locator(".note-btn", { hasText: "预览" }).click();

    await expect(note.locator(".fchip")).toHaveCount(2);
    await expect(note.locator(".fchip.bad")).toHaveCount(1);
    await expect(note.locator(".note-file-status")).toHaveText("2 个文件，1 个找不到");

    // 缺失文件的「打开」是禁用的，移除后正文里不再有这条路径
    await note.locator(".fchip.bad").click({ button: "right" });
    await expect(note.locator(".file-ctx-menu")).toHaveCount(1);
    await expect(note.locator(".file-ctx-menu .note-menu-item.hot")).toBeDisabled();
    await note.locator(".file-ctx-menu .note-menu-item.danger").click();

    await note.locator(".note-btn", { hasText: "编辑" }).click();
    const value = await note.locator(".note-text").inputValue();
    expect(value).not.toContain(missing);
    expect(value).toContain(file);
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
    await second.page.waitForTimeout(1800);
    // 预热用的便签窗口是隐藏的，这里只数真正显示出来的窗口
    const visible = await second.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter((win) => win.isVisible()).length);
    expect(visible).toBe(1);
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

test("收起后窗口跟着变窄，标题不省略", async () => {
  const h = await launchApp();
  try {
    const mainWin = await h.app.browserWindow(h.page);
    const before = await mainWin.evaluate((win) => win.getBounds());
    await h.page.locator(".fold").click();
    await expect
      .poll(async () => (await mainWin.evaluate((win) => win.getBounds())).width)
      .toBeLessThan(before.width * 0.7);
    // 反复收放也要量得准，偶尔差 1px 就会出省略号
    for (let round = 0; round < 3; round += 1) {
      const title = h.page.locator(".title");
      await expect(title).toHaveText("待办清单");
      const metrics = await title.evaluate((el) => ({
        scroll: (el as HTMLElement).scrollWidth,
        client: (el as HTMLElement).clientWidth,
      }));
      expect(metrics.scroll).toBeLessThanOrEqual(metrics.client + 1);
      await h.page.locator(".fold").click();
      await h.page.waitForTimeout(350);
      await h.page.locator(".fold").click();
      await h.page.waitForTimeout(350);
    }
  } finally {
    await closeApp(h);
  }
});

test("收起横条支持自定义文字和文字动画", async () => {
  const h = await launchApp();
  try {
    await setConf(h.page, {
      folded_text: "今天也要加油",
      folded_effects: ["marquee", "breathe"],
    });
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    await h.page.locator(".fold").click();
    const title = h.page.locator(".title");
    const copy = title.locator(".folded-copy").first();
    await expect(copy).toHaveText("今天也要加油");
    await expect(title).toHaveClass(/effect-marquee/);
    await expect(title).toHaveClass(/effect-breathe/);
    // 短文字不滚动
    await expect(title).not.toHaveClass(/scrolling/);

    // 超长文字：横条宽度固定后自动开跑马灯
    const longText = "这是一段很长很长很长很长很长很长很长很长的收起文字";
    await setConf(h.page, { folded_text: longText });
    await expect(copy).toHaveText(longText);
    await expect(title).toHaveClass(/scrolling/);

    // 设置里给了常用文字选项，点一下就能换上，点「待办清单」回到默认
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    await settings.locator(".settings-tab", { hasText: "窗口" }).click();
    await settings.locator(".chip", { hasText: "专注当下" }).click();
    await expect
      .poll(async () => (await getState(h.page)).conf.folded_text)
      .toBe("专注当下");
    await expect(copy).toHaveText("专注当下");
    await settings.locator(".chip", { hasText: "待办清单" }).click();
    await expect
      .poll(async () => (await getState(h.page)).conf.folded_text)
      .toBe("");
  } finally {
    await closeApp(h);
  }
});

test("手动排序模式下双击行任意位置都能打开便签", async () => {
  const h = await launchApp();
  try {
    await setConf(h.page, { sort_mode_pending: "manual" });
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    await h.page.waitForTimeout(400);
    const row = rowByText(h.page, h.seed.todayText);
    const box = await row.boundingBox();
    expect(box).toBeTruthy();
    if (!box) return;
    const id = await findItemId(h.page, h.seed.todayText);
    const promise = waitForWindow(h.app, "#note/" + encodeURIComponent(id));
    await h.page.mouse.dblclick(box.x + box.width - 40, box.y + box.height / 2);
    const note = await promise;
    await note.waitForSelector(".note-frame");
    await expect(note.locator(".note-head .note-title")).toHaveText(h.seed.todayText);
  } finally {
    await closeApp(h);
  }
});

test("清单管理可以新建清单", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openManager());
    const manager = await waitForWindow(h.app, "#manage");
    await manager.waitForSelector(".manager-frame");
    await manager.locator(".manager-foot .primary").click();
    await manager.locator(".dialog-input").fill("新建的清单");
    await manager.locator(".dialog .primary").click();
    await expect
      .poll(async () => (await getState(h.page)).lists.some((item: any) => item.name === "新建的清单"))
      .toBe(true);
  } finally {
    await closeApp(h);
  }
});

test("清单管理批量隐藏勾选的清单", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openManager());
    const manager = await waitForWindow(h.app, "#manage");
    await manager.waitForSelector(".manager-frame");
    await manager.locator(".manager-mode").click();
    const first = manager.locator(".manager-row").first();
    await first.locator(".manager-check").click();
    await expect(manager.locator(".manager-sel")).toHaveText("已选 1 项");
    await manager.locator(".manager-batch .mini", { hasText: "隐藏" }).click();
    await expect
      .poll(async () => (await getState(h.page)).hidden_count)
      .toBe(1);
  } finally {
    await closeApp(h);
  }
});

test("配色编辑器是独立窗口，内容跟主线一致", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    await settings.locator("button.ghost", { hasText: "新建配色" }).click();
    const editor = await waitForWindow(h.app, "#theme");
    await editor.waitForSelector(".theme-frame");
    await expect(editor.locator(".theme-tab")).toHaveText(["颜色", "外观", "字体"]);
    await editor.locator(".theme-tab", { hasText: "字体" }).click();
    const fontOptions = editor.locator(".theme-select").first().locator("option");
    await expect.poll(() => fontOptions.count()).toBeGreaterThan(5);
    await editor.locator(".theme-tab", { hasText: "外观" }).click();
    await expect(editor.getByText("顶栏 / 底栏")).toBeVisible();
    await expect(editor.getByText("边框", { exact: true })).toBeVisible();

    await editor.locator(".theme-text").fill("窗口配色");
    await editor.locator(".theme-btn.primary", { hasText: "保存" }).click();
    await expect.poll(() => editor.isClosed(), { timeout: 8000 }).toBe(true);
    const state = await getState(h.page);
    const custom = (state.conf.themes as any[]).find((item) => item.name === "窗口配色");
    expect(Boolean(custom)).toBe(true);
    expect(String(state.conf.theme)).toBe(`custom:${custom.id}`);
  } finally {
    await closeApp(h);
  }
});

test("两个页签的排序方式分开生效", async () => {
  const h = await launchApp();
  try {
    await setConf(h.page, { sort_mode_pending: "manual", sort_mode_done: "manual" });
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    await h.page.locator(".tab", { hasText: "已完成" }).click();
    await expect(h.page.locator(".gsep")).toHaveCount(0);
    await expect(rowByText(h.page, "今天完成")).toBeVisible();

    await setConf(h.page, { sort_mode_done: "time" });
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    await h.page.locator(".tab", { hasText: "已完成" }).click();
    await expect.poll(() => h.page.locator(".gsep").count()).toBeGreaterThan(0);
  } finally {
    await closeApp(h);
  }
});

test("关掉设置窗口会一起关掉配色编辑器", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    await settings.locator("button.ghost", { hasText: "新建配色" }).click();
    const editor = await waitForWindow(h.app, "#theme");
    await editor.waitForSelector(".theme-frame");
    await settings.locator(".settings-close").click();
    await expect.poll(() => settings.isClosed(), { timeout: 5000 }).toBe(true);
    await expect.poll(() => editor.isClosed(), { timeout: 5000 }).toBe(true);
  } finally {
    await closeApp(h);
  }
});

test("收起后点击标题不会弹出清单切换", async () => {
  const h = await launchApp();
  try {
    await h.page.locator(".fold").click();
    await h.page.waitForTimeout(300);
    await h.page.locator(".title-btn").click();
    await h.page.waitForTimeout(400);
    await expect(h.page.locator(".menu")).toHaveCount(0);
    await expect(h.page.locator(".title")).toHaveText("待办清单");
  } finally {
    await closeApp(h);
  }
});

test("两次普通点击也能打开便签（激活窗口时的第一次点击不算双击）", async () => {
  const h = await launchApp();
  try {
    await setConf(h.page, { sort_mode_pending: "manual" });
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    await h.page.waitForTimeout(300);
    const box = await rowByText(h.page, h.seed.todayText).boundingBox();
    expect(box).toBeTruthy();
    if (!box) return;
    const x = box.x + box.width - 60;
    const y = box.y + box.height / 2;
    const id = await findItemId(h.page, h.seed.todayText);
    const promise = waitForWindow(h.app, "#note/" + encodeURIComponent(id));
    await h.page.mouse.move(x, y);
    await h.page.mouse.down();
    await h.page.mouse.up();
    await h.page.waitForTimeout(110);
    await h.page.mouse.down();
    await h.page.mouse.up();
    const note = await promise;
    await note.waitForSelector(".note-frame");
  } finally {
    await closeApp(h);
  }
});

test("便签位置存到屏幕外时会夹回屏幕里", async () => {
  const h = await launchApp();
  try {
    const state = await getState(h.page);
    const list = state.lists.find((item: any) => item.id === state.current);
    const target = list.items.find((item: any) => item.text === h.seed.noteText);
    await h.page.evaluate(
      async (id) => (window as any).todoApi.invoke(
        "set_note_meta", id, { pos: "9000,9000", size: "420x300" }
      ),
      target.id
    );
    const promise = waitForWindow(h.app, "#note/" + encodeURIComponent(target.id));
    await rowByText(h.page, h.seed.noteText).locator(".text").dblclick();
    const note = await promise;
    await note.waitForSelector(".note-frame");
    const noteWin = await h.app.browserWindow(note);
    const bounds = await noteWin.evaluate((win) => win.getBounds());
    const areas = await h.app.evaluate(({ screen }) =>
      screen.getAllDisplays().map((display) => display.workArea));
    const inside = areas.some((area) => (
      bounds.x >= area.x - 1
      && bounds.y >= area.y - 1
      && bounds.x + bounds.width <= area.x + area.width + 1
      && bounds.y + bounds.height <= area.y + area.height + 1
    ));
    expect(inside).toBe(true);
  } finally {
    await closeApp(h);
  }
});

test("设置窗口出现在屏幕中间", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    const bounds = await (await h.app.browserWindow(settings)).evaluate((win) => win.getBounds());
    const area = await h.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
    const dx = Math.abs((bounds.x + bounds.width / 2) - (area.x + area.width / 2));
    const dy = Math.abs((bounds.y + bounds.height / 2) - (area.y + area.height / 2));
    expect(dx).toBeLessThanOrEqual(10);
    expect(dy).toBeLessThanOrEqual(10);
  } finally {
    await closeApp(h);
  }
});

test("图片皮肤按 cover + zoom 裁切，不拉伸变形", async () => {
  const h = await launchApp();
  try {
    const theme = {
      id: "seedbg",
      name: "图片配色",
      mode: "image",
      bg: "#1b1d24",
      accent: "#5b9cff",
      fg: "",
      image: "theme_bg/seed-bg.png",
      zoom: 1,
      offset: [0, 0],
      alpha: 0,
      scrim: "off",
      radius: 8,
      border: { mode: "none", width: 2, color: "#3b7cf6", color2: "#8a5cf6" },
      bars_split: false,
    };
    await setConf(h.page, { themes: [theme], theme: "custom:seedbg" });
    await h.page.reload();
    await h.page.waitForSelector(".skin-layer");
    await h.page.waitForTimeout(600);
    const info = await h.page.evaluate(() => {
      const layer = document.querySelector(".skin-layer") as HTMLElement;
      const style = getComputedStyle(layer);
      return {
        size: style.backgroundSize,
        frameH: window.innerHeight - 48,
      };
    });
    expect(info.size).not.toContain("%");
    const parts = info.size.split(" ").map((value) => Number.parseFloat(value));
    expect(parts.length).toBe(2);
    // 200x120 的图在 340x560 的窗口里: cover 后高度正好等于窗口高
    expect(Math.abs(parts[1] - info.frameH)).toBeLessThanOrEqual(2);
    expect(parts[0]).toBeGreaterThanOrEqual(parts[1]);
  } finally {
    await closeApp(h);
  }
});

test("收起后标题区域恢复成可拖动", async () => {
  const h = await launchApp();
  try {
    const region = () => h.page.locator(".title-btn").evaluate(
      (el) => getComputedStyle(el).getPropertyValue("-webkit-app-region").trim()
    );
    expect(await region()).toBe("no-drag");
    await h.page.locator(".fold").click();
    await h.page.waitForTimeout(400);
    expect(await region()).toBe("drag");
    await expect(h.page.locator(".title-btn")).not.toHaveClass(/no-drag/);
  } finally {
    await closeApp(h);
  }
});

test("便签编辑态里的超链接也能点", async () => {
  const h = await launchApp();
  try {
    const row = rowByText(h.page, h.seed.noteText);
    await expect(row.locator(".note")).toHaveCount(1);
    const note = await openNote(h, h.seed.noteText);
    await expect(note.locator(".note-link-hit")).toHaveCount(1);
    await expect(note.locator(".note-link-hit").first()).toHaveAttribute("title", /example\.com/);
    await note.locator(".note-link-hit").first().click();
    expect(note.isClosed()).toBe(false);
    await expect
      .poll(() => fs.readFileSync(path.join(h.dir, "profile", "desktop.log"), "utf8"))
      .toContain("open external (test): https://example.com/demo");
    await note.locator(".note-btn", { hasText: "预览" }).click();
    await expect(note.locator(".note-preview a")).toContainText("example.com");
  } finally {
    await closeApp(h);
  }
});

test("便签可以拖右边和下边改大小", async () => {
  const h = await launchApp();
  try {
    const note = await openNote(h, h.seed.noteText);
    const win = await h.app.browserWindow(note);
    const before = await win.evaluate((item) => item.getBounds());

    const rightGrip = await note.locator(".note-grip-e").boundingBox();
    expect(rightGrip).toBeTruthy();
    if (!rightGrip) return;
    await note.mouse.move(rightGrip.x + 2, rightGrip.y + 40);
    await note.mouse.down();
    await note.mouse.move(rightGrip.x + 82, rightGrip.y + 40, { steps: 8 });
    await note.mouse.up();
    await expect
      .poll(async () => (await win.evaluate((item) => item.getBounds())).width)
      .toBeGreaterThan(before.width + 40);

    const widthAfter = (await win.evaluate((item) => item.getBounds())).width;
    const bottomGrip = await note.locator(".note-grip-s").boundingBox();
    expect(bottomGrip).toBeTruthy();
    if (!bottomGrip) return;
    await note.mouse.move(bottomGrip.x + 40, bottomGrip.y + 2);
    await note.mouse.down();
    await note.mouse.move(bottomGrip.x + 40, bottomGrip.y + 72, { steps: 8 });
    await note.mouse.up();
    await expect
      .poll(async () => (await win.evaluate((item) => item.getBounds())).height)
      .toBeGreaterThan(before.height + 40);
    const after = await win.evaluate((item) => item.getBounds());
    expect(after.width).toBeGreaterThanOrEqual(widthAfter - 2);
  } finally {
    await closeApp(h);
  }
});

test("窗口左边、右边、下边都能拖拽改大小，右下角不再有斜纹把手", async () => {
  const h = await launchApp();
  try {
    const win = await h.app.browserWindow(h.page);
    const before = await win.evaluate((item) => item.getBounds());
    await expect(h.page.locator(".grip")).toHaveCount(0);
    await expect(h.page.locator(".resize-w")).toHaveCount(1);
    await expect(h.page.locator(".resize-e")).toHaveCount(1);
    await expect(h.page.locator(".resize-s")).toHaveCount(1);

    // 右边往右拖：左边和上边不动，只变宽
    const right = await h.page.locator(".resize-e").boundingBox();
    expect(right).toBeTruthy();
    if (!right) return;
    await h.page.mouse.move(right.x + 2, right.y + 60);
    await h.page.mouse.down();
    await h.page.mouse.move(right.x + 102, right.y + 60);
    await h.page.mouse.up();
    await expect
      .poll(async () => (await win.evaluate((item) => item.getBounds())).width)
      .toBeGreaterThan(before.width + 60);
    const widened = await win.evaluate((item) => item.getBounds());
    expect(Math.abs(widened.x - before.x)).toBeLessThanOrEqual(2);

    // 左边往右拖：右边固定，窗口变窄并整体往右移
    const left = await h.page.locator(".resize-w").boundingBox();
    expect(left).toBeTruthy();
    if (!left) return;
    await h.page.mouse.move(left.x + 2, left.y + 60);
    await h.page.mouse.down();
    await h.page.mouse.move(left.x + 42, left.y + 60);
    await h.page.mouse.up();
    await expect
      .poll(async () => (await win.evaluate((item) => item.getBounds())).x)
      .toBeGreaterThan(widened.x + 10);
    const stretched = await win.evaluate((item) => item.getBounds());
    expect(stretched.width).toBeLessThan(widened.width - 10);
    expect(Math.abs(
      (stretched.x + stretched.width) - (widened.x + widened.width)
    )).toBeLessThanOrEqual(2);

    // 下边往下拖：只变高
    const bottom = await h.page.locator(".resize-s").boundingBox();
    expect(bottom).toBeTruthy();
    if (!bottom) return;
    await h.page.mouse.move(bottom.x + 40, bottom.y + 2);
    await h.page.mouse.down();
    await h.page.mouse.move(bottom.x + 40, bottom.y + 72);
    await h.page.mouse.up();
    await expect
      .poll(async () => (await win.evaluate((item) => item.getBounds())).height)
      .toBeGreaterThan(before.height + 40);
    const after = await win.evaluate((item) => item.getBounds());
    expect(after.x).toBe(stretched.x);
  } finally {
    await closeApp(h);
  }
});

test("任务文字被截断时，悬停浮出完整内容，移开就收起", async () => {
  const h = await launchApp();
  try {
    const id = await findItemId(h.page, h.seed.todayText);
    const longText = "这是一条很长很长的任务标题，用来验证悬停提示可以显示完整内容".repeat(3);
    await h.page.evaluate(
      async (payload) => (window as any).todoApi.invoke("set_text", payload.id, payload.text),
      { id, text: longText }
    );
    // 直接走 rpc 不会回推给发起的窗口，刷新一次让界面读到新文字
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    const row = rowByText(h.page, longText);
    await expect(row).toBeVisible();

    const text = row.locator(".text");
    const metrics = await text.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
    }));
    expect(metrics.scroll).toBeGreaterThan(metrics.client + 1);

    await text.hover();
    const hint = h.page.locator(".row-hint");
    await expect(hint).toBeVisible();
    await expect(hint).toHaveText(longText);

    await h.page.locator(".footer .gear").hover();
    await expect(hint).toHaveCount(0);
  } finally {
    await closeApp(h);
  }
});

test("便签编辑框里的长链接自动换行", async () => {
  const h = await launchApp();
  try {
    const note = await openNote(h, h.seed.noteText);
    const area = note.locator(".note-text");
    await area.fill(`https://example.com/${"verylong".repeat(30)}`);
    await note.waitForTimeout(400);
    const metrics = await area.evaluate((el) => ({
      scroll: (el as HTMLTextAreaElement).scrollWidth,
      client: (el as HTMLTextAreaElement).clientWidth,
    }));
    expect(metrics.scroll).toBeLessThanOrEqual(metrics.client + 1);
  } finally {
    await closeApp(h);
  }
});

test("便签回车自动续有序/无序列表", async () => {
  const h = await launchApp();
  try {
    const note = await openNote(h, h.seed.noteText);
    const area = note.locator(".note-text");
    await area.fill("1. 第一项");
    await area.press("End");
    await area.press("Enter");
    await expect(area).toHaveValue("1. 第一项\n2. ");
    await area.press("Enter");
    await expect(area).toHaveValue("1. 第一项\n");

    await area.fill("- 要点");
    await area.press("End");
    await area.press("Enter");
    await expect(area).toHaveValue("- 要点\n- ");
  } finally {
    await closeApp(h);
  }
});

test("全部恢复默认配置：设置回默认、数据还在", async () => {
  const h = await launchApp();
  try {
    await setConf(h.page, {
      theme: "light",
      show_stat: false,
      sort_mode_pending: "time",
      themes: [{ id: "keepme", name: "临时配色", mode: "solid", bg: "#123456" }],
      favorites: ["dark"],
    });
    await h.page.reload();
    await h.page.waitForSelector(".frame");
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    await settings.locator(".settings-tab", { hasText: "窗口" }).click();
    await settings.locator("button.ghost.danger", { hasText: "全部恢复默认配置" }).click();
    await settings.locator(".dialog .primary.danger", { hasText: "恢复默认" }).click();

    await expect
      .poll(async () => {
        const state = await getState(h.page);
        return {
          theme: state.conf.theme,
          showStat: state.conf.show_stat,
          sort: state.conf.sort_mode_pending,
          themes: (state.conf.themes as any[]).length,
          favorites: (state.conf.favorites as any[]).length,
          lists: state.lists.length,
        };
      })
      .toEqual({
        theme: "dark",
        showStat: true,
        sort: "manual",
        themes: 0,
        favorites: 0,
        lists: 2,
      });
  } finally {
    await closeApp(h);
  }
});

test("液态玻璃配色有渐变光斑和磨砂膜", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    await settings.locator('.theme-cell[title^="液态玻璃"]').click();
    await expect
      .poll(async () => (await getState(h.page)).conf.theme)
      .toBe("gradient:liquid_glass");
    await expect(h.page.locator(".skin-layer")).toHaveCount(1);
    const info = await h.page.evaluate(() => {
      const layer = document.querySelector(".skin-layer") as HTMLElement;
      const scrim = document.querySelector(".skin-scrim") as HTMLElement;
      return {
        image: getComputedStyle(layer).backgroundImage,
        scrimOff: scrim ? scrim.classList.contains("off") : true,
      };
    });
    expect(info.image).toContain("radial-gradient");
    expect(info.scrimOff).toBe(false);
  } finally {
    await closeApp(h);
  }
});

test("透明液态玻璃和几个玻璃配色都在，窗口是半透明的", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    const state = await getState(h.page);
    const names = (state.theme_swatches as any[])
      .filter((item) => String(item.name).startsWith("玻璃") || item.name === "透明玻璃")
      .map((item) => item.name);
    expect(names).toEqual(expect.arrayContaining(["透明玻璃", "玻璃·冰蓝", "玻璃·薄荷", "玻璃·玫瑰", "玻璃·晚霞", "玻璃·夜蓝"]));

    await settings.locator('.theme-cell[title^="透明玻璃"]').click();
    await expect
      .poll(async () => (await getState(h.page)).conf.theme)
      .toBe("gradient:glass_clear");
    const info = await h.page.evaluate(() => {
      const frame = document.querySelector(".frame") as HTMLElement;
      const layer = document.querySelector(".skin-layer") as HTMLElement;
      return {
        frameBg: getComputedStyle(frame).backgroundColor,
        frameClass: frame.className,
        image: getComputedStyle(layer).backgroundImage,
      };
    });
    expect(info.frameClass).toContain("glass-clear");
    expect(info.frameBg).toBe("rgba(0, 0, 0, 0)");
    expect(info.image).toContain("rgba(");
  } finally {
    await closeApp(h);
  }
});

test("磨砂液态玻璃配色有更厚的磨砂膜", async () => {
  const h = await launchApp();
  try {
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    await settings.waitForSelector(".settings-frame");
    const state = await getState(h.page);
    const names = (state.theme_swatches as any[])
      .map((item) => String(item.name))
      .filter((name) => name.startsWith("磨砂·"));
    expect(names).toEqual(expect.arrayContaining(["磨砂·雾蓝", "磨砂·藕粉", "磨砂·薄荷", "磨砂·暖沙", "磨砂·夜幕"]));

    await settings.locator('.theme-cell[title^="磨砂·雾蓝"]').click();
    await expect
      .poll(async () => (await getState(h.page)).conf.theme)
      .toBe("gradient:frost_blue");
    const info = await h.page.evaluate(() => {
      const scrim = document.querySelector(".skin-scrim") as HTMLElement;
      return {
        className: scrim.className,
        blur: getComputedStyle(scrim).backdropFilter,
      };
    });
    expect(info.className).toContain("frosted");
    expect(info.blur).toContain("blur(28px)");
  } finally {
    await closeApp(h);
  }
});

test("AI 建任务和子任务后自勾进入待审，用户通过或驳回", async () => {
  const h = await launchApp();
  const byId = (state: any, id: string): any => {
    const walk = (items: any[]): any => {
      for (const item of items) {
        if (item.id === id) return item;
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
  };
  try {
    const bridgeFile = path.join(h.dir, "data", "ai-bridge.json");
    await expect
      .poll(() => fs.existsSync(bridgeFile), { timeout: 15000 })
      .toBe(true);
    const bridge = JSON.parse(fs.readFileSync(bridgeFile, "utf8"));
    expect(bridge.enabled).toBe(true);
    expect(bridge.running).toBe(true);
    expect(bridge.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const unauthorized = await fetch(`${bridge.url}/api/state`);
    expect(unauthorized.status).toBe(401);

    const headers = {
      authorization: `Bearer ${bridge.token}`,
      "content-type": "application/json",
    };
    const state = await getState(h.page);
    const rootId = state.lists[0].items[0].id;
    // 默认自动通过；这里先切到手动审批来验证待审阅流程
    await setConf(h.page, { ai_review_mode: "manual" });

    const createdRes = await fetch(`${bridge.url}/api/create`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        parent_id: rootId,
        tasks: [
          { text: "AI 子任务", subtasks: [{ text: "AI 孙任务" }] },
        ],
      }),
    });
    expect(createdRes.status).toBe(200);
    const created = await createdRes.json();
    expect(created.ok).toBe(true);
    expect(created.created.length).toBe(2);

    const afterCreate = await getState(h.page);
    const subtask = byId(afterCreate, created.created[0].id);
    const leaf = byId(afterCreate, created.created[1].id);
    expect(subtask.creator).toBe("ai");
    expect(leaf.creator).toBe("ai");
    expect(leaf.review_status).toBe("");

    // 按项目清单建任务：传 list_name 会落到对应的已有清单
    const namedRes = await fetch(`${bridge.url}/api/create`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        list_name: state.lists[1].name,
        tasks: [{ text: "AI 按项目清单建的任务" }],
      }),
    });
    expect(namedRes.status).toBe(200);
    const named = await namedRes.json();
    const namedId = named.created[0].id;
    const afterNamed = await getState(h.page);
    expect(byId(afterNamed, namedId).creator).toBe("ai");
    expect(
      afterNamed.lists[1].items.some((item: any) => item.id === namedId)
    ).toBe(true);

    const doneRes = await fetch(
      `${bridge.url}/api/tasks/${leaf.id}/complete`,
      { method: "POST", headers, body: "{}" }
    );
    expect(doneRes.status).toBe(200);
    const afterComplete = await getState(h.page);
    const doneLeaf = byId(afterComplete, leaf.id);
    expect(doneLeaf.done).toBe(true);
    expect(doneLeaf.review_status).toBe("pending");
    expect(afterComplete.review_pending).toBe(1);

    const panel = h.page.locator(".review-panel");
    await panel.waitFor({ state: "visible", timeout: 8000 });
    await h.page.locator(".review-item-btn.primary").first().click();
    await expect
      .poll(async () => (await getState(h.page)).review_pending)
      .toBe(0);
    const approved = byId(await getState(h.page), leaf.id);
    expect(approved.review_status).toBe("approved");
    expect(approved.done).toBe(true);

    // 用户自己取消勾选会把审阅标记清掉，再让 AI 重新勾选
    await h.page.evaluate(
      async (id) => (window as any).todoApi.invoke("toggle_item", id),
      subtask.id
    );
    expect(byId(await getState(h.page), leaf.id).done).toBe(false);

    await h.page.evaluate(
      async (id) => (window as any).todoApi.invoke("ai_complete", id),
      subtask.id
    );
    await expect
      .poll(async () => (await getState(h.page)).review_pending)
      .toBe(1);
    await h.page.evaluate(
      async (id) => (window as any).todoApi.invoke("review_reject", id),
      subtask.id
    );
    const rejected = await getState(h.page);
    expect(rejected.review_pending).toBe(0);
    expect(byId(rejected, leaf.id).done).toBe(false);
    expect(byId(rejected, leaf.id).review_status).toBe("rejected");

    // 切回自动通过：AI 勾选直接算完成，不再进待审
    await setConf(h.page, { ai_review_mode: "auto" });
    await h.page.evaluate(
      async (id) => (window as any).todoApi.invoke("ai_complete", id),
      subtask.id
    );
    const autoDone = await getState(h.page);
    expect(autoDone.review_pending).toBe(0);
    expect(byId(autoDone, leaf.id).done).toBe(true);
    expect(byId(autoDone, leaf.id).review_status).toBe("approved");

    await expect
      .poll(() => JSON.parse(fs.readFileSync(bridgeFile, "utf8")).enabled)
      .toBe(true);
  } finally {
    await closeApp(h);
  }
});
