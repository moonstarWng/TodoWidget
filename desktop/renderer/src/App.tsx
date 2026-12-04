import { useEffect, useState } from "react";
import type { CSSProperties, JSX, PointerEvent as ReactPointerEvent } from "react";
import { invoke, loadState } from "./api";
import type { Item, Palette, State } from "./types";

const PALETTE_KEYS = [
  "bg", "bg_alt", "head", "border", "group_bg", "hover", "fg", "fg_dim",
  "fg_faint", "accent", "done", "group", "sel", "tab_done",
  "head_bg", "foot_bg", "head_fg", "head_dim", "head_faint",
];

function applyPalette(palette: Palette) {
  const root = document.documentElement;
  for (const key of PALETTE_KEYS) {
    const value = palette[key];
    if (typeof value === "string") {
      root.style.setProperty(`--${key.replace(/_/g, "-")}`, value);
    }
  }
}

function currentList(state: State) {
  return state.lists.find((l) => l.id === state.current) || state.lists[0];
}

function leafCount(item: Item) {
  return item.leaf ? `${item.leaf[0]}/${item.leaf[1]}` : "";
}

type RowProps = {
  item: Item;
  depth: number;
  editing: string | null;
  onToggle: (id: string) => void;
  onOpen: (id: string, open: boolean) => void;
  onStartEdit: (id: string) => void;
  onCommitEdit: (id: string, text: string) => void;
  onCancelEdit: () => void;
};

function Row(props: RowProps) {
  const { item, depth, editing } = props;
  const hasKids = item.children.length > 0;
  const classes = ["row"];
  if (hasKids) classes.push("group");
  if (item.done) classes.push("done");
  return (
    <div
      className={classes.join(" ")}
      style={{ "--depth": depth } as CSSProperties}
    >
      <button
        className={`chev${hasKids ? (item.open ? " open" : "") : " blank"}`}
        onClick={() => hasKids && props.onOpen(item.id, !item.open)}
        tabIndex={-1}
      />
      <button
        className={`box${item.done ? " on" : ""}`}
        onClick={() => props.onToggle(item.id)}
        tabIndex={-1}
      />
      {editing === item.id ? (
        <input
          className="edit"
          autoFocus
          defaultValue={item.text}
          maxLength={200}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              props.onCommitEdit(item.id, event.currentTarget.value);
            } else if (event.key === "Escape") {
              props.onCancelEdit();
            }
            event.stopPropagation();
          }}
          onBlur={(event) => props.onCommitEdit(item.id, event.currentTarget.value)}
        />
      ) : (
        <span
          className="text"
          onDoubleClick={() => props.onStartEdit(item.id)}
        >
          {item.text}
        </span>
      )}
      {item.note ? <span className="note" title="有便签">✎</span> : null}
      {item.pinned ? <span className="pin" title="置顶">📌</span> : null}
      {hasKids ? <span className="leaf">{leafCount(item)}</span> : null}
    </div>
  );
}

function TreeItem(props: RowProps): JSX.Element {
  return (
    <>
      <Row {...props} />
      {props.item.open
        ? props.item.children.map((child) => (
            <TreeItem
              {...props}
              key={child.id}
              item={child}
              depth={props.depth + 1}
            />
          ))
        : null}
    </>
  );
}

