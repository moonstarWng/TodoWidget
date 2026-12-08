# -*- coding: utf-8 -*-
"""自检: 直接调用界面里公开的处理链, 不碰真实鼠标键盘"""

import os
import time
from datetime import datetime, timedelta

from . import screens, updater
from .app import TodoApp
from .paths import APP_DIR, CONF_FILE, flavor_suffix
from .store import Store, new_item
from .theme import P, THEMES, THEME_NAMES
from .utils import FakeEvent, TkApp, instance_mutex_name


# 自检要看的 Delphi 源码位置(可用环境变量 TUBEPRO_TRUNK 覆盖), 找不到就跳过源码检查
TUBEPRO_TRUNK = os.environ.get(
    "TUBEPRO_TRUNK",
    r"D:\Code\NC\CurrentWork\04_TubePro\TubePro_trunk2",
)


def read_source(path):
    """读 GBK / UTF-8 源码文本, 文件不存在返回空串

    :param path: 源码文件路径
    """
    if not os.path.exists(path):
        return ""
    for encoding in ("utf-8", "gbk"):
        try:
            with open(path, encoding=encoding) as f:
                return f.read()
        except UnicodeDecodeError:
            continue
    return ""


def window_region(widget):
    """窗口现在设了裁剪区域没有(0 = 没有)

    :param widget: 任意 Tk 窗口
    """
    import ctypes
    user32 = ctypes.windll.user32
    gdi32 = ctypes.windll.gdi32
    user32.GetParent.restype = ctypes.c_void_p
    hwnd = user32.GetParent(widget.winfo_id())
    handle = gdi32.CreateRectRgn(0, 0, 1, 1)
    kind = user32.GetWindowRgn(hwnd, handle)
    gdi32.DeleteObject(handle)
    return kind

