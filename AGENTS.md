# TodoWidget 踩坑记录（重复犯过的，改之前先看这里）

## 0. Tk 版已定稿，以后只改 Electron 版（用户明确要求，2026-12-14）

- **`todowidget/`（Tk 版、根目录 `待办清单.exe`）是最终版，不再改**：不修 bug、不加功能、不重新打包。
- 所有新功能 / 修复只做 `desktop/`（Electron 版）；设计稿里的方案也只按 Electron 落地。
- 其它历史条目（Tk 的皮肤、阴影、自检等）仅作参考，不要据此再动 Tk 代码。

## 1. 皮肤（图片/渐变底图）上的文字必须自绘，否则空心/锯齿

窗口用色键透明（`-transparentcolor`）透出下面的皮肤窗口时，Tk 的文字是
ClearType 画的：字边会往"控件底色"混，混出来的像素正好是色键色就变透明，
看着就是**空心字 + 锯齿**。

- 列表、页签已经改成 PIL 把文字画进底图（`listpaint.py`），所以它们是清楚的
- **顶栏 / 底栏的文字目前还是 Tk 文字**，压在渐变/图片栏上就会有同样的毛病
  → 要么也自绘（把字画进 `paint_bars` 那张图里，Tk 那边只留空的点击区域），
  要么保证这些文字底下是**不透明**的控件底色
- 判断办法：放大截图看字的边缘有没有"缺口/毛边"

## 2. z 序变化会引来假的 `<Configure>`，别在里面做同步

Windows 在窗口 z 序变化时也发 `WM_WINDOWPOSCHANGED`，Tk 一律翻成
`<Configure>`（尺寸位置都没变也一样）。所以：

- `sync_skin` / 阴影同步都要**按 (宽,高,x,y) 去重**，否则
  "同步 → SetWindowPos 排 z 序 → 又来 `<Configure>` → 再同步" 会自己追自己，
  实测能到每秒 30 圈、阴影每秒重推 90 次、单核 80% CPU，窗口整块反复重画
- 同理：分层窗口（`UpdateLayeredWindow`）在"位置/大小/图片都没变"时不要重推

## 3. 子控件的事件会冒到顶层窗口的绑定上

Tk 的 bindtags 里带顶层窗口路径：`子控件 <Configure>/<Map>/<Unmap>` 也会触发
`toplevel.bind(...)` 的回调。以前阴影就吃这个亏：设置窗口里翻页 → 一堆
`<Unmap>` → 阴影被反复 withdraw（实测 349 次），两个窗口一起闪。

→ 一律在回调里判断 `event.widget is owner`，别指望只有窗口自己的事件。

## 4. 阴影的显示时序

- 阴影**最晚出现、最早消失**：换配色重建（背景 → 内容 → 阴影）、收起/展开
  （动画期间 `suspend()`，窗口收完再 `resume()`）
- 阴影必须压在整个窗口**最下面**（有皮肤窗口时压在皮肤下面），否则会蒙在
  窗口背景上，看着像"阴影浮在上面"，拖动时还会闪
- 收尾顺序：先 `done()`（窗口缩到位）再摆阴影，别用 `winfo_height()` 取旧值

## 5. 圆角（1 位区域切不出抗锯齿）

`SetWindowRgn` 是 1 位掩码，圆弧必有台阶。做法：区域往里缩 1px，外面垫一张
同色、超采样过的圆角卡片（`shadow.py` 的 card），台阶被同色盖住，看到的是
卡片的抗锯齿边。圆角半径**不要跟着边框粗细变**。

## 6. 版本与产物留存

