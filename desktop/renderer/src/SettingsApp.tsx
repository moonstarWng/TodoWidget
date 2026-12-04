import { useEffect, useState } from "react";
import { invoke, loadState } from "./api";
import { applyPalette } from "./palette";
import type { State } from "./types";
import "./settings.css";

const TABS = [
  { key: "look", label: "外观" },
  { key: "sort", label: "排序" },
  { key: "window", label: "窗口" },
  { key: "about", label: "关于与更新" },
];

type RunFn = (method: string, ...args: unknown[]) => Promise<State | null>;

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

function LookPanel(props: { state: State; run: RunFn }) {
  const { state, run } = props;
  const themeKey = String(state.conf.theme || "dark");
  const showStat = Boolean(state.conf.show_stat);
  return (
    <>
      <h3>配色</h3>
      <p className="note">点色块直接换；渐变和自定义配色都会列在这里。</p>
      <div className="theme-grid">
        {state.theme_swatches.map((theme) => (
          <button
            key={theme.key}
            className={`theme-cell${theme.key === themeKey ? " active" : ""}`}
            title={theme.name}
            onClick={() => run("set_conf", { theme: theme.key })}
          >
            <span className="theme-swatch" style={{ background: theme.bg }}>
              {theme.bars ? (
                <i className="theme-bars" style={{ background: theme.bars }} />
              ) : null}
              <i className="theme-dot" style={{ background: theme.accent }} />
            </span>
            <span className="theme-name">{theme.name}</span>
          </button>
        ))}
      </div>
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
    </>
  );
}

function SortPanel(props: { state: State; run: RunFn }) {
  const { state, run } = props;
  const mode = String(state.conf.sort_mode || "manual");
  return (
    <>
      <h3>排序方式</h3>
      <Chips
        options={[
          { label: "手动拖动", value: "manual" },
          { label: "按时间", value: "time" },
        ]}
        value={mode}
        onPick={(value) => run("set_conf", { sort_mode: value })}
      />
      <p className="note">
        {mode === "time"
          ? "按创建时间从早到晚排；已完成页按完成日期分天/月/年，可以折叠。这个模式下不能手动拖动。"
          : "按住任务行上下拖动排序；拖到某个组中间会收进那个组。右侧菜单也可以上移 / 下移。"}
      </p>
    </>
  );
}

function WindowPanel(props: { state: State; run: RunFn }) {
  const { state, run } = props;
  const topmost = Boolean(state.conf.topmost);
  const locked = Boolean(state.conf.resize_locked);
  const foldedHeight = String(state.conf.folded_height || 40);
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
      <h3>数据</h3>
      <button className="ghost" onClick={() => invoke("open_data_dir")}>
        打开数据目录
      </button>
    </>
  );
}

function AboutPanel(props: { state: State }) {
  const { state } = props;
  return (
    <>
      <h3>关于</h3>
      <p className="about-line">待办清单 · Electron 版</p>
      <p className="about-line dim">v{state.version}</p>
      <div className="about-actions">
        <button
          className="ghost"
          onClick={() => window.todoApi?.openExternal("https://github.com/moonstarWng/TodoWidget")}
        >
          GitHub 项目主页
        </button>
      </div>
      <h3>更新</h3>
      <p className="note">检查更新会在打包阶段接入 electron-updater。</p>
    </>
  );
}

export default function SettingsApp() {
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState("look");
  const [error, setError] = useState("");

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
            {tab === "look" ? <LookPanel state={state} run={run} /> : null}
            {tab === "sort" ? <SortPanel state={state} run={run} /> : null}
            {tab === "window" ? <WindowPanel state={state} run={run} /> : null}
            {tab === "about" ? <AboutPanel state={state} /> : null}
            <div className="settings-tail" />
          </div>
        </div>
      ) : (
        <div className="settings-loading">{error || "加载中…"}</div>
      )}
    </div>
  );
}
