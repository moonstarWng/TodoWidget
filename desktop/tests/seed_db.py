# -*- coding: utf-8 -*-
"""给 Electron 端到端测试造一份可预期的数据

用法: py -3 desktop/tests/seed_db.py <db> <conf>
输出一行 JSON，包含测试需要的 id/日期。
"""

import json
import os
import struct
import sys
import uuid
import zlib
from datetime import datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from todowidget.store import Store, new_item  # noqa: E402


def stamp(day, hour=9):
    return "{} {:02d}:00:00".format(day.strftime("%Y-%m-%d"), hour)


def write_png(path, width, height, rgb=(90, 156, 255)):
    """写一张纯色 PNG（不依赖 PIL），给便签图片测试用

    :param path: 输出文件路径
    :param width: 宽
    :param height: 高
    :param rgb: 颜色
    """
    rows = b""
    line = bytes(rgb) * width
    for _ in range(height):
        rows += b"\x00" + line

    def chunk(tag, data):
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(rows, 9))
    png += chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(png)


def make(text, created, done=False, completed=None):
    item = new_item(text)
    item["created_at"] = created
    item["done"] = done
    item["completed_at"] = completed
    return item


def main():
    if len(sys.argv) < 4:
        raise SystemExit("usage: seed_db.py <db> <conf> <data>")
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    db_path, conf_path, data_dir = sys.argv[1], sys.argv[2], sys.argv[3]
    for path in (db_path, db_path + "-journal"):
        if os.path.exists(path):
            os.remove(path)
    store = Store(db_path, import_json=False)
    now = datetime.now()
    first = now.replace(day=1)
    prev_month = first - timedelta(days=1)
    last_year = datetime(now.year - 1, 6, 15)

    list_id = uuid.uuid4().hex[:8]
    second_id = uuid.uuid4().hex[:8]

    today_text = "今天任务"
    prev_text = "上月任务"
    year_text = "往年任务"
    group_text = "分组任务"
    note_text = "带便签的任务"

    group = make(group_text, stamp(now))
    child_a = make("子任务A", stamp(now), True, stamp(now, 10))
    child_b = make("子任务B", stamp(now))
    group["children"] = [child_a, child_b]

    note = make(note_text, stamp(now))
    note["note"] = "便签内容\n第二行\n打开 https://example.com/demo 看看"

    image = make("看图任务", stamp(now))
    image_token = "note_images/seed-view.png"
    write_png(os.path.join(data_dir, "note_images", "seed-view.png"), 200, 120)
    image["note"] = "下面是一张图\n![]({})\n看图".format(image_token)
    write_png(os.path.join(data_dir, "theme_bg", "seed-bg.png"), 200, 120)

    items = [
        make(today_text, stamp(now)),
        make(prev_text, stamp(prev_month)),
        make(year_text, stamp(last_year)),
        group,
        note,
        image,
        make("今天完成", stamp(now), True, stamp(now, 11)),
        make("上月完成", stamp(prev_month), True, stamp(prev_month, 11)),
        make("往年完成", stamp(last_year), True, stamp(last_year, 11)),
    ]

    store.lists = [
        {"id": list_id, "name": "测试清单", "color": "#5b9cff", "items": items},
        {"id": second_id, "name": "第二清单", "color": "#43c08a",
         "items": [make("第二个清单里的任务", stamp(now))]},
    ]
    store.current = list_id
    store.save()

    conf = {
        "theme": "dark",
        "accent": None,
        "sort_mode_pending": "time",
        "sort_mode_done": "time",
        "tab": "pending",
        "show_stat": True,
        "topmost": False,
        "resize_locked": False,
        "collapsed": False,
        "folded_height": 40,
        "geom": "340x560+80+80",
        "themes": [],
        "favorites": [],
    }
    with open(conf_path, "w", encoding="utf-8") as handle:
        json.dump(conf, handle, ensure_ascii=False, indent=1)

    print(json.dumps({
        "listId": list_id,
        "secondId": second_id,
        "today": now.strftime("%Y-%m-%d"),
        "prevMonth": prev_month.strftime("%Y-%m-%d"),
        "lastYear": last_year.strftime("%Y-%m-%d"),
        "noteText": note_text,
        "imageText": "看图任务",
        "imageToken": image_token,
        "todayText": today_text,
        "prevText": prev_text,
        "yearText": year_text,
        "groupText": group_text,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
