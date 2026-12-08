# -*- coding: utf-8 -*-
"""系统相关的小工具: 单实例、日志、窗口摆放、图标、测试事件"""

import ctypes
import ctypes.wintypes
import os
import traceback
import webbrowser
from datetime import datetime

import tkinter as tk

try:
    import pystray
    from PIL import Image, ImageChops, ImageDraw, ImageTk

    HAS_TRAY = True
except Exception:  # 没装 pystray/pillow 也能跑, 只是没有托盘
    HAS_TRAY = False

from .paths import DATA_DIR, flavor_suffix
from .theme import P, hex_to_rgb

class MonitorInfo(ctypes.Structure):
    """win32 的 MONITORINFO, 用来算便签该摆在哪个屏幕中间"""

    _fields_ = [
        ("cbSize", ctypes.c_ulong),
        ("rcMonitor", ctypes.wintypes.RECT),
        ("rcWork", ctypes.wintypes.RECT),
        ("dwFlags", ctypes.c_ulong),
    ]

def open_url(url):
    """用系统默认浏览器打开链接"""
    if not url:
        return False
    if url.lower().startswith("www."):
        url = "http://" + url
    try:
        os.startfile(url)
        return True
    except Exception:
        pass
    try:
        return webbrowser.open(url)
    except Exception:
        return False

def place_window(window, x, y, width, height):
    """把无边框窗口摆到指定位置(只动窗口本身, 不涉及鼠标键盘)"""
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetParent(window.winfo_id())
        if not hwnd:
            hwnd = window.winfo_id()
        flags = 0x0004 | 0x0010 | 0x0040  # NOZORDER | NOACTIVATE | SHOWWINDOW
        user32.SetWindowPos(hwnd, 0, int(x), int(y), int(width), int(height),
                            flags)
        return True
    except Exception:
        return False


def send_to_bottom(window):
    """把窗口压到所有普通窗口下面(贴着桌面)"""
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetParent(window.winfo_id())
        if not hwnd:
            hwnd = window.winfo_id()
        HWND_BOTTOM = 1
        flags = 0x0001 | 0x0002 | 0x0010  # NOSIZE | NOMOVE | NOACTIVATE
        user32.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, flags)
        return True
    except Exception:
        return False


WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000


