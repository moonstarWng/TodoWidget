import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { invoke, loadState, notifyReady } from "./api";
import { applyPalette } from "./palette";
import type { State } from "./types";
import "./theme-window.css";

type Theme = Record<string, any>;
type Payload = { theme: Theme | null };
type FontList = { all: string[]; cjk: string[] };

const PAGES: Array<{ key: string; label: string }> = [
  { key: "color", label: "颜色" },
  { key: "look", label: "外观" },
  { key: "font", label: "字体" },
];

function defaultTheme(base: Theme | null): Theme {
  const source = base || {};
  const border = source.border || {};
  return {
    id: source.id || "",
    name: source.name || "我的配色",
    mode: source.mode || (source.image ? "image" : source.grad_start ? "gradient" : "solid"),
    bg: source.bg || "#1b1d24",
    accent: source.accent || "#5b9cff",
    fg: source.fg || "",
    image: source.image || "",
    zoom: Number(source.zoom) || 1,
    offset: Array.isArray(source.offset) ? [Number(source.offset[0]) || 0, Number(source.offset[1]) || 0] : [0, 0],
    grad_start: source.grad_start || "#1b2030",
    grad_end: source.grad_end || "#3a2a52",
    grad_angle: source.grad_angle || "vertical",
    alpha: Number(source.alpha) || 0,
    scrim: source.scrim || "frost",
    radius: Number(source.radius) || 0,
    border: {
      mode: border.mode || "none",
      width: Number(border.width) || 2,
      color: border.color || "#3b7cf6",
      color2: border.color2 || "#8a5cf6",
    },
    bars_split: Boolean(source.bars_split ?? source.header_split ?? source.footer_split),
    bars_color: source.bars_color || source.header_color || "#17181d",
    bars_color2: source.bars_color2 || source.footer_color || source.bars_color || "#2b2e38",
    bars_grad: Boolean(source.bars_grad),
    bars_angle: source.bars_angle || "vertical",
    font_cn: source.font_cn || "",
    font_latin: source.font_latin || "",
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const text = String(hex || "").replace("#", "");
  const full = text.length === 3 ? text.split("").map((c) => c + c).join("") : text;
  const value = Number.parseInt(full.slice(0, 6) || "000000", 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function mixColor(left: string, right: string, ratio: number): string {
  const a = hexToRgb(left);
  const b = hexToRgb(right);
  const part = Math.max(0, Math.min(1, ratio));
  const channel = (x: number, y: number) => Math.round(x + (y - x) * part).toString(16).padStart(2, "0");
  return `#${channel(a[0], b[0])}${channel(a[1], b[1])}${channel(a[2], b[2])}`;
}

function bestTextColor(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.58 ? "#1b1c20" : "#f5f6fa";
}

function gradientCss(start: string, end: string, angle: string): string {
  const dir = angle === "horizontal" ? "90deg" : angle === "diagonal" ? "135deg" : "180deg";
  return `linear-gradient(${dir}, ${start}, ${end})`;
}

const hasEyeDropper = typeof (window as any).EyeDropper === "function";

export default function ThemeApp() {
  const [state, setState] = useState<State | null>(null);
  const [base, setBase] = useState<Theme | null>(null);
  const [form, setForm] = useState<Theme>(() => defaultTheme(null));
  const [page, setPage] = useState("color");
  const [fonts, setFonts] = useState<FontList>({ all: [], cjk: [] });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [error, setError] = useState("");
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [imageAvg, setImageAvg] = useState<string | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const readyRef = useRef(false);

  useEffect(() => {
    if (state && !readyRef.current) {
      readyRef.current = true;
      notifyReady("theme");
    }
  }, [state]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      loadState(),
      window.todoApi?.getThemePayload() || Promise.resolve({ theme: null }),
    ])
      .then(([next, payload]) => {
        if (!alive) return;
        setState(next);
        applyPalette(next.palette);
        setBase((payload as Payload).theme || null);
        setForm(defaultTheme((payload as Payload).theme || null));
      })
      .catch(() => {
        if (alive) setError("后端未连接，请重新打开配色编辑器");
      });
    // 字体列表要扫系统字体，先让窗口显示出来，字体慢慢补
    invoke<FontList>("font_families")
      .then((list) => {
        if (alive) setFonts(list);
      })
      .catch(() => undefined);
    const off = window.todoApi?.onThemePayload;
    if (off) {
      window.todoApi!.onThemePayload((payload) => {
        setBase(payload.theme || null);
        setForm(defaultTheme(payload.theme || null));
        setPage("color");
      });
    }
    return () => {
      alive = false;
    };
  }, []);

  // 预览裁切要知道底图原始尺寸：cover + zoom + offset
  useEffect(() => {
    if (form.mode !== "image" || !form.image) {
      setImageSize(null);
      setImageAvg(null);
      return;
    }
    const image = new Image();
    image.onload = () => {
      setImageSize({ width: image.naturalWidth, height: image.naturalHeight });
      try {
        // 取图上的平均色, 自动文字色和纯色列表底图都按它算
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(image, 0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        setImageAvg(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
      } catch {
        setImageAvg(null);
      }
    };
    image.src = `todo-asset://local/${String(form.image).replace(/^\/+/, "")}`;
  }, [form.mode, form.image]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (confirmDelete) setConfirmDelete(false);
      else void window.todoApi?.closeWindow();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmDelete]);

  useEffect(() => {
    const frame = document.querySelector<HTMLElement>(".theme-frame");
    if (!frame) return;
    const heightOf = (selector: string) => {
      const el = frame.querySelector<HTMLElement>(selector);
      return el ? el.offsetHeight : 0;
    };
    const childrenHeight = (selector: string) => {
      const el = frame.querySelector<HTMLElement>(selector);
      if (!el) return 0;
      let total = 18;
      for (const child of Array.from(el.children)) {
        total += (child as HTMLElement).offsetHeight;
      }
      return total;
    };
    const columns = Math.max(
      childrenHeight(".theme-form"),
      childrenHeight(".theme-pages") + 44
    );
    const fixed = heightOf(".theme-head") + heightOf(".theme-actions") + 26;
    const limit = Math.max(420, (window.screen.availHeight || 900) - 140);
    const height = Math.min(limit, Math.max(400, fixed + columns));
    void window.todoApi?.resize(710 + 48, height + 48);
  }, [form.mode, form.image, form.bars_split, page, fonts]);

  function set(key: string, value: unknown) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function setBorder(key: string, value: unknown) {
    setForm((prev) => ({ ...prev, border: { ...prev.border, [key]: value } }));
  }

  async function pickImage() {
    const token = await window.todoApi?.pickThemeImage();
    if (token) set("image", token);
  }

  async function eyedrop(apply: (color: string) => void) {
    if (!hasEyeDropper) return;
    try {
      const result = await new (window as any).EyeDropper().open();
      if (result?.sRGBHex) apply(result.sRGBHex);
    } catch {
      /* 用户取消吸管 */
    }
  }

  function autoBg(): string {
    if (form.mode === "gradient") return mixColor(form.grad_start, form.grad_end, 0.5);
    if (form.mode !== "image" || !form.image) return form.bg;
    if (imageAvg) return imageAvg;
    return form.bg;
  }

  function onPreviewDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (form.mode !== "image" || !form.image) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const start = [...(form.offset || [0, 0])];
    setDropping(true);
    const move = (ev: PointerEvent) => {
      const rect = previewRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = Math.max(-1, Math.min(1, start[0] + (ev.clientX - startX) / rect.width * 2));
      const y = Math.max(-1, Math.min(1, start[1] + (ev.clientY - startY) / rect.height * 2));
      set("offset", [Number(x.toFixed(2)), Number(y.toFixed(2))]);
    };
    const up = () => {
      setDropping(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  async function save() {
    if (!state) return;
    const name = String(form.name || "").trim() || "我的配色";
    const id = form.id || Math.random().toString(16).slice(2, 10);
    const record: Theme = {
      ...form,
      id,
      name,
      border: { ...form.border },
      header_split: Boolean(form.bars_split),
      footer_split: Boolean(form.bars_split),
      header_color: form.bars_color,
      footer_color: form.bars_color,
    };
    const customs = Array.isArray(state.conf.themes)
      ? (state.conf.themes as Array<Theme>).filter((item) => item.id !== id)
      : [];
    const next = [...customs, record];
    try {
      await invoke("set_conf", { themes: next, theme: `custom:${id}`, accent: null });
      await window.todoApi?.closeWindow();
    } catch (err) {
      setError(`保存失败：${(err as Error).message}`);
    }
  }

  async function remove() {
    if (!state || !form.id) return;
    const customs = Array.isArray(state.conf.themes)
      ? (state.conf.themes as Array<Theme>)
      : [];
    const next = customs.filter((item) => item.id !== form.id);
    const patch: Record<string, unknown> = { themes: next };
    if (String(state.conf.theme) === `custom:${form.id}`) patch.theme = "dark";
    try {
      await invoke("set_conf", patch);
      await window.todoApi?.closeWindow();
    } catch (err) {
      setError(`删除失败：${(err as Error).message}`);
    }
  }

  const editing = Boolean(base?.id);
  const title = editing ? "编辑配色" : "新建配色";
  const auto = bestTextColor(autoBg());
  const previewFg = form.fg || auto;
  const previewFont = (() => {
    const names = [form.font_cn, form.font_latin]
      .map((value) => String(value || "").trim())
      .filter(Boolean)
      .map((name) => `"${name.replace(/"/g, "")}"`);
    return names.length ? names.join(", ") : undefined;
  })();

  const radius = Math.max(0, Math.min(14, Number(form.radius) || 0));
  const borderMode = String(form.border?.mode || "none");
  const borderWidth = borderMode === "none"
    ? 0
    : Math.max(1, Number(form.border?.width) || 1);
  const outerRadius = radius || (borderWidth ? borderWidth + 5 : 10);
  const innerRadius = Math.max(0, outerRadius - borderWidth);

  let previewStyle: CSSProperties = { background: form.bg };
  let imageStyle: CSSProperties | null = null;
  if (form.mode === "gradient") {
    previewStyle = { backgroundImage: gradientCss(form.grad_start, form.grad_end, form.grad_angle) };
  } else if (form.mode === "image" && form.image) {
    const zoom = Math.max(1, Math.min(3, Number(form.zoom) || 1));
    const offset = form.offset || [0, 0];
    let size = `${Math.round(zoom * 100)}%`;
    if (imageSize && imageSize.width > 0 && imageSize.height > 0) {
      // 跟主线一样: 先 cover 铺满预览, 再按 zoom 放大, offset 决定取哪一块
      const scale = Math.max(150 / imageSize.width, 206 / imageSize.height) * zoom;
      size = `${Math.ceil(imageSize.width * scale)}px ${Math.ceil(imageSize.height * scale)}px`;
    }
    imageStyle = {
      backgroundImage: `url(todo-asset://local/${String(form.image).replace(/^\/+/, "")})`,
      backgroundSize: size,
      backgroundPosition: `${50 + (Number(offset[0]) || 0) * 50}% ${50 + (Number(offset[1]) || 0) * 50}%`,
      backgroundRepeat: "no-repeat",
      opacity: 1 - Math.min(0.6, Number(form.alpha) || 0),
    };
  }

  // 列表底图: 磨砂 / 纯色 / 不铺, 只有图片模式有这一项
  let scrimStyle: CSSProperties | null = null;
  if (form.mode === "image" && form.image) {
    if (form.scrim === "solid") {
      scrimStyle = { background: mixColor(autoBg(), "#000000", 0.4) };
    } else if (form.scrim === "frost") {
      scrimStyle = {
        background: "rgba(255, 255, 255, .14)",
        backdropFilter: "blur(6px) saturate(1.05)",
      };
    }
  }

  const shellStyle: CSSProperties = { padding: borderWidth, borderRadius: outerRadius };
  if (borderMode === "gradient") {
    shellStyle.backgroundImage =
      `linear-gradient(135deg, ${form.border.color}, ${form.border.color2 || form.border.color})`;
  } else if (borderWidth) {
    shellStyle.background = form.border.color;
  }

  const barsBack = form.bars_grad
    ? mixColor(form.bars_color, form.bars_color2 || form.bars_color, 0.5)
    : form.bars_color;
  const barsFg = form.bars_split ? bestTextColor(barsBack) : previewFg;
  previewStyle = { ...previewStyle, borderRadius: innerRadius, fontFamily: previewFont };
  const barStyle: CSSProperties = form.bars_grad
    ? { backgroundImage: gradientCss(form.bars_color, form.bars_color2 || form.bars_color, form.bars_angle) }
    : { background: form.bars_color };

  return (
    <div className="theme-frame">
      <div className="theme-head drag">
        <span className="theme-title">{title}</span>
        <button className="theme-close no-drag" title="关闭" onClick={() => window.todoApi?.closeWindow()}>×</button>
      </div>

      <div className="theme-columns">
        <div className="theme-form">
          <label className="theme-name-row">
            <span>名称</span>
            <input
              className="theme-text"
              value={form.name}
              maxLength={40}
              onChange={(event) => set("name", event.target.value)}
            />
          </label>

          <div className="theme-section">
            <div className="theme-section-title">模式</div>
            <div className="theme-chips">
              {[["solid", "纯色"], ["gradient", "渐变"], ["image", "图片"]].map(([key, label]) => (
                <button
                  key={key}
                  className={`theme-chip${form.mode === key ? " on" : ""}`}
                  onClick={() => set("mode", key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {form.mode === "solid" ? (
            <ColorRow
              label="底色"
              value={form.bg}
              onChange={(value) => set("bg", value)}
              onEyeDrop={() => eyedrop((color) => set("bg", color))}
            />
          ) : null}

          {form.mode === "gradient" ? (
            <>
              <ColorRow
                label="起始色"
                value={form.grad_start}
                onChange={(value) => set("grad_start", value)}
                onEyeDrop={() => eyedrop((color) => set("grad_start", color))}
              />
              <ColorRow
                label="结束色"
                value={form.grad_end}
                onChange={(value) => set("grad_end", value)}
                onEyeDrop={() => eyedrop((color) => set("grad_end", color))}
              />
              <div className="theme-section">
                <div className="theme-section-title">方向</div>
                <div className="theme-chips">
                  {[["vertical", "竖向"], ["horizontal", "横向"], ["diagonal", "斜向"]].map(([key, label]) => (
                    <button
                      key={key}
                      className={`theme-chip${form.grad_angle === key ? " on" : ""}`}
                      onClick={() => set("grad_angle", key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : null}

          <div className="theme-section">
            <div className="theme-section-title">预览</div>
            <div className="theme-preview-shell" style={shellStyle}>
              <div
                ref={previewRef}
                className={`theme-preview${dropping ? " dropping" : ""}`}
                style={previewStyle}
                onPointerDown={onPreviewDown}
              >
                {imageStyle ? <div className="theme-preview-image" style={imageStyle} /> : null}
                {scrimStyle ? <div className="theme-preview-scrim" style={scrimStyle} /> : null}
                {form.bars_split ? (
                  <div className="theme-preview-bars" style={barStyle}>
                    <span className="theme-preview-dot" style={{ background: form.accent }} />
                    <span className="theme-preview-bar-title" style={{ color: barsFg }}>待办清单</span>
                  </div>
                ) : null}
                <div className="theme-preview-body" style={{ color: previewFg }}>
                  <span
                    className="theme-preview-box"
                    style={{ background: form.accent }}
                  />
                  <span>今天要做的事</span>
                </div>
                <div className="theme-preview-foot" style={form.bars_split ? barStyle : undefined}>
                  <span style={{ color: barsFg }}>＋ 新建</span>
                </div>
              </div>
            </div>
            <p className="theme-hint">
              {form.mode === "image" && form.image ? "在预览上拖动可以调整底图位置" : "预览按主窗口的比例显示"}
            </p>
          </div>

          {form.mode === "image" ? (
            <div className="theme-section">
              <div className="theme-section-title">图片</div>
              <div className="theme-file-row">
                <span className="theme-file-name" title={form.image}>{String(form.image).split("/").pop() || "没有"}</span>
                <button className="theme-mini" onClick={pickImage}>选图…</button>
                <button className="theme-mini" onClick={() => set("image", "")}>清除</button>
                <button
                  className="theme-mini"
                  onClick={() => {
                    set("zoom", 1);
                    set("offset", [0, 0]);
                  }}
                >
                  重置
                </button>
              </div>
              <SliderRow
                label="缩放"
                min={100}
                max={250}
                step={5}
                value={Math.round((Number(form.zoom) || 1) * 100)}
                onChange={(value) => set("zoom", value / 100)}
                format={(value) => `${value}%`}
              />
              <SliderRow
                label="透明度"
                min={0}
                max={60}
                step={5}
                value={Math.round((Number(form.alpha) || 0) * 100)}
                onChange={(value) => set("alpha", value / 100)}
                format={(value) => `${value}%`}
              />
              <div className="theme-section-title">列表底图</div>
              <div className="theme-chips">
                {[["frost", "磨砂"], ["solid", "纯色"], ["off", "不铺"]].map(([key, label]) => (
                  <button
                    key={key}
                    className={`theme-chip${form.scrim === key ? " on" : ""}`}
                    onClick={() => set("scrim", key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="theme-right">
          <div className="theme-tabs">
            {PAGES.map((item) => (
              <button
                key={item.key}
                className={`theme-tab${page === item.key ? " on" : ""}`}
                onClick={() => setPage(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="theme-pages">
            {page === "color" ? (
              <>
                <div className="theme-section-title">强调色</div>
                <p className="theme-hint">勾选框、进度条、选中项跟着它变。</p>
                <ColorRow
                  label="颜色"
                  value={form.accent}
                  onChange={(value) => set("accent", value)}
                  onEyeDrop={() => eyedrop((color) => set("accent", color))}
                />
              </>
            ) : null}

            {page === "look" ? (
              <>
                <div className="theme-section-title">边框</div>
                <p className="theme-hint">外圈那一条：无 / 单色 / 渐变，粗细和圆角都能调。</p>
                <div className="theme-chips">
                  {[["none", "无"], ["solid", "单色"], ["gradient", "渐变"]].map(([key, label]) => (
                    <button
                      key={key}
                      className={`theme-chip${form.border.mode === key ? " on" : ""}`}
                      onClick={() => setBorder("mode", key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <SliderRow
                  label="粗细"
                  min={1}
                  max={6}
                  step={1}
                  value={Number(form.border.width) || 1}
                  onChange={(value) => setBorder("width", value)}
                  format={(value) => `${value}px`}
                />
                <SliderRow
                  label="圆角"
                  min={0}
                  max={14}
                  step={1}
                  value={Number(form.radius) || 0}
                  onChange={(value) => set("radius", value)}
                  format={(value) => (value ? `${value}px` : "自动")}
                />
                <ColorRow
                  label="颜色"
                  value={form.border.color}
                  onChange={(value) => setBorder("color", value)}
                  onEyeDrop={() => eyedrop((color) => setBorder("color", color))}
                  extra={form.border.mode === "gradient" ? (
                    <input
                      type="color"
                      className="theme-color"
                      value={form.border.color2}
                      onChange={(event) => setBorder("color2", event.target.value)}
                    />
                  ) : null}
                />

                <div className="theme-section-title">顶栏 / 底栏</div>
                <p className="theme-hint">两栏共用一份颜色；勾「上色」才单独上色，「渐变」用两个色。</p>
                <div className="theme-file-row">
                  <input
                    type="color"
                    className="theme-color"
                    value={form.bars_color}
                    onChange={(event) => set("bars_color", event.target.value)}
                  />
                  <input
                    type="color"
                    className="theme-color"
                    value={form.bars_color2 || form.bars_color}
                    onChange={(event) => set("bars_color2", event.target.value)}
                  />
                  <button
                    className={`theme-chip${form.bars_split ? " on" : ""}`}
                    onClick={() => set("bars_split", !form.bars_split)}
                  >
                    上色
                  </button>
                  <button
                    className={`theme-chip${form.bars_grad ? " on" : ""}`}
                    onClick={() => set("bars_grad", !form.bars_grad)}
                  >
                    渐变
                  </button>
                  {hasEyeDropper ? (
                    <button
                      className="theme-mini"
                      onClick={() => eyedrop((color) => set("bars_color", color))}
                    >
                      吸管
                    </button>
                  ) : null}
                </div>
                <div className="theme-chips">
                  {[["vertical", "竖"], ["horizontal", "横"], ["diagonal", "斜"]].map(([key, label]) => (
                    <button
                      key={key}
                      className={`theme-chip${form.bars_angle === key ? " on" : ""}`}
                      onClick={() => set("bars_angle", key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            {page === "font" ? (
              <>
                <div className="theme-section-title">字体</div>
                <p className="theme-hint">中文和西文可以分开选；列表按字符自动用对应字体。</p>
                <label className="theme-name-row">
                  <span>中文</span>
                  <select
                    className="theme-select"
                    value={form.font_cn || ""}
                    onChange={(event) => set("font_cn", event.target.value)}
                  >
                    <option value="">（默认）</option>
                    {(fonts.cjk.length ? fonts.cjk : fonts.all).map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </label>
                <label className="theme-name-row">
                  <span>西文</span>
                  <select
                    className="theme-select"
                    value={form.font_latin || ""}
                    onChange={(event) => set("font_latin", event.target.value)}
                  >
                    <option value="">（默认）</option>
                    {fonts.all.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </label>

                <div className="theme-section-title">文字颜色</div>
                <p className="theme-hint">选完背景点「自动推荐」，按底色配一个。</p>
                <ColorRow
                  label="文字色"
                  value={form.fg || auto}
                  onChange={(value) => set("fg", value)}
                  onEyeDrop={() => eyedrop((color) => set("fg", color))}
                  extra={(
                    <>
                      <button className="theme-mini" onClick={() => set("fg", "")}>自动</button>
                      <button className="theme-mini" onClick={() => set("fg", auto)}>自动推荐</button>
                    </>
                  )}
                />
                <div
                  className="theme-fg-sample"
                  style={{ background: form.bg, color: previewFg, fontFamily: previewFont }}
                >
                  文字颜色示例 Aa 123
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {error ? <div className="theme-error">{error}</div> : null}

      <div className="theme-actions">
        {editing ? (
          <button className="theme-mini danger" onClick={() => setConfirmDelete(true)}>删除</button>
        ) : null}
        <span className="grow" />
        <button className="theme-btn ghost" onClick={() => window.todoApi?.closeWindow()}>取消</button>
        <button className="theme-btn primary" onClick={save}>保存</button>
      </div>

      {confirmDelete ? (
        <div className="theme-mask" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setConfirmDelete(false);
        }}>
          <div className="theme-dialog">
            <div className="theme-dialog-title">请确认</div>
            <div className="theme-dialog-msg">删除配色「{form.name}」？</div>
            <div className="theme-actions">
              <span className="grow" />
              <button className="theme-btn ghost" onClick={() => setConfirmDelete(false)}>取消</button>
              <button className="theme-btn primary danger" onClick={remove}>删除</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ColorRow(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onEyeDrop: () => void;
  extra?: ReactNode;
}) {
  return (
    <div className="theme-color-row">
      <span className="theme-color-label">{props.label}</span>
      <input
        type="color"
        className="theme-color"
        value={props.value || "#000000"}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {props.extra}
      {hasEyeDropper ? (
        <button className="theme-mini" onClick={props.onEyeDrop}>吸管</button>
      ) : null}
    </div>
  );
}

function SliderRow(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
  format: (value: number) => string;
}) {
  return (
    <label className="theme-slider-row">
      <span className="theme-color-label">{props.label}</span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
      <b>{props.format(props.value)}</b>
    </label>
  );
}
