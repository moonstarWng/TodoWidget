export type Item = {
  id: string;
  text: string;
  done: boolean;
  open: boolean;
  pinned: boolean;
  created: string;
  completed: string;
  note: boolean;
  note_pinned: boolean;
  children: Item[];
  leaf?: [number, number];
};

export type ListInfo = {
  id: string;
  name: string;
  color: string;
  items: Item[];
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

export type State = {
  lists: ListInfo[];
  current: string;
  counts: { pending: number; done: number };
  progress: [number, number];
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
      resize: (width: number, height: number) => Promise<void>;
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
      getNoteActivation: () => Promise<{ id: string; preview?: boolean } | null>;
      onNoteActivate: (callback: (payload: { id: string; preview?: boolean }) => void) => void;
      notifyReady: (name: string) => void;
      onThemePayload: (callback: (payload: { theme: Record<string, any> | null }) => void) => void;
      openManager: () => Promise<void>;
      openNote: (itemId: string) => Promise<void>;
      pickNoteImage: () => Promise<string>;
      viewImage: (relPath: string) => Promise<void>;
      pasteNoteImage: () => Promise<string>;
      pickThemeImage: () => Promise<string>;
      onMainFocus: (callback: () => void) => void;
      notifyMainClick: () => Promise<void>;
      closeWindow: () => Promise<void>;
      onStateChanged: (callback: (state: State) => void) => void;
      openExternal: (url: string) => Promise<void>;
      getAppInfo: () => Promise<{ packaged: boolean; version: string }>;
      getAutostart: () => Promise<boolean>;
      setAutostart: (value: boolean) => Promise<boolean>;
      checkUpdate: () => Promise<UpdateStatus>;
      downloadUpdate: () => Promise<UpdateStatus>;
      installUpdate: () => Promise<void>;
      onUpdateStatus: (callback: (status: UpdateStatus) => void) => void;
      getPlatform: () => string;
    };
  }
}
