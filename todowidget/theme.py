# -*- coding: utf-8 -*-
"""配色与主题

所有颜色挂在全局唯一的 Palette 实例 P 上, 换主题时原地改属性,
各模块共享同一个对象, 不会出现"改完主题某些地方还是旧色"的问题。
"""


class Palette:
    """当前生效的一套颜色"""

    # 主界面
    bg = "#17181d"
    bg_alt = "#1e2027"
    head = "#131418"
    border = "#2b2e38"
    group_bg = "#202330"
    hover = "#2c3242"
    fg = "#e8e9ee"
    fg_dim = "#8b8d99"
    fg_faint = "#555863"
    accent = "#5b9cff"
    done = "#5c6070"
    group = "#ffffff"
    sel = "#2d4c7d"
    ghost_bg = "#2f5fa8"

    # 便签(米黄纸, 有意跟主窗体区分开)
    note_bg = "#f7ebc9"
    note_head = "#ecdcae"
    note_fg = "#33302a"
    note_dim = "#857a5f"
    note_edge = "#c9b481"
    note_code = "#ead9a9"
    note_mark = "#a8863f"
    note_link = "#1a56a8"


P = Palette()

THEMES = {
    "dark": dict(
        bg="#17181d", bg_alt="#1e2027", head="#131418", border="#2b2e38",
        group_bg="#202330", hover="#2c3242", fg="#e8e9ee", fg_dim="#8b8d99",
        fg_faint="#555863", accent="#5b9cff", done="#5c6070",
        group="#ffffff", sel="#2d4c7d"),
    "light": dict(
        bg="#f7f8fa", bg_alt="#eceef2", head="#ffffff", border="#dcdfe6",
        group_bg="#eaeef7", hover="#e2e8f5", fg="#23252b", fg_dim="#6c7181",
        fg_faint="#a2a8b4", accent="#3b7cf6", done="#a3a7b3",
        group="#15171c", sel="#cfddfb"),
    "forest": dict(
        bg="#131a17", bg_alt="#18211d", head="#0e1512", border="#26332c",
        group_bg="#1b2621", hover="#22322a", fg="#e6efe9", fg_dim="#89a294",
        fg_faint="#4f6157", accent="#43c08a", done="#5a6b62",
        group="#ffffff", sel="#1f4636"),
    "sand": dict(
        bg="#1d1a16", bg_alt="#26221c", head="#161310", border="#3a342b",
        group_bg="#262119", hover="#302a20", fg="#f0e9de", fg_dim="#a2978a",
        fg_faint="#6a6053", accent="#e0a458", done="#6b6257",
        group="#fff8ee", sel="#4a3a24"),
    # 下面这些都是照着比较有名的配色方案抄的
    "nord": dict(
        bg="#2e3440", bg_alt="#3b4252", head="#272c36", border="#434c5e",
        group_bg="#3b4252", hover="#434c5e", fg="#eceff4", fg_dim="#a9b3c4",
        fg_faint="#616e88", accent="#88c0d0", done="#7b869c",
        group="#ffffff", sel="#4c566a"),
    "dracula": dict(
        bg="#282a36", bg_alt="#343746", head="#21222c", border="#44475a",
        group_bg="#343746", hover="#44475a", fg="#f8f8f2", fg_dim="#b8b9c8",
        fg_faint="#6272a4", accent="#bd93f9", done="#7f839c",
        group="#ffffff", sel="#6272a4"),
    "solarized_dark": dict(
        bg="#002b36", bg_alt="#073642", head="#00212b", border="#0f4b57",
        group_bg="#073642", hover="#0f4b57", fg="#eee8d5", fg_dim="#93a1a1",
        fg_faint="#586e75", accent="#b58900", done="#71908f",
        group="#fdf6e3", sel="#1c5a66"),
    "solarized_light": dict(
        bg="#fdf6e3", bg_alt="#eee8d5", head="#f7f0dd", border="#d9d2bf",
        group_bg="#eee8d5", hover="#e6dfcb", fg="#073642", fg_dim="#586e75",
        fg_faint="#93a1a1", accent="#268bd2", done="#a3a294",
        group="#002b36", sel="#cfe3ee"),
    "tokyo_night": dict(
        bg="#1a1b26", bg_alt="#24283b", head="#16161e", border="#2f3549",
        group_bg="#24283b", hover="#2f3549", fg="#c0caf5", fg_dim="#a9b1d6",
        fg_faint="#565f89", accent="#7aa2f7", done="#6b7398",
        group="#ffffff", sel="#3b4261"),
    "gruvbox": dict(
        bg="#282828", bg_alt="#32302f", head="#1d2021", border="#3c3836",
        group_bg="#32302f", hover="#3c3836", fg="#ebdbb2", fg_dim="#bdae93",
        fg_faint="#7c6f64", accent="#fabd2f", done="#8c8375",
        group="#fbf1c7", sel="#504945"),
    "catppuccin": dict(
        bg="#1e1e2e", bg_alt="#27273a", head="#181825", border="#313244",
        group_bg="#27273a", hover="#313244", fg="#cdd6f4", fg_dim="#a6adc8",
        fg_faint="#6c7086", accent="#cba6f7", done="#72758c",
        group="#ffffff", sel="#45475a"),
    "github": dict(
        bg="#ffffff", bg_alt="#f6f8fa", head="#f6f8fa", border="#d0d7de",
        group_bg="#f6f8fa", hover="#eaeef2", fg="#1f2328", fg_dim="#59636e",
        fg_faint="#8c959f", accent="#0969da", done="#8c959f",
        group="#1f2328", sel="#ddf4ff"),
    "monokai": dict(
        bg="#272822", bg_alt="#32332c", head="#1f201b", border="#3e3f36",
        group_bg="#32332c", hover="#3e3f36", fg="#f8f8f2", fg_dim="#c5c6bb",
        fg_faint="#75715e", accent="#f92672", done="#8b8c80",
        group="#ffffff", sel="#49483e"),
}

