export type Item = {
  id: string;
  text: string;
  done: boolean;
  open: boolean;
  pinned: boolean;
  created: string;
  completed: string;
  due: string;
  note: boolean;
  note_pinned: boolean;
  creator: string;
  review_status: string;
  reviewed_at: string;
  pending_review: boolean;
  review_count: number;
  children: Item[];
  leaf?: [number, number];
};

export type ListInfo = {
  id: string;
  name: string;
  color: string;
  items: Item[];
};

/** 搜索结果：后端在当前清单里按标题和便签内容匹配出来的任务 */
export type SearchHit = {
  id: string;
  text: string;
  done: boolean;
  due: string;
  path: string[];
  note_excerpt: string;
  creator: string;
  review_status: string;
  pending_review: boolean;
  review_count: number;
};

/** AI 联动桥的状态（设置窗口里展示） */
export type AiStatus = {
  enabled: boolean;
  running: boolean;
  port: number;
  url: string;
  bridge_file: string;
  mcp_server: string;
};

export type Palette = Record<string, unknown>;

export type Skin = {
  mode: "image" | "gradient";
  url?: string;
  start?: string;
  end?: string;
  angle?: string;
  alpha?: number;
  zoom?: number;
  offset?: number[];
  scrim?: string;
  glass?: boolean;
  clear?: boolean;
  frosted?: boolean;
  tint?: number;
};

export type UpdateStatus = {
  status: string;
  version?: string;
  message?: string;
  percent?: number;
};

/** 系统右键菜单的菜单项（由主进程弹出） */
export type NativeMenuItem = {
  id?: string;
  label?: string;
  enabled?: boolean;
  type?: "normal" | "separator" | "checkbox";
  checked?: boolean;
};

export type State = {
  lists: ListInfo[];
  current: string;
  counts: { pending: number; done: number };
  progress: [number, number];
  review_pending: number;
  conf: Record<string, unknown>;
  palette: Palette;
  themes: Array<{ key: string; name: string; kind: string }>;
  theme_swatches: Array<{
    key: string;
    name: string;
    kind: string;
    bg: string;
    accent: string;
    bars?: string;
    start?: string;
    end?: string;
    angle?: string;
  }>;
  list_colors: string[];
  hidden_count: number;
  deleted_count: number;
  manage_lists: Array<{
    id: string;
    name: string;
    color: string;
    kind: string;
    count: number;
    days_left: number;
  }>;
  version: string;
  new_id?: string;
  new_list?: string;
};

declare global {
  interface Window {
    todoApi?: {
      invoke: (method: string, ...args: unknown[]) => Promise<unknown>;
      resize: (width: number, height: number, x?: number, y?: number) => Promise<void>;
      minimize: () => Promise<void>;
      hide: () => Promise<void>;
      setTopmost: (value: boolean) => Promise<void>;
      quit: () => Promise<void>;
      setFolded: (value: boolean, width?: number) => Promise<void>;
      onFolded: (callback: (value: boolean) => void) => void;
      openSettings: () => Promise<void>;
      openThemeEditor: (payload: { theme: Record<string, any> | null }) => Promise<void>;
      getThemePayload: () => Promise<{ theme: Record<string, any> | null }>;
      getSnapshot: () => Promise<State | null>;
      getNoteActivation: () => Promise<{ id: string } | null>;
      onNoteActivate: (callback: (payload: { id: string }) => void) => void;
      notifyReady: (name: string) => void;
      onThemePayload: (callback: (payload: { theme: Record<string, any> | null }) => void) => void;
      openManager: () => Promise<void>;
      openGantt: () => Promise<void>;
      openNote: (itemId: string) => Promise<void>;
      pickNoteImage: () => Promise<string>;
      pickNoteFile: () => Promise<string[]>;
      pickNoteFolder: () => Promise<string>;
      statFiles: (paths: string[]) => Promise<Record<string, { exists: boolean; isDir: boolean }>>;
      openPath: (target: string) => Promise<{ ok: boolean; error?: string }>;
      showInFolder: (target: string) => Promise<{ ok: boolean; error?: string }>;
      getFilePath: (file: File) => string;
      viewImage: (relPath: string) => Promise<void>;
      pasteNoteImage: () => Promise<string>;
      pickThemeImage: () => Promise<string>;
      onMainFocus: (callback: () => void) => void;
      notifyMainClick: () => Promise<void>;
      closeWindow: () => Promise<void>;
      onStateChanged: (callback: (state: State) => void) => void;
      openExternal: (url: string) => Promise<void>;
      copyText: (text: string) => Promise<boolean>;
      getAppInfo: () => Promise<{ packaged: boolean; version: string }>;
      getAiStatus: () => Promise<AiStatus>;
      getAutostart: () => Promise<boolean>;
      setAutostart: (value: boolean) => Promise<boolean>;
      checkUpdate: () => Promise<UpdateStatus>;
      downloadUpdate: () => Promise<UpdateStatus>;
      installUpdate: () => Promise<void>;
      onUpdateStatus: (callback: (status: UpdateStatus) => void) => void;
      popupMenu: (items: NativeMenuItem[], position?: { x: number; y: number }) => Promise<void>;
      onMenuAction: (callback: (id: string) => void) => void;
      getPlatform: () => string;
    };
  }
}
