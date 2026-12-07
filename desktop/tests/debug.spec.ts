import { test } from "@playwright/test";
import fs from "fs";
import path from "path";
import { closeApp, launchApp, waitForWindow } from "./helpers";

test("debug popup timing", async () => {
  const h = await launchApp();
  try {
    await h.page.waitForTimeout(400);
    const t0 = Date.now();
    await h.page.evaluate(async () => (window as any).todoApi.openSettings());
    const settings = await waitForWindow(h.app, "#settings");
    const tWindow = Date.now() - t0;
    await settings.waitForSelector(".settings-frame");
    const tContent = Date.now() - t0;
    console.log(`settings window=${tWindow}ms content=${tContent}ms`);
    await h.page.waitForTimeout(1200);
    const log = fs.readFileSync(path.join(h.dir, "profile", "desktop.log"), "utf8");
    console.log(log.split(/\r?\n/).filter((line) => line.includes("settings ")).join("\n"));
  } finally {
    await closeApp(h);
  }
});
