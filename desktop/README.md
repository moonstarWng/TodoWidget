# 待办清单 · Electron 桌面端

这是新前端（Electron + React/TS + Python sidecar）的工程，跑在 `feat/electron` 分支。
老 Tk 版（`todo.py` / `待办清单.exe`）完全没动。

## 结构

```
desktop/
  main.js                 Electron 主进程：窗口/托盘/几何/单实例/更新/看图
  preload.js              contextBridge：把 RPC 暴露给渲染进程
  renderer/               React + TypeScript + Vite
  tests/                  Playwright 端到端用例（临时数据目录）
  assets/icon.png         托盘图标
todoweb/rpc.py            Python sidecar：stdin/stdout 的 JSON-RPC
todoweb/backend.py        数据/配置/配色（复用 todowidget.store / theme）
todoweb/service.py        任务树归一化、勾选、删除
```

## 通信

`渲染进程` → `window.todoApi.invoke(method, ...args)` → `主进程 ipcMain`
→ `Python sidecar`（一行一个 JSON）→ 返回结果。

不依赖 pywebview 的 JS 桥，页面刷新不会丢连接；sidecar 退出会记日志并自动重启。

## 开发

需要 Node 20+、Python 3.11+（带 Pillow），以及能跑 `py -3`。

```powershell
cd desktop
npm install
# 如果 Electron 二进制没下载下来（npm 拦截 install 脚本时）：
node node_modules/electron/install.js

# 用数据副本开发，别碰正式库
Copy-Item "$env:APPDATA\TodoWidget\todo_data.db" "$env:TEMP\electron_dev.db"
Copy-Item "$env:APPDATA\TodoWidget\todo_config.json" "$env:TEMP\electron_dev.json"
$env:TODO_DB = "$env:TEMP\electron_dev.db"
$env:TODO_CONF = "$env:TEMP\electron_dev.json"

npm run build
node_modules\electron\dist\electron.exe .
```

热更新开发：`npm run dev`（Vite + Electron），环境变量同上。

## 测试

端到端用例在 `tests/`（Playwright + Electron），每个用例单独造一份临时数据目录（`TODO_DB` / `TODO_CONF` / `TODO_DATA_DIR`），不碰正式数据。

```powershell
cd desktop
npm run build          # 用例跑的是 dist-renderer
npm run test:ui        # 或 npx playwright test tests/regressions.spec.ts
```

- `tests/app.spec.ts`：启动/后端连接、主题即时生效、折叠、拖拽排序、便签、清单管理、后端被杀自动重连、配置 `.bak`、更新检查、自定义配色
- `tests/regressions.spec.ts`：按老版提交记录里踩过的坑补的回归（编辑态显示图片、看图窗口不重复、托盘隐藏再显示、钉住的便签重启不自动弹、配置损坏回退、统计开关、清单管理底栏可见、GitHub 链接、换配色窗口不跳位、收起变窄且标题完整、收起时点标题不弹清单、手动排序下双击/两次点击开便签、便签位置夹回屏幕、设置窗口居中、图片皮肤 cover 裁切、新建清单、批量隐藏、配色编辑器独立窗口、两个页签排序分开、关设置连带关编辑器）

## 当前进度

- 主界面：顶栏 / 进度 / 页签 / 28px 行高 / 底栏 / 时间隔板 / 天月年收纳 / 分组 / 右键菜单 / 拖拽排序 / 折叠
- 设置窗口：25+12+8 套配色、单独窗口的自定义配色编辑器（纯色/图片/渐变、圆角、边框、顶底栏、字体、文字色、吸管、实时预览）、统计/排序（未完成与已完成分开）/置顶/锁定/折叠高度/数据目录、收藏、强调色、开机自启、GitHub 主页
- 便签：多窗口、暖纸样式、Markdown 编辑/预览、图片（选图/粘贴/缩略图/看图窗口）、钉住、几何保存、自动保存
- 清单管理：新建清单、隐藏/删除/恢复/彻底删除、批量管理（勾选/全选/批量操作）、数量与剩余天数、窗口高度随内容
- 皮肤：图片/渐变底图、磨砂、顶底栏、圆角边框
- 收起：窗口收成顶栏那么宽、标题固定为「待办清单」不省略
- 托盘、单实例、窗口几何保存、Python sidecar 自动重启、便携版自更新（GitHub Releases）