# 内置渐变配色: start/end 渐变两端, angle 方向, accent 强调色, fg 文字色
GRADIENTS = {
    "deep_sea": dict(name="深海", start="#12233f", end="#2b1d4a",
                     angle="diagonal", accent="#5b9cff", fg="#dbe6ff"),
    "sunset": dict(name="日落", start="#3a1c3f", end="#b8452f",
                   angle="vertical", accent="#ffb35c", fg="#ffe3cf"),
    "forest": dict(name="晨雾", start="#10251f", end="#2f4f3a",
                   angle="diagonal", accent="#4fd39a", fg="#d6f0e2"),
    "midnight": dict(name="午夜蓝", start="#0f141c", end="#262f3d",
                     angle="vertical", accent="#7aa2f7", fg="#e6ecf7"),
    "sakura": dict(name="樱花", start="#3a1e2b", end="#7a3b52",
                   angle="horizontal", accent="#ff9ec4", fg="#ffe6f0"),
    "aurora": dict(name="极光", start="#0b1f2a", end="#123a3f",
                   angle="diagonal", accent="#4ee0c8", fg="#d9f7f2"),
    "amber": dict(name="琥珀", start="#241a10", end="#4a2c12",
                  angle="vertical", accent="#ffc46b", fg="#ffeed6"),
    "dusk": dict(name="暮色", start="#1a1a22", end="#2e2a3d",
                 angle="diagonal", accent="#a58cff", fg="#e8e4ff"),
    # 液态玻璃: 浅色柔和渐变 + 磨砂膜 + 多个光斑, 文字用深色
    "liquid_glass": dict(name="液态玻璃", start="#dbeafe", end="#ede9fe",
                         angle="diagonal", accent="#5b8cff", fg="#1f2333",
                         glass=True, scrim="frost"),
    # 透明液态玻璃: 窗口本身半透明, 能透出桌面; tint 是渐变的透明度
    "glass_clear": dict(name="透明玻璃", start="#f4f8ff", end="#dfe8f5",
                        angle="diagonal", accent="#5b8cff", fg="#1f2333",
                        glass=True, clear=True, tint=0.55, scrim="clear"),
    "glass_blue": dict(name="玻璃·冰蓝", start="#8fd3ff", end="#b9a7ff",
                       angle="diagonal", accent="#3b7cf6", fg="#101828",
                       glass=True, clear=True, tint=0.55, scrim="clear"),
    "glass_mint": dict(name="玻璃·薄荷", start="#8af0cf", end="#a7e8ff",
                       angle="diagonal", accent="#12a594", fg="#0f2620",
                       glass=True, clear=True, tint=0.55, scrim="clear"),
    "glass_rose": dict(name="玻璃·玫瑰", start="#ffb7d5", end="#ffd9a8",
                       angle="diagonal", accent="#e0528c", fg="#2a1420",
                       glass=True, clear=True, tint=0.55, scrim="clear"),
    "glass_sunset": dict(name="玻璃·晚霞", start="#ffc08a", end="#ff8fab",
                         angle="diagonal", accent="#e86a4f", fg="#2a1a12",
                         glass=True, clear=True, tint=0.55, scrim="clear"),
    "glass_night": dict(name="玻璃·夜蓝", start="#1f2a44", end="#3a2f5e",
                        angle="diagonal", accent="#7aa2f7", fg="#e6ecff",
                        glass=True, clear=True, tint=0.5, scrim="clear"),
    # 磨砂玻璃: 不透明，磨砂膜更厚，像磨砂玻璃板
    "frost_blue": dict(name="磨砂·雾蓝", start="#b9d6ff", end="#d9c9ff",
                       angle="diagonal", accent="#4f7fe8", fg="#1c2333",
                       glass=True, frosted=True, scrim="frost"),
    "frost_rose": dict(name="磨砂·藕粉", start="#ffd1e0", end="#ffe3c7",
                       angle="diagonal", accent="#e0638c", fg="#2a1a20",
                       glass=True, frosted=True, scrim="frost"),
    "frost_mint": dict(name="磨砂·薄荷", start="#c9f7e4", end="#d5f0ff",
                       angle="diagonal", accent="#12a594", fg="#12261f",
                       glass=True, frosted=True, scrim="frost"),
    "frost_sand": dict(name="磨砂·暖沙", start="#ffe8c7", end="#f5d6b0",
                       angle="diagonal", accent="#c98a3c", fg="#2a2016",
                       glass=True, frosted=True, scrim="frost"),
    "frost_night": dict(name="磨砂·夜幕", start="#2a3350", end="#3d3163",
                        angle="diagonal", accent="#7aa2f7", fg="#e8ecff",
                        glass=True, frosted=True, scrim="frost"),
}

