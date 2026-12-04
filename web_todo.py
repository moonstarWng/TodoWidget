# -*- coding: utf-8 -*-
"""H5 版待办清单的入口（和老 Tk 版并存，先不替换 todo.py）"""

import argparse
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from todoweb.shell import run


def main():
    parser = argparse.ArgumentParser(description="待办清单 H5 前端")
    parser.add_argument("--db", default="", help="开发用：指定数据库文件")
    parser.add_argument("--conf", default="", help="开发用：指定 Web 配置")
    parser.add_argument("--debug", action="store_true", help="打开 WebView2 调试")
    args = parser.parse_args()
    run(args.db or None, args.conf or None, args.debug)


if __name__ == "__main__":
    main()
