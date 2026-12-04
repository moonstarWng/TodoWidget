import { useState } from "react";
import "./theme-editor.css";

type Theme = Record<string, any>;

type Props = {
  theme: Theme | null;
  onClose: () => void;
  onSave: (theme: Theme) => void;
  onDelete: (id: string) => void;
};

function defaultTheme(base: Theme | null): Theme {
  const source = base || {};
  return {
    id: source.id || "",
    name: source.name || "新配色",
    mode: source.mode || (source.image ? "image" : source.grad_start ? "gradient" : "solid"),
    bg: source.bg || "#1b1d24",
    accent: source.accent || "#f92672",
    fg: source.fg || "#ffffff",
    image: source.image || "",
    grad_start: source.grad_start || "#1b2030",
    grad_end: source.grad_end || "#3a2a52",
    grad_angle: source.grad_angle || "diagonal",
    alpha: source.alpha ?? 0,
    scrim: source.scrim || "frost",
    radius: source.radius ?? 8,
    border: source.border || { mode: "none", width: 2, color: "#3b7cf6", color2: "#8a5cf6" },
    bars_split: source.bars_split ?? source.header_split ?? false,
    bars_color: source.bars_color || source.header_color || "#17181d",
    bars_color2: source.bars_color2 || source.footer_color || source.header_color || "#2b2e38",
    bars_grad: source.bars_grad ?? false,
    bars_angle: source.bars_angle || "vertical",
    zoom: source.zoom ?? 1,
    offset: source.offset || [0, 0],
    font_cn: source.font_cn || "",
    font_latin: source.font_latin || "",
  };
}

function ColorField(props: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="editor-field">
      <span>{props.label}</span>
      <input
        type="color"
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </label>
  );
}

export default function ThemeEditor(props: Props) {
  const [form, setForm] = useState<Theme>(() => defaultTheme(props.theme));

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

  function save() {
    const id = form.id || Math.random().toString(16).slice(2, 10);
    const out: Theme = {
      ...form,
      id,
      border: { ...form.border },
      header_split: Boolean(form.bars_split),
      footer_split: Boolean(form.bars_split),
      header_color: form.bars_color,
      footer_color: form.bars_color,
    };
    props.onSave(out);
  }

  function remove() {
    if (!form.id) return;
    if (window.confirm(`删除配色「${form.name}」？`)) props.onDelete(form.id);
  }

  return (
    <div className="editor-mask" onMouseDown={(e) => {
      if (e.target === e.currentTarget) props.onClose();
    }}>
      <div className="editor">
        <div className="editor-title">{form.id ? "编辑配色" : "新建配色"}</div>
        <div className="editor-body">
          <label className="editor-field">
            <span>名字</span>
            <input
              type="text"
              value={form.name}
              onChange={(event) => set("name", event.target.value)}
            />
          </label>
          <label className="editor-field">
            <span>类型</span>
            <select value={form.mode} onChange={(event) => set("mode", event.target.value)}>
              <option value="solid">纯色</option>
              <option value="image">背景图</option>
              <option value="gradient">渐变</option>
            </select>
          </label>
          <div className="editor-row">
            <ColorField label="底色" value={form.bg} onChange={(v) => set("bg", v)} />
            <ColorField label="强调" value={form.accent} onChange={(v) => set("accent", v)} />
            <ColorField label="文字" value={form.fg} onChange={(v) => set("fg", v)} />
          </div>

          {form.mode === "image" ? (
            <>
              <div className="editor-field">
                <span>背景图</span>
                <button className="ghost" onClick={pickImage}>选择图片…</button>
              </div>
              {form.image ? (
                <img className="editor-preview" src={`todo-asset://local/${form.image}`} alt="" />
              ) : null}
              <label className="editor-field">
                <span>图片透明度</span>
                <input
                  type="range" min="0" max="0.9" step="0.05"
                  value={form.alpha}
                  onChange={(event) => set("alpha", Number(event.target.value))}
                />
                <b>{Math.round(Number(form.alpha) * 100)}%</b>
              </label>
              <label className="editor-field">
                <span>磨砂</span>
                <select value={form.scrim} onChange={(event) => set("scrim", event.target.value)}>
                  <option value="frost">磨砂</option>
                  <option value="solid">纯色</option>
                  <option value="off">不铺</option>
                </select>
              </label>
            </>
          ) : null}

          {form.mode === "gradient" ? (
            <div className="editor-row">
              <ColorField label="渐变起" value={form.grad_start} onChange={(v) => set("grad_start", v)} />
              <ColorField label="渐变止" value={form.grad_end} onChange={(v) => set("grad_end", v)} />
              <label className="editor-field">
                <span>方向</span>
                <select value={form.grad_angle} onChange={(event) => set("grad_angle", event.target.value)}>
                  <option value="vertical">上下</option>
                  <option value="horizontal">左右</option>
                  <option value="diagonal">斜向</option>
                </select>
              </label>
            </div>
          ) : null}

          <label className="editor-field">
            <span>圆角</span>
            <input
              type="range" min="0" max="14" step="1"
              value={form.radius}
              onChange={(event) => set("radius", Number(event.target.value))}
            />
            <b>{form.radius}px</b>
          </label>

          <div className="editor-section">边框</div>
          <label className="editor-field">
            <span>样式</span>
            <select value={form.border.mode} onChange={(event) => setBorder("mode", event.target.value)}>
              <option value="none">无</option>
              <option value="solid">纯色</option>
              <option value="gradient">渐变</option>
            </select>
          </label>
          {form.border.mode !== "none" ? (
            <div className="editor-row">
              <label className="editor-field">
                <span>粗细</span>
                <input
                  type="range" min="1" max="8"
                  value={form.border.width}
                  onChange={(event) => setBorder("width", Number(event.target.value))}
                />
                <b>{form.border.width}px</b>
              </label>
              <ColorField label="颜色" value={form.border.color} onChange={(v) => setBorder("color", v)} />
              {form.border.mode === "gradient" ? (
                <ColorField label="颜色2" value={form.border.color2} onChange={(v) => setBorder("color2", v)} />
              ) : null}
            </div>
          ) : null}

          <div className="editor-section">顶栏 / 底栏</div>
          <label className="editor-check">
            <input
              type="checkbox"
              checked={Boolean(form.bars_split)}
              onChange={(event) => set("bars_split", event.target.checked)}
            />
            <span>单独上色</span>
          </label>
          {form.bars_split ? (
            <>
              <div className="editor-row">
                <ColorField label="栏底色" value={form.bars_color} onChange={(v) => set("bars_color", v)} />
                <ColorField label="栏颜色2" value={form.bars_color2} onChange={(v) => set("bars_color2", v)} />
              </div>
              <label className="editor-check">
                <input
                  type="checkbox"
                  checked={Boolean(form.bars_grad)}
                  onChange={(event) => set("bars_grad", event.target.checked)}
                />
                <span>渐变</span>
              </label>
            </>
          ) : null}
        </div>
        <div className="editor-actions">
          {form.id ? (
            <button className="ghost danger" onClick={remove}>删除</button>
          ) : null}
          <span className="grow" />
          <button className="ghost" onClick={props.onClose}>取消</button>
          <button className="primary" onClick={save}>保存</button>
        </div>
      </div>
    </div>
  );
}
