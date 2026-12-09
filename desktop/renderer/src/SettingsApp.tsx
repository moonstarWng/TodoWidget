import { useEffect, useRef, useState } from "react";
import { invoke, loadState, notifyReady } from "./api";
import { applyPalette } from "./palette";
import type { NativeMenuItem, State, UpdateStatus } from "./types";
import "./settings.css";

const TABS = [
  { key: "look", label: "外观" },
  { key: "sort", label: "排序" },
  { key: "window", label: "窗口" },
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
