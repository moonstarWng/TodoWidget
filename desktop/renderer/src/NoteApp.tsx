import { useEffect, useRef, useState } from "react";
import type {
  ClipboardEvent,
  DragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { invoke, notifyReady } from "./api";
import { dayOf, dueInfo, fmtStamp, nextMonday, offsetDay } from "./dates";
import { FILE_TOKEN_SRC, fileBadge, fileInfo, fileKind, findFileRefs, isPathToken, pathToken } from "./noteFiles";
import type { FileRef, FileStat, FileStats } from "./noteFiles";
import type { Item, State } from "./types";
import "./note.css";

type Note = {
  id: string;
  title: string;
  text: string;
  pinned: boolean;
  done: boolean;
  created: string;
  completed: string;
  due: string;
  pos: string;
  size: string;
};

const NOTE_HASH = window.location.hash.replace(/^#note\//, "");
const INITIAL_ID = decodeURIComponent(NOTE_HASH.split("?")[0]);

function assetUrl(token: string) {
  const clean = String(token || "").replace(/^\/+/, "");
  return `todo-asset://local/${clean}`;
}

const IMAGE_RE = /!\[[^\]]*\]\(([^)]+)\)/g;
/** 判断 File 名是不是图片（复制图片文件时 File.type 有时是空的） */
const IMAGE_FILE_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;

function imageTokens(text: string): string[] {
  const found: string[] = [];
  IMAGE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMAGE_RE.exec(text)) !== null) {
    if (!found.includes(match[1])) found.push(match[1]);
  }
  return found;
}

function openImage(token: string) {
  void window.todoApi?.viewImage(token);
}

function openLink(url: string) {
  void window.todoApi?.openExternal(url);
}

/**
 * 预览里的长链接收成「头…尾」，点开仍是完整地址（老版的做法）
 * @param url 完整链接
 * @param limit 超过多少字才收
 */
function shortenLink(url: string, limit = 48): string {
  if (url.length <= limit) return url;
  const head = url.slice(0, Math.ceil(limit * 0.6));
  const tail = url.slice(-Math.floor(limit * 0.25));
  return `${head}…${tail}`;
}

const URL_RE = /https?:\/\/[^\s<>"']+/g;
const URL_TAIL = /[.,;:!?)\]}'"，。；：！？）】」』]+$/;

/** 预览 / 编辑框里能点的东西：网址或本地文件路径 */
type LinkToken = {
  kind: "url" | "file";
  /** 在整篇正文里的起止下标 */
  start: number;
  end: number;
  /** 网址或文件路径 */
  value: string;
  /** 正文里的原始片段（带引号的路径含引号） */
  token: string;
  quoted: boolean;
};

type LinkHit = LinkToken & { left: number; top: number; width: number; height: number };

/** 文件胶囊要用的回调 */
type FileActions = {
  open: (event: ReactMouseEvent, ref: FileRef) => void;
  menu: (event: ReactMouseEvent, ref: FileRef) => void;
};

/** 文件路径的匹配片段来自 noteFiles，预览渲染时直接拼进行内正则 */

/**
 * 正文里的网址 + 本地文件路径，按位置排好；重叠时网址优先
 * @param text 正文或其中一段
 * @param base 这段文字在整篇正文里的起始下标
 */
function linkTokens(text: string, base = 0): LinkToken[] {
  const tokens: LinkToken[] = [];
  URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_RE.exec(text)) !== null) {
    const raw = match[0];
    const clean = raw.replace(URL_TAIL, "");
    if (!clean) continue;
    tokens.push({
      kind: "url",
      start: base + match.index,
      end: base + match.index + clean.length,
      value: clean,
      token: clean,
      quoted: false,
    });
  }
  for (const ref of findFileRefs(text, base)) {
    tokens.push({
      kind: "file",
      start: ref.start,
      end: ref.end,
      value: ref.path,
      token: ref.token,
      quoted: ref.quoted,
    });
  }
  tokens.sort((left, right) => left.start - right.start || right.end - left.end);
  const out: LinkToken[] = [];
  let lastEnd = -1;
  for (const token of tokens) {
    if (token.start < lastEnd) continue;
    out.push(token);
    lastEnd = token.end;
  }
  return out;
}

/**
 * 预览态里一个可点的文件胶囊
 * @param ref 路径在正文里的位置
 * @param stat 存在性；不知道时传 undefined
 * @param onOpen 单击打开
 * @param onMenu 右键菜单
 */
function FileChip({
  ref,
  stat,
  onOpen,
  onMenu,
}: {
  ref: FileRef;
  stat?: FileStat;
  onOpen: FileActions["open"];
  onMenu: FileActions["menu"];
}) {
  const info = fileInfo(ref.path);
  const missing = Boolean(stat && !stat.exists);
  const title = missing
    ? `找不到：${ref.path}\n右键可以重新定位`
    : `${ref.path}\n单击打开 · 右键更多`;
  return (
    <span
      className={`fchip${missing ? " bad" : ""}`}
      title={title}
      onClick={(event) => onOpen(event, ref)}
      onContextMenu={(event) => onMenu(event, ref)}
    >
      <span className={`ftype ${fileKind(ref.path)}`}>{fileBadge(ref.path)}</span>
      <span className="fname">{info.name}</span>
      <span className="fpath">{info.dir}</span>
    </span>
  );
}


/**
 * 算出编辑框里每处搜索命中在屏幕上的矩形，用于在 textarea 上盖一层高亮
 * @param area 编辑框
 * @param text 当前正文
 * @param query 关键词（已去空白）
 * @param current 当前命中下标
 */