export default function App() {
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<"pending" | "done">("pending");
  const [folded, setFolded] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const boot = async () => {
      try {
        const next = await loadState();
        if (!alive) return;
        setState(next);
        applyPalette(next.palette);
        setTab(next.conf.tab === "done" ? "done" : "pending");
        setFolded(Boolean(next.conf.collapsed));
        setError("");
      } catch (err) {
        if (!alive) return;
        setError("后端未连接，正在重试…");
        timer = window.setTimeout(boot, 1500);
      }
    };
    boot();
    window.todoApi?.onFolded((value) => setFolded(value));
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  async function run(method: string, ...args: unknown[]): Promise<State | null> {
    setBusy(true);
    try {
      const next = await invoke<State>(method, ...args);
      setState(next);
      applyPalette(next.palette);
      setError("");
      return next;
    } catch (err) {
      setError(`操作失败：${(err as Error).message}`);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function toggleItem(id: string) {
    await run("toggle_item", id);
  }

  async function setOpen(id: string, open: boolean) {
    await run("set_open", id, open);
  }

  async function commitEdit(id: string, text: string) {
    setEditing(null);
    const item = itemById(id);
    if (!item || text.trim() === item.text) return;
    await run("set_text", id, text.trim());
  }

  function itemById(id: string): Item | undefined {
    if (!state) return undefined;
    const find = (items: Item[]): Item | undefined => {
      for (const item of items) {
        if (item.id === id) return item;
        const found = find(item.children);
        if (found) return found;
      }
      return undefined;
    };
    return find(currentList(state)?.items || []);
  }

  async function addItem() {
    if (tab !== "pending") {
      setTab("pending");
      await run("set_conf", { tab: "pending" });
    }
    const next = await run("add_item", "");
    if (next?.new_id) setEditing(next.new_id);
  }

  async function toggleFold() {
    const next = !folded;
    setFolded(next);
    await window.todoApi?.setFolded(next);
    await run("set_conf", { collapsed: next });
  }

  async function onGripDown(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const start = {
      x: event.clientX,
      y: event.clientY,
      w: window.innerWidth,
      h: window.innerHeight,
    };
    let last = 0;
    const move = (ev: PointerEvent) => {
      const now = Date.now();
      if (now - last < 30) return;
      last = now;
      window.todoApi?.resize(
        start.w + (ev.clientX - start.x),
        start.h + (ev.clientY - start.y)
      );
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  if (!state) {
    return (
      <div className="frame">
        <div className="loading">
          {error || "正在连接后端…"}
        </div>
      </div>
    );
  }

  const list = currentList(state);
  const pendingRoots = list.items.filter((item) => !item.done);
  const doneRoots = list.items.filter((item) => item.done);
  const progress = state.progress[1]
    ? Math.round((state.progress[0] / state.progress[1]) * 100)
    : 0;
  const rowProps = {
    editing,
    onToggle: toggleItem,
    onOpen: setOpen,
    onStartEdit: setEditing,
    onCommitEdit: commitEdit,
    onCancelEdit: () => setEditing(null),
  };

  return (
    <div className={`frame${folded ? " folded" : ""}`}>
      <div className="titlebar drag">
        <span className="dot" style={{ background: list.color }} />
        <span className="title">{folded ? "待办清单" : list.name}</span>
        {!folded ? <span className="chev-down">▾</span> : null}
        {!folded ? (
          <span className="stat">{state.counts.pending} 项未完成</span>
        ) : null}
        <button className="fold no-drag" onClick={toggleFold} title="折叠">
          {folded ? "▾" : "▴"}
        </button>
      </div>

      {!folded ? (
        <>
          <div className="progress">
            <i style={{ width: `${progress}%` }} />
          </div>
          <div className="tabs">
            <button
              className={`tab${tab === "pending" ? " active" : ""}`}
              style={{ "--tab-accent": "var(--accent)" } as CSSProperties}
              onClick={() => {
                setTab("pending");
                run("set_conf", { tab: "pending" });
              }}
            >
              未完成 <b>{state.counts.pending}</b>
            </button>
            <button
              className={`tab${tab === "done" ? " active" : ""}`}
              style={{ "--tab-accent": "var(--tab-done)" } as CSSProperties}
              onClick={() => {
                setTab("done");
                run("set_conf", { tab: "done" });
              }}
            >
              已完成 <b>{state.counts.done}</b>
            </button>
            {state.lists.length > 1 ? (
              <>
                <span className="tab-spacer" />
                <button
                  className="switch no-drag"
                  title="上一个清单"
                  onClick={() => run("cycle_list", -1)}
                >
                  ‹
                </button>
                <button
                  className="switch no-drag"
                  title="下一个清单"
                  onClick={() => run("cycle_list", 1)}
                >
                  ›
                </button>
              </>
            ) : null}
          </div>
          <div className="rows">
            {error ? <div className="banner">{error}</div> : null}
            {tab === "pending"
              ? pendingRoots.map((item) => (
                  <TreeItem {...rowProps} key={item.id} item={item} depth={0} />
                ))
              : doneRoots.map((item) => (
                  <Row {...rowProps} key={item.id} item={item} depth={0} />
                ))}
            {tab === "pending" && pendingRoots.length === 0 ? (
              <div className="empty">没有未完成的任务</div>
            ) : null}
            {tab === "done" && doneRoots.length === 0 ? (
              <div className="empty">还没有已完成的任务</div>
            ) : null}
          </div>
          <div className="footer">
            <button className="act no-drag" onClick={addItem} disabled={busy}>
              <span className="plus">＋</span>新建
            </button>
            <button
              className="act no-drag"
              onClick={() => run("set_all_open", true)}
            >
              展开
            </button>
            <button
              className="act no-drag"
              onClick={() => run("set_all_open", false)}
            >
              折叠
            </button>
            <span className="grow" />
            <button className="gear no-drag" title="设置（下一阶段）">
              ⚙
            </button>
            <div className="grip no-drag" onPointerDown={onGripDown} />
          </div>
        </>
      ) : null}
    </div>
  );
}
