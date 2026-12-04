# 待办清单 · Electron 桌面端

这是新前端（Electron + React/TS + Python sidecar）的工程，跑在 `feat/electron` 分支。
老 Tk 版（`todo.py` / `待办清单.exe`）完全没动。

## 结构

```
desktop/
  main.js                 Electron 主进程：窗口/托盘/几何/单实例
  preload.js              contextBridge：把 RPC 暴露给渲染进程
  renderer/               React + TypeScript + Vite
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

## 当前进度

- 无边框透明窗口 + CSS 圆角/阴影、拖动/右下角缩放
- 顶栏 / 进度 / 未完成-已完成页签 / 28px 行高 / 底栏，按老版布局
- 真实配色（读 `todo_config.json` + `theme.py` 的 25+12+8 套 + 自定义）
- 清单循环 ‹ ›、勾选、展开收起、置顶、改字、新建
- 托盘、单实例、窗口几何保存、折叠
- Python sidecar 健康启动、自动重启

未完成：设置窗口、便签、清单管理、拖拽排序、皮肤、开机自启、更新、打包。
**这些全部完成并通过验收后才会打包 exe，不生成中间版本。**