- **旧 exe 本地最多留 5 个**：放在 `D:\Code\3Part\TodoWidget_old_versions\`，
  发新版后从最旧的开始删，只保留最近 5 个版本，多的一份都不要留。
- 打包产物（`build/`、`dist/`、`待办清单.exe`）**一律不进 git**，exe 只发
  GitHub Releases。历史里曾经提交过 111 个 34 MB 的 exe，把 `.git` 撑到
  3.4 GB，2026-12-02 已用 git filter-repo 从全部提交里清掉（commit hash 全部变了）。

## 7. 改动流程

改完 → `py -3 -m PyInstaller --noconfirm 待办清单.spec` → 停掉旧进程 →
覆盖 `待办清单.exe` → 启动 → 提交（`version.py` + `version.txt` 一起 bump）。
自检用例在 `todowidget/selftest.py`，每个新 BUG 补一条；用户没说要跑就别跑。

## 8. 改完直接启动（用户明确要求）

- Electron 版（`desktop/`）每次改完、打包完，**直接启动给用户看**，不用再问。
- 正式 Tk 版（`D:\Code\3Part\TodoWidget_main\待办清单.exe`）在跑的时候，不要拿同一个库去开：
  把 `%APPDATA%\TodoWidget` 整个复制到 `%TEMP%\todo_electron_preview\data`，用
  `TODO_DB` / `TODO_CONF` / `TODO_DATA_DIR` 指过去，再带独立 `--user-data-dir` 启动
  `desktop\release\待办清单-<版本>.exe`。
- 正式版没在跑时，才可以直接用正式数据启动。

## 9. 新界面/弹窗的圆角卡片 + 阴影（Electron）

甘特图这次踩过：阴影边缘是硬的，因为模糊半径比窗口四周的透明留白大，阴影被窗口边缘切掉了。

- 新窗口统一用「透明窗口 + 内层圆角卡片」：`BrowserWindow` 用 `transparent: true`、`backgroundColor: "#00000000"`、`hasShadow: false`，圆角和阴影都由页面里的卡片画。
- **`box-shadow` 的模糊半径必须小于窗口四周的透明留白**（CSS 的 `inset`）。目前统一留白 **24px**，阴影用 `0 6px 16px rgba(0,0,0,.45), 0 1px 5px rgba(0,0,0,.32)`；不要再写成 `inset: 16px` + `blur: 24px` 这种会被裁出硬边的组合。
- 不要用 `hasShadow: true` 的原生阴影去凑：Windows 下它的形状跟内层圆角卡片对不齐。
- Windows 下 `transparent: true` 的窗口**不要同时开 `resizable` / `maximizable`**，否则透明会失效，窗口退化成黑色方底（甘特图就踩过）。大小用右下角自绘 grip 调，`setBounds` 程序化改尺寸不受 `resizable: false` 影响。
- 卡片里的内容宽度要按卡片实际可用宽度算（窗口宽 − 2×留白 − 边框/滚动条），不要直接拿 `window.innerWidth` 当时间轴宽度。
- 透明窗口没有系统边缘可拖大小的话，右下角要自己放一个 resize grip（参考甘特图的 `.gantt-grip` 和 `onGripDown`）。

## 10. Electron 打包固定输出到 `desktop\release`

- **每次都在同一个地方**：`desktop\release\TodoWidget2-Setup-<version>.exe`（NSIS 安装包）。不要再用 `release-new*`、`release-xxx` 之类的临时输出目录，也不做便携版。
- 打包前先结束所有 `TodoWidget2.exe` / `todo-backend.exe`（旧实例会锁住 `release` 里的 exe）。不要为了避开文件锁换输出目录。
- 本地构建用 `npm run dist`：它输出到 `release`，目标为 `nsis`，并带上 `signExecutable=false` 和 `electronDownload.isVerifyChecksum=false`（本机访问 GitHub 下载校验文件会超时，electron 缓存已经固定）。
- 构建完成后清理废弃产物：`release\win-unpacked`、`release\*.blockmap`、`release\latest.yml`、`release\builder-debug.yml`、旧的便携版 `release\TodoWidget2-*.exe`、`release-new*`、根目录旧的 `TodoWidget2.exe`、`desktop\test-results`、`desktop\build-backend` 等；`backend-dist\todo-backend.exe` 是打包源，保留。
- 便携包**不要再配 `portable.splashImage`**（启动时那个和主界面无关的闪屏），`assets\splash.bmp` 也不要留。


