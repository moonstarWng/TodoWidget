import { useEffect, useRef, useState } from "react";
import { invoke, loadState, notifyReady } from "./api";
import { applyPalette } from "./palette";
import type { AiStatus, NativeMenuItem, State, UpdateStatus } from "./types";
import "./settings.css";

const TABS = [
  { key: "look", label: "外观" },
  { key: "sort", label: "排序" },
  { key: "window", label: "窗口" },
  { key: "ai", label: "AI 联动" },
  { key: "about", label: "关于与更新" },
];

type RunFn = (method: string, ...args: unknown[]) => Promise<State | null>;
type ThemeSwatch = State["theme_swatches"][number];

function Chips(props: {
  options: Array<{ label: string; value: string }>;
  value: string;
  onPick: (value: string) => void;
}) {
  return (
    <div className="chip-row">
      {props.options.map((option) => (
        <button
          key={option.value}
          className={`chip${option.value === props.value ? " active" : ""}`}
          onClick={() => props.onPick(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function LookPanel(props: {
  state: State;
  run: RunFn;
  onNewTheme: () => void;
  onEditTheme: (theme: Record<string, any>) => void;
  onThemeMenu: (theme: ThemeSwatch) => void;
}) {
  const { state, run, onNewTheme, onEditTheme, onThemeMenu } = props;
  const themeKey = String(state.conf.theme || "dark");
  const showStat = Boolean(state.conf.show_stat);
  const customs = Array.isArray(state.conf.themes)
    ? (state.conf.themes as Array<Record<string, any>>)
    : [];
  const maid = {
    id: "neon-maid-v1", name: "霓虹女仆", mode: "image", image: "theme_bg/neon-maid-v1.png",
    bg: "#0808dc", fg: "#fff4fb", accent: "#ff68b4", scrim: "off", alpha: 0,
    bars_split: true, bars_color: "#080844", bars_color2: "#080844", radius: 14,
  };
  const maidKey = `custom:${maid.id}`;
  function selectMaid() {
    const themes = customs.some((item) => item.id === maid.id) ? customs : [...customs, maid];
    return run("set_conf", { themes, theme: maidKey, accent: null });
  }
  const favorites = Array.isArray(state.conf.favorites)
    ? (state.conf.favorites as string[])
    : [];
  const accent = state.conf.accent ? String(state.conf.accent) : "";

  function themeCell(theme: ThemeSwatch) {
    return (
      <button
        key={theme.key}
        className={`theme-cell${theme.key === themeKey ? " active" : ""}`}
        title={`${theme.name}（右键：复制 / 删除 / 编辑 / 收藏）`}
        onClick={() => run("set_conf", { theme: theme.key })}
        onContextMenu={(event) => {
          event.preventDefault();
          onThemeMenu(theme);
        }}
      >
        <span className="theme-swatch" style={{ background: theme.bg }}>
          {theme.bars ? (
            <i className="theme-bars" style={{ background: theme.bars }} />
          ) : null}
          <i className="theme-dot" style={{ background: theme.accent }} />
        </span>
        <span className="theme-name">{theme.name}</span>
        {favorites.includes(theme.key) ? <span className="theme-star">★</span> : null}
      </button>
    );
  }

  const favoriteThemes = state.theme_swatches.filter((theme) =>
    favorites.includes(theme.key)
  );

  return (
    <>
      <h3>推荐配色</h3>
      <button className={`theme-cell${themeKey === maidKey ? " active" : ""}`}
        style={{ flexDirection: "row", gap: 12, padding: 6 }}
        aria-pressed={themeKey === maidKey} onClick={selectMaid}>
        <span className="theme-swatch" style={{ width: 76, height: 58,
          background: `#0808dc url(todo-asset://local/${maid.image}) center 88% / cover` }} />
        <span>{maid.name}</span>
        {[maid.bg, maid.accent, maid.bars_color, maid.fg].map((color) => (
          <span key={color} className="custom-dot" style={{ background: color }} />
        ))}
      </button>
      <h3>我的收藏</h3>
      <p className="note">在任意配色上右键可以复制 / 编辑 / 删除 / 收藏。</p>
      {favoriteThemes.length ? (
        <div className="theme-grid">{favoriteThemes.map(themeCell)}</div>
      ) : (
        <p className="note">还没有收藏</p>
      )}
      <h3>配色</h3>
      <p className="note">点色块直接换；右键可以复制、编辑、删除或收藏。</p>
      <div className="theme-grid">{state.theme_swatches.map(themeCell)}</div>
      <h3>强调色</h3>
      <div className="accent-row">
        <input
          type="color"
          className="accent-input"
          value={accent || String(state.palette.accent || "#5b9cff")}
          onChange={(event) => run("set_conf", { accent: event.target.value })}
        />
        <button className="ghost" onClick={() => run("set_conf", { accent: null })}>
          跟随配色
        </button>
        {accent ? <span className="note">当前 {accent}</span> : null}
      </div>
      <p className="note">勾选框、进度条、选中项会跟着变。</p>
      <h3>统计</h3>
      <Chips
        options={[
          { label: "显示", value: "1" },
          { label: "隐藏", value: "0" },
        ]}
        value={showStat ? "1" : "0"}
        onPick={(value) => run("set_conf", { show_stat: value === "1" })}
      />
      <p className="note">顶栏「N 项未完成」的显示开关。</p>
      <h3>自定义配色</h3>
      <p className="note">新建或编辑自己的配色（纯色 / 背景图 / 渐变、边框、顶底栏）。</p>
      {customs.length ? (
        <div className="custom-list">
          {customs.map((theme) => (
            <div
              className="custom-row"
              key={String(theme.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                onThemeMenu({
                  key: `custom:${String(theme.id)}`,
                  name: theme.name || "自定义",
                  kind: "custom",
                  bg: theme.bg || "#1b1d24",
                  accent: theme.accent || "#5b9cff",
                });
              }}
            >
              <span className="custom-dot" style={{ background: theme.accent || "#5b9cff" }} />
              <span className="custom-name">{theme.name || "自定义"}</span>
              <button className="mini" onClick={() => onEditTheme(theme)}>编辑</button>
            </div>
          ))}
        </div>
      ) : null}
      <button className="ghost" onClick={onNewTheme}>＋ 新建配色…</button>
    </>
  );
}

function SortPanel(props: { state: State; run: RunFn }) {
  const { state, run } = props;
  const pending = String(state.conf.sort_mode_pending || "manual");
  const done = String(state.conf.sort_mode_done || "time");
  return (
    <>
      <h3>未完成排序</h3>
      <Chips
        options={[
          { label: "手动拖动", value: "manual" },
          { label: "按时间", value: "time" },
        ]}
        value={pending}
        onPick={(value) => run("set_conf", { sort_mode_pending: value })}
      />
      <p className="note">
        默认手动拖动：按住任务行上下拖；拖到某个组中间会收进去。
      </p>
      <h3>已完成排序</h3>
      <Chips
        options={[
          { label: "手动拖动", value: "manual" },
          { label: "按时间", value: "time" },
        ]}
        value={done}
        onPick={(value) => run("set_conf", { sort_mode_done: value })}
      />
      <p className="note">
        默认按时间：按完成日期分层收纳，这个模式下不能手动拖动。
      </p>
      <p className="note">两个页签的排序方式分开记，互不影响。</p>
    </>
  );
}

function WindowPanel(props: { state: State; run: RunFn; onReset: () => void }) {
  const { state, run, onReset } = props;
  const topmost = Boolean(state.conf.topmost);
  const locked = Boolean(state.conf.resize_locked);
  const foldedHeight = String(state.conf.folded_height || 40);
  const [foldedTextDraft, setFoldedTextDraft] = useState(String(state.conf.folded_text || ""));
  const foldedEffects = Array.isArray(state.conf.folded_effects)
    ? (state.conf.folded_effects as unknown[]).map((item) => String(item))
    : [];
  // 配置从别处变了（恢复默认等）就同步回输入框；只认字符串，避免每次渲染都重置
  useEffect(() => {
    setFoldedTextDraft(String(state.conf.folded_text || ""));
  }, [state.conf.folded_text]);
  const effectOptions = [
    { label: "无动画", value: "none" },
    { label: "跑马灯", value: "marquee" },
    { label: "呼吸", value: "breathe" },
    { label: "打字机", value: "typewriter" },
    { label: "淡入淡出", value: "fade" },
  ];
  // 收起横条的常用文字；第一项等于默认值（留空）
  const foldedPresets = [
    "待办清单",
    "今天也要加油",
    "专注当下",
    "一件一件来",
    "先做重要的",
    "忙而不乱",
    "慢慢来，比较快",
    "今天早点下班",
  ];
  const foldedShown = foldedTextDraft.trim() || "待办清单";

  /**
   * 多选切换收起文字动画；「无动画」清空全部
   * @param value 被点的效果
   */
  function toggleFoldedEffect(value: string) {
    if (value === "none") {
      void run("set_conf", { folded_effects: [] });
      return;
    }
    const next = foldedEffects.includes(value)
      ? foldedEffects.filter((item) => item !== value)
      : [...foldedEffects, value];
    void run("set_conf", { folded_effects: next });
  }
  const [autostart, setAutostart] = useState(false);
  const [packaged, setPackaged] = useState(true);
  useEffect(() => {
    let alive = true;
    window.todoApi?.getAppInfo().then((info) => {
      if (!alive) return;
      setPackaged(info.packaged);
      if (info.packaged) {
        window.todoApi?.getAutostart().then((value) => {
          if (alive) setAutostart(Boolean(value));
        });
      }
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return (
    <>
      <h3>总在最前</h3>
      <Chips
        options={[
          { label: "开", value: "1" },
          { label: "关", value: "0" },
        ]}
        value={topmost ? "1" : "0"}
        onPick={async (value) => {
          const next = value === "1";
          await window.todoApi?.setTopmost(next);
          await run("set_conf", { topmost: next });
        }}
      />
      <h3>锁定窗口大小</h3>
      <Chips
        options={[
          { label: "锁定", value: "1" },
          { label: "可调整", value: "0" },
        ]}
        value={locked ? "1" : "0"}
        onPick={(value) => run("set_conf", { resize_locked: value === "1" })}
      />
      <h3>收起后的高度</h3>
      <Chips
        options={[
          { label: "小", value: "34" },
          { label: "标准", value: "40" },
          { label: "大", value: "46" },
        ]}
        value={foldedHeight}
        onPick={(value) => run("set_conf", { folded_height: Number(value) })}
      />
      <h3>收起时显示的文字</h3>
      <div className="chip-row">
        {foldedPresets.map((option) => (
          <button
            key={option}
            className={`chip${option === foldedShown ? " active" : ""}`}
            onClick={() => {
              const value = option === "待办清单" ? "" : option;
              setFoldedTextDraft(value);
              void run("set_conf", { folded_text: value });
            }}
          >
            {option}
          </button>
        ))}
      </div>
      <input
        className="settings-text folded-text-input"
        type="text"
        maxLength={40}
        placeholder="待办清单"
        value={foldedTextDraft}
        onChange={(event) => {
          setFoldedTextDraft(event.target.value);
          void run("set_conf", { folded_text: event.target.value });
        }}
      />
      <p className="note">点上面的常用文字，或在下面自己输入；留空显示「待办清单」；最多 40 个字，超出横条宽度可以开跑马灯。</p>
      <h3>收起时的文字动画</h3>
      <div className="chip-row">
        {effectOptions.map((option) => {
          const active = option.value === "none"
            ? foldedEffects.length === 0
            : foldedEffects.includes(option.value);
          return (
            <button
              key={option.value}
              className={`chip${active ? " active" : ""}`}
              onClick={() => toggleFoldedEffect(option.value)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <p className="note">可同时开多个：跑马灯、呼吸、打字机、淡入淡出会叠加生效；「无动画」清空全部。</p>
      <h3>开机自启</h3>
      <Chips
        options={[
          { label: "开", value: "1" },
          { label: "关", value: "0" },
        ]}
        value={autostart ? "1" : "0"}
        onPick={async (value) => {
          const next = value === "1";
          const actual = await window.todoApi?.setAutostart(next);
          setAutostart(Boolean(actual));
        }}
      />
      {!packaged ? (
        <p className="note">开发版不写系统启动项，打包后生效。</p>
      ) : null}
      <h3>数据</h3>
      <button className="ghost" onClick={() => invoke("open_data_dir")}>
        打开数据目录
      </button>
      <h3>恢复默认配置</h3>
      <p className="note">
        主题、配色、排序、窗口位置和大小都回到初始值；任务和清单数据不会删除。
      </p>
      <button className="ghost danger" onClick={onReset}>
        全部恢复默认配置
      </button>
    </>
  );
}

function AiPanel(props: { state: State; run: RunFn }) {
  const { state, run } = props;
  const enabled = state.conf.ai_enabled !== false;
  const reviewMode = String(state.conf.ai_review_mode || "auto") === "manual" ? "manual" : "auto";
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () => {
      window.todoApi?.getAiStatus().then((next) => {
        if (alive) setStatus(next);
      }).catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 1500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [enabled]);

  const mcpPath = String(status?.mcp_server || "").replace(/\\/g, "/");
  const configText = JSON.stringify({
    mcp: {
      servers: {
        todowidget: {
          type: "local",
          command: ["node", mcpPath],
          enabled: true,
        },
      },
    },
  }, null, 2);

  let statusText = "正在启动…";
  if (!enabled) statusText = "已关闭";
  else if (status?.running) statusText = `运行中 · ${status.url}`;

  /** 把 MCP 配置片段复制到剪贴板 */
  async function copyConfig() {
    const ok = await window.todoApi?.copyText(configText);
    setCopied(ok ? "已复制" : "复制失败");
    window.setTimeout(() => setCopied(""), 1800);
  }

  return (
    <>
      <h3>允许 AI 联动</h3>
      <Chips
        options={[
          { label: "开", value: "1" },
          { label: "关", value: "0" },
        ]}
        value={enabled ? "1" : "0"}
        onPick={(value) => run("set_conf", { ai_enabled: value === "1" })}
      />
      <p className="note">
        AI 可以读取清单、基于任务新建任务和子任务、把完成后自己打勾。
        每个项目在 TodoWidget 里用自己已有的清单，建任务时按清单名或 id 放进去。
        接口只监听本机 127.0.0.1，并需要 token。
      </p>
      <h3>AI 完成的审批方式</h3>
      <Chips
        options={[
          { label: "自动通过", value: "auto" },
          { label: "手动审批", value: "manual" },
        ]}
        value={reviewMode}
        onPick={(value) => run("set_conf", { ai_review_mode: value })}
      />
      <p className="note">
        自动通过：AI 勾完成就直接算完成。手动审批：AI 勾完先进入「待审阅」，
        由你在主界面点通过或驳回重开。
      </p>
      <h3>连接状态</h3>
      <p className="note">
        状态：{statusText}
        {status?.bridge_file ? (
          <>
            <br />
            连接文件：{status.bridge_file}
          </>
        ) : null}
      </p>
      <h3>接入 AI 客户端</h3>
      <p className="note">
        在支持 MCP 的 AI 客户端里加入下面的配置（opencode 放在 mcp 字段里），
        并保持待办清单在运行。
      </p>
      <pre className="ai-pre">{configText}</pre>
      <div className="about-actions">
        <button className="ghost" onClick={() => void copyConfig()}>
          {copied || "复制 MCP 配置"}
        </button>
      </div>
    </>
  );
}

function AboutPanel(props: { state: State }) {
  const { state } = props;
  const [update, setUpdate] = useState<UpdateStatus>({ status: "idle" });
  const [appVersion, setAppVersion] = useState("");

  useEffect(() => {
    window.todoApi?.onUpdateStatus((status) => setUpdate(status));
    window.todoApi?.getAppInfo()
      .then((info) => setAppVersion(info.version || ""))
      .catch(() => undefined);
  }, []);

  async function check() {
    setUpdate({ status: "checking" });
    const result = await window.todoApi?.checkUpdate();
    if (result) setUpdate(result);
  }

  async function download() {
    const result = await window.todoApi?.downloadUpdate();
    if (result) setUpdate(result);
  }

  let message = "";
  if (update.status === "checking") message = "正在检查更新…";
  else if (update.status === "dev") message = "开发版不检查更新，打包后生效。";
  else if (update.status === "latest") message = `已经是最新版本${update.version ? " v" + update.version : ""}`;
  else if (update.status === "available") message = `发现新版本${update.version ? " v" + update.version : ""}`;
  else if (update.status === "downloading") message = `正在下载 ${update.percent || 0}%`;
  else if (update.status === "downloaded") message = `新版本已下载${update.version ? " v" + update.version : ""}，重启安装`;
  else if (update.status === "installing") message = "正在替换文件并重启…";
  else if (update.status === "error") message = `检查失败：${update.message || ""}`;

  return (
    <>
      <h3>关于</h3>
      <p className="about-line">待办清单 · Electron 版</p>
      <p className="about-line dim">v{appVersion || state.version}</p>
      <div className="about-actions">
        <button
          className="ghost"
          onClick={() => window.todoApi?.openExternal("https://github.com/moonstarWng/TodoWidget")}
        >
          GitHub 项目主页
        </button>
      </div>
      <h3>更新</h3>
      <div className="update-row">
        <button className="ghost" onClick={check}>检查更新</button>
        {update.status === "available" || update.status === "downloading" ? (
          <button className="ghost" onClick={download} disabled={update.status === "downloading"}>
            下载
          </button>
        ) : null}
        {update.status === "downloaded" ? (
          <button className="ghost" onClick={() => window.todoApi?.installUpdate()}>
            重启安装
          </button>
        ) : null}
      </div>
      {message ? <p className="note">{message}</p> : null}
    </>
  );
}

export default function SettingsApp() {
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState("look");
  const [error, setError] = useState("");
  const [resetConfirm, setResetConfirm] = useState(false);
  const nativeMenuActions = useRef(new Map<string, () => void>());
  const readyRef = useRef(false);

  useEffect(() => {
    if (state && !readyRef.current) {
      readyRef.current = true;
      notifyReady("settings");
    }
  }, [state]);

  useEffect(() => {
    let alive = true;
    loadState()
      .then((next) => {
        if (!alive) return;
        setState(next);
        applyPalette(next.palette);
      })
      .catch(() => {
        if (alive) setError("后端未连接，请重新打开设置");
      });
    window.todoApi?.onStateChanged((next) => {
      setState(next);
      applyPalette(next.palette);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function run(method: string, ...args: unknown[]): Promise<State | null> {
    try {
      const next = await invoke<State>(method, ...args);
      setState(next);
      applyPalette(next.palette);
      setError("");
      return next;
    } catch (err) {
      setError(`操作失败：${(err as Error).message}`);
      return null;
    }
  }

  async function openEditor(theme: Record<string, any> | null) {
    await window.todoApi?.openThemeEditor({ theme });
  }

  /** 收藏了的配色键 */
  function favoritesOf(current: State | null): string[] {
    return current && Array.isArray(current.conf.favorites)
      ? (current.conf.favorites as string[])
      : [];
  }

  /** 全部自定义配色 */
  function customThemes(): Array<Record<string, any>> {    if (!state) return [];
    return Array.isArray(state.conf.themes)
      ? (state.conf.themes as Array<Record<string, any>>)
      : [];
  }

  /** 找某个格子对应的自定义配色数据（自带配色没有） */
  function customThemeOf(theme: ThemeSwatch): Record<string, any> | undefined {
    if (theme.kind !== "custom") return undefined;
    const id = theme.key.slice("custom:".length);
    return customThemes().find((item) => String(item.id) === id);
  }

  /** 复制一份配色: 自定义的整套复制, 自带/渐变的按色块建一份新的 */
  function copyTheme(theme: ThemeSwatch) {
    const source = customThemeOf(theme);
    if (source) {
      const seed: Record<string, any> = {
        ...source,
        name: `${source.name || theme.name || "自定义"} 副本`,
      };
      delete seed.id;
      void openEditor(seed);
      return;
    }
    const seed: Record<string, any> = {
      name: `${theme.name} 副本`,
      mode: theme.kind === "gradient" ? "gradient" : "solid",
      accent: theme.accent,
    };
    if (theme.kind === "gradient") {
      seed.grad_start = theme.start || "#1b2030";
      seed.grad_end = theme.end || "#3a2a52";
      seed.grad_angle = theme.angle || "vertical";
    } else {
      seed.bg = typeof theme.bg === "string" ? theme.bg : "#1b1d24";
    }
    if (theme.bars) {
      seed.bars_split = true;
      seed.bars_color = theme.bars;
      seed.bars_color2 = theme.bars;
    }
    void openEditor(seed);
  }

  /** 编辑自定义配色（自带配色只能复制） */
  function editTheme(theme: ThemeSwatch) {
    const source = customThemeOf(theme);
    if (source) void openEditor(source);
  }

  /** 删除自定义配色; 自带配色不允许删除 */
  function deleteTheme(theme: ThemeSwatch) {
    if (!state || theme.kind !== "custom") return;
    if (!window.confirm(`删除配色「${theme.name}」？`)) return;
    const id = theme.key.slice("custom:".length);
    const next = customThemes().filter((item) => String(item.id) !== id);
    const patch: Record<string, unknown> = { themes: next };
    if (String(state.conf.theme) === theme.key) patch.theme = "dark";
    void run("set_conf", patch);
  }

  /** 收藏 / 取消收藏 */
  function toggleThemeFavorite(theme: ThemeSwatch) {
    if (!state) return;
    const favorites = Array.isArray(state.conf.favorites)
      ? (state.conf.favorites as string[])
      : [];
    const next = favorites.includes(theme.key)
      ? favorites.filter((item) => item !== theme.key)
      : [...favorites, theme.key];
    void run("set_conf", { favorites: next });
  }

  /**
   * 用系统菜单弹配色菜单: 不受窗口边界限制, 出现在鼠标旁边
   * @param items 菜单项
   */
  function openNativeMenu(items: Array<{ label: string; enabled?: boolean; action?: () => void }>) {
    const actions = new Map<string, () => void>();
    nativeMenuActions.current = actions;
    const template: NativeMenuItem[] = items.map((item, index) => {
      const id = `item${index}`;
      if (item.action) actions.set(id, item.action);
      return {
        id,
        label: item.label,
        enabled: item.enabled !== false,
        type: "normal",
      };
    });
    void window.todoApi?.popupMenu(template);
  }

  /** 配色格子的右键菜单: 复制 / 删除 / 编辑 / 收藏 */
  function showThemeMenu(theme: ThemeSwatch) {
    const custom = theme.kind === "custom";
    const favorite = favoritesOf(state).includes(theme.key);
    openNativeMenu([
      { label: "复制", action: () => copyTheme(theme) },
      { label: "删除", enabled: custom, action: () => deleteTheme(theme) },
      { label: "编辑", enabled: custom, action: () => editTheme(theme) },
      {
        label: favorite ? "取消收藏" : "收藏",
        action: () => toggleThemeFavorite(theme),
      },
    ]);
  }

  // 系统菜单点了以后, 主进程把菜单项 id 发回来, 这里执行对应动作
  useEffect(() => {
    window.todoApi?.onMenuAction((id) => {
      const action = nativeMenuActions.current.get(id);
      nativeMenuActions.current.clear();
      action?.();
    });
  }, []);

  useEffect(() => {
    if (window.location.hash.includes("editor=1")) {
      const timer = window.setTimeout(() => { void openEditor(null); }, 300);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, []);

  return (
    <div className="settings-frame">
      <div className="settings-titlebar drag">
        <span className="settings-title">设置</span>
        <button
          className="settings-close no-drag"
          title="关闭"
          onClick={() => window.todoApi?.closeWindow()}
        >
          ×
        </button>
      </div>
      {error ? <div className="settings-error">{error}</div> : null}
      {state ? (
        <div className="settings-body">
          <nav className="settings-side">
            {TABS.map((entry) => (
              <button
                key={entry.key}
                className={`settings-tab${entry.key === tab ? " active" : ""}`}
                onClick={() => setTab(entry.key)}
              >
                {entry.label}
              </button>
            ))}
          </nav>
          <div className="settings-content">
            {tab === "look" ? (
              <LookPanel
                state={state}
                run={run}
                onNewTheme={() => openEditor(null)}
                onEditTheme={(theme) => openEditor(theme)}
                onThemeMenu={(theme) => showThemeMenu(theme)}
              />
            ) : null}
            {tab === "sort" ? <SortPanel state={state} run={run} /> : null}
            {tab === "window" ? (
              <WindowPanel
                state={state}
                run={run}
                onReset={() => setResetConfirm(true)}
              />
            ) : null}
            {tab === "ai" ? <AiPanel state={state} run={run} /> : null}
            {tab === "about" ? <AboutPanel state={state} /> : null}
            <div className="settings-tail" />
          </div>
        </div>
      ) : (
        <div className="settings-loading">{error || "加载中…"}</div>
      )}
      {resetConfirm ? (
        <div
          className="dialog-mask"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setResetConfirm(false);
          }}
        >
          <div className="dialog">
            <div className="dialog-title">恢复默认配置</div>
            <div className="dialog-msg">
              主题、配色、排序、窗口位置和大小都会回到初始值；任务和清单数据不会删除。
            </div>
            <div className="dialog-actions">
              <button className="ghost" onClick={() => setResetConfirm(false)}>取消</button>
              <button
                className="primary danger"
                autoFocus
                onClick={() => {
                  setResetConfirm(false);
                  void run("reset_conf");
                }}
              >
                恢复默认
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
