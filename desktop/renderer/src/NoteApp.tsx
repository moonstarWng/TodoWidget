import { useEffect, useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { invoke, notifyReady } from "./api";
import { dayOf, dueInfo, fmtStamp, nextMonday, offsetDay } from "./dates";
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
 * 算出编辑框里每条链接在屏幕上的矩形，用于盖一层可点击区域（文字还是原生 textarea）
 * @param area 编辑框
 * @param text 当前正文
 */
function measureLinkRects(area: HTMLTextAreaElement, text: string) {
  const out: Array<{ url: string; left: number; top: number; width: number; height: number }> = [];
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

  const pattern = /https?:\/\/[^\s<>"']+/g;
  const spans: Array<{ url: string; span: HTMLSpanElement }> = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) {
      mirror.appendChild(document.createTextNode(text.slice(last, match.index)));
    }
    const raw = match[0];
    const clean = raw.replace(/[.,;:!?)\]}'"，。；：！？）】」』]+$/, "");
    const span = document.createElement("span");
    // 镜子里的文字必须和编辑框完全一致，宽度才对得上
    span.textContent = clean;
    mirror.appendChild(span);
    if (clean.length < raw.length) {
      mirror.appendChild(document.createTextNode(raw.slice(clean.length)));
    }
    spans.push({ url: clean, span });
    last = match.index + raw.length;
  }
  if (!spans.length) return out;
  if (last < text.length) {
    mirror.appendChild(document.createTextNode(text.slice(last)));
  }

  document.body.appendChild(mirror);
  const base = mirror.getBoundingClientRect();
  for (const item of spans) {
    if (!item.url) continue;
    for (const rect of Array.from(item.span.getClientRects())) {
      out.push({
        url: item.url,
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

function inlineNodes(text: string, mark?: MarkContext): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(!\[[^\]]*\]\(([^)]+)\))|(\*\*([^*]+)\*\*)|(`([^`]+)`)|((?:https?:\/\/)[^\s]+)/g;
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
    }
    last = pattern.lastIndex;
  }
  if (last < text.length) nodes.push(...markedNodes(text.slice(last), mark));
  return nodes;
}

function renderMarkdown(text: string, mark?: MarkContext): ReactNode {
  const lines = text.split(/\r?\n/);
  const nodes: ReactNode[] = [];
  let codeLines: string[] = [];
  let inCode = false;
  let listItems: ReactNode[] = [];
  let key = 0;

  const flushList = () => {
    if (!listItems.length) return;
    nodes.push(<ul key={`list-${key++}`}>{listItems}</ul>);
    listItems = [];
  };

  for (const line of lines) {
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
      const content = inlineNodes(heading[2], mark);
      const id = `h-${key++}`;
      if (level === 1) nodes.push(<h1 key={id}>{content}</h1>);
      else if (level === 2) nodes.push(<h2 key={id}>{content}</h2>);
      else nodes.push(<h3 key={id}>{content}</h3>);
      continue;
    }
    const bullet = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (bullet) {
      listItems.push(<li key={`li-${key++}`}>{inlineNodes(bullet[2], mark)}</li>);
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushList();
      nodes.push(<blockquote key={`q-${key++}`}>{inlineNodes(quote[1], mark)}</blockquote>);
      continue;
    }
    flushList();
    nodes.push(<p key={`p-${key++}`}>{inlineNodes(line, mark)}</p>);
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
  const [linkRects, setLinkRects] = useState<Array<{ url: string; left: number; top: number; width: number; height: number }>>([]);
  const [findRects, setFindRects] = useState<Array<{ left: number; top: number; width: number; height: number; current: boolean }>>([]);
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
    // 资源管理器里复制文件时，有的情况只给出 Files
    if (Array.from(data.types || []).includes("Files")) return true;
    // 复制图片文件后只剩一段路径文本，交给主进程去截图/拷文件
    const text = (data.getData("text/plain") || "").trim();
    return !/[\r\n]/.test(text) && /\.(png|jpe?g|gif|webp|bmp)$/i.test(text);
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
    if (!clipboardHasImage(event.clipboardData)) return;
    event.preventDefault();
    await pasteClipboardImage();
  }

  // 预览态也能直接粘截图：窗口上兜一次 paste，只有剪贴板是图片时才接管
  useEffect(() => {
    if (editing) return;
    const onWindowPaste = (event: Event) => {
      const data = (event as Event & { clipboardData?: DataTransfer | null }).clipboardData;
      if (!clipboardHasImage(data ?? null)) return;
      event.preventDefault();
      void pasteClipboardImage();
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

  return (
    <div className="note-frame">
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
                      key={`${rect.url}-${index}`}
                      className="note-link-hit"
                      title={`${rect.url}（点击打开）`}
                      style={{
                        left: rect.left,
                        top: rect.top,
                        width: rect.width,
                        height: rect.height,
                      }}
                      onClick={() => openLink(rect.url)}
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
            {renderMarkdown(text, markContext)}
          </div>
        )}
      </div>
      <div className="note-foot">
        <span>{editing ? "Markdown · 双击任务可再次打开" : "预览"}</span>
        <span className="note-status">{status}</span>
      </div>
      {error ? <div className="note-error">{error}</div> : null}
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