def run_selftest():
    """自检: 直接调用界面里公开的处理链, 不碰真实鼠标键盘

    用法: py -3 todo.py --selftest
    """
    data_path = os.path.join(APP_DIR, "todo_selftest_data.db")
    if os.path.exists(data_path):
        os.remove(data_path)

    conf_backup = None
    if os.path.exists(CONF_FILE):
        with open(CONF_FILE, encoding="utf-8") as f:
            conf_backup = f.read()

    TodoApp.start_tray = lambda self: None
    root = TkApp()
    app = TodoApp(root, store=Store(data_path, import_json=False))
    app.sort_mode = "manual"   # 自检不受本机排序设置影响
    app.set_tab("pending")
    results = []

    def check(name, ok):
        results.append((name, bool(ok)))

    def settle(times=5):
        for _ in range(times):
            root.update()
            time.sleep(0.02)

    def settle_anim():
        """等收起 / 展开动画跑完"""
        for _ in range(80):
            root.update()
            if app._fold_job is None:
                settle(2)
                return
            time.sleep(0.02)

    def find(text):
        for iid, ref in app._refs.items():
            if ref["item"]["text"] == text:
                return iid
        return None

    if app.collapsed:
        app.set_folded(False)
        settle_anim()
    settle(8)

    # 皮肤模式下页签文字要画进图里(Tk 文本压在图上会一圈毛边/空心)
    tab_kinds = [app.tab_indicator.type(item)
                 for item in app.tab_indicator.find_all()]
    check("页签文字在皮肤下走自绘",
          (not app.list_paint_active()) or ("text" not in tab_kinds))

    # 主线版和分支版要能同时跑: 单实例锁不能撞名, 撞了就会出现
    # "主线在跑, 分支双击没反应"(抢锁失败直接退出)。
    if flavor_suffix():
        check("分支版用独立的单实例锁",
              instance_mutex_name() != "DesktopTodoWidgetMutex")
    else:
        check("主线版保持原来的单实例锁",
              instance_mutex_name() == "DesktopTodoWidgetMutex")

    # H5 窗口不能按折叠高度开成一条(共享配置里的 collapsed 可能是 Tk 版写的)
    from todoweb.service import window_size
    check("H5 窗口尺寸兜底", window_size(275, 34) == (275, 473))

    # 换屏/锁屏回来要能回到原显示器: 切屏时当前位置必须记在"旧"配置名下,
    # 若用新配置的 key 存, 会把旧配置记住的位置覆盖掉, 回来就停在主屏了
    old_key = app._screen_key or "selftest-layout"
    app._screen_key = old_key
    app.save_geom(old_key)
    check("切屏时位置记在旧配置名下",
          app._screen_key == old_key
          and old_key in (app.conf.get("layouts") or {}))

    # 配色列表和配色表要一一对应, 加新配色时别漏登记
    theme_keys = set(key for key, _label in THEME_NAMES)
    check("配色列表和配色表一一对应", theme_keys == set(THEMES.keys()))
    clash_keys = [key for key in THEMES if key.startswith("clash_")]
    check("撞色配色的顶/底栏单独上色",
          bool(clash_keys) and all(THEMES[key].get("bars_split")
                                   for key in clash_keys))
    check("撞色的字色互为对方颜色",
          all(THEMES[key]["fg"] == THEMES[key]["bars_color"]
              and THEMES[key].get("bars_text") == THEMES[key]["bg"]
              for key in clash_keys))
    check("撞色的强调色不和撞色重复",
          all(THEMES[key]["accent"].lower()
              not in (THEMES[key]["bg"].lower(),
                      THEMES[key]["bars_color"].lower())
              for key in clash_keys))

    # 显示器枚举不能漏屏(64 位句柄被截断时双屏只剩主屏)
    import ctypes
    system_count = ctypes.windll.user32.GetSystemMetrics(80)
    check("显示器枚举数量和系统一致",
          len(screens.monitors()) == system_count)
    first_leaf = None
    second_leaf = None
    first_group = None
    any_leaf = None
    for iid, ref in app._refs.items():
        item = ref["item"]
        if item.get("children"):
            if first_group is None:
                first_group = iid
            continue
        if any_leaf is None:
            any_leaf = iid
        if item.get("done"):
            continue
        if first_leaf is None:
            first_leaf = iid
        elif second_leaf is None:
            second_leaf = iid

    if first_leaf is None:
        first_leaf = any_leaf
    if second_leaf is None:
        second_leaf = any_leaf

    target = first_leaf
    target_item = app._refs[target]["item"]
    app.simulate_double_click(target)
    settle()
    check("双击弹出便签", bool(app.notes))

    # 皮肤窗口转发双击: 图片皮肤下列表区是透明的, 点击先落在皮肤窗口上,
    # 那边只有两次独立的 <Button-1>, 得自己判双击再转给列表
    app.close_note()
    settle()
    app.tree.see(target)
    settle(2)
    bbox = app.tree.bbox(target)
    skin_ok = False
    if bbox:
        screen_x = app.tree.winfo_rootx() + app.row_content_x(target) + 40
        screen_y = app.tree.winfo_rooty() + bbox[1] + bbox[3] // 2

        def skin_click():
            event = FakeEvent(app.root, 0, 0)
            event.x_root = screen_x
            event.y_root = screen_y
            app.forward_skin_event(event, "<Button-1>")
            app.forward_skin_event(event, "<ButtonRelease-1>")

        skin_click()
        time.sleep(0.1)
        settle(2)
        skin_click()
        settle()
        skin_ok = bool(app.notes)
    check("皮肤窗口转发的双击也能弹出便签", skin_ok)

    state = app.notes.get(target_item["id"])
    if state is not None:
        state["text"].insert("1.0", "自检写入的备注")
    time.sleep(0.45)  # 越过"刚打开不关"的保护
    app.simulate_click(second_leaf)
    settle()
    note_text = target_item.get("note")
    closed = not app.notes
    check("点别处关闭便签并保存内容", closed and note_text == "自检写入的备注")

    # 钉在桌面上的便签: 点别处不会被收走
    app.simulate_double_click(target)
    settle()
    state = app.notes.get(target_item["id"])
    pinned_ok = False
    keep_ok = False
    if state is not None:
        app.toggle_note_pin(state)
        pinned_ok = bool(target_item.get("note_pinned"))
        settle()
        try:
            on_top = bool(int(state["win"].attributes("-topmost")))
        except Exception:
            on_top = False
        time.sleep(0.45)
        app.simulate_click(second_leaf)
        settle()
        keep_ok = bool(app.notes)
        app.close_note()
        settle()
    check("便签可以钉在最前面", pinned_ok and on_top)
    check("钉住的便签不会点别处就消失", keep_ok)

    state_before = target_item["done"]
    app.simulate_click(target, on_box=True)
    settle()
    state_after = target_item["done"]
    check("点勾选框可以切换完成", state_before != state_after)

    # 分组可能刚才整组完成了, 重新挑一个还在列表里的分组
    parent = None
    for iid, ref in app._refs.items():
        if ref["item"].get("children"):
            parent = iid
            break
    if parent is None:
        parent = first_group
    parent_x = app.row_content_x(parent)
    app.tree.focus(parent)
    app.tree.selection_set(parent)
    app.add_child()
    time.sleep(0.1)
    settle()
    editor = app._editor
    indented = False
    if editor is not None:
        indented = editor.winfo_x() > parent_x
    check("新增子任务按层级缩进", indented)
    app.finish_edit()
    settle()

    before_top = len(app.tree.get_children())
    total = len(app._refs)
    app.collapse_all(True)
    settle()
    collapsed = sum(1 for iid in app._refs if app.tree.bbox(iid))
    check("全部折叠生效", collapsed == before_top)
    app.collapse_all(False)
    settle()
    expanded = sum(1 for iid in app._refs if app.tree.bbox(iid))
    check("全部展开生效", expanded == total)

    # 收起成窄横条: 宽度按顶栏内容算, 统计文字不再显示
    before_w = root.winfo_width()
    app.set_folded(True)
    # 动画第一帧窗口还是展开尺寸, 这时必须还有区域在裁, 否则会闪一帧展开图
    first_frame_ok = (not app._skin_layered
                      or window_region(app.skin_win) != 0)
    tabbar_gone = not app._tabbar.winfo_ismapped()
    content_gone = not app._body.winfo_ismapped()
    settle_anim()
    check("收起第一帧不会闪展开图", first_frame_ok)
    check("收起时页签行立刻收起", tabbar_gone)
    check("收起时列表内容立刻消失", content_gone)
    folded_w = root.winfo_width()
    stat_hidden = not app.stat_box.winfo_manager()
    folded_surface = tuple(app._skin_surface or ())
    folded_layer_ok = (not app._skin_layered
                       or folded_surface == (folded_w, root.winfo_height()))
    check("收起后里层图层缩到横条大小", folded_layer_ok)
    surface_image = app._skin_surface_image
    border_ok = True
    if app.border_active() and surface_image is not None:
        sw, sh = surface_image.size
        middle = surface_image.getpixel((sw // 2, sh // 2))
        right = surface_image.getpixel((sw - 2, sh // 2))
        bottom = surface_image.getpixel((sw // 2, sh - 2))
        border_ok = right != middle and bottom != middle
    check("收起后右边/下边也画了边框", border_ok)
    check("收起后横条变窄", folded_w < before_w and folded_w <= 220)
    check("收起后不显示统计文字", stat_hidden)
    check("收起后标题固定为待办清单",
          app.lbl_title.cget("text") == "待办清单")
    # 展开时先把显示区域收成横条再撑窗口, 否则撑大的那一帧整窗会露出来
    spy_regions = []
    real_geometry = root.geometry

    def spy_geometry(spec=None):
        if spec:
            spy_regions.append(window_region(app.root))
        return real_geometry(spec)

    root.geometry = spy_geometry
    app.set_folded(False)
    root.geometry = real_geometry
    # 展开那一刻磨砂膜就得算得出来, 不然会先闪一帧"没有膜"的底色
    scrim_ok = (app.scrim_mode != "frost" or app.skin_spec() is None
                or app.skin_scrim_rect() is not None)
    shrink_ok = (not app._skin_layered
                 or (bool(spy_regions) and spy_regions[0] != 0))
    settle_anim()
    check("展开前先按横条收住区域", shrink_ok)
    check("展开时磨砂膜马上就在", scrim_ok)
    # 动画中不允许按窗口大小重设区域(展开时窗口已是最终大小, 一设就把
    # 整个大窗口放出来, 闪一帧黑窗)
    before_region = window_region(app.root)
    app._animating = True
    app.round_window()
    after_region = window_region(app.root)
    app._animating = False
    check("动画中不按窗口大小重设区域", before_region == after_region)
    check("展开后宽高恢复",
          root.winfo_width() >= 270 and root.winfo_height() >= 220)
    check("展开后列表内容回来", app._body.winfo_ismapped())
    expanded_surface = tuple(app._skin_surface or ())
    expanded_layer_ok = (not app._skin_layered
                         or expanded_surface == (root.winfo_width(),
                                                 root.winfo_height()))
    check("展开后里层图层跟着放大", expanded_layer_ok)
    # 统计文字按可用宽度自动显示 / 隐藏(窗口有最小宽度, 直接按宽度算)
    app.fit_width(330)
    wide_shown = bool(app.stat_box.winfo_manager())
    app.fit_width(200)
    narrow_hidden = not app.stat_box.winfo_manager()
    app.fit_width(root.winfo_width())
    check("统计文字按宽度自动显示/隐藏", wide_shown and narrow_hidden)
    check("展开后标题变回清单名", app.lbl_title.cget("text") != "待办清单")

    # 换配色会重建整个界面: 不能把窗口挪回"上次保存的位置"
    keep_geom = app.conf.get("geom")
    keep_layouts = dict(app.conf.get("layouts") or {})
    app.conf["geom"] = "300x460+40+40"
    app.conf["layouts"] = {}
    before_pos = (root.winfo_x(), root.winfo_y(), root.winfo_width())
    app.reload_ui()
    settle(18)
    after_pos = (root.winfo_x(), root.winfo_y(), root.winfo_width())
    check("换配色重建界面后窗口位置不变", before_pos == after_pos)
    app.conf["geom"] = keep_geom
    app.conf["layouts"] = keep_layouts

    # 设置 / 清单管理 / 配色编辑器都摆在主窗口那块屏的中间
    mx, my, mw, mh = app.current_monitor()
    cx, cy = app.screen_center(560, 500)
    in_monitor = (mx <= cx + 280 <= mx + mw and my <= cy + 250 <= my + mh)
    check("弹出的窗口摆在当前屏中间", in_monitor)

    # 右下角调节柄: 解开时有, 锁住后消失
    app.set_resize_locked(False)
    settle()
    grip_free = bool(app.grip.winfo_manager())
    app.set_resize_locked(True)
    settle()
    grip_locked = bool(app.grip.winfo_manager())
    check("自由调节 / 锁定窗口大小切换", grip_free and not grip_locked)
    app.set_resize_locked(False)
    settle()

    # 模拟拖右下角: 宽高都要变大 (不碰真实鼠标)
    w0, h0 = root.winfo_width(), root.winfo_height()
    app.start_resize(FakeEvent(app.grip, 0, 0))
    app.on_resize(FakeEvent(app.grip, 50, 40))
    settle()
    grew = root.winfo_width() > w0 and root.winfo_height() > h0
    app.end_resize(FakeEvent(app.grip, 0, 0))
    check("拖右下角可以改宽高", grew)

    # 窗口缩到最小也要能看见底栏, 不能被列表挤出去
    root.geometry("270x260")
    settle()
    check("窗口缩小时底栏还在", bool(app._foot.winfo_ismapped()))
    root.geometry("330x460")
    settle()

    # 设置窗口: 能打开、能切分类、能关掉
    app.open_settings()
    settle()
    opened = app.settings_win is not None
    app.show_settings_tab("about")
    settle()
    about_shown = bool(app._settings_panels["about"].winfo_ismapped())
    app.show_settings_tab("look")
    settle()
    check("设置打开时主界面还能操作(不抢模态)", root.grab_current() is None)
    app.close_settings()
    settle()
    check("设置窗口能打开并切换分类", opened and about_shown)
    check("设置窗口能关闭", app.settings_win is None)
    check("版本号可以比较",
          updater.parse_version("2026.11.19.2")
          > updater.parse_version("2026.11.19.1"))

    app.set_tab("done")
    settle()
    wrong = []
    for ref in app._refs.values():
        is_root = app.tree.parent(ref["item"]["id"]) == ""
        if is_root and not ref["item"]["done"]:
            wrong.append(ref["item"]["text"])
    check("已完成页只放整条完成的根任务", not wrong)
    app.set_tab("pending")
    settle()

    # 完成后应该记下完成时间
    check("勾选会记录完成时间", bool(target_item.get("completed_at")))

    # 图钉: 钉住的排到同层最前面
    app.set_tab("pending")
    while len(app.store.items) < 2:
        app.store.items.append(new_item("自检占位"))
    app.store.save()
    settle()
    rows = app.tree.get_children()
    if len(rows) >= 2:
        last_row = rows[-1]
        app.toggle_pin(last_row)
        settle()
        check("钉住的条目排到最前", app.tree.get_children()[0] == last_row)
        check("钉住状态会存下来",
              bool(app._refs[last_row]["item"].get("pinned")))
        app.toggle_pin(last_row)
        settle()

    # 按时间排序: 出现日期隔板, 且禁止拖动
    app.sort_mode = "time"
    app.refresh()
    settle()
    sep_count = 0
    for child in app.tree.get_children():
        if str(child).startswith("__sep__"):
            sep_count += 1
    check("按时间排序出现日期隔板", sep_count > 0)
    app.on_press(FakeEvent(app.tree, 120, 10))
    check("按时间排序时不能拖动", app._drag_src is None)

    # 已完成按 天/月/年 三层收纳: 本月按天, 今年往月按月, 往年按年
    now = datetime.now()
    today = now.strftime("%Y-%m-%d")
    first_month = now.replace(day=1)
    prev_month_day = (first_month - timedelta(days=1)).strftime("%Y-%m-%d")
    prev_year_day = (first_month.replace(month=1)
                     - timedelta(days=1)).strftime("%Y-%m-%d")
    fake_roots = [
        {"done": True, "completed_at": today + " 09:00:00"},
        {"done": True, "completed_at": prev_month_day + " 09:00:00"},
        {"done": True, "completed_at": prev_year_day + " 09:00:00"},
    ]
    group_tree = app.done_group_tree(fake_roots)
    today_nodes = [n for n in group_tree
                   if n["kind"] == "day" and n["key"] == today]
    check("本月已完成按天收纳", bool(today_nodes))
    if prev_month_day[:4] == now.strftime("%Y"):
        month_nodes = [n for n in group_tree
                       if n["kind"] == "month"
                       and n["key"] == prev_month_day[:7]]
        check("今年往月已完成按月收纳, 月里再分天",
              bool(month_nodes) and bool(month_nodes[0]["children"]))
    year_nodes = [n for n in group_tree
                  if n["kind"] == "year" and n["key"] == prev_year_day[:4]]
    nested = bool(year_nodes) and bool(year_nodes[0]["children"])
    if nested:
        nested = bool(year_nodes[0]["children"][0]["children"])
    check("往年已完成按年收纳, 年里再分月、再分天", nested)
    old_label = app.done_group_label({"kind": "day", "key": prev_year_day})
    check("往日的天分组标题是完整日期", old_label == prev_year_day)
    app.sort_mode = "manual"
    app.refresh()
    settle()

    # 便签: 圆角处的边框不能断。窗口底色和阴影卡片都用边框色, 1 位区域
    # 切出来的台阶才会被同色抗锯齿圆弧盖住
    app.simulate_double_click(target)
    settle(10)
    state = app.notes.get(target_item["id"])
    note_bg = ""
    note_card = None
    if state is not None:
        note_bg = str(state["win"].cget("bg")).lower()
        note_card = getattr(state.get("shadow"), "card", None)
    check("便签的边框色连到圆角上",
          note_bg == str(P.note_edge).lower()
          and note_card is not None
          and str(note_card).lower() == str(P.note_edge).lower())
    app.close_note()
    settle()

    # 圆角不能跟着边框粗细缩: 3px 边框以前会把圆角压成 3px, 看着像直角
    saved_border = (app.border_mode, app.border_width)
    app.border_mode, app.border_width = "none", 0
    plain_radius = app.corner_radius()
    app.border_mode, app.border_width = "solid", 3
    thick_radius = app.corner_radius()
    app.border_mode, app.border_width = saved_border
    check("边框粗细不影响圆角", plain_radius == thick_radius)

    # 主窗口的阴影要跟着窗口走。以前只有改动时显式同步一次, 拖动/改大小
    # 之后阴影就落在原地, 看着像没有阴影
    settle()
    shadow = getattr(app, "_main_shadow", None)
    check("主窗口挂了阴影窗口",
          shadow is not None and shadow.win is not None)
    check("阴影只大一小圈并往下偏",
          shadow is not None and shadow.blur <= 10 and shadow.offset >= 3)
    # 阴影必须压在整个窗口下面(有皮肤窗口就压到皮肤下面)。夹在中间时阴影
    # 会蒙在窗口背景上, 看着像"阴影浮在上面", 拖动时还会一闪一闪
    shadow_down = False
    if shadow is not None and shadow.win is not None:
        import ctypes as _ct
        _user32 = _ct.windll.user32
        _user32.GetParent.restype = _ct.c_void_p
        _user32.GetParent.argtypes = [_ct.c_void_p]
        _user32.GetWindow.restype = _ct.c_void_p
        _user32.GetWindow.argtypes = [_ct.c_void_p, _ct.c_uint]
        sh_hwnd = _user32.GetParent(shadow.win.winfo_id())
        above = app.skin_hwnd() or app.main_hwnd()
        shadow_down = _user32.GetWindow(above, 2) == sh_hwnd
    check("阴影压在窗口(含皮肤)下面", shadow_down)
    # 模糊尾巴不能被图片边界切掉, 不然阴影外圈有一条硬边
    from .shadow import shadow_image
    edge = shadow_image(120, 80, 10, 8, 0.5)
    edge_alpha = max(edge.getpixel((0, y))[3] for y in range(edge.size[1]))
    check("阴影外圈没被切出硬边", edge_alpha == 0)

    # 回归: 排 z 序会让 Windows 发冗余的 WM_WINDOWPOSCHANGED, Tk 一律当成
    # <Configure>。位置/大小没变时若还重推图层, 就会自己追自己(每秒 30 圈,
    # 设置窗口整块反复重画, CPU 打满)
    no_repush = False
    if shadow is not None and shadow.win is not None:
        saved_push = shadow._push
        push_count = {"n": 0}

        def counting_push(image, x, y):
            push_count["n"] += 1
            return saved_push(image, x, y)

        shadow._push = counting_push
        try:
            shadow.sync()
            shadow.sync()
        finally:
            shadow._push = saved_push
        no_repush = push_count["n"] <= 1
    check("阴影没变化时不重复推图层", no_repush)

    # 收起动画: 阴影要先退场, 不然会漏出一帧没跟着缩小的影子
    settle()
    app.set_folded(True, animate=True)
    hidden_during = True
    while app._fold_job is not None:
        if shadow is not None and shadow.win is not None:
            if shadow.win.state() == "normal":
                hidden_during = False
        root.update()
        time.sleep(0.005)
    settle(10)
    back_again = (shadow is not None and shadow.win is not None
                  and shadow.win.state() == "normal")
    check("收起时阴影先退场再按最终尺寸回来", hidden_during and back_again)
    app.set_folded(False, animate=False)
    settle(12)

    # 回归: 子控件的 <Configure>/<Unmap> 会冒到顶层窗口的绑定上。以前设置窗口
    # 翻页、面板收起都会把阴影反复收掉/重推, 看着就是主界面和设置一起闪。
    app.open_settings()
    settle(8)
    from .shadow import WindowShadow
    saved_hide = WindowShadow.hide
    hide_count = {"n": 0}

    def counting_hide(instance):
        hide_count["n"] += 1
        return saved_hide(instance)

    WindowShadow.hide = counting_hide
    try:
        for tab in ("sort", "window", "look"):
            app.show_settings_tab(tab)
            settle(4)
    finally:
        WindowShadow.hide = saved_hide
    check("翻设置页不会把阴影收掉", hide_count["n"] == 0)

    # 窗口自己真藏起来时, 阴影还是要跟着收
    root.withdraw()
    settle(6)
    hid = shadow is None or shadow.win is None or shadow.win.state() != "normal"
    root.deiconify()
    settle(8)
    check("窗口藏起来时阴影跟着收", hid)
    app.close_settings()
    settle(4)
    root.geometry("336x476")
    settle(20)
    followed = False
    if shadow is not None and shadow._image_size is not None:
        followed = tuple(shadow._image_size[:2]) == (root.winfo_width(),
                                                    root.winfo_height())
    check("阴影跟着窗口改大小", followed)
    root.geometry("330x460")
    settle(10)

    # 收起后的高度可设置
    saved_foldh = app.fold_bar_height()
    app.choose_folded_height(34)
    changed_foldh = app.fold_bar_height() == 34
    app.choose_folded_height(saved_foldh)
    check("收起后的高度可设置", changed_foldh)

    # 顶栏/底栏合并成一份设置: 三个颜色键要一致, 渐变时必须走皮肤底图
    extras_now = app.theme_extras()
    same_color = (extras_now["header_color"] == extras_now["footer_color"]
                  == extras_now["bars_color"]
                  and extras_now["header_split"] == extras_now["footer_split"]
                  == extras_now["bars_split"])
    check("顶栏底栏共用一份配置", same_color)
    saved_bars = (app.bars_split, app.bars_grad)
    app.bars_split = True
    app.bars_grad = True
    on_skin = app.bars_on_skin() and app.render_spec() is not None
    app.bars_split, app.bars_grad = saved_bars
    check("渐变顶底栏画在皮肤底图上", on_skin)

    # 栏单独上色后, 顶栏/底栏的文字要换成跟栏相配的颜色
    saved_bar_cfg = (app.bars_split, app.bars_color)
    app.bars_split = True
    app.bars_color = "#e8788a"
    bar_colors = app.bar_fg_colors()
    dark_on_light = (bar_colors is not None
                     and bar_colors["fg"] == "#1c1d22")
    app.bars_split, app.bars_color = saved_bar_cfg
    check("浅色栏上的文字自动变深", dark_on_light)

    # 顶栏/底栏渐变方向可配(竖/横/斜)
    angle = app.theme_extras().get("bars_angle")
    check("顶底栏渐变方向可配",
          angle in ("vertical", "horizontal", "diagonal"))

    # 自带的像素字体: 能注册、能按字族名找到文件、能加载、能出现在中文字体列表
    from . import fonts as fonts_mod
    fonts_mod.register_bundled()
    pixel_family = "Ark Pixel 12px Prop zh-Hans"
    pixel_ok = (bool(fonts_mod.font_file(pixel_family))
                and fonts_mod.load(pixel_family, 20) is not None
                and pixel_family in fonts_mod.cjk_families())
    check("自带的像素字体能用", pixel_ok)

    # 换配色是整块重建: 阴影要先挂起, 重建完之后才出现(不然会先看到
    # 一个没有窗口的影子飘在那儿)
    app.reload_ui()
    settle(1)
    new_shadow = getattr(app, "_main_shadow", None)
    hidden_first = (new_shadow is None or new_shadow.win is None
                    or getattr(new_shadow, "suspended", False)
                    or new_shadow.win.state() != "normal")
    # 内容也要晚于圆角背景: 刚重建时内容还没贴上来
    content_hidden = app.inner.winfo_manager() == ""
    settle(24)
    new_shadow = getattr(app, "_main_shadow", None)
    shown_later = (new_shadow is not None and new_shadow.win is not None
                   and new_shadow.win.state() == "normal")
    content_shown = app.inner.winfo_manager() == "pack"
    check("换配色重建时阴影最后出现", hidden_first and shown_later)
    check("显示顺序是先背景后内容", content_hidden and content_shown)

    # BUGFIX#102911 线激光寻中降级重试日志: 寻中开始和每次降级重试都要带轨迹序号
    seek_dir = os.path.join(TUBEPRO_TRUNK, "CAM", "TPSeekModule")
    seek_stat = read_source(os.path.join(seek_dir, "SeekHelp",
                                         "uSeekCenterStat.pas"))
    seek_strs = read_source(os.path.join(seek_dir, "SeekStrs.pas"))
    if seek_stat and seek_strs:
        check("寻中开始日志带轨迹序号和句柄",
              "SLLSeekTraceHandle, [GetTraceIdx, FTraceHandle]" in seek_stat
              and "寻中开始，轨迹序号" in seek_strs)
        check("降级重试统一打印轨迹序号",
              "LogTraceInfo;" in seek_stat
              and "线激光轨迹序号" in seek_strs)
        check("轨迹序号按句柄反查且失败有日志",
              "TryCurveByHandle" in seek_stat
              and "SLLSeekTraceResolveFailed" in seek_stat)

    root.destroy()
    try:
        app.store.close()
    except Exception:
        pass
    if conf_backup is not None:
        with open(CONF_FILE, "w", encoding="utf-8") as f:
            f.write(conf_backup)
    if os.path.exists(data_path):
        os.remove(data_path)

    failed = 0
    for name, ok in results:
        mark = "OK  " if ok else "FAIL"
        print("  [{}] {}".format(mark, name))
        if not ok:
            failed += 1
    print("\n自检: {}/{} 通过".format(len(results) - failed, len(results)))
    return 1 if failed else 0
