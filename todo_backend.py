# -*- coding: utf-8 -*-
"""PyInstaller 入口：打包给 Electron 用的 Python sidecar"""

from todoweb.rpc import main

if __name__ == "__main__":
    main()
