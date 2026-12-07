import { useEffect, useRef, useState } from "react";
import { invoke, loadState, notifyReady } from "./api";
import { applyPalette } from "./palette";
import type { State } from "./types";
import "./manager.css";

type ManageList = State["manage_lists"][number];

const GROUPS: Array<{ kind: string; label: string }> = [
  { kind: "normal", label: "正常清单" },
  { kind: "hidden", label: "已隐藏" },
  { kind: "deleted", label: "已删除（保留 30 天）" },
];

const MANAGER_W = 480;
const MANAGER_MIN_H = 340;
const MANAGER_MAX_H = 640;
const FRAME_MARGIN = 24;

export default function ManagerApp() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<{ message: string; onOk: () => void } | null>(null);
  const [prompt, setPrompt] = useState<{ title: string; value: string; onOk: (value: string) => void } | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const frameRef = useRef<HTMLDivElement | null>(null);
  const readyRef = useRef(false);

  useEffect(() => {
    if (state && !readyRef.current) {
      readyRef.current = true;
      notifyReady("manager");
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
        if (alive) setError("后端未连接，请重新打开清单管理");
      });
    window.todoApi?.onStateChanged((next) => {
      setState(next);
      applyPalette(next.palette);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (confirm) setConfirm(null);
      else if (prompt) setPrompt(null);
      else window.todoApi?.closeWindow();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirm, prompt]);

  // 窗口高度跟着内容走: 行少时刚好包住, 太多就滚动(最多 640)
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !state) return;
    const heightOf = (selector: string) => {
      const el = frame.querySelector<HTMLElement>(selector);
      return el ? el.offsetHeight : 0;
    };
    const body = frame.querySelector<HTMLElement>(".manager-list");
    const fixed = heightOf(".manager-head")
      + heightOf(".manager-error")
      + heightOf(".manager-batch")
      + heightOf(".manager-note")
      + heightOf(".manager-foot")
      + 14;
    const content = body ? body.offsetHeight + 14 : 0;
    const height = Math.min(
      MANAGER_MAX_H,
      Math.max(MANAGER_MIN_H, Math.round(fixed + content))
    );
    void window.todoApi?.resize(
      MANAGER_W + FRAME_MARGIN * 2,
      height + FRAME_MARGIN * 2
    );
  }, [state, batchMode]);

  async function run(method: string, ...args: unknown[]) {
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

  function close() {
    window.todoApi?.closeWindow();
  }

  function ask(message: string, onOk: () => void) {
    setConfirm({ message, onOk });
  }

  function toggleSelect(listId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(listId)) next.delete(listId);
      else next.add(listId);
      return next;
    });
  }

  if (!state) {
    return (
      <div className="manager-frame">
        <div className="manager-loading">{error || "加载中…"}</div>
      </div>
    );
  }

  const lists = state.manage_lists;
  const visible = lists.filter((l) => l.kind === "normal");
  const allIds = lists.map((l) => l.id);
  const selectedLists = lists.filter((l) => selected.has(l.id));
  const selectedNormal = selectedLists.filter((l) => l.kind === "normal").length;
  const everySelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const can = {
    hide: selectedLists.length > 0
      && selectedLists.every((l) => l.kind === "normal")
      && visible.length > selectedNormal,
    restore: selectedLists.length > 0
      && selectedLists.every((l) => l.kind !== "normal"),
    delete: selectedLists.length > 0
      && selectedLists.every((l) => l.kind !== "deleted")
      && visible.length > selectedNormal,
    purge: selectedLists.length > 0
      && selectedLists.every((l) => l.kind === "deleted"),
  };

  function toggleBatch() {
    setBatchMode((prev) => !prev);
    setSelected(new Set());
  }

  function toggleAll() {
    setSelected(everySelected ? new Set() : new Set(allIds));
  }

  async function batch(action: "hide" | "restore" | "delete" | "purge") {
    const targets = selectedLists.filter((l) => {
      if (action === "hide") return l.kind === "normal";
      if (action === "restore") return l.kind !== "normal";
      if (action === "delete") return l.kind !== "deleted";
      return l.kind === "deleted";
    });
    if (!targets.length) return;
    if (action === "hide" && visible.length - targets.length < 1) {
      setError("至少要保留一份清单。");
      return;
    }
    if (action === "delete" && visible.length - selectedNormal < 1) {
      setError("至少要保留一份清单。");
      return;
    }
    const perform = async () => {
      for (const lst of targets) {
        if (action === "hide") await run("set_list_hidden", lst.id, true);
        else if (action === "restore") await run("restore_list", lst.id);
        else if (action === "delete") await run("delete_list", lst.id);
        else await run("purge_list", lst.id);
      }
      setSelected(new Set());
    };
    if (action === "delete") {
      ask(
        `删除选中的 ${targets.length} 份清单？里面的任务会一起保留 30 天，期间可以恢复。`,
        () => { void perform(); }
      );
    } else if (action === "purge") {
      ask(
        `彻底删除选中的 ${targets.length} 份清单？里面的任务会一起删除，不能恢复。`,
        () => { void perform(); }
      );
    } else {
      await perform();
    }
  }

  function newList() {
    setPrompt({
      title: "新建清单",
      value: "新清单",
      onOk: (value) => {
        const name = value.trim();
        if (!name) return;
        void run("add_list", name);
      },
    });
  }

  function renderRow(lst: ManageList) {
    const chosen = selected.has(lst.id);
    return (
      <div className={`manager-row${chosen ? " chosen" : ""}`} key={lst.id}>
        {batchMode ? (
          <button
            className={`manager-check${chosen ? " on" : ""}`}
            title={chosen ? "取消选择" : "选择"}
            onClick={() => toggleSelect(lst.id)}
          >
            {chosen ? "☑" : "☐"}
          </button>
        ) : null}
        <span className="manager-dot" style={{ background: lst.color }} />
        <span className="manager-name">{lst.name}</span>
        <span className="manager-count">{lst.count} 项</span>
        {lst.kind === "deleted" ? (
          <span className="manager-days">还剩 {lst.days_left} 天</span>
        ) : null}
        {batchMode ? null : (
          <span className="manager-actions">
            {lst.kind === "normal" ? (
              <>
                {visible.length > 1 ? (
                  <button
                    className="mini"
                    onClick={() => run("set_list_hidden", lst.id, true)}
                  >
                    隐藏
                  </button>
                ) : null}
                <button
                  className="mini"
                  onClick={() => ask(
                    `删除清单「${lst.name}」？里面的任务会一起保留 30 天，期间可以恢复。`,
                    () => run("delete_list", lst.id)
                  )}
                >
                  删除
                </button>
              </>
            ) : (
              <>
                <button className="mini strong" onClick={() => run("restore_list", lst.id)}>
                  恢复
                </button>
                {lst.kind === "hidden" ? (
                  <button
                    className="mini"
                    onClick={() => ask(
                      `删除清单「${lst.name}」？里面的任务会一起保留 30 天，期间可以恢复。`,
                      () => run("delete_list", lst.id)
                    )}
                  >
                    删除
                  </button>
                ) : (
                  <button
                    className="mini danger"
                    onClick={() => ask(
                      `彻底删除清单「${lst.name}」？里面的任务会一起删除，不能恢复。`,
                      () => run("purge_list", lst.id)
                    )}
                  >
                    彻底删除
                  </button>
                )}
              </>
            )}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="manager-frame" ref={frameRef}>
      <div className="manager-head drag">
        <span className="manager-title">清单管理</span>
        <button
          className={`manager-mode no-drag${batchMode ? " on" : ""}`}
          onClick={toggleBatch}
        >
          {batchMode ? "退出批量管理" : "批量管理"}
        </button>
        <button className="manager-close no-drag" title="关闭" onClick={close}>×</button>
      </div>
      {error ? <div className="manager-error">{error}</div> : null}
      <div className="manager-body">
        <div className="manager-list">
          {GROUPS.map((group) => {
            const items = lists.filter((l) => l.kind === group.kind);
            if (!items.length) return null;
            return (
              <div key={group.kind} className="manager-group">
                <div className="manager-group-title">
                  {group.label}（{items.length}）
                </div>
                {items.map(renderRow)}
              </div>
            );
          })}
        </div>
      </div>
      {batchMode ? (
        <div className="manager-batch">
          <span className={`manager-sel${selected.size ? " on" : ""}`}>
            已选 {selected.size} 项
          </span>
          <button className="manager-all" onClick={toggleAll}>
            {everySelected ? "取消全选" : "全选"}
          </button>
          <span className="grow" />
          <button className="mini" disabled={!can.hide} onClick={() => batch("hide")}>隐藏</button>
          <button className="mini" disabled={!can.restore} onClick={() => batch("restore")}>恢复</button>
          <button className="mini" disabled={!can.delete} onClick={() => batch("delete")}>删除</button>
          <button className="mini danger" disabled={!can.purge} onClick={() => batch("purge")}>彻底删除</button>
        </div>
      ) : null}
      <div className="manager-note">
        隐藏的清单不会出现在下拉和左右切换里；删除的清单会保留 30 天。点「批量管理」可以多选后一起操作。
      </div>
      <div className="manager-foot">
        <button className="primary" onClick={newList}>＋ 新建清单</button>
        <span className="grow" />
        <button className="ghost" onClick={close}>关闭</button>
      </div>

      {confirm ? (
        <div
          className="dialog-mask"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirm(null);
          }}
        >
          <div className="dialog">
            <div className="dialog-title">请确认</div>
            <div className="dialog-msg">{confirm.message}</div>
            <div className="dialog-actions">
              <button className="ghost" onClick={() => setConfirm(null)}>取消</button>
              <button
                className="primary danger"
                autoFocus
                onClick={() => {
                  const action = confirm.onOk;
                  setConfirm(null);
                  action();
                }}
              >
                确定
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {prompt ? (
        <div
          className="dialog-mask"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPrompt(null);
          }}
        >
          <div className="dialog">
            <div className="dialog-title">{prompt.title}</div>
            <input
              className="dialog-input"
              autoFocus
              value={prompt.value}
              maxLength={40}
              onChange={(event) => setPrompt({ ...prompt, value: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  const value = prompt.value;
                  setPrompt(null);
                  prompt.onOk(value);
                } else if (event.key === "Escape") {
                  event.stopPropagation();
                  setPrompt(null);
                }
              }}
            />
            <div className="dialog-actions">
              <button className="ghost" onClick={() => setPrompt(null)}>取消</button>
              <button
                className="primary"
                onClick={() => {
                  const value = prompt.value;
                  setPrompt(null);
                  prompt.onOk(value);
                }}
              >
                确定
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