THEME_NAMES = (("dark", "深色"), ("light", "浅色"),
               ("forest", "墨绿"), ("sand", "暖沙"),
               ("nord", "Nord"), ("dracula", "Dracula"),
               ("solarized_dark", "Solar 深"), ("solarized_light", "Solar 浅"),
               ("tokyo_night", "东京夜"), ("gruvbox", "Gruvbox"),
               ("catppuccin", "Catppuccin"), ("github", "GitHub 亮"),
               ("monokai", "Monokai"))

# 「撞色」配色: (键, 名字, 主体色, 顶/底栏色)
# 主体用浅一点的色, 顶/底栏用另一只颜色; 强调色取主体色压深,
# 这样三者是三种颜色, 不会把撞色的两只颜色重复用在勾选框上
CLASH_THEMES = (
    ("clash_bay", "海湾蓝", "#FFFCB9", "#0092DD"),
    ("clash_citrus", "柑橘橙", "#FFF3BF", "#FF5E2B"),
    ("clash_sakura", "樱花粉", "#FEA9C8", "#00A88A"),
    ("clash_leaf", "新叶绿", "#FCFFE7", "#67B970"),
    ("clash_cotton", "棉花糖", "#CBFF8F", "#FFB9DB"),
    ("clash_glacier", "冰川蓝", "#90D7FE", "#EC5268"),
    ("clash_sky", "碧空蓝", "#D4FFAF", "#05A4F9"),
    ("clash_sun", "向日葵", "#FFD535", "#057E5A"),
    ("clash_cornflower", "矢车菊", "#96C4FF", "#CBFF8F"),
    ("clash_plum", "梅子紫", "#D5D0C4", "#6D2348"),
    ("clash_mustard", "芥末黄", "#E1B839", "#8D2F26"),
    ("clash_brick", "砖红", "#D7C7A2", "#A33B3A"),
)
THEME_NAMES = THEME_NAMES + tuple(
    (key, label) for key, label, _bg, _accent in CLASH_THEMES)

LIST_COLORS = ("#5b9cff", "#43c08a", "#e0a458", "#c86bd8",
               "#e06b6b", "#3fb8cc")
TAB_COLORS = {"pending": None, "done": "#43c08a"}

FONTS = ("Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", "TkDefaultFont")


def apply_palette(scheme, accent=None):
    """按一套配色改 P; accent 只影响强调色"""
    P.bg = scheme["bg"]
    P.bg_alt = scheme["bg_alt"]
    P.head = scheme["head"]
    P.border = scheme["border"]
    P.group_bg = scheme["group_bg"]
    P.hover = scheme["hover"]
    P.fg = scheme["fg"]
    P.fg_dim = scheme["fg_dim"]
    P.fg_faint = scheme["fg_faint"]
    P.done = scheme["done"]
    P.group = scheme["group"]
    P.sel = scheme["sel"]
    if accent:
        P.accent = accent
    else:
        P.accent = scheme["accent"]
    P.ghost_bg = P.accent


def set_theme(name, accent=None):
    """切换配色, 直接改在共享的 P 上"""
    theme = THEMES.get(name)
    if theme is None:
        theme = THEMES["dark"]
    apply_palette(theme, accent)


def pick_font(root, size, weight="normal", overstrike=False, family=""):
    """挑一个系统里有的字体

    :param root: 任意 Tk 窗口(用来查可用字族)
    :param size: 字号(点)
    :param weight: "normal" 或 "bold"
    :param overstrike: 要不要删除线
    :param family: 指定字族; 传空就按内置顺序挑一个中文的
    """
    import tkinter.font as tkfont
    available = set(tkfont.families(root))
    if family and family in available:
        chosen = family
    else:
        chosen = next((f for f in FONTS if f in available), "TkDefaultFont")
    return tkfont.Font(root=root, family=chosen, size=size,
                       weight=weight, overstrike=overstrike)


