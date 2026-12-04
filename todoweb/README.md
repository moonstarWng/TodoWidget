# H5 前端（pywebview + WebView2）

这是 H5 版前端的脚手架，跑在分支 `feat/web-frontend` 上。
老的 Tk 版本（`todo.py` / `待办清单.spec`）完全没动，随时可以回退。

## 运行

```powershell
# 正式数据（会和正在运行的 Tk 版共用同一份 todo_data.db，别同时开两个改）
py -3 web_todo.py

# 开发/测试：用数据副本，不碰正式数据
Copy-Item "$env:APPDATA\TodoWidget\todo_data.db" "$env:TEMP\web_dev.db"
py -3 web_todo.py --db "$env:TEMP\web_dev.db" --conf "$env:TEMP\web_dev.json"
```

调试：`--debug` 会打开 WebView2 开发者工具。页面里按 **F5 / Ctrl+R** 会重新加载（改了前端不用重启窗口）。

## 结构

```
web_todo.py              入口（参数解析）
todoweb/
  backend.py             js_api：所有读写都走这里
  service.py             任务树的归一化/勾选/删除等纯逻辑
  shell.py               pywebview 窗口 + 托盘
  version.py             版本号（跟主程序一致）
  web/
    index.html
    css/app.css
    js/app.js
requirements-web.txt      pywebview
```

后端直接复用 `todowidget/store.py` 的 SQLite 结构，和 Tk 版是同一份数据。

## 这一阶段做了什么

- 无边框窗口 + 自绘顶栏（拖动、最小化、藏到托盘）
- 清单切换 / 新建 / 重命名 / 软删除
- 未完成 / 已完成页签，计数
- 勾选（组会带着子项一起完成）、展开/收起、置顶、删除、重命名、加子项
- 已完成页按 天 / 月 / 年 三层收纳（和 Tk 版规则一致）
- 5 套玻璃配色（午夜 / 极光 / 樱花 / 薄荷 / 余烬），记住选择
- 底栏新建 / 全展开 / 全折叠、拖右下角改窗口大小
- 托盘图标（显示 / 退出）

## 还没做（下一阶段）

- **便签**（双击写富文本/图片）——老版的核心功能，工作量大
- 拖拽排序、拖进组里
- 排序方式（手动 / 按时间）、钉住跨层排序
- 图片/渐变皮肤、自定义配色（老版存在 `todo_config.json` 里的那套）
- 设置项：开机自启、窗口行为、数据目录迁移、检查更新
- 折叠成横条、记住窗口位置、多显示器
- 打包（PyInstaller spec / exe / 更新）
- 单实例、和 Tk 版数据并发写的保护

## 注意

- 新前端和 Tk 版用同一个数据库。两个进程同时改会“后保存的覆盖先保存的”，测试请用 `--db` 副本。
- 这是 H5 重写的第一阶段，功能还没到可以替换正式版的程度。
