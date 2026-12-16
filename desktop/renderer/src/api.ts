import type { State } from "./types";

export function invoke<T = State>(method: string, ...args: unknown[]): Promise<T> {
  if (!window.todoApi) {
    return Promise.reject(new Error("Electron bridge missing"));
  }
  return window.todoApi.invoke(method, ...args) as Promise<T>;
}

export async function loadState(): Promise<State> {
  // 主进程已经缓存了最近一次状态，先拿它，页面不用等 Python 往返
  try {
    const snapshot = await window.todoApi?.getSnapshot();
    if (snapshot && Array.isArray(snapshot.lists)) return snapshot as State;
  } catch {
    /* 没有缓存就退回 bootstrap */
  }
  return invoke<State>("bootstrap");
}

/**
 * 内容画完第一帧后告诉主进程（用来量弹窗真正可用的耗时）
 * @param name 窗口类型
 */
export function notifyReady(name: string) {
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      window.todoApi?.notifyReady(name);
    });
  });
}