def keep_off_taskbar(window):
    """让窗口不出现在任务栏(和 Alt+Tab)里

    无边框的悬浮窗本来就不该有任务栏按钮, 但 Tk 重建包装窗口、系统重排
    任务栏时都可能把它加回来, 所以每个窗口映射时都补一次兜底:
    加上 WS_EX_TOOLWINDOW、去掉 WS_EX_APPWINDOW, 再发一次 SWP_FRAMECHANGED
    让系统重新算任务栏按钮。

    :param window: Tk 的根窗口或 Toplevel
    """
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetParent(window.winfo_id()) or window.winfo_id()
        if not hwnd:
            return False
        ex = user32.GetWindowLongW(hwnd, -20) & 0xFFFFFFFF
        want = (ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW
        if want != ex:
            user32.SetWindowLongW(hwnd, -20, want)
        # NOSIZE | NOMOVE | NOZORDER | NOACTIVATE | FRAMECHANGED
        flags = 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020
        user32.SetWindowPos(hwnd, 0, 0, 0, 0, 0, flags)
        return True
    except Exception:
        return False


class AccentPolicy(ctypes.Structure):
    """win32 的 AccentPolicy, 磨砂玻璃用"""

    _fields_ = [("AccentState", ctypes.c_int),
                ("AccentFlags", ctypes.c_int),
                ("GradientColor", ctypes.c_uint),
                ("AnimationId", ctypes.c_int)]


class WindowCompositionAttributeData(ctypes.Structure):
    """SetWindowCompositionAttribute 的参数结构"""

    _fields_ = [("Attribute", ctypes.c_int),
                ("Data", ctypes.c_void_p),
                ("SizeOfData", ctypes.c_size_t)]


def enable_acrylic(window, tint=(24, 26, 32, 205), state=4):
    """打开 Windows 亚克力/磨砂效果 (Win10 1803+ 才有, 失败就算了)"""
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetParent(window.winfo_id())
        if not hwnd:
            hwnd = window.winfo_id()
        accent = AccentPolicy()
        accent.AccentState = state    # 4=亚克力模糊, 0=关闭
        accent.AccentFlags = 2        # 让整个窗口都吃这个效果
        red, green, blue, alpha = tint
        accent.GradientColor = ((alpha << 24) | (blue << 16) | (green << 8) | red)
        data = WindowCompositionAttributeData()
        data.Attribute = 19           # WCA_ACCENT_POLICY
        data.SizeOfData = ctypes.sizeof(accent)
        data.Data = ctypes.cast(ctypes.byref(accent), ctypes.c_void_p)
        result = user32.SetWindowCompositionAttribute(hwnd, ctypes.byref(data))
        return bool(result)
    except Exception:
        return False


# 区域往里缩多少: 窗口自己的圆角是 1 位掩码切的, 边缘那几像素会顶到
# 弧线外面; 缩进去以后, 外面那张同色抗锯齿卡片才是看着的边
CORNER_INSET = 1


def round_corners(window, radius=12):
    """给无边框窗口切圆角

    :param window: 目标窗口
    :param radius: 圆角半径
    """
    try:
        user32 = ctypes.windll.user32
        gdi32 = ctypes.windll.gdi32
        hwnd = user32.GetParent(window.winfo_id())
        if not hwnd:
            hwnd = window.winfo_id()
        width = max(2, window.winfo_width())
        height = max(2, window.winfo_height())
        inset = CORNER_INSET
        region = gdi32.CreateRoundRectRgn(
            inset, inset, max(inset + 1, width - inset),
            max(inset + 1, height - inset), radius * 2, radius * 2)
        user32.SetWindowRgn(hwnd, region, True)
        return True
    except Exception:
        return False

class FakeEvent:
    """测试用的事件对象, 字段和 Tk 事件保持一致"""

    def __init__(self, widget, x, y):
        self.widget = widget
        self.x = x
        self.y = y
        try:
            self.x_root = widget.winfo_rootx() + x
            self.y_root = widget.winfo_rooty() + y
        except Exception:
            self.x_root = x
            self.y_root = y


# --------------------------------------------------------------------------
# 数据
# --------------------------------------------------------------------------

def make_icon(size=64):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    red, green, blue = hex_to_rgb(P.accent)
    d.rounded_rectangle([2, 2, size - 3, size - 3], radius=14,
                        fill=(red, green, blue, 255))
    w = max(4, size // 9)
    d.line([(size * 0.24, size * 0.52), (size * 0.43, size * 0.72),
            (size * 0.76, size * 0.30)], fill=(255, 255, 255, 255), width=w,
           joint="curve")
    return img

def instance_mutex_name():
    """单实例锁的名字: 带版本后缀, 主线版和分支版各用各的"""
    return "DesktopTodoWidgetMutex" + flavor_suffix()


def single_instance():
    """返回 False 表示已有实例在跑

    锁名带版本后缀: 主线版和分支版各用各的锁, 两个版本可以同时运行;
    同一个版本开第二份照样会被拦下来。
    """
    try:
        kernel32 = ctypes.windll.kernel32
        name = instance_mutex_name()
        h = kernel32.CreateMutexW(None, False, name)
        if kernel32.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
            return False, h
        return True, h
    except Exception:
        return True, None

def log_error(exc, val, tb):
    """把 Tk 回调里的异常写到文件, pythonw 下没有控制台也能查"""
    import traceback
    path = os.path.join(DATA_DIR, "todo_error.log")
    try:
        with open(path, "a", encoding="utf-8") as f:
            stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            f.write("\n==== {} ====\n".format(stamp))
            traceback.print_exception(exc, val, tb, file=f)
    except Exception:
        pass

class TkApp(tk.Tk):
    def report_callback_exception(self, exc, val, tb):
        log_error(exc, val, tb)
