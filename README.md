# 待办清单 TodoWidget

贴在桌面上的待办清单 + 便签。本地离线、可换肤，数据全部存在自己电脑里。

Electron + React/TypeScript 桌面端，Windows 10/11（x64）。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-lightgrey)
[![Latest Release](https://img.shields.io/github/v/release/moonstarWng/TodoWidget)](https://github.com/moonstarWng/TodoWidget/releases/latest)

<p align="center">
  <img src="docs/screenshots/main.png" width="330" alt="主界面">
  &nbsp;&nbsp;
  <img src="docs/screenshots/note.png" width="370" alt="便签">
</p>

## 它有什么

### AI 联动

通过本机 MCP 接口，让 AI 助手（opencode、Claude Desktop 等）直接读写待办清单：

- AI 可以读取清单、按项目清单创建任务树、勾选完成
- AI 新建的任务带 `AI` 标记
- AI 勾完成默认自动通过；也可以在设置里切到「手动审批」，在主界面逐项或全部「通过 / 驳回」
- 接口只监听本机 `127.0.0.1`，带随机 token；可在设置里关闭
- 配置方法见 [`desktop/README.md`](desktop/README.md#ai-联动)

### 待办

- **多清单**：每份清单一个颜色，任务、便签、顺序各自独立
- **子任务**：父子勾选联动，收起/展开，拖拽调整顺序或收进分组
- **预期完成时间**：到期、今天到期、超期一目了然
- **两种排序**：手动拖拽 / 按时间（已完成按日期分成可折叠分组）
- **搜索** `Ctrl+F`：跨清单定位，命中直接跳过去
- **钉住置顶**：重要条目前面带图钉
- **甘特图**：按日/周/月/年查看任务时间线

<p align="center">
  <img src="docs/screenshots/gantt.png" width="760" alt="甘特图">
</p>

### 便签

双击任务打开便签，已经写过内容时默认先进**预览**，点「编辑」再改。

- **Markdown**：标题、列表、引用、加粗、代码、链接；网址点一下用系统浏览器打开
- **图片**：选本地图片、`Ctrl+V` 直接粘截图，点开放大查看
- **本机文件路径**：`D:\资料\方案.docx`、`"C:\My Files\a.pdf"` 这类路径会自动识别成胶囊，**点击直接打开**，右键在资源管理器中定位；文件被移动或删除时置灰并提示
- **拖入文件**：从资源管理器把文件拖进便签，自动插入路径
- **钉在最前**：便签可以钉在屏幕最上层，位置和大小都会记住

### 外观

<p align="center">
  <img src="docs/screenshots/settings.png" width="520" alt="设置 / 外观">
</p>

- 内置十余套配色（深色、浅色、墨绿、暖沙、Nord、Dracula、Tokyo Night、Gruvbox、Catppuccin……）和渐变
- 自定义配色：纯色 / 渐变 / 图片皮肤，可调边框、圆角、字体、强调色，带实时小样
- 液态玻璃 / 磨砂效果

### 窗口

- 贴桌面常驻：收起成一条横条（文字和动画可自定义）、展开动画、托盘图标
- 总在最前、锁定窗口大小、开机自启
- 多显示器位置分别记忆，拔屏/换分辨率会自动摆回

## 安装

到 [Releases](https://github.com/moonstarWng/TodoWidget/releases/latest) 下载 `TodoWidget2-Setup-<版本>.exe`，双击安装即可（当前用户安装，不需要管理员权限）。

- 支持 Windows 10 / 11 x64
- 个人项目没有购买代码签名证书，首次运行如果被 SmartScreen 拦截：点「更多信息」→「仍要运行」
- 应用内「检查更新」会从 GitHub Releases 下载新版本并自动升级

## 快捷键

| 键 | 作用 |
|---|---|
| `Insert` | 新建任务 |
| `Ctrl+Insert` | 新建子任务 |
| `Ctrl+F` | 搜索 |
| `空格` | 勾选当前行 |
| `F2` | 重命名 |
| `Delete` | 删除 |
| `Esc` | 关闭便签 / 搜索 |

## 数据与隐私

- 全部数据存在本机 `%APPDATA%\TodoWidget`：`todo_data.db`（SQLite）、`todo_config.json`、`note_images/`、`theme_bg/`
- 平时不联网，只有「检查更新」会访问 GitHub Releases
- AI 联动接口只监听本机 `127.0.0.1`，连接信息带随机 token，不会上传数据
- 备份或换电脑：把整个 `%APPDATA%\TodoWidget` 文件夹复制走就行

## 开发

需要 Node 20+、Python 3.11+（带 Pillow，命令用 `py -3`）。

```
desktop/
  main.js            Electron 主进程：窗口/托盘/单实例/文件路径/更新
  preload.js         contextBridge，向渲染进程暴露 API
  renderer/          React + TypeScript + Vite
  tests/             Playwright 端到端回归测试
todowidget/          原有 Tk 版的界面与数据层（Electron 版复用数据层）
todoweb/             Python sidecar：stdin/stdout JSON-RPC
```

```powershell
cd desktop
npm install
npm run dev          # 开发模式（Vite + Electron）
npm run build        # 类型检查 + 打包前端
npm run dist         # 生成 NSIS 安装包到 desktop/release
npm run test:ui      # 跑 Playwright 回归测试
```

## 说明

- `main` 分支上的早期 Tk 版已定稿不再维护，当前主版本是 Electron 版（`desktop/`）
- 版本号见 Releases，更新日志写在每个 Release 说明里

## English

**TodoWidget** is a lightweight Windows desktop to-do list and notes widget: multiple lists, subtasks, due dates, search, a Gantt view, Markdown notes with pasted screenshots and clickable local file paths, customizable themes (colors, gradients, image skins, frosted glass), always-on-top and multi-monitor support. It also exposes a local-only MCP interface so AI assistants can read lists, create task trees and complete tasks. All data stays local in SQLite. Download the latest installer from [Releases](https://github.com/moonstarWng/TodoWidget/releases/latest).

## License

[MIT](LICENSE)
