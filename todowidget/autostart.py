# -*- coding: utf-8 -*-
"""开机自启: 往 HKCU 的 Run 注册表项里写一条启动命令

以前的版本是靠根目录那两个 bat 往"启动"文件夹里放快捷方式, 这里把老的
快捷方式也认作"已开启", 关掉的时候一起清掉, 免得开机启动两遍。
"""

import os
import sys

# HKCU\Software\Microsoft\Windows\CurrentVersion\Run
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
VALUE_NAME = "TodoWidget"
# 老办法放的启动快捷方式名字
LEGACY_LNK = "待办清单.lnk"

# 32 位 Python 读写注册表会被重定向到 WOW6432Node, 而资源管理器按 64 位
# 视图读 Run, 所以这儿固定读 64 位那一份
_ACCESS_READ = 0x20019 | 0x0100      # KEY_READ | KEY_WOW64_64KEY
_ACCESS_WRITE = 0x20006 | 0x0100     # KEY_SET_VALUE | KEY_WOW64_64KEY


def startup_dir():
    """当前用户的"启动"文件夹"""
    appdata = os.environ.get("APPDATA") or ""
    if not appdata:
        return ""
    return os.path.join(appdata, "Microsoft", "Windows", "Start Menu",
                        "Programs", "Startup")


def legacy_link():
    """老版本用 bat 放的启动快捷方式路径; 拼不出来就返回空串"""
    folder = startup_dir()
    if not folder:
        return ""
    return os.path.join(folder, LEGACY_LNK)


def launch_command():
    """开机时要执行的命令行

    打包成 exe 就启动自己; 源码方式跑的时候带上解释器和 todo.py,
    解释器有 pythonw.exe 就优先用它, 免得开机弹一个黑窗口。
    """
    exe = ""
    if getattr(sys, "frozen", False):
        exe = os.path.abspath(sys.executable)
        if not exe:
            return ""
        return '"{}"'.format(exe)

    interp = sys.executable or ""
    if not interp:
        return ""
    folder = os.path.dirname(interp)
    name = os.path.basename(interp).lower()
    if name in ("python.exe", ""):
        gui = os.path.join(folder, "pythonw.exe")
        if os.path.exists(gui):
            interp = gui
            name = "pythonw.exe"
    script = os.path.join(os.path.dirname(os.path.dirname(
        os.path.abspath(__file__))), "todo.py")
    if name in ("py.exe", "pyw.exe"):
        return '"{}" -3 "{}"'.format(interp, script)
    return '"{}" "{}"'.format(interp, script)


def registry_value():
    """读 Run 项里记的启动命令; 没写过返回空串"""
    import winreg
    try:
        key = winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0,
                             _ACCESS_READ)
    except OSError:
        return ""
    try:
        value, _kind = winreg.QueryValueEx(key, VALUE_NAME)
    except OSError:
        return ""
    finally:
        winreg.CloseKey(key)
    return str(value or "")


def is_enabled():
    """现在是不是开着开机自启(注册表里有一条, 或者留着老的启动快捷方式)"""
    try:
        if registry_value():
            return True
    except Exception:
        return False
    link = legacy_link()
    return bool(link and os.path.exists(link))


def remove_legacy():
    """删掉老 bat 留下的启动快捷方式, 删不掉就算了(有注册表那条也不会重复)"""
    link = legacy_link()
    if not link or not os.path.exists(link):
        return True
    try:
        os.remove(link)
        return True
    except OSError:
        return False


def enable():
    """打开开机自启, 返回空串表示成功, 否则是给用户看的失败原因"""
    import winreg
    command = launch_command()
    if not command:
        return "找不到程序路径, 没法设置开机自启"
    try:
        key = winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, RUN_KEY, 0,
                                 _ACCESS_WRITE)
    except OSError as exc:
        return "打不开注册表: {}".format(exc)
    try:
        winreg.SetValueEx(key, VALUE_NAME, 0, winreg.REG_SZ, command)
    except OSError as exc:
        return "写注册表失败: {}".format(exc)
    finally:
        winreg.CloseKey(key)
    remove_legacy()
    return ""


def disable():
    """关掉开机自启, 返回空串表示成功, 否则是失败原因"""
    import winreg
    problem = ""
    try:
        key = winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0,
                             _ACCESS_WRITE)
    except OSError:
        # 没有这个项本来就没写进去, 不算错
        key = None
    if key is not None:
        try:
            winreg.DeleteValue(key, VALUE_NAME)
        except FileNotFoundError:
            # 本来就没写过这一条, 目的已经达到, 不算失败
            problem = ""
        except OSError as exc:
            problem = "删注册表失败: {}".format(exc)
        finally:
            winreg.CloseKey(key)
    if not remove_legacy() and not problem:
        problem = "删不掉启动文件夹里的快捷方式"
    return problem


def set_enabled(value):
    """按开关设置开机自启, 返回失败原因(空串是成功)

    :param value: True 打开, False 关闭
    """
    return enable() if value else disable()
