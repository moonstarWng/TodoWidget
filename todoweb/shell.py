# -*- coding: utf-8 -*-
"""pywebview 外壳：窗口、托盘、退出"""

import os
import threading

import webview

from todowidget.utils import make_icon

from .backend import WebBackend
from .service import window_size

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
    icon = pystray.Icon("todowidget2", image, "TodoWidget2", menu)
    threading.Thread(target=icon.run, daemon=True).start()
    return icon


def run(db_path=None, conf_path=None, debug=False):
    """启动 H5 前端窗口

    :param db_path: 指定数据库（开发/测试用，不传就用正式数据）
    :param conf_path: 指定 Web 配置（开发/测试用）
    :param debug: 打开 WebView2 调试
    """
    backend = WebBackend(db_path, conf_path)
    geom = backend.conf.get("geom") or ""
    if geom:
        width, height, x, y = backend.parse_geom(geom)
    else:
        width, height, x, y = 275, 473, None, None
    # H5 还没有"折叠成横条"的展开按钮, 老配置里的 collapsed 可能是 Tk 版写进去的;
    # 照着它把窗口开成几十像素高会卡成一条(有的 pywebview 不认 min_size),
    # 所以这里只按 geom 的正常尺寸打开, 过小的尺寸由 window_size 兜回默认值。
    width, height = window_size(width, height)
    window = webview.create_window(
        "TodoWidget2",
        INDEX,
        js_api=backend,
        width=width,
        height=height,
        x=x,
        y=y,
        min_size=(270, 220),
        frameless=True,
        easy_drag=False,
        resizable=True,
        on_top=bool(backend.conf.get("topmost", True)),
        text_select=True,
        background_color="#17181d",
    )
    backend.bind(window)
    start_tray(window)

    def after_start():
        """按配置把尺寸/位置补准（pywebview 建窗时会扣掉一圈边框）"""
        try:
            window.resize(width, height)
            if x is not None and y is not None:
                window.move(x, y)
        except Exception as exc:
            print("window geometry fix failed:", exc)

    webview.start(func=after_start, debug=debug)
