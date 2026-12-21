# -*- coding: utf-8 -*-
"""Python sidecar：给 Electron 主进程提供数据/配置/配色

协议：stdin/stdout 一行一个 JSON
  请求  {"id": 1, "method": "bootstrap", "params": []}
  成功  {"id": 1, "result": {...}}
  失败  {"id": 1, "error": "..."}

这样不依赖 pywebview 的 JS 桥，页面刷新也不会把连接弄丢。
"""

import argparse
import json
import sys
import traceback

from todowidget.version import APP_VERSION

from .backend import WebBackend

ALLOWED = {
    "ping", "bootstrap", "state", "set_conf", "reset_conf",
    "select_list", "cycle_list", "add_list", "rename_list", "delete_list",
    "set_list_hidden", "restore_list", "purge_list",
    "add_item", "set_text", "toggle_item", "set_open", "set_all_open",
    "toggle_pin", "delete_item", "move_task", "move_item",
    "get_note", "set_note", "set_note_meta", "add_note_image", "set_due",
    "add_theme_image", "data_dir", "open_data_dir", "font_families", "gantt",
    "search_items",
    "ai_create", "ai_complete",
    "review_approve", "review_reject", "review_approve_all",
}


def run(db_path=None, conf_path=None):
    """开始读 stdin 上的请求

    :param db_path: 开发用：数据库副本
    :param conf_path: 开发用：配置副本
    """
    try:
        sys.stdin.reconfigure(encoding="utf-8")
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    backend = WebBackend(db_path, conf_path)
    for line in sys.stdin:
        text = line.strip()
        if not text:
            continue
        request_id = None
        try:
            request = json.loads(text)
            request_id = request.get("id")
            method = request.get("method")
            params = request.get("params") or []
            if method == "ping":
                result = {"ok": True, "version": APP_VERSION}
            elif method in ALLOWED:
                result = getattr(backend, method)(*params)
            else:
                raise ValueError("unknown method: {}".format(method))
            payload = {"id": request_id, "result": result}
        except Exception as exc:
            traceback.print_exc(file=sys.stderr)
            sys.stderr.flush()
            payload = {"id": request_id, "error": "{}: {}".format(
                type(exc).__name__, exc)}
        sys.stdout.write(json.dumps(payload, ensure_ascii=True,
                                    separators=(",", ":")) + "\n")
        sys.stdout.flush()


def main():
    parser = argparse.ArgumentParser(description="待办清单 Python sidecar")
    parser.add_argument("--db", default="", help="数据库文件")
    parser.add_argument("--conf", default="", help="配置文件")
    args = parser.parse_args()
    run(args.db or None, args.conf or None)


if __name__ == "__main__":
    main()