function measureFindRects(
  area: HTMLTextAreaElement,
  text: string,
  query: string,
  current: number
): Array<{ left: number; top: number; width: number; height: number; current: boolean }> {
  const out: Array<{ left: number; top: number; width: number; height: number; current: boolean }> = [];
  const matches = findMatches(text, query);
  if (!matches.length) return out;

  const style = getComputedStyle(area);
  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  const padTop = parseFloat(style.paddingTop) || 0;
  const contentWidth = area.clientWidth - padLeft - padRight;
  if (contentWidth <= 0) return out;

  const mirror = document.createElement("div");
  const mirrorStyle = mirror.style;
  mirrorStyle.position = "absolute";
  mirrorStyle.left = "-99999px";
  mirrorStyle.top = "0";
  mirrorStyle.width = `${contentWidth}px`;
  mirrorStyle.fontFamily = style.fontFamily;
  mirrorStyle.fontSize = style.fontSize;
  mirrorStyle.fontWeight = style.fontWeight;
  mirrorStyle.fontStyle = style.fontStyle;
  mirrorStyle.lineHeight = style.lineHeight;
  mirrorStyle.letterSpacing = style.letterSpacing;
  mirrorStyle.whiteSpace = "pre-wrap";
  mirrorStyle.overflowWrap = "anywhere";
  mirrorStyle.wordBreak = "break-word";
  mirrorStyle.padding = "0";
  mirrorStyle.border = "0";

  const spans: Array<{ span: HTMLSpanElement; current: boolean }> = [];
  let last = 0;
  matches.forEach((match, index) => {
    if (match.start > last) {
      mirror.appendChild(document.createTextNode(text.slice(last, match.start)));
    }
    const span = document.createElement("span");
    // 镜像里的文字必须和编辑框完全一致，换行位置才对得上
    span.textContent = text.slice(match.start, match.end);
    mirror.appendChild(span);
    spans.push({ span, current: index === current });
    last = match.end;
  });
  if (last < text.length) {
    mirror.appendChild(document.createTextNode(text.slice(last)));
  }

  document.body.appendChild(mirror);
  const base = mirror.getBoundingClientRect();
  for (const item of spans) {
    for (const rect of Array.from(item.span.getClientRects())) {
      out.push({
        left: rect.left - base.left + padLeft,
        top: rect.top - base.top + padTop - area.scrollTop,
        width: rect.width,
        height: rect.height,
        current: item.current,
      });
    }
  }
  mirror.remove();
  return out;
}

/**
 * 算出编辑框里每条链接（网址 / 文件路径）在屏幕上的矩形，
 * 用于盖一层可点击区域（文字还是原生 textarea）
 * @param area 编辑框
 * @param text 当前正文
 */
function measureLinkRects(area: HTMLTextAreaElement, text: string): LinkHit[] {
  const out: LinkHit[] = [];
  const style = getComputedStyle(area);
  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  const padTop = parseFloat(style.paddingTop) || 0;
  const contentWidth = area.clientWidth - padLeft - padRight;
  if (contentWidth <= 0) return out;

  const mirror = document.createElement("div");
  const mirrorStyle = mirror.style;
  mirrorStyle.position = "absolute";
  mirrorStyle.left = "-99999px";
  mirrorStyle.top = "0";
  mirrorStyle.width = `${contentWidth}px`;
  mirrorStyle.fontFamily = style.fontFamily;
  mirrorStyle.fontSize = style.fontSize;
  mirrorStyle.fontWeight = style.fontWeight;
  mirrorStyle.fontStyle = style.fontStyle;
  mirrorStyle.lineHeight = style.lineHeight;
  mirrorStyle.letterSpacing = style.letterSpacing;
  mirrorStyle.whiteSpace = "pre-wrap";
  mirrorStyle.overflowWrap = "anywhere";
  mirrorStyle.wordBreak = "break-word";
  mirrorStyle.padding = "0";
  mirrorStyle.border = "0";

  const tokens = linkTokens(text);
  if (!tokens.length) return out;
  const spans: Array<{ token: LinkToken; span: HTMLSpanElement }> = [];
  let last = 0;
  for (const token of tokens) {
    if (token.start > last) {
      mirror.appendChild(document.createTextNode(text.slice(last, token.start)));
    }
    const span = document.createElement("span");
    // 镜子里的文字必须和编辑框完全一致，宽度才对得上
    span.textContent = text.slice(token.start, token.end);
    mirror.appendChild(span);
    spans.push({ token, span });
    last = token.end;
  }
  if (last < text.length) {
    mirror.appendChild(document.createTextNode(text.slice(last)));
  }

  document.body.appendChild(mirror);
  const base = mirror.getBoundingClientRect();
  for (const item of spans) {
    for (const rect of Array.from(item.span.getClientRects())) {
      out.push({
        kind: item.token.kind,
        start: item.token.start,
        end: item.token.end,
        value: item.token.value,
        token: item.token.token,
        quoted: item.token.quoted,
        left: rect.left - base.left + padLeft,
        top: rect.top - base.top + padTop - area.scrollTop,
        width: rect.width,
        height: rect.height,
      });
    }
  }
  mirror.remove();
  return out;
}

function findItem(state: State, itemId: string): Item | undefined {
  const walk = (items: Item[]): Item | undefined => {
    for (const item of items) {
      if (item.id === itemId) return item;
      const found = walk(item.children);
      if (found) return found;
    }
    return undefined;
  };
  for (const list of state.lists) {
    const found = walk(list.items);
    if (found) return found;
  }
  return undefined;
}

type FindMatch = { start: number; end: number };

/** 便签里 Markdown 图片语法的区间：这些内容不算正文文字，搜索时跳过 */
function imageRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const pattern = /!\[[^\]]*\]\([^)]*\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

/**
 * 在便签正文里找所有命中位置（大小写不敏感，跳过图片语法）
 * @param text 正文
 * @param query 关键词（已去空白）
 */
function findMatches(text: string, query: string): FindMatch[] {
  if (!query) return [];
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const images = imageRanges(text);
  const matches: FindMatch[] = [];
  let from = 0;
  let index = lower.indexOf(needle, from);
  while (index >= 0) {
    const end = index + needle.length;
    const insideImage = images.some(([start, stop]) => index >= start && end <= stop);
    if (!insideImage) matches.push({ start: index, end });
    from = end > index ? end : index + 1;
    index = lower.indexOf(needle, from);
  }
  return matches;
}

type MarkContext = { query: string; current: number; counter: { value: number } };

/**
 * 把一段文字按关键词切成普通文字 + 高亮 mark，供预览态渲染
 * @param text 一段可见文字
 * @param mark 搜索上下文；没有就不高亮
 */
