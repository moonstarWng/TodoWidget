# -*- coding: utf-8 -*-
"""H5 前端用的数据操作

复用 todowidget.store 的 SQLite 结构，不重复实现存储。
"""

from todowidget.store import new_item, now_str, walk, leaf_stats


def window_size(width, height):
    """H5 窗口的初始尺寸: 太小就回落到默认大小

    老配置里的 collapsed / 折叠时记下的高度会把窗口开成几十像素的一条,
    而 H5 还没有展开窗口的按钮, 所以这里把过小的尺寸兜回正常值。

    :param width: 配置里的宽(px)
    :param height: 配置里的高(px)
    :return: (宽, 高)
    """
    width = int(width or 275)
    height = int(height or 473)
    if width < 270:
        width = 275
    if height < 320:
        height = 473
    return width, height


def normalize(items):
    """组的状态 = 所有子项都完成，同时维护完成时间

    :param items: 某一层的任务列表
    """
    for it in items:
        kids = it.setdefault("children", [])
        normalize(kids)
        if not kids:
            continue
        was_done = bool(it.get("done"))
        now_done = all(k.get("done") for k in kids)
        it["done"] = now_done
        if now_done:
            if not was_done or not it.get("completed_at"):
                stamps = [k.get("completed_at") for k in kids
                          if k.get("completed_at")]
                it["completed_at"] = max(stamps) if stamps else now_str()
        else:
            it["completed_at"] = None


def toggle(item, target, stamp):
    """把一条任务（连同子项）设成完成/未完成

    :param item: 任务节点
    :param target: True 完成
    :param stamp: 完成时间
    """
    item["done"] = target
    if target:
        if not item.get("completed_at"):
            item["completed_at"] = stamp
    else:
        item["completed_at"] = None
    for kid in item.get("children") or []:
        toggle(kid, target, stamp)


def remove(items, item_id):
    """从某一层里删掉任务（递归找）

    :param items: 某一层的任务列表
    :param item_id: 要删的任务 id
    """
    for it in list(items):
        if it.get("id") == item_id:
            items.remove(it)
            return True
        if remove(it.get("children") or [], item_id):
            return True
    return False


def find_parent(items, item_id):
    """找某条任务的父节点，根任务返回 None

    :param items: 某一层的任务列表
    :param item_id: 任务 id
    """
    for it in items:
        for kid in it.get("children") or []:
            if kid.get("id") == item_id:
                return it
        found = find_parent(it.get("children") or [], item_id)
        if found is not None:
            return found
    return None


def pinned_first(items):
    """同一层里把钉住的排前面

    :param items: 某一层的任务列表
    """
    pinned = [it for it in items if it.get("pinned")]
    normal = [it for it in items if not it.get("pinned")]
    return pinned + normal


def set_all_open(items, value):
    """把整棵树的组展开/收起

    :param items: 根任务列表
    :param value: True 展开
    """
    for it, _ in walk(items):
        if it.get("children"):
            it["open"] = bool(value)


def subtree_contains(item, item_id):
    """item 的子树里有没有指定的任务

    :param item: 任务节点
    :param item_id: 要查找的任务 id
    """
    for kid in item.get("children") or []:
        if kid.get("id") == item_id:
            return True
        if subtree_contains(kid, item_id):
            return True
    return False


def find_bucket(items, item_id):
    """找到某条任务所在的列表和下标（递归）

    :param items: 某一层的任务列表
    :param item_id: 任务 id
    :return: (所在的 list, 下标) 或 (None, -1)
    """
    for index, it in enumerate(items):
        if it.get("id") == item_id:
            return items, index
        bucket, found = find_bucket(it.get("children") or [], item_id)
        if bucket is not None:
            return bucket, found
    return None, -1


def pending_review_count(item):
    """任务子树里还有多少条 AI 完成、等待用户审阅的任务

    :param item: 任务节点
    """
    total = 0
    for it, _ in walk([item]):
        if it.get("review_status") == "pending":
            total += 1
    return total


def make_item(text):
    """新建一条任务

    :param text: 任务内容
    """
    return new_item(text)
