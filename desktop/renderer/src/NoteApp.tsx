import { useEffect, useRef, useState } from "react";
import type { ClipboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { invoke } from "./api";
import type { Item, State } from "./types";
import "./note.css";

type Note = {
  id: string;
  title: string;
  text: string;
  pinned: boolean;
  pos: string;
  size: string;
};

const NOTE_HASH = window.location.hash.replace(/^#note\//, "");
const INITIAL_ID = decodeURIComponent(NOTE_HASH.split("?")[0]);
const START_PREVIEW = NOTE_HASH.includes("preview=1");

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

const LINK_RE = /https?:\/\/[^\s<>"']+/g;

function linkTokens(text: string): string[] {
  const found: string[] = [];
  LINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_RE.exec(text)) !== null) {
    // 句末标点不算链接的一部分
    const clean = match[0].replace(/[.,;:!?)\]}'"，。；：！？）】」』]+$/, "");
    if (clean && !found.includes(clean)) found.push(clean);
  }
  return found;
}

function openLink(url: string) {
  void window.todoApi?.openExternal(url);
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

function inlineNodes(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(!\[[^\]]*\]\(([^)]+)\))|(\*\*([^*]+)\*\*)|(`([^`]+)`)|((?:https?:\/\/)[^\s]+)/g;
  let last = 0;
  let index = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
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
      nodes.push(<strong key={key}>{match[4]}</strong>);
    } else if (match[5]) {
      nodes.push(<code key={key}>{match[6]}</code>);
    } else if (match[7]) {
      const url = match[7];
      nodes.push(
        <a
          key={key}
          href={url}
          onClick={(event) => {
            event.preventDefault();
            window.todoApi?.openExternal(url);
          }}
        >
          {url}
        </a>
      );
    }
    last = pattern.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function renderMarkdown(text: string): ReactNode {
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
      const content = inlineNodes(heading[2]);
      const id = `h-${key++}`;
      if (level === 1) nodes.push(<h1 key={id}>{content}</h1>);
      else if (level === 2) nodes.push(<h2 key={id}>{content}</h2>);
      else nodes.push(<h3 key={id}>{content}</h3>);
      continue;
    }
    const bullet = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (bullet) {
      listItems.push(<li key={`li-${key++}`}>{inlineNodes(bullet[2])}</li>);
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushList();
      nodes.push(<blockquote key={`q-${key++}`}>{inlineNodes(quote[1])}</blockquote>);
      continue;
    }
    flushList();
    nodes.push(<p key={`p-${key++}`}>{inlineNodes(line)}</p>);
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
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const textRef = useRef("");
  const pinnedRef = useRef(false);
  const noteIdRef = useRef(INITIAL_ID);
  const previewRef = useRef(START_PREVIEW);
  const saveTimer = useRef(0);
  const loadedRef = useRef(false);

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  useEffect(() => {
    pinnedRef.current = pinned;
  }, [pinned]);

  // 预热窗被复用时会发 note:activate，切到新的任务 id（不重载页面）
  function applyActivation(payload: { id: string; preview?: boolean } | null) {
    if (!payload || !payload.id || payload.id === noteIdRef.current) return;
    window.clearTimeout(saveTimer.current);
    const prev = noteIdRef.current;
    const switchTo = () => {
      previewRef.current = Boolean(payload.preview);
      noteIdRef.current = payload.id;
      setNoteId(payload.id);
    };
    if (loadedRef.current) {
      invoke("set_note", prev, textRef.current).finally(switchTo);
    } else {
      switchTo();
    }
  }

  useEffect(() => {
    window.todoApi?.onStateChanged((next) => {
      const item = findItem(next, noteIdRef.current);
      if (item) setTitle(item.text);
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
        setEditing(!previewRef.current);
      })
      .catch((err) => {
        if (alive) setError(`加载便签失败：${(err as Error).message}`);
      });
    return () => {
      alive = false;
    };
  }, [noteId]);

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

  async function togglePin() {
    const next = !pinned;
    setPinned(next);
    try {
      await invoke("set_note_meta", noteIdRef.current, { pinned: next });
    } catch (err) {
      setError(`保存钉住状态失败：${(err as Error).message}`);
    }
  }

  function insertTokenAtCursor(token: string) {
    const area = areaRef.current;
    let nextText;
    if (editing && area) {
      const start = area.selectionStart;
      const end = area.selectionEnd;
      nextText = `${text.slice(0, start)}\n![](${token})\n${text.slice(end)}`;
    } else {
      nextText = `${text}${text && !text.endsWith("\n") ? "\n" : ""}![](${token})\n`;
      setEditing(true);
    }
    setText(nextText);
    scheduleSave(nextText);
    window.setTimeout(() => areaRef.current?.focus(), 30);
  }

  async function pickImage() {
    const token = await window.todoApi?.pickNoteImage();
    if (!token) return;
    insertTokenAtCursor(token);
  }

  async function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(event.clipboardData?.items || []);
    const hasImage = items.some(
      (item) => item.kind === "file" && item.type.startsWith("image/")
    );
    if (!hasImage) return;
    event.preventDefault();
    const token = await window.todoApi?.pasteNoteImage();
    if (token) {
      insertTokenAtCursor(token);
    } else {
      setError("剪贴板里的图片没能存下来");
    }
  }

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
      window.todoApi?.resize(start.w + (ev.clientX - start.x), start.h + (ev.clientY - start.y));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  if (!note) {
    return (
      <div className="note-frame">
        <div className="note-loading">{error || "加载便签…"}</div>
      </div>
    );
  }

  const images = imageTokens(text);
  const links = linkTokens(text);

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
      <div className="note-body">
        {editing ? (
          <div className="note-edit">
            <textarea
              ref={areaRef}
              className="note-text"
              value={text}
              spellCheck={false}
              onChange={(event) => changeText(event.target.value)}
              onPaste={onPaste}
              placeholder="写点什么… 支持 **粗体**、`代码`、- 列表、![](图片)"
            />
            {links.length ? (
              <div className="note-links">
                <span className="note-links-label">链接</span>
                {links.map((url) => (
                  <button
                    key={url}
                    className="note-link"
                    title={url}
                    onClick={() => openLink(url)}
                  >
                    {url.length > 52
                      ? `${url.slice(0, 40)}…${url.slice(-8)}`
                      : url}
                  </button>
                ))}
              </div>
            ) : null}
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
          <div className="note-preview">{renderMarkdown(text)}</div>
        )}
      </div>
      <div className="note-foot">
        <span>{editing ? "Markdown · 双击任务可再次打开" : "预览"}</span>
        <span className="note-status">{status}</span>
        <div className="note-grip no-drag" onPointerDown={onGripDown} />
      </div>
      {error ? <div className="note-error">{error}</div> : null}
    </div>
  );
}