function markedNodes(text: string, mark?: MarkContext): ReactNode[] {
  if (!mark) return [text];
  const needle = mark.query.toLowerCase();
  const lower = text.toLowerCase();
  const out: ReactNode[] = [];
  let from = 0;
  let index = lower.indexOf(needle, from);
  while (index >= 0) {
    if (index > from) out.push(text.slice(from, index));
    const ordinal = mark.counter.value++;
    out.push(
      <mark
        key={`note-hit-${ordinal}`}
        className={`note-hit${ordinal === mark.current ? " current" : ""}`}
      >
        {text.slice(index, index + needle.length)}
      </mark>
    );
    from = index + needle.length;
    index = lower.indexOf(needle, from);
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/**
 * 一行文字里的图片 / 加粗 / 代码 / 网址 / 文件路径
 * @param text 行文字（标题、列表项等内容）
 * @param mark 搜索高亮上下文
 * @param fileStats 文件是否存在，用来决定胶囊是否变灰
 * @param base 这行文字在整篇正文里的起始下标
 * @param actions 文件胶囊的单击 / 右键回调
 */
function inlineNodes(
  text: string,
  mark?: MarkContext,
  fileStats?: FileStats,
  base = 0,
  actions?: FileActions
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = new RegExp(
    `(!\\[[^\\]]*\\]\\(([^)]+)\\))|(\\*\\*([^*]+)\\*\\*)|(\`([^\`]+)\`)|((?:https?:\\/\\/)[^\\s]+)|(${FILE_TOKEN_SRC})`,
    "g"
  );
  let last = 0;
  let index = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(...markedNodes(text.slice(last, match.index), mark));
    }
    const key = `inline-${index++}`;
    if (match[1]) {
      const token = match[2];
      nodes.push(
        <img
          key={key}
          className="note-img"
          src={assetUrl(token)}
          alt=""
          title="单击查看大图"
          onClick={() => openImage(token)}
        />
      );
    } else if (match[3]) {
      nodes.push(<strong key={key}>{markedNodes(match[4], mark)}</strong>);
    } else if (match[5]) {
      nodes.push(<code key={key}>{markedNodes(match[6], mark)}</code>);
    } else if (match[7]) {
      const url = match[7];
      nodes.push(
        <a
          key={key}
          href={url}
          title={url}
          onClick={(event) => {
            event.preventDefault();
            window.todoApi?.openExternal(url);
          }}
        >
          {shortenLink(url)}
        </a>
      );
    } else if (match[8]) {
      const raw = match[8];
      const quoted = raw.length > 1 && raw.startsWith('"') && raw.endsWith('"');
      const path = quoted ? raw.slice(1, -1) : raw;
      if (!actions || !isPathToken(path)) {
        nodes.push(...markedNodes(raw, mark));
      } else {
        const start = base + match.index;
        nodes.push(
          <FileChip
            key={key}
            ref={{ start, end: start + raw.length, path, token: raw, quoted }}
            stat={fileStats?.[path]}
            onOpen={actions.open}
            onMenu={actions.menu}
          />
        );
      }
    }
    last = pattern.lastIndex;
  }
  if (last < text.length) nodes.push(...markedNodes(text.slice(last), mark));
  return nodes;
}

/**
 * 把便签正文渲染成预览：标题 / 列表 / 引用 / 代码块，
 * 行内再交给 inlineNodes 处理图片、网址和文件路径
 * @param text 正文
 * @param mark 搜索高亮上下文
 * @param fileStats 文件存在性
 * @param actions 文件胶囊的回调
 */
