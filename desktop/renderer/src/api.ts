import type { State } from "./types";

export function invoke<T = State>(method: string, ...args: unknown[]): Promise<T> {
  if (!window.todoApi) {
    return Promise.reject(new Error("Electron bridge missing"));
  }
  return window.todoApi.invoke(method, ...args) as Promise<T>;
}

export async function loadState(): Promise<State> {
  return invoke<State>("bootstrap");
}
