# -*- coding: utf-8 -*-
"""H5 前端和 Python 后端之间的桥

界面只负责画和交互；配色、配置、数据读写全部沿用老 Tk 版那一套：
- 数据：todowidget.store（同一份 SQLite）
- 配置：todo_config.json（主题、排序、页签、窗口位置…）
- 配色：todowidget.theme（内置 / 渐变 / 自定义配色）
这样两个前端的行为和外观才能对得上。
"""

import base64
import json
import os
import re
import shutil
from datetime import datetime

from PIL import Image

from todowidget import fonts
from todowidget.paths import CONF_FILE, DATA_DIR, DB_FILE
from todowidget.store import Store, leaf_stats, now_str, walk
from todowidget.theme import (GRADIENTS, LIST_COLORS, P, TAB_COLORS, THEMES,
                              THEME_NAMES, apply_palette, best_text_color,
                              contrast_ratio, custom_scheme, hex_to_rgb,
                              mix_color, set_theme)
from todowidget.version import APP_VERSION

from .service import (find_bucket, make_item, normalize, pending_review_count,
                      pinned_first, remove, set_all_open, subtree_contains,
                      toggle)

CONF_DEFAULTS = {
    "theme": "dark",
    "accent": None,
    "sort_mode_pending": "manual",
    "sort_mode_done": "time",
    "tab": "pending",
    "show_stat": True,
    "topmost": True,
    "resize_locked": False,
    "collapsed": False,
    "folded_height": 40,
    # 收起横条显示的文字（留空用「待办清单」）和可叠加的文字动画
    "folded_text": "",
    "folded_effects": [],
    "themes": [],
    "favorites": [],
    "geom": "",
    "ai_enabled": True,
    # AI 勾完成后的审批方式：auto 自动通过；manual 先进入待审阅等用户确认
    "ai_review_mode": "auto",
}