function renderMarkdown(
  text: string,
  mark?: MarkContext,
  fileStats?: FileStats,
  actions?: FileActions
): ReactNode {
  const lines = text.split(/\r?\n/);
  const nodes: ReactNode[] = [];
  let codeLines: string[] = [];
  let inCode = false;
  let listItems: ReactNode[] = [];
  let key = 0;
  let offset = 0;

  const flushList = () => {
    if (!listItems.length) return;
    nodes.push(<ul key={`list-${key++}`}>{listItems}</ul>);
    listItems = [];
  };

  for (const line of lines) {
    const lineBase = offset;
    offset += line.length + 1;
    if (line.trim().startsWith("```")) {
      flushList();
      if (inCode) {
        nodes.push(<pre key={`code-${key++}`}>{codeLines.join("\n")}</pre>);
        codeLines = [];
      }
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (!line.trim()) {
      flushList();
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flushList();
      const level = heading[1].length;
      const contentBase = lineBase + line.indexOf(heading[2], heading[1].length);
      const content = inlineNodes(heading[2], mark, fileStats, contentBase, actions);
      const id = `h-${key++}`;
      if (level === 1) nodes.push(<h1 key={id}>{content}</h1>);
      else if (level === 2) nodes.push(<h2 key={id}>{content}</h2>);
      else nodes.push(<h3 key={id}>{content}</h3>);
      continue;
    }
    const bullet = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (bullet) {
      const contentBase = lineBase + line.indexOf(bullet[2], bullet[1].length);
      listItems.push(<li key={`li-${key++}`}>{inlineNodes(bullet[2], mark, fileStats, contentBase, actions)}</li>);
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushList();
      const contentBase = lineBase + line.indexOf(quote[1], 1);
      nodes.push(
        <blockquote key={`q-${key++}`}>{inlineNodes(quote[1], mark, fileStats, contentBase, actions)}</blockquote>
      );
      continue;
    }
    flushList();
    nodes.push(<p key={`p-${key++}`}>{inlineNodes(line, mark, fileStats, lineBase, actions)}</p>);
  }
  if (inCode) nodes.push(<pre key={`code-${key++}`}>{codeLines.join("\n")}</pre>);
  flushList();
  if (!nodes.length) nodes.push(<p key="empty" className="note-empty">还没有内容，双击正文开始写。</p>);
  return nodes;
}

export default function NoteApp() {
  const [noteId, setNoteId] = useState(INITIAL_ID);
  const [note, setNote] = useState<Note | null>(null);
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [pinned, setPinned] = useState(false);
  const [editing, setEditing] = useState(true);
  const [status, setStatus] = useState("已保存");
  const [error, setError] = useState("");
  const [today, setToday] = useState(dayOf(new Date()));
  const [dueOpen, setDueOpen] = useState(false);
  const [dueDraft, setDueDraft] = useState("");
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findCurrent, setFindCurrent] = useState(0);
  const [findTick, setFindTick] = useState(0);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const previewBoxRef = useRef<HTMLDivElement | null>(null);
  const [linkRects, setLinkRects] = useState<LinkHit[]>([]);
  const [findRects, setFindRects] = useState<Array<{ left: number; top: number; width: number; height: number; current: boolean }>>([]);
  const [fileStats, setFileStats] = useState<FileStats>({});
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; ref: FileRef; stat?: FileStat } | null>(null);
  const [dropping, setDropping] = useState(false);
  const addBtnRef = useRef<HTMLButtonElement | null>(null);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const textRef = useRef("");
  const pinnedRef = useRef(false);
  const noteIdRef = useRef(INITIAL_ID);
  const saveTimer = useRef(0);
  const loadedRef = useRef(false);

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  useEffect(() => {
    pinnedRef.current = pinned;
  }, [pinned]);

  // 预热窗被复用时会发 note:activate，切到新的任务 id（不重载页面）
  function applyActivation(payload: { id: string } | null) {
    if (!payload || !payload.id || payload.id === noteIdRef.current) return;
    window.clearTimeout(saveTimer.current);
    const prev = noteIdRef.current;
    const switchTo = () => {
      noteIdRef.current = payload.id;
      setNoteId(payload.id);
    };
    if (loadedRef.current) {
      invoke("set_note", prev, textRef.current).finally(switchTo);
    } else {
      switchTo();
    }
  }

  // 跨天 / 窗口聚焦时刷新“今天”，超期天数才准
  useEffect(() => {
    const tick = () => setToday(dayOf(new Date()));
    const timer = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);

  // Ctrl+F 打开便签内查找
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") return;
      event.preventDefault();
      setFindOpen(true);
      setFindTick((tick) => tick + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 查找栏渲染出来后再聚焦，关闭后关键词保留
  useEffect(() => {
    if (!findOpen) return;
    findInputRef.current?.focus();
    findInputRef.current?.select();
  }, [findOpen, findTick]);

  // 焦点不在输入框里（点了正文/切了模式）时 Esc 也能关查找栏
  useEffect(() => {
    if (!findOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setFindOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [findOpen]);

  useEffect(() => {
    window.todoApi?.onStateChanged((next) => {
      const item = findItem(next, noteIdRef.current);
      if (!item) return;
      setTitle(item.text);
      // 主界面勾选完成/改了预期，这里的状态条要跟着变
      setNote((prev) => prev ? {
        ...prev,
        title: item.text,
        done: item.done,
        created: item.created,
        completed: item.completed,
        due: item.due,
      } : prev);
    });
    window.todoApi?.onNoteActivate((payload) => applyActivation(payload));
    window.todoApi?.getNoteActivation()
      .then((payload) => {
        if (payload) applyActivation(payload);
      })
      .catch(() => undefined);
    window.todoApi?.onMainFocus(() => {
      if (!pinnedRef.current) {
        void saveNow().finally(() => window.todoApi?.closeWindow());
      }
    });
    const beforeUnload = () => {
      if (loadedRef.current) {
        invoke("set_note", noteIdRef.current, textRef.current).catch(() => undefined);
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.clearTimeout(saveTimer.current);
    };
  }, []);

  useEffect(() => {
    noteIdRef.current = noteId;
    let alive = true;
    loadedRef.current = false;
    setNote(null);
    setText("");
    setTitle("");
    setPinned(false);
    setDueOpen(false);
    setFindOpen(false);
    setFindQuery("");
    setFindCurrent(0);
    setError("");
    setStatus("已保存");
    invoke<Note>("get_note", noteId)
      .then((result) => {
        if (!alive) return;
        if (!result) {
          setError("这条任务已经不存在了");
          return;
        }
        loadedRef.current = true;
        setNote(result);
        setText(result.text || "");
        setTitle(result.title || "");
        setPinned(Boolean(result.pinned));
        // 空便签直接进编辑；有内容就进预览，图片/列表直接看效果
        setEditing(!(result.text || "").trim());
      })
      .catch((err) => {
        if (alive) setError(`加载便签失败：${(err as Error).message}`);
      });
    return () => {
      alive = false;
    };
  }, [noteId]);

  useEffect(() => {
    if (note) notifyReady("note");
  }, [note]);

  async function saveNow() {
    window.clearTimeout(saveTimer.current);
    setStatus("保存中…");
    try {
      await invoke("set_note", noteIdRef.current, textRef.current);
      setStatus("已保存");
    } catch (err) {
      setStatus("保存失败");
      setError(`保存失败：${(err as Error).message}`);
    }
  }

  function scheduleSave(value: string) {
    setStatus("保存中…");
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => {
      try {
        await invoke("set_note", noteIdRef.current, value);
        setStatus("已保存");
      } catch (err) {
        setStatus("保存失败");
      }
    }, 500);
  }

  function changeText(value: string) {
    setText(value);
    scheduleSave(value);
  }

  function openDuePopover() {
    setDueDraft(note?.due || dayOf(new Date()));
    setDueOpen(true);
  }

  /**
   * 保存预期完成日期
   * @param value YYYY-MM-DD；空字符串表示清除
   */
  async function saveDue(value: string) {
    try {
      await invoke("set_due", noteIdRef.current, value);
      setNote((prev) => (prev ? { ...prev, due: value } : prev));
      setDueOpen(false);
      setStatus("已保存");
      setError("");
    } catch (err) {
      setError(`保存预期时间失败：${(err as Error).message}`);
    }
  }

  async function togglePin() {
    const next = !pinned;
    setPinned(next);
    // 只有钉住时才置顶；取消钉住就退回普通窗口
    window.todoApi?.setTopmost(next).catch(() => undefined);
    try {
      await invoke("set_note_meta", noteIdRef.current, { pinned: next });
    } catch (err) {
      setError(`保存钉住状态失败：${(err as Error).message}`);
    }
  }

  /**
   * 把图片引用插到便签里：编辑态插在光标处，预览态直接追加（留在预览，图片立刻显示）
   * @param token 图片相对路径（note_images/xxx.png）
   */
  function insertTokenAtCursor(token: string) {
    const area = areaRef.current;
    if (editing && area) {
      const start = area.selectionStart;
      const end = area.selectionEnd;
      const nextText = `${text.slice(0, start)}\n![](${token})\n${text.slice(end)}`;
      setText(nextText);
      scheduleSave(nextText);
      window.setTimeout(() => areaRef.current?.focus(), 30);
      return;
    }
    const nextText = `${text}${text && !text.endsWith("\n") ? "\n" : ""}![](${token})\n`;
    setText(nextText);
    scheduleSave(nextText);
  }

  async function pickImage() {
    const token = await window.todoApi?.pickNoteImage();
    if (!token) return;
    insertTokenAtCursor(token);
  }

  /**
   * 插入文件路径：编辑态插在光标处，预览态追加；
   * 每个路径单独占一行，带空格的路径自动加英文引号
   * @param paths 绝对路径列表
   */
  function insertPaths(paths: string[]) {
    const tokens = paths.map(pathToken).filter(Boolean);
    if (!tokens.length) return;
    const block = tokens.join("\n");
    const area = areaRef.current;
    if (editing && area) {
      const start = area.selectionStart;
      const end = area.selectionEnd;
      const before = text.slice(0, start);
      const after = text.slice(end);
      const lead = before && !before.endsWith("\n") ? "\n" : "";
      const tail = after && !after.startsWith("\n") ? "\n" : "";
      const next = `${before}${lead}${block}${tail}${after}`;
      const caret = start + lead.length + block.length;
      changeText(next);
      window.requestAnimationFrame(() => {
        const el = areaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(caret, caret);
      });
      return;
    }
    const next = `${text}${text && !text.endsWith("\n") ? "\n" : ""}${block}\n`;
    changeText(next);
  }

  /** 打开「＋文件」小菜单，贴在按钮下方 */
  function openAddMenu() {
    const rect = addBtnRef.current?.getBoundingClientRect();
    const width = 244;
    const height = 168;
    const right = rect ? rect.right - width : window.innerWidth - width - 8;
    const x = Math.min(Math.max(8, right), window.innerWidth - width - 8);
    const y = rect ? Math.min(rect.bottom + 6, window.innerHeight - height - 8) : 80;
    setAddMenu({ x, y });
  }

  async function pickFiles() {
    setAddMenu(null);
    const paths = await window.todoApi?.pickNoteFile();
    if (paths?.length) insertPaths(paths);
  }

  async function pickFolder() {
    setAddMenu(null);
    const dir = await window.todoApi?.pickNoteFolder();
    if (dir) insertPaths([dir]);
  }

  /**
   * 用默认程序打开文件；文件没了就弹右键菜单让人重新定位
   * @param ref 正文里的路径
   * @param point 点击位置（菜单弹在这里）
   */
  async function openFileRef(ref: FileRef, point?: { x: number; y: number }) {
    const stat = fileStats[ref.path];
    if (stat && !stat.exists) {
      setCtxMenu({
        x: point?.x ?? window.innerWidth / 2,
        y: point?.y ?? window.innerHeight / 2,
        ref,
        stat,
      });
      return;
    }
    const result = await window.todoApi?.openPath(ref.path);
    if (result && result.ok) {
      setError("");
      return;
    }
    setError(`打不开「${fileInfo(ref.path).name}」${result?.error ? `：${result.error}` : ""}`);
    setFileStats((prev) => ({
      ...prev,
      [ref.path]: { exists: false, isDir: fileInfo(ref.path).isDir },
    }));
  }

  function onFileClick(event: ReactMouseEvent, ref: FileRef) {
    event.stopPropagation();
    void openFileRef(ref, { x: event.clientX, y: event.clientY });
  }

  function onFileMenu(event: ReactMouseEvent, ref: FileRef) {
    event.preventDefault();
    event.stopPropagation();
    setAddMenu(null);
    setCtxMenu({ x: event.clientX, y: event.clientY, ref, stat: fileStats[ref.path] });
  }

  async function showInFolder(ref: FileRef) {
    setCtxMenu(null);
    const result = await window.todoApi?.showInFolder(ref.path);
    if (result && !result.ok) {
      setError(`打不开所在文件夹${result.error ? `：${result.error}` : ""}`);
    }
  }

  async function copyFilePath(ref: FileRef) {
    setCtxMenu(null);
    try {
      const ok = await window.todoApi?.copyText(ref.path);
      setStatus(ok === false ? "复制失败" : "已复制路径");
    } catch (err) {
      setStatus("复制失败");
    }
  }

  /**
   * 文件被挪走了：重新选一个，正文里的旧路径原地换掉
   * @param ref 正文里的旧路径
   */
  async function relinkFile(ref: FileRef) {
    setCtxMenu(null);
    const paths = await window.todoApi?.pickNoteFile();
    const fresh = paths?.[0];
    if (!fresh) return;
    const token = ref.quoted ? `"${fresh}"` : pathToken(fresh);
    changeText(text.slice(0, ref.start) + token + text.slice(ref.end));
  }

  /** 只把这段路径从正文里删掉，其余文字保持原样 */
  function removeFileRef(ref: FileRef) {
    setCtxMenu(null);
    let next = text.slice(0, ref.start) + text.slice(ref.end);
    next = next.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
    changeText(next);
  }

  /**
   * 剪贴板 / 拖拽里的文件对象 → 本机绝对路径
   * （Electron 只给 File，路径要问主进程的 webUtils）
   * @param files 文件列表
   */
  function pathsFromFiles(files: FileList | File[]): string[] {
    const paths: string[] = [];
    for (const file of Array.from(files)) {
      const target = window.todoApi?.getFilePath(file) || "";
      if (target) paths.push(target);
    }
    return paths;
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    const paths = pathsFromFiles(event.dataTransfer?.files || []);
    setDropping(false);
    if (!paths.length) return;
    event.preventDefault();
    insertPaths(paths);
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
    event.preventDefault();
    setDropping(true);
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDropping(false);
  }

  /**
   * 判断这次粘贴是不是图片：剪贴板里的位图、复制的图片文件、或者图片文件的路径文本
   *
   * @param data 粘贴事件里的剪贴板数据
   * @returns 是图片返回 true
   */
  function clipboardHasImage(data: DataTransfer | null): boolean {
    if (!data) return false;
    const items = Array.from(data.items || []);
    const hasImageMime = items.some(
      (item) => item.kind === "file" && item.type.startsWith("image/")
    );
    if (hasImageMime) return true;
    // 复制的是图片文件：File 的 type 有时是空的，按扩展名判断；
    // 混着别的文件就不当图片，统一按文件路径插入
    const files = Array.from(data.files || []);
    const images = files.filter((file) => IMAGE_FILE_RE.test(file.name));
    if (images.length && images.length === files.length) return true;
    // 复制图片文件后只剩一段路径文本，交给主进程去截图/拷文件
    const text = (data.getData("text/plain") || "").trim();
    return !/[\r\n]/.test(text) && IMAGE_FILE_RE.test(text);
  }

  /**
   * 把剪贴板里的图片存进便签：主进程读剪贴板、复制到数据目录，再插引用
   */
  async function pasteClipboardImage() {
    const token = await window.todoApi?.pasteNoteImage();
    if (token) {
      insertTokenAtCursor(token);
    } else {
      setError("剪贴板里的图片没能存下来");
    }
  }

  async function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const data = event.clipboardData;
    if (clipboardHasImage(data)) {
      event.preventDefault();
      await pasteClipboardImage();
      return;
    }
    // 资源管理器里复制的文件（Excel / PDF / 图纸…）直接插它们的路径
    const paths = pathsFromFiles(data?.files || []);
    if (paths.length) {
      event.preventDefault();
      insertPaths(paths);
    }
  }

  // 预览态也能直接粘截图 / 文件：窗口上兜一次 paste
  useEffect(() => {
    if (editing) return;
    const onWindowPaste = (event: Event) => {
      const data = (event as Event & { clipboardData?: DataTransfer | null }).clipboardData;
      if (clipboardHasImage(data ?? null)) {
        event.preventDefault();
        void pasteClipboardImage();
        return;
      }
      const paths = pathsFromFiles(data?.files || []);
      if (!paths.length) return;
      event.preventDefault();
      insertPaths(paths);
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [editing, noteId, text]);

  /**
   * 回车续列表：`- ` 续 `- `，`1. ` 续 `2. `；空条目再回车直接退出列表
   * @param event 键盘事件
   */
  function onTextKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const area = event.currentTarget;
    if (area.selectionStart !== area.selectionEnd) return;
    const caret = area.selectionStart;
    const value = area.value;
    const lineStart = value.lastIndexOf("\n", caret - 1) + 1;
    const line = value.slice(lineStart, caret);
    const bullet = /^(\s*)([-*+])\s+(.*)$/.exec(line);
    const ordered = bullet ? null : /^(\s*)(\d+)([.)])\s+(.*)$/.exec(line);
    const match = bullet || ordered;
    if (!match) return;
    event.preventDefault();
    const rest = (bullet ? bullet[3] : ordered![4]).trim();
    if (!rest) {
      // 空条目再回车 = 退出列表
      const next = value.slice(0, lineStart) + value.slice(caret);
      changeText(next);
      window.requestAnimationFrame(() => {
        const el = areaRef.current;
        if (el) el.setSelectionRange(lineStart, lineStart);
      });
      return;
    }
    const indent = match[1];
    const marker = bullet ? bullet[2] : `${Number(ordered![2]) + 1}${ordered![3]}`;
    const insert = `\n${indent}${marker} `;
    const next = value.slice(0, caret) + insert + value.slice(caret);
    changeText(next);
    const pos = caret + insert.length;
    window.requestAnimationFrame(() => {
      const el = areaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    });
  }

  // 编辑态里链接盖一层透明可点击块；正文变化/滚动/改大小时重新量
  useEffect(() => {
    if (!editing) {
      setLinkRects([]);
      return;
    }
    const area = areaRef.current;
    if (!area) return;
    const update = () => setLinkRects(measureLinkRects(area, text));
    update();
    area.addEventListener("scroll", update);
    const observer = new ResizeObserver(update);
    observer.observe(area);
    return () => {
      area.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [editing, text, noteId]);

  // 便签里的文件路径：正文变化或窗口重新获得焦点时查一遍还在不在
  useEffect(() => {
    const paths = Array.from(
      new Set(linkTokens(text).filter((token) => token.kind === "file").map((token) => token.value))
    );
    if (!paths.length) {
      setFileStats({});
      return;
    }
    let alive = true;
    const refresh = async () => {
      try {
        const stats = await window.todoApi?.statFiles(paths);
        if (alive && stats) setFileStats(stats);
      } catch (err) {
        // 查询失败按「未知」处理：胶囊保持正常颜色，点开时再报错
        return;
      }
    };
    const timer = window.setTimeout(refresh, 350);
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [text, noteId]);

  // 点别处 / 按 Esc 收起「＋文件」和文件右键菜单
  useEffect(() => {
    if (!addMenu && !ctxMenu) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest(".note-menu")) return;
      setAddMenu(null);
      setCtxMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAddMenu(null);
      setCtxMenu(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [addMenu, ctxMenu]);

  async function toggleMode() {
    if (editing) {
      await saveNow();
      setEditing(false);
    } else {
      setEditing(true);
      window.setTimeout(() => areaRef.current?.focus(), 30);
    }
  }

  async function closeNote() {
    await saveNow();
    await window.todoApi?.closeWindow();
  }

  /**
   * 拖右边 / 下边改大小（不做右下角斜拉，两轴分开调）
   * @param mode e=只改宽 s=只改高
   */
  function startResize(mode: "e" | "s") {
    return (event: ReactPointerEvent<HTMLDivElement>) => {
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
        const width = mode === "s" ? start.w : start.w + (ev.clientX - start.x);
        const height = mode === "e" ? start.h : start.h + (ev.clientY - start.y);
        window.todoApi?.resize(width, height);
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };
  }

  const findKeyword = findOpen ? findQuery.trim() : "";
  const findList = findKeyword ? findMatches(text, findKeyword) : [];
  const findTotal = findList.length;
  const findIndex = findTotal ? ((findCurrent % findTotal) + findTotal) % findTotal : -1;

  // 编辑态：把当前命中选中，并把 textarea 滚到大致位置
  useEffect(() => {
    if (!findOpen || !editing || !findKeyword || findIndex < 0) return;
    const area = areaRef.current;
    const match = findList[findIndex];
    if (!area || !match) return;
    area.setSelectionRange(match.start, match.end);
    const before = text.slice(0, match.start);
    const line = (before.match(/\n/g) || []).length;
    const lineHeight = parseFloat(getComputedStyle(area).lineHeight) || 22;
    area.scrollTop = Math.max(0, line * lineHeight - area.clientHeight / 2 + lineHeight);
  }, [findOpen, editing, findKeyword, findIndex, text]);

  // 预览态：把当前高亮滚到可见区域中间
  useEffect(() => {
    if (!findOpen || editing || !findKeyword || findIndex < 0) return;
    const el = previewBoxRef.current?.querySelector<HTMLElement>(".note-hit.current");
    if (el) el.scrollIntoView({ block: "center" });
  }, [findOpen, editing, findKeyword, findIndex, text]);

  // 编辑态：在 textarea 上盖一层命中高亮（不抢焦点，仍能在查找框里回车导航）
  useEffect(() => {
    if (!editing || !findOpen || !findKeyword) {
      setFindRects([]);
      return;
    }
    const area = areaRef.current;
    if (!area) return;
    const update = () => setFindRects(measureFindRects(area, text, findKeyword, findIndex));
    update();
    area.addEventListener("scroll", update);
    const observer = new ResizeObserver(update);
    observer.observe(area);
    return () => {
      area.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [editing, findOpen, findKeyword, findIndex, text, noteId]);

  function stepFind(delta: number) {
    if (!findTotal) return;
    setFindCurrent((prev) => {
      const base = ((prev % findTotal) + findTotal) % findTotal;
      return (base + delta + findTotal) % findTotal;
    });
  }

  if (!note) {
    return (
      <div className="note-frame">
        <div className="note-loading">{error || "加载便签…"}</div>
      </div>
    );
  }

  const images = imageTokens(text);
  const due = note ? dueInfo(note, today) : null;
  const dueShort = note?.due ? note.due.slice(5) : "";
  const stateClass = note?.done ? "done" : due ? "late" : "open";
  const stateLabel = note?.done ? "✓ 已完成" : due ? "! 未完成 · 超期" : "○ 未完成";
  const markContext: MarkContext | undefined = findOpen && !editing && findKeyword && findIndex >= 0
    ? { query: findKeyword, current: findIndex, counter: { value: 0 } }
    : undefined;
  const fileRefs = linkTokens(text).filter((token) => token.kind === "file");
  const filePaths = Array.from(new Set(fileRefs.map((ref) => ref.value)));
  const missingFiles = filePaths.filter((path) => {
    const stat = fileStats[path];
    return Boolean(stat && !stat.exists);
  }).length;
  const fileActions: FileActions = { open: onFileClick, menu: onFileMenu };
  const refOf = (rect: LinkHit): FileRef => ({
    start: rect.start,
    end: rect.end,
    path: rect.value,
    token: rect.token,
    quoted: rect.quoted,
  });

  /**
   * 小菜单贴边时往回收，别跑出窗口
   * @param x 想要的横坐标
   * @param y 想要的纵坐标
   * @param width 菜单宽
   * @param height 菜单高
   */
  function menuPosition(x: number, y: number, width: number, height: number) {
    return {
      left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    };
  }

  return (
    <div
      className={`note-frame${dropping ? " dropping" : ""}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="note-head drag">
        <span className="note-title" title={title}>{title || "便签"}</span>
        <button
          className={`note-btn no-drag${pinned ? " on" : ""}`}
          title={pinned ? "取消钉住" : "钉在最前"}
          onClick={togglePin}
        >
          📌
        </button>
        <button className="note-btn no-drag" title="插入图片" onClick={pickImage}>
          ＋图
        </button>
        <button
          ref={addBtnRef}
          className="note-btn no-drag"
          title="插入文件（也可以 Ctrl+V 粘贴文件或路径）"
          onClick={openAddMenu}
        >
          ＋文件
        </button>
        <button className="note-btn no-drag" onClick={toggleMode}>
          {editing ? "预览" : "编辑"}
        </button>
        <button className="note-btn close no-drag" title="关闭" onClick={closeNote}>
          ×
        </button>
      </div>
      <div className="note-meta">
        <span className={`note-state ${stateClass}`}>{stateLabel}</span>
        <span className="note-meta-item">
          创建 <b>{fmtStamp(note.created, today)}</b>
        </span>
        {note.done ? (
          <span className="note-meta-item done-time">
            完成 <b>{fmtStamp(note.completed, today)}</b>
          </span>
        ) : null}
        <span className="note-meta-spacer" />
        <button
          className={`note-due-btn${due ? ` ${due.kind}` : note.due ? " soon" : " none"} no-drag`}
          title={note.due ? `预期完成：${note.due}` : "设置预期完成时间"}
          onClick={openDuePopover}
        >
          {note.due ? (
            <>
              <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <circle cx="8" cy="8" r="5.6" />
                <path d="M8 4.8V8l2.2 1.4" />
              </svg>
              {due
                ? due.kind === "late"
                  ? `${dueShort} · ${due.label}`
                  : "今天到期"
                : `${dueShort} 到期`}
            </>
          ) : (
            "＋ 预期完成时间"
          )}
        </button>
      </div>
      {findOpen ? (
        <div className="note-find">
          <div className="find-field">
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <circle cx="7" cy="7" r="4.4" />
              <path d="M10.4 10.4 14 14" />
            </svg>
            <input
              ref={findInputRef}
              className="find-input"
              placeholder="在便签里查找…"
              value={findQuery}
              onChange={(event) => {
                setFindQuery(event.target.value);
                setFindCurrent(0);
              }}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") {
                  event.preventDefault();
                  stepFind(event.shiftKey ? -1 : 1);
                } else if (event.key === "ArrowDown") {
                  event.preventDefault();
                  stepFind(1);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  stepFind(-1);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setFindOpen(false);
                }
              }}
            />
          </div>
          {findKeyword ? (
            <span className={`find-count${findTotal ? "" : " none"}`}>
              {findTotal ? `${findIndex + 1}/${findTotal}` : "0"}
            </span>
          ) : null}
          <button className="find-nav" disabled={!findTotal} title="上一个 (Shift+Enter)" onClick={() => stepFind(-1)}>
            ↑
          </button>
          <button className="find-nav" disabled={!findTotal} title="下一个 (Enter)" onClick={() => stepFind(1)}>
            ↓
          </button>
          <button className="find-nav find-close" title="关闭 (Esc)" onClick={() => setFindOpen(false)}>
            ✕
          </button>
        </div>
      ) : null}
      <div className="note-body">
        {editing ? (
          <div className="note-edit">
            <div className="note-text-wrap">
              <textarea
                ref={areaRef}
                className="note-text"
                value={text}
                spellCheck={false}
                onChange={(event) => changeText(event.target.value)}
                onPaste={onPaste}
                onKeyDown={onTextKeyDown}
                placeholder="写点什么… 支持 **粗体**、`代码`、- 列表、![](图片)"
              />
              {findRects.length ? (
                <div className="note-find-layer">
                  {findRects.map((rect, index) => (
                    <span
                      key={`find-${index}`}
                      className={`note-find-hit${rect.current ? " current" : ""}`}
                      style={{
                        left: rect.left,
                        top: rect.top,
                        width: rect.width,
                        height: rect.height,
                      }}
                    />
                  ))}
                </div>
              ) : null}
              {linkRects.length ? (
                <div className="note-link-layer">
                  {linkRects.map((rect, index) => (
                    <button
                      key={`${rect.value}-${index}`}
                      className={`note-link-hit${rect.kind === "file" ? " file" : ""}`}
                      title={
                        rect.kind === "file"
                          ? `${rect.value}（单击打开，右键更多）`
                          : `${rect.value}（点击打开）`
                      }
                      style={{
                        left: rect.left,
                        top: rect.top,
                        width: rect.width,
                        height: rect.height,
                      }}
                      onClick={(event) => {
                        if (rect.kind !== "file") {
                          openLink(rect.value);
                          return;
                        }
                        onFileClick(event, refOf(rect));
                      }}
                      onContextMenu={(event) => {
                        if (rect.kind === "file") onFileMenu(event, refOf(rect));
                      }}
                    />
                  ))}
                </div>
              ) : null}
            </div>
            {images.length ? (
              <div className="note-images">
                <span className="note-images-label">图片</span>
                {images.map((token) => (
                  <button
                    key={token}
                    className="note-thumb"
                    title={`查看 ${token}`}
                    onClick={() => openImage(token)}
                  >
                    <img src={assetUrl(token)} alt="" draggable={false} />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="note-preview" ref={previewBoxRef}>
            {renderMarkdown(text, markContext, fileStats, fileActions)}
          </div>
        )}
      </div>
      <div className="note-foot">
        <span>{editing ? "Markdown · 双击任务可再次打开" : "预览"}</span>
        <span className="note-foot-right">
          {filePaths.length ? (
            <span className={`note-file-status${missingFiles ? " bad" : ""}`}>
              {missingFiles
                ? `${filePaths.length} 个文件，${missingFiles} 个找不到`
                : `文件 ${filePaths.length} 个 · 单击打开`}
            </span>
          ) : null}
          <span className="note-status">{status}</span>
        </span>
      </div>
      {error ? <div className="note-error">{error}</div> : null}
      {addMenu ? (
        <div
          className="note-menu file-add-menu no-drag"
          style={menuPosition(addMenu.x, addMenu.y, 244, 168)}
        >
          <button className="note-menu-item" onClick={() => void pickFiles()}>
            <span className="note-menu-ico">📄</span>选择文件…
            <span className="note-menu-key">可多选</span>
          </button>
          <button className="note-menu-item" onClick={() => void pickFolder()}>
            <span className="note-menu-ico">📁</span>选择文件夹…
          </button>
          <div className="note-menu-sep" />
          <div className="note-menu-note">
            也可以 Ctrl+V 粘贴文件或路径，或把文件直接拖进便签
          </div>
        </div>
      ) : null}
      {ctxMenu ? (
        <div
          className="note-menu file-ctx-menu no-drag"
          style={menuPosition(ctxMenu.x, ctxMenu.y, 200, 176)}
        >
          <button
            className="note-menu-item hot"
            disabled={Boolean(ctxMenu.stat && !ctxMenu.stat.exists)}
            title={ctxMenu.stat && !ctxMenu.stat.exists ? "文件不在了，先重新定位" : ""}
            onClick={() => {
              const ref = ctxMenu.ref;
              setCtxMenu(null);
              void openFileRef(ref);
            }}
          >
            <span className="note-menu-ico">{fileInfo(ctxMenu.ref.path).isDir ? "📁" : "📄"}</span>
            {fileInfo(ctxMenu.ref.path).isDir ? "打开文件夹" : "打开文件"}
            <span className="note-menu-key">Enter</span>
          </button>
          {fileInfo(ctxMenu.ref.path).isDir ? null : (
            <button
              className="note-menu-item"
              onClick={() => void showInFolder(ctxMenu.ref)}
            >
              打开所在文件夹
            </button>
          )}
          <button className="note-menu-item" onClick={() => void copyFilePath(ctxMenu.ref)}>
            复制完整路径
          </button>
          <button className="note-menu-item" onClick={() => void relinkFile(ctxMenu.ref)}>
            重新定位…
          </button>
          <div className="note-menu-sep" />
          <button
            className="note-menu-item danger"
            onClick={() => removeFileRef(ctxMenu.ref)}
          >
            移除链接
          </button>
        </div>
      ) : null}
      {dueOpen ? (
        <>
          <div className="note-due-mask" onClick={() => setDueOpen(false)} />
          <div className="note-due-pop">
            <div className="note-due-title">预期完成时间</div>
            <input
              className="note-due-date"
              type="date"
              autoFocus
              value={dueDraft}
              onChange={(event) => setDueDraft(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") void saveDue(dueDraft);
                if (event.key === "Escape") setDueOpen(false);
              }}
            />
            <div className="note-due-quick">
              <button onClick={() => void saveDue(dayOf(new Date()))}>今天</button>
              <button onClick={() => void saveDue(offsetDay(1))}>明天</button>
              <button onClick={() => void saveDue(nextMonday())}>下周一</button>
              <button onClick={() => void saveDue("")}>清除</button>
            </div>
            <div className="note-due-actions">
              <button className="ghost" onClick={() => setDueOpen(false)}>取消</button>
              <button className="primary" onClick={() => void saveDue(dueDraft)}>确定</button>
            </div>
          </div>
        </>
      ) : null}
      <div className="note-grip-e no-drag" onPointerDown={startResize("e")} />
      <div className="note-grip-s no-drag" onPointerDown={startResize("s")} />
    </div>
  );
}
