# -*- coding: utf-8 -*-
"""pywebview 外壳：窗口、托盘、退出"""

import os
import threading

import webview

from todowidget.utils import make_icon

from .backend import WebBackend

HERE = os.path.dirname(os.path.abspath(__file__))
INDEX = os.path.join(HERE, "web", "index.html")


def start_tray(window):
    """启动托盘图标

    关闭按钮是"藏到托盘"，托盘菜单负责再显示/退出。

    :param window: pywebview 窗口
    """
    try:
        import pystray
    except Exception as exc:
        print("tray unavailable:", exc)
        return None

    image = make_icon(64)

    def show(icon, item):
        try:
            window.show()
        except Exception as exc:
            print("tray show failed:", exc)

    def quit_app(icon, item):
        try:
            icon.stop()
        except Exception:
            pass
        try:
            window.destroy()
        except Exception as exc:
            print("tray quit failed:", exc)

    menu = pystray.Menu(
        pystray.MenuItem("显示", show, default=True),
        pystray.MenuItem("退出", quit_app),
    )
    icon = pystray.Icon("todo-web", image, "待办清单", menu)
    threading.Thread(target=icon.run, daemon=True).start()
    return icon


def run(db_path=None, conf_path=None, debug=False):
    """启动 H5 前端窗口

    :param db_path: 指定数据库（开发/测试用，不传就用正式数据）
    :param conf_path: 指定 Web 配置（开发/测试用）
    :param debug: 打开 WebView2 调试
    """
    backend = WebBackend(db_path, conf_path)
    width = max(320, int(backend.conf.get("width") or 380))
    height = max(380, int(backend.conf.get("height") or 600))
    window = webview.create_window(
        "待办清单",
        INDEX,
        js_api=backend,
        width=width,
        height=height,
        min_size=(320, 380),
        frameless=True,
        easy_drag=False,
        resizable=True,
        on_top=bool(backend.conf.get("topmost", True)),
        text_select=True,
        background_color="#0b0d18",
    )
    backend.bind(window)
    start_tray(window)
    webview.start(debug=debug)
