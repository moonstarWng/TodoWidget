import { useEffect, useState } from "react";
import { invoke, loadState } from "./api";
import { applyPalette } from "./palette";
import type { State } from "./types";
import "./manager.css";

type ManageList = State["manage_lists"][number];

const GROUPS: Array<{ kind: string; label: string }> = [
  { kind: "normal", label: "正常清单" },
  { kind: "hidden", label: "已隐藏" },
  { kind: "deleted", label: "已删除（保留 30 天）" },
];

export default function ManagerApp() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<{ message: string; onOk: () => void } | null>(null);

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
      else window.todoApi?.closeWindow();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirm]);

  async function run(method: string, ...args: unknown[]) {
    try {
      const next = await invoke<State>(method, ...args);
      setState(next);
      applyPalette(next.palette);
      setError("");
    } catch (err) {
      setError(`操作失败：${(err as Error).message}`);
    }
  }

  function close() {
    window.todoApi?.closeWindow();
  }

  function ask(message: string, onOk: () => void) {
    setConfirm({ message, onOk });
  }

  if (!state) {
    return (
      <div className="manager-frame">
        <div className="manager-loading">{error || "加载中…"}</div>
      </div>
    );
  }

  const visibleCount = state.manage_lists.filter((l) => l.kind === "normal").length;

  function renderRow(lst: ManageList) {
    return (
      <div className="manager-row" key={lst.id}>
        <span className="manager-dot" style={{ background: lst.color }} />
        <span className="manager-name">{lst.name}</span>
        <span className="manager-count">{lst.count} 项</span>
        {lst.kind === "deleted" ? (
          <span className="manager-days">还剩 {lst.days_left} 天</span>
        ) : null}
        <span className="manager-actions">
          {lst.kind === "normal" ? (
            <>
              {visibleCount > 1 ? (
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
      </div>
    );
  }

  return (
    <div className="manager-frame">
      <div className="manager-head drag">
        <span className="manager-title">清单管理</span>
        <button className="manager-close no-drag" title="关闭" onClick={close}>×</button>
      </div>
      {error ? <div className="manager-error">{error}</div> : null}
      <div className="manager-body">
        {GROUPS.map((group) => {
          const items = state.manage_lists.filter((l) => l.kind === group.kind);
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
      <div className="manager-note">
        隐藏的清单不会出现在下拉和左右切换里；删除的清单会保留 30 天，过期后自动清理。
      </div>
      <div className="manager-foot">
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
    </div>
  );
}
