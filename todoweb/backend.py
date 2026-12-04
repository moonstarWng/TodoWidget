# -*- coding: utf-8 -*-
"""H5 前端和 Python 后端之间的桥

界面只负责画和交互，数据读写、组状态归一化都留在这边，
这样新的 H5 前端和老的 Tk 前端可以共用同一份 SQLite 数据。
"""

import json
import os

from todowidget.paths import DATA_DIR, DB_FILE
from todowidget.store import Store, leaf_stats, now_str
from todowidget.version import APP_VERSION

from .service import (make_item, normalize, pinned_first, remove,
                      set_all_open, subtree_contains, toggle)


class WebBackend:
    """pywebview 的 js_api 对象，方法会以 Promise 形式暴露给 JS"""

    def __init__(self, db_path=None, conf_path=None):
        self.db_path = db_path or DB_FILE
        self.conf_path = conf_path or os.path.join(DATA_DIR, "web_config.json")
        self.store = Store(self.db_path, import_json=not db_path)
        self.store.purge_deleted(30)
        self.store.ensure_current()
        self.conf = self.load_conf()
        self.window = None

    def bind(self, window):
        """记住窗口对象，供最小化/隐藏使用

        :param window: pywebview 窗口
        """
        self.window = window

    # ---------------- 配置 ----------------
    def load_conf(self):
        """读 Web 前端自己的配置（主题、大小、当前页签）"""
        try:
            with open(self.conf_path, encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def save_conf(self):
        """写回 Web 前端配置"""
        try:
            folder = os.path.dirname(os.path.abspath(self.conf_path))
            if folder and not os.path.isdir(folder):
                os.makedirs(folder, exist_ok=True)
            with open(self.conf_path, "w", encoding="utf-8") as f:
                json.dump(self.conf, f, ensure_ascii=False, indent=1)
        except Exception:
            pass

    def set_conf(self, values):
        """更新一部分界面偏好并返回最新快照

        :param values: 要合并进配置的键值
        """
        if isinstance(values, dict):
            self.conf.update(values)
            self.save_conf()
        return self.snapshot()

    # ---------------- 快照 ----------------
    def snapshot(self):
        """把当前数据整理成前端直接能渲染的结构"""
        lists = []
        for lst in self.store.visible_lists():
            lists.append({
                "id": lst["id"],
                "name": lst["name"],
                "color": lst.get("color") or "#5b9cff",
                "items": [self.item_json(it)
                          for it in pinned_first(lst["items"])],
            })
        pending = 0
        done = 0
        for it in self.store.items:
            if it.get("done"):
                done += 1
            else:
                pending += 1
        return {
            "lists": lists,
            "current": self.store.current,
            "counts": {"pending": pending, "done": done},
            "conf": self.conf,
            "version": APP_VERSION,
        }

    def item_json(self, it):
        """单个任务节点的前端结构

        :param it: 任务节点
        """
        kids = it.get("children") or []
        node = {
            "id": it["id"],
            "text": it.get("text") or "",
            "done": bool(it.get("done")),
            "open": bool(it.get("open", True)),
            "pinned": bool(it.get("pinned")),
            "completed": it.get("completed_at") or "",
            "created": it.get("created_at") or "",
            "note": bool((it.get("note") or "").strip()),
            "children": [self.item_json(k) for k in pinned_first(kids)],
        }
        if kids:
            d, n = leaf_stats(it)
            node["leaf"] = [d, n]
        return node

    def bootstrap(self):
        """页面加载时拉一次全量数据"""
        return self.snapshot()

    # ---------------- 清单 ----------------
    def select_list(self, list_id):
        """切换当前清单

        :param list_id: 清单 id
        """
        if self.store.select(list_id):
            self.store.save()
        return self.snapshot()

    def add_list(self, name):
        """新建清单并切过去

        :param name: 清单名
        """
        lst = self.store.add_list(name)
        self.store.save()
        data = self.snapshot()
        data["new_list"] = lst["id"]
        return data

    def rename_list(self, list_id, name):
        """重命名清单

        :param list_id: 清单 id
        :param name: 新名字
        """
        if self.store.rename_list(list_id, name):
            self.store.save()
        return self.snapshot()

    def delete_list(self, list_id):
        """删除清单（软删除，保留 30 天）

        :param list_id: 清单 id
        """
        if self.store.delete_list_soft(list_id):
            self.store.save()
        return self.snapshot()

    # ---------------- 任务 ----------------
    def add_item(self, parent_id=""):
        """新建任务；parent_id 为空就加到根层

        :param parent_id: 父任务 id
        """
        item = make_item("新任务")
        parent = self.store.find_item(parent_id) if parent_id else None
        if parent is not None:
            parent.setdefault("children", []).append(item)
            parent["open"] = True
        else:
            self.store.items.append(item)
        normalize(self.store.items)
        self.store.save()
        data = self.snapshot()
        data["new_id"] = item["id"]
        return data

    def set_text(self, item_id, text):
        """改任务文字

        :param item_id: 任务 id
        :param text: 新文字
        """
        item = self.store.find_item(item_id)
        if item is not None:
            item["text"] = (text or "").strip() or "未命名"
            self.store.save()
        return self.snapshot()

    def toggle_item(self, item_id):
        """勾选/取消勾选（组会跟着子项一起变）

        :param item_id: 任务 id
        """
        item = self.store.find_item(item_id)
        if item is not None:
            toggle(item, not item.get("done"), now_str())
            normalize(self.store.items)
            self.store.save()
        return self.snapshot()

    def set_open(self, item_id, value):
        """展开/收起一个组

        :param item_id: 任务 id
        :param value: True 展开
        """
        item = self.store.find_item(item_id)
        if item is not None:
            item["open"] = bool(value)
            self.store.save()
        return self.snapshot()

    def set_all_open(self, value):
        """一次展开/收起所有组

        :param value: True 展开
        """
        set_all_open(self.store.items, value)
        self.store.save()
        return self.snapshot()

    def toggle_pin(self, item_id):
        """置顶/取消置顶

        :param item_id: 任务 id
        """
        item = self.store.find_item(item_id)
        if item is not None:
            item["pinned"] = not item.get("pinned")
            self.store.save()
        return self.snapshot()

    def delete_item(self, item_id):
        """删除任务（连同子项）

        :param item_id: 任务 id
        """
        for lst in self.store.lists:
            if remove(lst["items"], item_id):
                break
        normalize(self.store.items)
        self.store.save()
        return self.snapshot()

    def move_item(self, item_id, parent_id, index):
        """把任务挪到某一层的指定位置

        :param item_id: 任务 id
        :param parent_id: 目标父任务 id；空字符串表示根层
        :param index: 插入位置
        """
        item = self.store.find_item(item_id)
        if item is None:
            return self.snapshot()
        if parent_id and (parent_id == item_id
                          or subtree_contains(item, parent_id)):
            return self.snapshot()
        for lst in self.store.lists:
            remove(lst["items"], item_id)
        target = self.store.find_item(parent_id) if parent_id else None
        if target is not None:
            bucket = target.setdefault("children", [])
            target["open"] = True
        else:
            bucket = self.store.items
        index = max(0, min(int(index), len(bucket)))
        bucket.insert(index, item)
        normalize(self.store.items)
        self.store.save()
        return self.snapshot()

    # ---------------- 窗口 ----------------
    def minimize(self):
        """最小化窗口"""
        if self.window is not None:
            self.window.minimize()

    def hide(self):
        """藏到托盘"""
        if self.window is not None:
            self.window.hide()

    def quit(self):
        """退出程序"""
        if self.window is not None:
            self.window.destroy()

    def resize(self, width, height):
        """调整窗口大小（界面右下角拖拽用）

        :param width: 宽
        :param height: 高
        """
        w = max(320, min(900, int(width)))
        h = max(380, min(900, int(height)))
        self.conf["width"] = w
        self.conf["height"] = h
        self.save_conf()
        if self.window is not None:
            self.window.resize(w, h)

    def open_data_dir(self):
        """在资源管理器里打开数据目录"""
        try:
            os.startfile(DATA_DIR)
        except Exception:
            pass

    def reload_ui(self):
        """重新加载页面（开发时改了前端不用重启）"""
        if self.window is not None:
            try:
                self.window.evaluate_js("location.reload()")
            except Exception:
                pass
