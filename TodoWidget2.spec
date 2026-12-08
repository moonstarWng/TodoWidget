# -*- mode: python ; coding: utf-8 -*-
"""H5 版（pywebview）打包: 产物 TodoWidget2.exe"""
from PyInstaller.utils.hooks import collect_submodules

hiddenimports = []
hiddenimports += collect_submodules('pystray')
# pythonnet: 触发 hook-clr, 把 Python.Runtime.dll 带进去
hiddenimports += ['clr']
# pywebview 的平台模块是动态导入的, 静态分析抓不到
hiddenimports += [
    'webview.js',
    'webview.platforms.winforms',
    'webview.platforms.edgechromium',
    'webview.platforms.mshtml',
]

a = Analysis(
    ['web_todo.py'],
    pathex=[],
    binaries=[],
    # H5 的页面/样式/脚本要跟 shell.py 一起打进去(INDEX 按 __file__ 找 web 目录)
    datas=[('todoweb/web', 'todoweb/web')],
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='TodoWidget2',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=['icon.ico'],
)