class WebBackend:
    """pywebview 的 js_api 对象，方法会以 Promise 形式暴露给 JS"""

    def __init__(self, db_path=None, conf_path=None):
        self.db_path = db_path or DB_FILE
        self.conf_path = conf_path or CONF_FILE
        self.store = Store(self.db_path, import_json=not db_path)
        self.store.purge_deleted(30)
        self.store.ensure_current()
        self._normalize_all()
        self.conf = self.load_conf()
        self.window = None
        self._image_cache = {}

    def bind(self, window):
        """记住窗口对象，供最小化/隐藏/折叠使用

        :param window: pywebview 窗口
        """
        self.window = window

    # ---------------- 配置 ----------------
    def load_conf(self):
        """读 todo_config.json，字段缺了就用默认值补齐"""
        data = {}
        for path in (self.conf_path, self.conf_path + ".bak"):
            try:
                with open(path, encoding="utf-8") as f:
                    loaded = json.load(f)
                if isinstance(loaded, dict):
                    data = loaded
                    break
            except Exception:
                continue
        merged = dict(CONF_DEFAULTS)
        merged.update(data)
        # 旧配置只有一份全局 sort_mode，拆成两个页签各记各的
        legacy = data.get("sort_mode")
        merged.pop("sort_mode", None)
        if legacy in ("manual", "time"):
            if "sort_mode_pending" not in data:
                merged["sort_mode_pending"] = legacy
            if "sort_mode_done" not in data:
                merged["sort_mode_done"] = legacy
        return merged

    def save_conf(self):
        """原子写配置：临时文件 + 替换，并留一份 .bak"""
        tmp = self.conf_path + ".tmp"
        try:
            folder = os.path.dirname(os.path.abspath(self.conf_path))
            if folder and not os.path.isdir(folder):
                os.makedirs(folder, exist_ok=True)
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.conf, f, ensure_ascii=False, indent=1)
            if os.path.exists(self.conf_path):
                try:
                    shutil.copy2(self.conf_path, self.conf_path + ".bak")
                except OSError:
                    pass
            os.replace(tmp, self.conf_path)
        except Exception:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass

    def set_conf(self, values):
        """更新一部分配置并返回最新快照

        :param values: 要合并进配置的键值
        """
        if isinstance(values, dict):
            self.conf.update(values)
            self.save_conf()
        return self.state()

    def reset_conf(self):
        """全部恢复默认配置（主题/排序/窗口/自定义配色/收藏），任务数据不动"""
        self.conf = dict(CONF_DEFAULTS)
        # 默认值里的列表是共享对象，重置时换成各自的空列表
        self.conf["themes"] = []
        self.conf["favorites"] = []
        self.conf["folded_effects"] = []
        self.save_conf()
        return self.state()

    # ---------------- 配色 ----------------
    def custom_themes(self):
        """配置里的自定义配色列表"""
        themes = self.conf.get("themes")
        return themes if isinstance(themes, list) else []

    def custom_theme(self, key=None):
        """按 key 找自定义配色

        :param key: 形如 custom:xxxx
        """
        key = key or self.conf.get("theme") or "dark"
        if not str(key).startswith("custom:"):
            return None
        theme_id = str(key)[len("custom:"):]
        for theme in self.custom_themes():
            if theme.get("id") == theme_id:
                return theme
        return None

    def gradient_theme(self, key=None):
        """按 key 找内置渐变配色

        :param key: 形如 gradient:deep_sea
        """
        key = key or self.conf.get("theme") or "dark"
        if not str(key).startswith("gradient:"):
            return None
        return GRADIENTS.get(str(key)[len("gradient:"):])

    def theme_image_path(self, custom):
        """自定义配色的背景图绝对路径

        :param custom: 自定义配色
        """
        path = (custom or {}).get("image") or ""
        if not path:
            return ""
        if os.path.isabs(path):
            return path if os.path.exists(path) else ""
        full = os.path.join(DATA_DIR, path.replace("/", os.sep))
        return full if os.path.exists(full) else ""

    def skin_spec(self):
        """当前是不是图片/渐变皮肤"""
        grad = self.gradient_theme()
        if grad is not None:
            return {"mode": "gradient", "start": grad.get("start"),
                    "end": grad.get("end"), "angle": grad.get("angle"),
                    "alpha": float(grad.get("alpha") or 0.0),
                    "accent": grad.get("accent"), "fg": grad.get("fg"),
                    "glass": bool(grad.get("glass")),
                    "clear": bool(grad.get("clear")),
                    "frosted": bool(grad.get("frosted")),
                    "tint": float(grad.get("tint") or 0.55),
                    "scrim": grad.get("scrim") or "off"}
        custom = self.custom_theme()
        if custom is None:
            return None
        mode = custom.get("mode") or ("image" if custom.get("image") else "solid")
        if mode == "gradient":
            return {"mode": "gradient",
                    "start": custom.get("grad_start") or custom.get("bg"),
                    "end": custom.get("grad_end") or custom.get("bg"),
                    "angle": custom.get("grad_angle") or "vertical",
                    "alpha": float(custom.get("alpha") or 0.0),
                    "accent": custom.get("accent"), "fg": custom.get("fg"),
                    "custom": custom}
        if mode == "image" and self.theme_image_path(custom):
            return {"mode": "image", "path": self.theme_image_path(custom),
                    "alpha": float(custom.get("alpha") or 0.0),
                    "zoom": float(custom.get("zoom") or 1.0),
                    "offset": custom.get("offset") or [0.0, 0.0],
                    "accent": custom.get("accent"), "fg": custom.get("fg"),
                    "custom": custom}
        return None

    def average_color(self, path):
        """图片主题取平均色（跟 Tk 版一样缩到 8x8 再平均）

        :param path: 图片路径
        """
        try:
            image = Image.open(path).convert("RGB").resize((8, 8), Image.BILINEAR)
            pixels = list(image.getdata())
            average = []
            for index in range(3):
                total = sum(pixel[index] for pixel in pixels)
                average.append(int(round(total / float(len(pixels)))))
            return tuple(average)
        except Exception:
            return None

    def image_data_url(self, path):
        """把皮肤图片转成 data URL 给页面用（最多 1600 长边）

        :param path: 图片路径
        """
        cached = self._image_cache.get(path)
        if cached is not None:
            return cached
        try:
            image = Image.open(path).convert("RGB")
            image.thumbnail((1600, 1600), Image.LANCZOS)
            import io
            buffer = io.BytesIO()
            image.save(buffer, format="JPEG", quality=88)
            data = base64.b64encode(buffer.getvalue()).decode("ascii")
            url = "data:image/jpeg;base64," + data
            self._image_cache[path] = url
            return url
        except Exception:
            return ""

    def theme_extras(self, theme_key=None):
        """当前配色自带的外观细节（边框 / 顶栏底栏）"""
        defaults = {"font_cn": "", "font_latin": "",
                    "radius": 0, "border_mode": "none", "border_width": 2,
                    "border_color": "#3b7cf6", "border_color2": "#8a5cf6",
                    "bars_split": False, "bars_color": "#17181d",
                    "bars_color2": "#2b2e38", "bars_text": "", "bars_grad": False,
                    "bars_angle": "vertical",
                    "header_color": "#17181d", "footer_color": "#17181d"}
        key = theme_key or self.conf.get("theme") or "dark"
        custom = self.custom_theme(key)
        if custom is None:
            builtin = THEMES.get(key) or {}
            if builtin.get("bars_split"):
                color = self.conf.get("accent") or builtin.get("bars_color")
                color2 = self.conf.get("accent") or builtin.get("bars_color2")
                extras = dict(defaults)
                extras.update(bars_split=True, bars_color=color,
                              bars_color2=color2,
                              bars_text=builtin.get("bars_text") or "",
                              bars_grad=bool(builtin.get("bars_grad")),
                              bars_angle=builtin.get("bars_angle") or "vertical",
                              header_color=color, footer_color=color)
                return extras
            return defaults
        border = custom.get("border") or {}
        if "bars_split" in custom:
            split = bool(custom.get("bars_split"))
            color = custom.get("bars_color") or "#17181d"
            color2 = custom.get("bars_color2") or color
            grad = bool(custom.get("bars_grad"))
            angle = custom.get("bars_angle") or "vertical"
        else:
            split = bool(custom.get("header_split") or custom.get("footer_split"))
            color = custom.get("header_color") or "#17181d"
            color2 = custom.get("footer_color") or color
            grad = False
            angle = "vertical"
        return {
            "font_cn": custom.get("font_cn") or "",
            "font_latin": custom.get("font_latin") or "",
            "radius": max(0, min(14, int(custom.get("radius") or 0))),
            "border_mode": border.get("mode") if border.get("mode") in
            ("none", "solid", "gradient") else "none",
            "border_width": max(0, min(8, int(border.get("width") or 2))),
            "border_color": border.get("color") or "#3b7cf6",
            "border_color2": border.get("color2") or "#8a5cf6",
            "bars_split": split, "bars_color": color, "bars_color2": color2,
            "bars_text": "", "bars_grad": grad, "bars_angle": angle,
            "header_color": color, "footer_color": color,
        }

    def bar_colors(self, extras):
        """顶/底栏上的文字色（撞色主题用撞色的另一只颜色）"""
        if not extras.get("bars_split"):
            return None
        back = extras.get("bars_color") or "#17181d"
        if extras.get("bars_grad"):
            back = mix_color(extras.get("bars_color") or back,
                             extras.get("bars_color2") or back, 0.5)
        if extras.get("bars_text"):
            base = extras["bars_text"]
        else:
            base = str(P.fg)
            if contrast_ratio(base, back) < 3.0:
                base = best_text_color(back)
        return {"fg": base,
                "dim": mix_color(base, back, 0.25),
                "faint": mix_color(base, back, 0.45)}

    def palette(self):
        """按老 Tk 版的规则算出当前全部颜色"""
        theme_key = self.conf.get("theme") or "dark"
        accent = self.conf.get("accent")
        custom = self.custom_theme(theme_key)
        grad = self.gradient_theme(theme_key)
        if grad is not None:
            mid = mix_color(grad.get("start") or "#17181d",
                            grad.get("end") or "#2a2a40", 0.5)
            apply_palette(custom_scheme(mid, grad.get("accent") or "#5b9cff",
                                        grad.get("fg") or None))
        elif custom is not None:
            bg = custom.get("bg") or "#17181d"
            mode = custom.get("mode") or ("image" if custom.get("image") else "solid")
            if mode == "gradient":
                bg = mix_color(custom.get("grad_start") or bg,
                               custom.get("grad_end") or bg, 0.5)
            elif mode == "image":
                average = self.average_color(self.theme_image_path(custom))
                if average is not None:
                    bg = "#{:02x}{:02x}{:02x}".format(*average)
            apply_palette(custom_scheme(bg, custom.get("accent") or "#5b9cff",
                                        custom.get("fg") or None))
        else:
            set_theme(theme_key, accent)
        skin = self.skin_spec()
        if skin is not None:
            P.done = mix_color(P.fg, P.bg, 0.35)
            P.fg_dim = mix_color(P.fg, P.bg, 0.22)
            P.fg_faint = mix_color(P.fg, P.bg, 0.45)
        extras = self.theme_extras(theme_key)
        bars = self.bar_colors(extras)
        header_bg = extras["bars_color"] if extras.get("bars_split") else P.head
        footer_bg = extras["bars_color"] if extras.get("bars_split") else P.bg
        if extras.get("bars_grad"):
            # 渐变栏交给页面画渐变，帧本身的底色用中间色兜底
            mid = mix_color(extras.get("bars_color") or P.head,
                            extras.get("bars_color2") or P.head, 0.5)
            header_bg = mid
            footer_bg = mid
        return {
            "bg": P.bg, "bg_alt": P.bg_alt, "head": P.head,
            "border": P.border, "group_bg": P.group_bg, "hover": P.hover,
            "fg": P.fg, "fg_dim": P.fg_dim, "fg_faint": P.fg_faint,
            "accent": P.accent, "done": P.done, "group": P.group, "sel": P.sel,
            "tab_done": TAB_COLORS.get("done") or P.accent,
            "head_bg": header_bg, "foot_bg": footer_bg,
            "head_fg": bars["fg"] if bars else P.fg,
            "head_dim": bars["dim"] if bars else P.fg_dim,
            "head_faint": bars["faint"] if bars else P.fg_faint,
            "bars_split": bool(extras.get("bars_split")),
            "bars_color": extras.get("bars_color"),
            "bars_color2": extras.get("bars_color2"),
            "bars_grad": bool(extras.get("bars_grad")),
            "bars_angle": extras.get("bars_angle") or "vertical",
            "radius": int(extras.get("radius") or 0),
            "border_mode": extras.get("border_mode") or "none",
            "border_width": int(extras.get("border_width") or 1),
            "border_color": extras.get("border_color") or P.border,
            "border_color2": extras.get("border_color2") or P.border,
            "font_cn": extras.get("font_cn") or "",
            "font_latin": extras.get("font_latin") or "",
            "skin": self.skin_public(skin),
        }

    def skin_public(self, skin):
        """给页面的皮肤说明（图片转 data URL）"""
        if skin is None:
            return None
        data = {"mode": skin["mode"], "alpha": skin.get("alpha") or 0.0}
        if skin["mode"] == "gradient":
            data.update(start=skin.get("start"), end=skin.get("end"),
                        angle=skin.get("angle") or "vertical",
                        glass=bool(skin.get("glass")),
                        clear=bool(skin.get("clear")),
                        frosted=bool(skin.get("frosted")),
                        tint=float(skin.get("tint") or 0.55),
                        scrim=skin.get("scrim") or "off")
        else:
            custom = skin.get("custom") or {}
            data.update(url=self.image_data_url(skin.get("path") or ""),
                        zoom=skin.get("zoom") or 1.0,
                        offset=skin.get("offset") or [0.0, 0.0],
                        scrim=custom.get("scrim") or "frost")
        return data

    def theme_choices(self):
        """设置里要显示的全部配色"""
        choices = [{"key": key, "name": label, "kind": "builtin"}
                   for key, label in THEME_NAMES]
        for theme in self.custom_themes():
            choices.append({"key": "custom:" + str(theme.get("id")),
                            "name": theme.get("name") or "自定义",
                            "kind": "custom"})
        for key, spec in GRADIENTS.items():
            choices.append({"key": "gradient:" + key,
                            "name": spec.get("name") or key, "kind": "gradient"})
        return choices

    def theme_swatches(self):
        """设置窗口配色格子用的轻量色块（不加载皮肤大图）"""
        out = []
        for key, label in THEME_NAMES:
            theme = THEMES.get(key) or {}
            out.append({
                "key": key, "name": label, "kind": "builtin",
                "bg": theme.get("bg") or "#17181d",
                "accent": theme.get("accent") or "#5b9cff",
                "bars": (theme.get("bars_color") or "") if theme.get("bars_split") else "",
            })
        for theme in self.custom_themes():
            bg = theme.get("bg") or "#17181d"
            mode = theme.get("mode") or ("image" if theme.get("image") else "solid")
            if mode == "gradient":
                bg = mix_color(theme.get("grad_start") or bg,
                               theme.get("grad_end") or bg, 0.5)
            bars = ""
            if theme.get("header_split") or theme.get("footer_split"):
                bars = theme.get("header_color") or ""
            if "bars_split" in theme and theme.get("bars_split"):
                bars = theme.get("bars_color") or bars
            out.append({
                "key": "custom:" + str(theme.get("id")),
                "name": theme.get("name") or "自定义",
                "kind": "custom",
                "bg": bg,
                "accent": theme.get("accent") or "#5b9cff",
                "bars": bars,
            })
        for key, spec in GRADIENTS.items():
            out.append({
                "key": "gradient:" + key,
                "name": spec.get("name") or key,
                "kind": "gradient",
                "bg": "linear-gradient(135deg, {}, {})".format(
                    spec.get("start") or "#17181d", spec.get("end") or "#2a2a40"),
                "accent": spec.get("accent") or "#5b9cff",
                "bars": "",
                "start": spec.get("start") or "#17181d",
                "end": spec.get("end") or "#2a2a40",
                "angle": spec.get("angle") or "vertical",
            })
        return out

    # ---------------- 快照 ----------------
    def state(self):
        """当前清单、任务树、计数、配色、配置，一次给前端"""
        lists = []
        for lst in self.store.visible_lists():
            lists.append({
                "id": lst["id"],
                "name": lst["name"],
                "color": lst.get("color") or LIST_COLORS[0],
                "items": [self.item_json(it) for it in lst["items"]],
            })
        pending = 0
        done = 0
        for it in self.store.items:
            if it.get("done"):
                done += 1
            else:
                pending += 1
        leaf_done, leaf_total = leaf_stats({"children": self.store.items})
        review_pending = pending_review_count({"children": self.store.items})
        return {
            "lists": lists,
            "current": self.store.current,
            "counts": {"pending": pending, "done": done},
            "progress": [leaf_done, leaf_total],
            "review_pending": review_pending,
            "conf": self.conf,
            "palette": self.palette(),
            "themes": self.theme_choices(),
            "theme_swatches": self.theme_swatches(),
            "list_colors": list(LIST_COLORS),
            "hidden_count": len(self.store.hidden_lists()),
            "deleted_count": len(self.store.deleted_lists()),
            "manage_lists": self.manage_lists(),
            "version": APP_VERSION,
        }

    def item_json(self, it):
        """单个任务节点的前端结构"""
        kids = it.get("children") or []
        review_count = pending_review_count(it)
        node = {
            "id": it["id"],
            "text": it.get("text") or "",
            "done": bool(it.get("done")),
            "open": bool(it.get("open", True)),
            "pinned": bool(it.get("pinned")),
            "created": it.get("created_at") or "",
            "completed": it.get("completed_at") or "",
            "due": it.get("due") or "",
            "note": bool((it.get("note") or "").strip()),
            "note_pinned": bool(it.get("note_pinned")),
            "note_pos": it.get("note_pos") or "",
            "note_size": it.get("note_size") or "",
            "creator": it.get("creator") or "",
            "review_status": it.get("review_status") or "",
            "reviewed_at": it.get("reviewed_at") or "",
            "pending_review": review_count > 0,
            "review_count": review_count,
            "children": [self.item_json(k) for k in kids],
        }
        if kids:
            d, n = leaf_stats(it)
            node["leaf"] = [d, n]
        return node

    def bootstrap(self):
        """页面加载时拉一次全量数据"""
        return self.state()

    # ---------------- 搜索 ----------------
    @staticmethod
    def _note_display(text):
        """把便签正文压成适合搜索和摘要的单行文本

        图片语法 ![说明](路径) 换成「（图片）」，避免路径里的文字误命中；
        所有空白（含换行）合并成一个空格，摘要才不会一换行就断掉。

        :param text: 便签原始正文
        :return: 处理后的单行文本
        """
        plain = re.sub(r"!\[[^\]]*\]\([^)]*\)", "（图片）", text or "")
        return re.sub(r"\s+", " ", plain).strip()

    @staticmethod
    def _note_excerpt(text, index, length):
        """截取关键词附近的一小段便签原文

        :param text: _note_display 处理后的单行文本
        :param index: 关键词在文本里的起始位置
        :param length: 关键词长度
        :return: 带省略号的摘要
        """
        start = max(0, index - 14)
        end = min(len(text), index + length + 22)
        head = "…" if start > 0 else ""
        tail = "…" if end < len(text) else ""
        return head + text[start:end] + tail

    def search_items(self, query):
        """在当前清单里按标题 + 便签内容搜索任务

        结果按清单原有顺序返回，每条带从根到父级的路径；标题没命中、
        只有便签命中时，再附一段围绕关键词的便签摘要。

        :param query: 搜索关键词，大小写不敏感
        :return: {query, total, hits: [{id, text, done, path, note_excerpt}]}
        """
        keyword = (query or "").strip()
        if not keyword:
            return {"query": "", "total": 0, "hits": []}
        needle = keyword.lower()
        lst = self.store.current_list() or {}
        hits = []

        def walk(nodes, trail):
            for it in nodes:
                title = it.get("text") or ""
                note = self._note_display(it.get("note"))
                title_hit = needle in title.lower()
                note_hit = needle in note.lower()
                if title_hit or note_hit:
                    excerpt = ""
                    if note_hit and not title_hit:
                        excerpt = self._note_excerpt(
                            note, note.lower().find(needle), len(needle))
                    review_count = pending_review_count(it)
                    hits.append({
                        "id": it["id"],
                        "text": title,
                        "done": bool(it.get("done")),
                        "due": it.get("due") or "",
                        "path": list(trail),
                        "note_excerpt": excerpt,
                        "creator": it.get("creator") or "",
                        "review_status": it.get("review_status") or "",
                        "pending_review": review_count > 0,
                        "review_count": review_count,
                    })
                walk(it.get("children") or [], trail + [title])

        walk(lst.get("items") or [], [])
        return {"query": keyword, "total": len(hits), "hits": hits}

    # ---------------- 甘特图 ----------------
    def gantt(self):
        """甘特图数据: 所有清单(已删除的除外)里的任务, 按树顺序平铺

        已完成任务: created_at -> completed_at;
        未完成任务: created_at -> 现在, 标成进行中。
        老数据缺创建/完成时间时, 用能拿到的时间兜底, 保证每根进度条都有起止。

        :return: {tasks: [...], today: 'YYYY-MM-DD HH:MM:SS', count: n}
        """
        today = now_str()
        tasks = []

        def walk(items, list_info, depth, parent_id=""):
            for it in items:
                created = str(it.get("created_at") or "").strip()
                completed = str(it.get("completed_at") or "").strip()
                done = bool(it.get("done"))
                if done:
                    start = created or completed or today
                    end = completed or start
                    status = "done"
                else:
                    start = created or today
                    end = today
                    status = "pending"
                if start > end:
                    start, end = end, start
                tasks.append({
                    "id": it["id"],
                    "text": it.get("text") or "",
                    "list_id": list_info["id"],
                    "list_name": list_info["name"],
                    "list_color": list_info["color"],
                    "hidden": list_info["hidden"],
                    "depth": depth,
                    "parent_id": parent_id,
                    "created": created,
                    "completed": completed,
                    "start": start,
                    "end": end,
                    "done": done,
                    "status": status,
                })
                walk(it.get("children") or [], list_info, depth + 1, it["id"])

        for lst in self.store.lists:
            if lst.get("deleted_at"):
                continue
            info = {
                "id": lst["id"],
                "name": lst["name"],
                "color": lst.get("color") or LIST_COLORS[0],
                "hidden": bool(lst.get("hidden")),
            }
            walk(lst["items"], info, 0)
        return {"tasks": tasks, "today": today, "count": len(tasks)}

    # ---------------- 清单 ----------------
    def select_list(self, list_id):
        if self.store.select(list_id):
            self.store.save()
        return self.state()

    def cycle_list(self, step):
        """切到下一个 / 上一个清单（首尾循环）

        :param step: 1 下一个，-1 上一个
        """
        lists = self.store.visible_lists()
        if len(lists) < 2:
            return self.state()
        ids = [item.get("id") for item in lists]
        try:
            index = ids.index(self.store.current)
        except ValueError:
            index = 0
        target = ids[(index + int(step)) % len(ids)]
        if target != self.store.current:
            self.store.select(target)
            self.store.save()
        return self.state()

    def add_list(self, name):
        lst = self.store.add_list(name)
        self.store.save()
        data = self.state()
        data["new_list"] = lst["id"]
        return data

    def rename_list(self, list_id, name):
        if self.store.rename_list(list_id, name):
            self.store.save()
        return self.state()

    def delete_list(self, list_id):
        if self.store.delete_list_soft(list_id):
            self.store.save()
        return self.state()

    def set_list_hidden(self, list_id, hidden):
        """隐藏 / 取消隐藏清单

        :param list_id: 清单 id
        :param hidden: True 隐藏
        """
        if self.store.set_list_hidden(list_id, bool(hidden)):
            self.store.save()
        return self.state()

    def restore_list(self, list_id):
        """从隐藏 / 已删除里恢复清单

        :param list_id: 清单 id
        """
        if self.store.restore_list(list_id):
            self.store.save()
            self.store.ensure_current()
        return self.state()

    def purge_list(self, list_id):
        """彻底删除清单（不能恢复）

        :param list_id: 清单 id
        """
        if self.store.delete_list_permanent(list_id):
            self.store.save()
        return self.state()

    def count_items(self, lst):
        """清单里有多少条任务（含子任务）

        :param lst: 清单字典
        """
        total = 0

        def walk(items):
            nonlocal total
            for item in items:
                total += 1
                walk(item.get("children") or [])

        walk(lst.get("items") or [])
        return total

    def deleted_days_left(self, lst):
        """已删除清单还剩几天

        :param lst: 清单字典
        """
        stamp = lst.get("deleted_at") or ""
        if not stamp:
            return 30
        try:
            when = datetime.strptime(stamp, "%Y-%m-%d %H:%M:%S")
            return max(0, 30 - (datetime.now() - when).days)
        except Exception:
            return 30

    def manage_lists(self):
        """清单管理窗口要显示的全部清单"""
        out = []
        groups = (
            ("normal", self.store.visible_lists()),
            ("hidden", self.store.hidden_lists()),
            ("deleted", self.store.deleted_lists()),
        )
        for kind, lists in groups:
            for lst in lists:
                out.append({
                    "id": lst.get("id"),
                    "name": lst.get("name") or "未命名",
                    "color": lst.get("color") or LIST_COLORS[0],
                    "kind": kind,
                    "count": self.count_items(lst),
                    "days_left": self.deleted_days_left(lst) if kind == "deleted" else 0,
                })
        return out

    # ---------------- 任务 ----------------
    def add_item(self, parent_id=""):
        item = make_item("新任务")
        parent = self.store.find_item(parent_id) if parent_id else None
        if parent is not None:
            parent.setdefault("children", []).append(item)
            parent["open"] = True
        else:
            self.store.items.append(item)
        normalize(self.store.items)
        self.store.save()
        data = self.state()
        data["new_id"] = item["id"]
        return data

    def set_text(self, item_id, text):
        item = self.store.find_item(item_id)
        if item is not None:
            item["text"] = (text or "").strip() or "未命名"
            self.store.save()
        return self.state()

    def toggle_item(self, item_id):
        item = self.store.find_item(item_id)
        if item is not None:
            self._clear_review(item)
            toggle(item, not item.get("done"), now_str())
            normalize(self.store.items)
            self.store.save()
        return self.state()

    @staticmethod
    def _clear_review(item):
        """清掉一棵子树上的 AI 审阅标记（用户自己勾选时以用户为准）

        :param item: 任务节点
        """
        for node, _ in walk([item]):
            node["review_status"] = ""
            node["reviewed_at"] = ""

    @staticmethod
    def _validate_due(value):
        """校验并规整预期完成日期

        :param value: 字符串日期，允许为空
        """
        text = str(value or "").strip()
        if not text:
            return ""
        try:
            datetime.strptime(text, "%Y-%m-%d")
        except ValueError:
            raise ValueError("due 需要 YYYY-MM-DD 格式")
        return text

    def _build_ai_item(self, spec, parent_id, created, depth=0):
        """按 AI 给的描述递归建任务节点

        :param spec: {text, note?, due?, subtasks?}
        :param parent_id: 父任务 id，根层为空
        :param created: 输出参数：记录新建任务的 id/文本/父级
        :param depth: 当前嵌套深度，防止异常输入过深
        """
        if depth > 12 or len(created) >= 500:
            raise ValueError("任务层级或数量过多")
        if not isinstance(spec, dict):
            raise ValueError("任务描述必须是对象")
        text = str(spec.get("text") or "").strip()
        if not text:
            raise ValueError("任务内容不能为空")
        item = make_item(text)
        item["creator"] = "ai"
        note = spec.get("note")
        if note:
            item["note"] = str(note)
        due = self._validate_due(spec.get("due"))
        if due:
            item["due"] = due
        created.append({"id": item["id"], "text": text,
                        "parent_id": parent_id})
        subtasks = spec.get("subtasks") or spec.get("children") or []
        if not isinstance(subtasks, list):
            raise ValueError("subtasks 必须是数组")
        for sub in subtasks:
            item["children"].append(
                self._build_ai_item(sub, item["id"], created, depth + 1))
        return item

    def _normalize_all(self):
        """对每份清单重新推导父子完成状态（AI 可能操作非当前清单）"""
        for lst in self.store.lists:
            normalize(lst.get("items") or [])

    def _resolve_ai_list(self, payload):
        """给 AI 建任务定位清单：优先 list_id，其次 list_name，最后当前清单

        :param payload: AI 请求，可能带 list_id / list_name
        """
        list_id = str(payload.get("list_id") or "").strip()
        list_name = str(payload.get("list_name") or "").strip()
        if list_id:
            lst = self.store.find_list(list_id)
            if lst is None:
                raise ValueError("找不到清单: {}".format(list_id))
            return lst
        if list_name:
            target = list_name.lower()
            visible = self.store.visible_lists()
            for lst in visible:
                name = str(lst.get("name") or "").strip().lower()
                if name == target:
                    return lst
            names = "、".join(
                str(lst.get("name") or "") for lst in visible)
            raise ValueError(
                "找不到清单「{}」，现有清单: {}".format(list_name, names))
        lst = self.store.current_list()
        if lst is None:
            raise ValueError("没有可用的清单")
        return lst

    def ai_create(self, payload):
        """AI 建立任务和子任务

        :param payload: {list_id?, list_name?, parent_id?, tasks?: [...]}；
                        只传单条任务时也接受 {text, subtasks?}
        """
        if not isinstance(payload, dict):
            raise ValueError("请求内容必须是对象")
        specs = payload.get("tasks")
        if specs is None:
            specs = [payload]
        if not isinstance(specs, list) or not specs:
            raise ValueError("tasks 不能为空")
        parent_id = str(payload.get("parent_id") or "")
        parent = self.store.find_item(parent_id) if parent_id else None
        if parent_id and parent is None:
            raise ValueError("找不到父任务: {}".format(parent_id))
        if parent is not None:
            bucket = parent.setdefault("children", [])
            parent["open"] = True
        else:
            lst = self._resolve_ai_list(payload)
            bucket = lst["items"]
        created = []
        new_items = [self._build_ai_item(spec, parent_id, created)
                     for spec in specs]
        bucket.extend(new_items)
        self._normalize_all()
        self.store.save()
        data = self.state()
        data["created"] = created
        if created:
            data["new_id"] = created[0]["id"]
        return data

    def ai_complete(self, item_id):
        """AI 把任务勾成完成；默认直接通过，配置成手动审批时进入待审阅

        :param item_id: 任务 id
        """
        item = self.store.find_item(item_id)
        if item is None:
            raise ValueError("找不到任务: {}".format(item_id))
        stamp = now_str()
        mode = str(self.conf.get("ai_review_mode") or "auto")
        manual = mode == "manual"
        changed = [False]

        def complete(node):
            kids = node.get("children") or []
            if kids:
                for kid in kids:
                    complete(kid)
                return
            if not node.get("done"):
                node["done"] = True
                node["completed_at"] = stamp
                if manual:
                    node["review_status"] = "pending"
                    node["reviewed_at"] = ""
                else:
                    node["review_status"] = "approved"
                    node["reviewed_at"] = stamp
                changed[0] = True

        complete(item)
        if changed[0]:
            self._normalize_all()
            self.store.save()
        return self.state()

    def review_approve(self, item_id):
        """用户审阅通过（连同子树里所有待审项）

        :param item_id: 任务 id
        """
        item = self.store.find_item(item_id)
        if item is None:
            raise ValueError("找不到任务: {}".format(item_id))
        stamp = now_str()
        touched = 0
        for node, _ in walk([item]):
            if node.get("review_status") == "pending":
                node["review_status"] = "approved"
                node["reviewed_at"] = stamp
                touched += 1
        if touched:
            self.store.save()
        return self.state()

    def review_reject(self, item_id):
        """用户审阅不通过：把待审项退回未完成

        :param item_id: 任务 id
        """
        item = self.store.find_item(item_id)
        if item is None:
            raise ValueError("找不到任务: {}".format(item_id))
        stamp = now_str()
        touched = 0
        for node, _ in walk([item]):
            if node.get("review_status") == "pending":
                node["done"] = False
                node["completed_at"] = None
                node["review_status"] = "rejected"
                node["reviewed_at"] = stamp
                touched += 1
        if touched:
            self._normalize_all()
            self.store.save()
        return self.state()

    def review_approve_all(self, list_id=""):
        """用户一键通过某个清单里所有待审项

        :param list_id: 清单 id，空字符串表示当前清单
        """
        lst = self.store.find_list(list_id) if list_id else self.store.current_list()
        if lst is None:
            raise ValueError("找不到清单: {}".format(list_id))
        stamp = now_str()
        touched = 0
        for node, _ in walk(lst.get("items") or []):
            if node.get("review_status") == "pending":
                node["review_status"] = "approved"
                node["reviewed_at"] = stamp
                touched += 1
        if touched:
            self.store.save()
        return self.state()

    def set_open(self, item_id, value):
        item = self.store.find_item(item_id)
        if item is not None:
            item["open"] = bool(value)
            self.store.save()
        return self.state()

    def set_all_open(self, value):
        set_all_open(self.store.items, value)
        self.store.save()
        return self.state()

    def toggle_pin(self, item_id):
        item = self.store.find_item(item_id)
        if item is not None:
            item["pinned"] = not item.get("pinned")
            self.store.save()
        return self.state()

    def delete_item(self, item_id):
        for lst in self.store.lists:
            if remove(lst["items"], item_id):
                break
        normalize(self.store.items)
        self.store.save()
        return self.state()

    def item_sort_mode(self, item):
        """这个任务所在页签用的排序方式

        :param item: 任务字典
        """
        key = "sort_mode_done" if (item or {}).get("done") else "sort_mode_pending"
        mode = str(self.conf.get(key) or "manual")
        return mode if mode in ("manual", "time") else "manual"

    def move_task(self, item_id, delta):
        """手动排序：上移 / 下移（同一层内）

        :param item_id: 任务 id
        :param delta: -1 上移，1 下移
        """
        item = self.store.find_item(item_id)
        if item is None or self.item_sort_mode(item) != "manual":
            return self.state()
        for lst in self.store.lists:
            bucket, index = find_bucket(lst["items"], item_id)
            if bucket is None:
                continue
            target = index + int(delta)
            if 0 <= target < len(bucket):
                bucket[index], bucket[target] = bucket[target], bucket[index]
                self.store.save()
            break
        return self.state()

    def move_item(self, item_id, parent_id, index):
        """把任务挪到某一层的指定位置（拖拽用）

        :param item_id: 任务 id
        :param parent_id: 目标父任务 id；空字符串表示根层
        :param index: 插入位置
        """
        item = self.store.find_item(item_id)
        if item is None:
            return self.state()
        if self.item_sort_mode(item) != "manual":
            return self.state()
        if parent_id and (parent_id == item_id
                          or subtree_contains(item, parent_id)):
            return self.state()
        src_bucket = None
        src_index = -1
        for lst in self.store.lists:
            found_bucket, found_index = find_bucket(lst["items"], item_id)
            if found_bucket is not None:
                src_bucket, src_index = found_bucket, found_index
                break
        for lst in self.store.lists:
            remove(lst["items"], item_id)
        target = self.store.find_item(parent_id) if parent_id else None
        if target is not None:
            bucket = target.setdefault("children", [])
            target["open"] = True
        else:
            bucket = self.store.items
        if src_bucket is bucket and 0 <= src_index < index:
            index -= 1
        index = max(0, min(int(index), len(bucket)))
        bucket.insert(index, item)
        normalize(self.store.items)
        self.store.save()
        return self.state()

    # ---------------- 便签 ----------------
    def get_note(self, item_id):
        """取便签内容

        :param item_id: 任务 id
        """
        item = self.store.find_item(item_id)
        if item is None:
            return None
        return {"id": item_id, "title": item.get("text") or "",
                "text": item.get("note") or "",
                "pinned": bool(item.get("note_pinned")),
                "done": bool(item.get("done")),
                "created": item.get("created_at") or "",
                "completed": item.get("completed_at") or "",
                "due": item.get("due") or "",
                "pos": item.get("note_pos") or "",
                "size": item.get("note_size") or ""}

    def set_due(self, item_id, due):
        """设置或清除任务的预期完成日期

        :param item_id: 任务 id
        :param due: YYYY-MM-DD；空字符串表示清除预期
        """
        item = self.store.find_item(item_id)
        if item is None:
            return self.state()
        text = str(due or "").strip()
        if text:
            try:
                datetime.strptime(text, "%Y-%m-%d")
            except ValueError:
                return self.state()
        item["due"] = text
        self.store.save()
        return self.state()

    def set_note(self, item_id, text):
        """保存便签文字

        :param item_id: 任务 id
        :param text: 便签内容
        """
        item = self.store.find_item(item_id)
        if item is not None:
            item["note"] = text or ""
            self.store.save()
        return self.state()

    def set_note_meta(self, item_id, patch):
        """保存便签的钉住/位置/大小

        :param item_id: 任务 id
        :param patch: {pinned, pos, size} 里的一项或多项
        """
        item = self.store.find_item(item_id)
        if item is None or not isinstance(patch, dict):
            return self.state()
        if "pinned" in patch:
            item["note_pinned"] = bool(patch.get("pinned"))
        if "pos" in patch:
            item["note_pos"] = str(patch.get("pos") or "")
        if "size" in patch:
            item["note_size"] = str(patch.get("size") or "")
        self.store.save()
        return self.state()

    def add_note_image(self, source):
        """把一张图片复制到 note_images，返回便签里用的相对路径

        :param source: 图片文件路径
        """
        return self.copy_image(source, "note_images")

    def add_theme_image(self, source):
        """把一张图片复制到 theme_bg，返回自定义配色里用的相对路径

        :param source: 图片文件路径
        """
        return self.copy_image(source, "theme_bg")

    def copy_image(self, source, folder_name):
        """复制图片到数据目录下的某个文件夹

        :param source: 图片文件路径
        :param folder_name: note_images / theme_bg
        """
        import uuid
        text = str(source or "")
        ext = os.path.splitext(text)[1].lower()
        if not text or ext not in (".png", ".jpg", ".jpeg", ".gif", ".webp",
                                   ".bmp"):
            return ""
        if not os.path.exists(text):
            return ""
        folder = os.path.join(DATA_DIR, folder_name)
        try:
            os.makedirs(folder, exist_ok=True)
            name = uuid.uuid4().hex[:10] + ext
            shutil.copy2(text, os.path.join(folder, name))
            return folder_name + "/" + name
        except Exception:
            return ""

    def data_dir(self):
        """数据目录（主进程注册图片协议用）"""
        return DATA_DIR

    def font_families(self):
        """系统里可用的字族：all 给西文，cjk 给中文

        打包后的 sidecar 不一定带 Pillow/Tk，取不到就退回同一份列表。
        扫一次就缓存住，后面再开配色编辑器不用重扫。
        """
        cached = getattr(self, "_font_cache", None)
        if cached is not None:
            return cached
        try:
            names = fonts.registry_families()
        except Exception:
            names = []
        try:
            cjk = fonts.cjk_families()
        except Exception:
            cjk = list(names)
        if not names:
            names = ["Microsoft YaHei UI"]
            cjk = list(names)
        result = {"all": list(names), "cjk": list(cjk)}
        self._font_cache = result
        return result

    # ---------------- 窗口 ----------------
    def minimize(self):
        if self.window is not None:
            self.window.minimize()

    def hide(self):
        self.save_geometry()
        if self.window is not None:
            self.window.hide()

    def quit(self):
        self.save_geometry()
        if self.window is not None:
            self.window.destroy()

    def save_geometry(self):
        """把窗口大小/位置记进配置"""
        if self.window is None:
            return
        if self.conf.get("collapsed"):
            # 折叠时窗口只有几十像素高, 记下来会把正常尺寸覆盖成一条,
            # 下次启动/展开就恢复不回去; 折叠状态下不存几何。
            return
        try:
            width = int(self.window.width)
            height = int(self.window.height)
            x = int(self.window.x)
            y = int(self.window.y)
            self.conf["geom"] = "{}x{}+{}+{}".format(width, height, x, y)
            self.save_conf()
        except Exception:
            pass

    def resize(self, width, height):
        w = max(270, min(1200, int(width)))
        h = max(220, min(1200, int(height)))
        if self.window is not None:
            self.window.resize(w, h)

    def set_folded(self, folded):
        """收起 / 展开（只改高度，宽度尽量保持）"""
        folded = bool(folded)
        if self.window is None:
            return self.state()
        if folded and not self.conf.get("collapsed"):
            self.save_geometry()
        self.conf["collapsed"] = folded
        self.save_conf()
        try:
            if folded:
                height = max(24, int(self.conf.get("folded_height") or 40))
                self.window.resize(self.window.width, height)
            else:
                width, height = self.parse_geom(self.conf.get("geom"))
                if width < 270:
                    width = 275
                if height < 320:
                    height = 473
                self.window.resize(width, height)
        except Exception:
            pass
        return self.state()

    def parse_geom(self, geom):
        """'275x473+10+20' -> (275, 473, 10, 20)"""
        text = str(geom or "")
        try:
            size, x, y = text.replace("+", " ").replace("-", " -").split()
            width, height = size.split("x")
            return int(width), int(height), int(x), int(y)
        except Exception:
            return 0, 0, 0, 0

    def toggle_topmost(self):
        self.conf["topmost"] = not bool(self.conf.get("topmost", True))
        self.save_conf()
        if self.window is not None:
            try:
                self.window.on_top = bool(self.conf["topmost"])
            except Exception:
                pass
        return self.state()

    def toggle_resize_lock(self):
        self.conf["resize_locked"] = not bool(self.conf.get("resize_locked"))
        self.save_conf()
        return self.state()

    def open_data_dir(self):
        try:
            os.startfile(DATA_DIR)
        except Exception:
            pass

    def reload_ui(self):
        if self.window is not None:
            try:
                self.window.evaluate_js("location.reload()")
            except Exception:
                pass