def hex_to_rgb(value):
    """'#5b9cff' -> (91, 156, 255)"""
    text = value.lstrip("#")
    if len(text) != 6:
        return (91, 156, 255)
    try:
        return (int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16))
    except ValueError:
        return (91, 156, 255)


def mix_color(color_a, color_b, ratio):
    """两个颜色按比例混一混, ratio=0 是 a, 1 是 b"""
    a = hex_to_rgb(color_a)
    b = hex_to_rgb(color_b)
    parts = []
    for index in range(3):
        parts.append(int(round(a[index] + (b[index] - a[index]) * ratio)))
    return "#{:02x}{:02x}{:02x}".format(*parts)


def brightness(color):
    """颜色亮不亮(0~255), 判断深色还是浅色用"""
    red, green, blue = hex_to_rgb(color)
    return (red * 299 + green * 587 + blue * 114) / 1000.0


def auto_text_color(bg):
    """按底色自动挑一个文字颜色

    :param bg: 底色
    """
    dark = brightness(bg) < 140
    ink = "#ffffff" if dark else "#000000"
    return mix_color(bg, ink, 0.88 if dark else 0.82)


def custom_scheme(bg, accent, fg=None):
    """从一个底色 + 一个强调色推出一整套配色

    文字颜色可以自己指定, 不指定就按底色深浅自动配;
    其余的(次要文字、边框、悬停、选中)都由文字色和底色推出来。

    :param bg: 底色, 如 '#1b1d24'
    :param accent: 强调色, 如 '#ff4d6d'
    :param fg: 文字颜色; 传空就用自动的
    """
    dark = brightness(bg) < 140
    ink = "#ffffff" if dark else "#000000"
    if not fg:
        fg = auto_text_color(bg)
    head = mix_color(bg, "#000000", 0.10 if dark else 0.04)
    return dict(
        bg=bg,
        bg_alt=mix_color(bg, ink, 0.07),
        head=head,
        border=mix_color(bg, fg, 0.16),
        group_bg=mix_color(bg, ink, 0.06),
        hover=mix_color(bg, fg, 0.12),
        fg=fg,
        fg_dim=mix_color(fg, bg, 0.40),
        fg_faint=mix_color(fg, bg, 0.64),
        accent=accent,
        done=mix_color(fg, bg, 0.55),
        group=fg,
        sel=mix_color(accent, bg, 0.55),
    )


def install_clash_themes():
    """把撞色配色注册到 THEMES 里

    主体用 A 色做底, 字就用 B 色; 顶/底栏反过来用 B 色做底、A 色做字。
    强调色取主体色压深, 是第三种颜色, 不会跟撞色的两只颜色重复。
    深色底时选中的底色单独压暗一点, 不然亮强调色混出来的选中条会看不清字。
    """
    for key, _label, body, bars in CLASH_THEMES:
        accent = mix_color(body, "#000000", 0.5)
        scheme = custom_scheme(body, accent)
        scheme["fg"] = bars
        scheme["fg_dim"] = mix_color(bars, body, 0.30)
        scheme["fg_faint"] = mix_color(bars, body, 0.55)
        scheme["group"] = bars
        scheme["done"] = mix_color(bars, body, 0.45)
        if brightness(body) < 140:
            scheme["sel"] = mix_color(body, scheme["fg"], 0.22)
        scheme["bars_split"] = True
        scheme["bars_color"] = bars
        scheme["bars_color2"] = bars
        scheme["bars_text"] = body
        scheme["bars_grad"] = False
        THEMES[key] = scheme


install_clash_themes()


def relative_luminance(color):
    """WCAG 相对亮度(算对比度用)

    :param color: 颜色, 如 '#1c1d22'
    """
    parts = []
    for value in hex_to_rgb(color):
        channel = value / 255.0
        if channel <= 0.03928:
            parts.append(channel / 12.92)
        else:
            parts.append(((channel + 0.055) / 1.055) ** 2.4)
    return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]


def contrast_ratio(color_a, color_b):
    """两个颜色的对比度(1~21, 越大越清楚)

    :param color_a: 颜色一
    :param color_b: 颜色二
    """
    lum_a = relative_luminance(color_a)
    lum_b = relative_luminance(color_b)
    high = max(lum_a, lum_b)
    low = min(lum_a, lum_b)
    return (high + 0.05) / (low + 0.05)


def best_text_color(hex_color):
    """深色底配白字, 浅色底配黑字(按对比度挑, 不只靠亮度)

    :param hex_color: 底色
    """
    ink = "#1c1d22"
    if contrast_ratio(hex_color, ink) >= contrast_ratio(hex_color, "#ffffff"):
        return ink
    return "#ffffff"


set_theme("dark")
