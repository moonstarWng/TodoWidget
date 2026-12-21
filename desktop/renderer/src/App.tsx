import { useEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  JSX,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { invoke, loadState } from "./api";
import { dayOf, dueInfo, nextMonday, offsetDay, pad } from "./dates";
import { applyPalette } from "./palette";
import type { Item, ListInfo, NativeMenuItem, SearchHit, Skin, State } from "./types";

type MenuItem = {
  label?: string;
  separator?: boolean;
  danger?: boolean;
  checked?: boolean;
  disabled?: boolean;
  action?: () => void;
};

type DialogState =
  | { kind: "prompt"; title: string; value: string; onOk: (value: string) => void }
  | { kind: "date"; title: string; value: string; onOk: (value: string) => void }
  | { kind: "confirm"; message: string; onOk: () => void }
  | { kind: "review"; itemId: string; title: string; count: number };

type Group = {
  kind: "day" | "month" | "year";
  key: string;
  items: Item[];
  children: Group[];
};

type RowMeta = {
  id: string;
  parentId: string;
  underIndex: number;
  depth: number;
  hasKids: boolean;
  item: Item;
};

type DropTarget = { id: string; mode: "before" | "after" | "inside" };

function currentList(state: State): ListInfo {
  return state.lists.find((l) => l.id === state.current) || state.lists[0];
}

function leafCount(item: Item) {
  return item.leaf ? `${item.leaf[0]}/${item.leaf[1]}` : "";
}

function pinnedFirst(items: Item[]) {
  return [...items.filter((i) => i.pinned), ...items.filter((i) => !i.pinned)];
}

function itemTime(item: Item, tab: "pending" | "done") {
  if (tab === "done") return item.completed || item.created || "";
  return item.created || "";
}

function orderedRoots(items: Item[], mode: string, tab: "pending" | "done") {
  const pinned = items.filter((i) => i.pinned);
  const normal = items.filter((i) => !i.pinned);
  if (mode === "time") {
    normal.sort((a, b) => {
      const left = itemTime(a, tab);
      const right = itemTime(b, tab);
      return tab === "done"
        ? right.localeCompare(left)
        : left.localeCompare(right);
    });
  }
  return [...pinned, ...normal];
}

function fmtDay(day: string) {
  if (!day) return "未知日期";
  const today = dayOf(new Date());
  const yesterday = dayOf(new Date(Date.now() - 86400000));
  if (day === today) return `今天 · ${day.slice(5)}`;
  if (day === yesterday) return `昨天 · ${day.slice(5)}`;
  return day;
}

/**
 * 子树里有多少个超期任务（不含自己），给父级分组显示红点数字
 * @param item 父级任务
 * @param today 今天的 YYYY-MM-DD
 */
function subtreeOverdue(item: Item, today: string): number {
  const walk = (items: Item[]): number =>
    items.reduce((total, child) => {
      const late = !child.done && Boolean(child.due) && child.due < today;
      return total + (late ? 1 : 0) + walk(child.children);
    }, 0);
  return walk(item.children);
}

/** 当前清单里超期的任务总数 */
function listOverdue(items: Item[], today: string): number {
  const walk = (nodes: Item[]): number =>
    nodes.reduce((total, item) => {
      const late = !item.done && Boolean(item.due) && item.due < today;
      return total + (late ? 1 : 0) + walk(item.children);
    }, 0);
  return walk(items);
}

function buildGroups(items: Item[]): Group[] {
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const thisYear = String(now.getFullYear());
  const tree: Group[] = [];
  const child = (pool: Group[], kind: Group["kind"], key: string) => {
    let node = pool.find((n) => n.kind === kind && n.key === key);
    if (!node) {
      node = { kind, key, items: [], children: [] };
      pool.push(node);
    }
    return node;
  };
  for (const item of items) {
    const raw = (item.completed || item.created || "").slice(0, 10);
    if (raw.length < 10) {
      child(tree, "day", "未知").items.push(item);
      continue;
    }
    const month = raw.slice(0, 7);
    const year = raw.slice(0, 4);
    if (month === thisMonth) {
      child(tree, "day", raw).items.push(item);
    } else if (year === thisYear) {
      const monthNode = child(tree, "month", month);
      child(monthNode.children, "day", raw).items.push(item);
    } else {
      const yearNode = child(tree, "year", year);
      const monthNode = child(yearNode.children, "month", month);
      child(monthNode.children, "day", raw).items.push(item);
    }
  }
  return tree;
}

function groupCount(node: Group): number {
  return node.items.length
    + node.children.reduce((total, child) => total + groupCount(child), 0);
}

function groupLabel(node: Group) {
  return node.kind === "day" ? fmtDay(node.key === "未知" ? "" : node.key) : node.key;
}

function cssGradientAngle(angle?: string) {
  if (angle === "horizontal") return "90deg";
  if (angle === "diagonal") return "135deg";
  return "180deg";
}

/**
 * #rrggbb -> rgba(r,g,b,a)，透明的液态玻璃要用带 alpha 的颜色
 * @param hex 颜色
 * @param alpha 透明度 0~1
 */
function hexToRgba(hex: string, alpha: number): string {
  const text = String(hex || "").replace("#", "");
  const full = text.length === 3 ? text.split("").map((c) => c + c).join("") : text;
  const value = Number.parseInt(full.slice(0, 6) || "000000", 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

type RowProps = {
  item: Item;
  depth: number;
  today: string;
  editing: string | null;
  selected: string | null;
  onToggle: (id: string) => void;
  onOpen: (id: string, open: boolean) => void;
  onStartEdit: (id: string) => void;
  onCommitEdit: (id: string, text: string) => void;
  onCancelEdit: () => void;
  onSelect: (id: string) => void;
  onRowClick: (id: string) => void;
  onContext: (event: ReactMouseEvent, id: string) => void;
  onOpenNote: (id: string) => void;
  onReview: (id: string) => void;
  dragId: string | null;
  dropTarget: DropTarget | null;
  onRowPointerDown: (event: ReactPointerEvent<HTMLDivElement>, id: string) => void;
};

function Row(props: RowProps) {
  const { item, depth, editing } = props;
  const hasKids = item.children.length > 0;
  const due = dueInfo(item, props.today);
  const lateKids = hasKids && !item.done ? subtreeOverdue(item, props.today) : 0;
  const classes = ["row"];
  if (hasKids) classes.push("group");
  if (item.done) classes.push("done");
  if (item.id === props.selected) classes.push("selected");
  if (item.id === props.dragId) classes.push("dragging");
  if (props.dropTarget && props.dropTarget.id === item.id) {
    classes.push(`drop-${props.dropTarget.mode}`);
  }
  return (
    <div
      className={classes.join(" ")}
      data-id={item.id}
      style={{ "--depth": depth } as CSSProperties}
      onClick={() => props.onRowClick(item.id)}
      onPointerDown={(event) => props.onRowPointerDown(event, item.id)}
      onDoubleClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, input, textarea, .edit, .box, .chev")) return;
        event.stopPropagation();
        props.onOpenNote(item.id);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onSelect(item.id);
        props.onContext(event, item.id);
      }}
    >
      <button
        className={`chev${hasKids ? (item.open ? " open" : "") : " blank"}`}
        onClick={(event) => {
          event.stopPropagation();
          if (hasKids) props.onOpen(item.id, !item.open);
        }}
        tabIndex={-1}
      />
      <button
        className={`box${item.done ? " on" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          props.onToggle(item.id);
        }}
        tabIndex={-1}
      />
      {editing === item.id ? (
        <input
          className="edit"
          autoFocus
          defaultValue={item.text}
          maxLength={200}
          onClick={(event) => event.stopPropagation()}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") {
              props.onCommitEdit(item.id, event.currentTarget.value);
            } else if (event.key === "Escape") {
              props.onCancelEdit();
            }
          }}
          onBlur={(event) => props.onCommitEdit(item.id, event.currentTarget.value)}
        />
      ) : (
        <span className="text-wrap">
          <span className="text">{item.text}</span>
          {item.note ? <span className="note" title="有便签">✎</span> : null}
        </span>
      )}
      {item.creator === "ai" ? <span className="ai-tag" title="AI 创建">AI</span> : null}
      {item.pending_review ? (
        <button
          className="review-badge"
          title={`${item.review_count} 项 AI 完成待审阅，点击审阅`}
          onClick={(event) => {
            event.stopPropagation();
            props.onReview(item.id);
          }}
        >
          待审{item.review_count > 1 ? ` ${item.review_count}` : ""}
        </button>
      ) : null}
      {item.pinned ? <span className="pin" title="置顶">📌</span> : null}
      {due ? (
        <span
          className={`due ${due.kind}`}
          title={`预期完成：${item.due}`}
        >
          {due.label}
        </span>
      ) : null}
      {lateKids ? (
        <span className="due-count" title={`${lateKids} 项子任务超期`}>
          {lateKids}
        </span>
      ) : null}
      {hasKids ? <span className="leaf">{leafCount(item)}</span> : null}
    </div>
  );
}

function TreeItem(props: RowProps): JSX.Element {
  return (
    <>
      <Row {...props} />
      {props.item.open
        ? pinnedFirst(props.item.children).map((child) => (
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

/**
 * 把命中的关键词包成高亮片段（大小写不敏感，支持一段文字里多次命中）
 * @param text 原始文字
 * @param query 关键词
 */
function highlightText(text: string, query: string): JSX.Element {
  const keyword = query.trim();
  if (!keyword) return <>{text}</>;
  const lowerText = text.toLowerCase();
  const lowerQuery = keyword.toLowerCase();
  const nodes: JSX.Element[] = [];
  let from = 0;
  let key = 0;
  let index = lowerText.indexOf(lowerQuery, from);
  while (index >= 0) {
    if (index > from) nodes.push(<span key={key++}>{text.slice(from, index)}</span>);
    nodes.push(
      <span className="mark" key={key++}>
        {text.slice(index, index + keyword.length)}
      </span>
    );
    from = index + keyword.length;
    index = lowerText.indexOf(lowerQuery, from);
  }
  if (from < text.length) nodes.push(<span key={key++}>{text.slice(from)}</span>);
  return <>{nodes}</>;
}

type HitRowProps = {
  hit: SearchHit;
  query: string;
  today: string;
  current: boolean;
  selected: boolean;
  onPick: (hit: SearchHit) => void;
  onToggle: (id: string) => void;
  onOpenNote: (id: string) => void;
  onContext: (event: ReactMouseEvent, id: string) => void;
  onReview: (id: string) => void;
};

/**
 * 搜索结果行：拍平显示（不带缩进和展开箭头），
 * 第二行灰字给出父级路径；便签命中时后面接一段带高亮的原文摘要。
 * @param props 搜索结果、当前项/选中状态和行操作回调
 */
function HitRow(props: HitRowProps): JSX.Element {
  const { hit, query } = props;
  const classes = ["row", "hit"];
  if (hit.done) classes.push("done");
  if (props.current) classes.push("current");
  if (props.selected) classes.push("selected");
  const crumb = hit.path.join(" › ");
  const due = dueInfo(hit, props.today);
  return (
    <div
      className={classes.join(" ")}
      data-search-id={hit.id}
      onClick={() => props.onPick(hit)}
      onDoubleClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, .box")) return;
        event.stopPropagation();
        props.onOpenNote(hit.id);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onPick(hit);
        props.onContext(event, hit.id);
      }}
    >
      <button
        className={`box${hit.done ? " on" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          props.onToggle(hit.id);
        }}
        tabIndex={-1}
      />
      <div className="hit-main">
        <span className="text">{highlightText(hit.text, query)}</span>
        {crumb || hit.note_excerpt ? (
          <div className="crumb">
            {crumb ? <span>{crumb}</span> : null}
            {crumb && hit.note_excerpt ? " " : null}
            {hit.note_excerpt ? (
              <>
                <span className="note-ico">▤</span>{" "}
                {highlightText(hit.note_excerpt, query)}
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      {hit.creator === "ai" ? <span className="ai-tag">AI</span> : null}
      {hit.pending_review ? (
        <button
          className="review-badge"
          title={`${hit.review_count} 项 AI 完成待审阅，点击审阅`}
          onClick={(event) => {
            event.stopPropagation();
            props.onReview(hit.id);
          }}
        >
          待审{hit.review_count > 1 ? ` ${hit.review_count}` : ""}
        </button>
      ) : null}
      {due ? (
        <span className={`due ${due.kind}`} title={`预期完成：${hit.due}`}>
          {due.label}
        </span>
      ) : null}
      {hit.done ? <span className="fold-tag">已完成</span> : null}
    </div>
  );
}

/**
 * 行文字被截断时，悬停一小会儿浮出完整内容
 * 只在 scrollWidth 超出时才弹，没截断的任务不打扰
 */
function RowTextHint(): JSX.Element | null {
  const [hint, setHint] = useState<{
    text: string;
    left: number;
    top: number;
    maxWidth: number;
    above: boolean;
  } | null>(null);
  const timer = useRef(0);
  const current = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const hide = () => {
      window.clearTimeout(timer.current);
      current.current = null;
      setHint((prev) => (prev ? null : prev));
    };
    const schedule = (el: HTMLElement) => {
      if (el === current.current) return;
      window.clearTimeout(timer.current);
      current.current = el;
      setHint((prev) => (prev ? null : prev));
      timer.current = window.setTimeout(() => {
        if (!el.isConnected || el !== current.current) return;
        // 只有真的被省略号截断才提示，短任务不弹
        if (el.scrollWidth <= el.clientWidth + 1) return;
        const text = (el.textContent || "").trim();
        if (!text) return;
        const rect = el.getBoundingClientRect();
        const maxWidth = Math.min(360, window.innerWidth - 16);
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - maxWidth - 8));
        // 任务最多 200 字，这里按最宽 360px 估个高度，决定放下方还是上方
        const lines = Math.ceil((text.length * 12.5) / (maxWidth - 18));
        const estimate = Math.min(140, lines * 18 + 12);
        const below = rect.bottom + 6;
        const above = below + estimate > window.innerHeight - 8;
        setHint({
          text,
          left,
          top: above ? rect.top - 6 : below,
          maxWidth,
          above,
        });
      }, 260);
    };
    const onOver = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const el = target?.closest<HTMLElement>(".rows .row .text") || null;
      if (!el) {
        hide();
        return;
      }
      schedule(el);
    };
    document.addEventListener("mouseover", onOver);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener("mouseover", onOver);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  if (!hint) return null;
  return (
    <div
      className={`row-hint${hint.above ? " above" : ""}`}
      style={{ left: hint.left, top: hint.top, maxWidth: hint.maxWidth }}
      role="tooltip"
    >
      {hint.text}
    </div>
  );
}

type DoneGroupProps = {
  node: Group;
  depth: number;
  rowProps: Omit<RowProps, "item" | "depth">;
  openMap: Record<string, boolean>;
  onToggle: (key: string, open: boolean) => void;
};

function DoneGroup(props: DoneGroupProps): JSX.Element {
  const { node, depth, rowProps, openMap } = props;
  const key = `${node.kind}:${node.key}`;
  const fallback = node.kind === "day";
  const open = key in openMap ? openMap[key] : fallback;
  return (
    <>
      <div
        className="gsep"
        style={{ "--depth": depth } as CSSProperties}
        onClick={() => props.onToggle(key, !open)}
      >
        <span className={`chev${open ? " open" : ""}`} />
        <span className="gname">{groupLabel(node)}</span>
        <span className="gcount">{groupCount(node)}</span>
      </div>
      {open ? (
        <>
          {node.items.map((item) => (
            <TreeItem
              {...rowProps}
              key={item.id}
              item={item}
              depth={depth + 1}
            />
          ))}
          {node.children.map((child) => (
            <DoneGroup
              {...props}
              key={`${child.kind}:${child.key}`}
              node={child}
              depth={depth + 1}
            />
          ))}
        </>
      ) : null}
    </>
  );
}

const FOLDED_EFFECTS = ["marquee", "breathe", "typewriter", "fade"] as const;
type FoldedEffect = (typeof FOLDED_EFFECTS)[number];

/** 配置里启用的收起文字动画（未知值忽略） */
function foldedEffectsOf(conf: Record<string, unknown>): FoldedEffect[] {
  const raw = conf.folded_effects;
  if (!Array.isArray(raw)) return [];
  return FOLDED_EFFECTS.filter((effect) => raw.includes(effect));
}

/** 收起横条显示的文字，留空回落到「待办清单」 */
function foldedLabelOf(conf: Record<string, unknown>): string {
  const text = typeof conf.folded_text === "string" ? conf.folded_text.trim() : "";
  return text || "待办清单";
}

/**
 * 打字机效果：逐字写出再逐字删掉，循环播放
 * @param text 要显示的完整文字
 * @param enabled 是否启用
 */
function useTypedText(text: string, enabled: boolean): string {
  const [shown, setShown] = useState(enabled ? "" : text);
  useEffect(() => {
    if (!enabled) {
      setShown(text);
      return undefined;
    }
    let alive = true;
    let timer = 0;
    let length = 0;
    let growing = true;
    const tick = () => {
      if (!alive) return;
      length += growing ? 1 : -1;
      if (growing && length >= text.length) {
        length = text.length;
        growing = false;
        timer = window.setTimeout(tick, 2000);
      } else if (!growing && length <= 0) {
        length = 0;
        growing = true;
        timer = window.setTimeout(tick, 700);
      } else {
        timer = window.setTimeout(tick, growing ? 120 : 55);
      }
      setShown(text.slice(0, length));
    };
    setShown("");
    timer = window.setTimeout(tick, 300);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [text, enabled]);
  return enabled ? shown : text;
}

/**
 * 收起横条的自定义文字和叠加动画
 * 跑马灯只在文字真的超出横条宽度时启动，两份文字首尾相接循环滚动。
 */
function FoldedTitle(props: { text: string; effects: FoldedEffect[] }) {
  const { text, effects } = props;
  const marquee = effects.includes("marquee");
  const fade = effects.includes("fade");
  const shown = useTypedText(text, effects.includes("typewriter"));
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const copyRef = useRef<HTMLSpanElement | null>(null);
  const [overflow, setOverflow] = useState(false);

  /**
   * 量一下文字是否超出横条；超出才开跑马灯，否则保持静止
   */
  function measureOverflow() {
    const wrap = wrapRef.current;
    const copy = copyRef.current;
    if (!wrap || !copy) return;
    // 用 getBoundingClientRect 量：inline 元素的 scrollWidth 恒为 0，量不出文字宽度
    setOverflow(copy.getBoundingClientRect().width > wrap.clientWidth + 1);
  }

  useEffect(() => {
    if (!marquee) {
      setOverflow(false);
      return undefined;
    }
    measureOverflow();
    const wrap = wrapRef.current;
    if (!wrap) return undefined;
    const observer = new ResizeObserver(measureOverflow);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [marquee, text]);

  // 打字机逐字变化时文字宽度也变了，重新判断要不要滚动
  useEffect(() => {
    if (marquee) measureOverflow();
  }, [marquee, shown]);

  const classes = ["title", "folded-title"];
  for (const effect of effects) classes.push(`effect-${effect}`);
  if (marquee && overflow) classes.push("scrolling");

  return (
    <span ref={wrapRef} className={classes.join(" ")}>
      <span className="folded-track" key={fade ? text : "static"}>
        <span ref={copyRef} className="folded-copy">{shown}</span>
        {marquee && overflow ? (
          <span className="folded-copy" aria-hidden="true">{shown}</span>
        ) : null}
      </span>
    </span>
  );
}

/**
 * 收起状态下横条需要多宽：按顶栏实际内容量出来，
 * 和老版 folded_width() 一样不留一大片空白。
 * 文字宽度用真实 DOM 量（canvas 量出来的和排版会有零点几像素差，偶尔就出省略号）。
 * @param label 收起后显示的文字
 * @param marquee 是否启用了跑马灯（超长文字给一个固定宽度去滚动）
 */
function foldedBarWidth(label: string, marquee: boolean): number {
  // 兜底给足余量: 量不到顶栏(比如数据还没回来、只渲染占位)时也不能把窗口缩太窄,
  // 否则右侧那个 ▾ 展开按钮会被挤出可视区, 收起后就再也点不开了。
  const bar = document.querySelector<HTMLElement>(".titlebar");
  if (!bar) return 220;
  const dot = bar.querySelector<HTMLElement>(".dot");
  const btn = bar.querySelector<HTMLElement>(".title-btn");
  const fold = bar.querySelector<HTMLElement>(".fold");
  const title = bar.querySelector<HTMLElement>(".title");
  if (!dot || !btn || !fold || !title) return 220;
  const barStyle = getComputedStyle(bar);
  const btnStyle = getComputedStyle(btn);
  const titleStyle = getComputedStyle(title);
  const gap = parseFloat(barStyle.columnGap || "6") || 6;

  const ruler = document.createElement("span");
  ruler.textContent = label;
  ruler.style.position = "absolute";
  ruler.style.left = "-9999px";
  ruler.style.top = "0";
  ruler.style.visibility = "hidden";
  ruler.style.whiteSpace = "nowrap";
  ruler.style.fontStyle = titleStyle.fontStyle;
  ruler.style.fontWeight = titleStyle.fontWeight;
  ruler.style.fontSize = titleStyle.fontSize;
  ruler.style.fontFamily = titleStyle.fontFamily;
  ruler.style.letterSpacing = titleStyle.letterSpacing;
  bar.appendChild(ruler);
  const textWidth = ruler.getBoundingClientRect().width;
  ruler.remove();

  const total =
    (parseFloat(barStyle.paddingLeft) || 0)
    + dot.offsetWidth
    + gap
    + (parseFloat(btnStyle.paddingLeft) || 0)
    + textWidth
    + (parseFloat(btnStyle.paddingRight) || 0)
    + gap
    + fold.offsetWidth
    + (parseFloat(barStyle.paddingRight) || 0);
  // 多留 6px 余量，避免亚像素/字体回退让最后一个字被省略
  const natural = Math.ceil(total) + 6;
  if (!marquee) return natural;
  // 跑马灯需要一点可视宽度；文字本来就短就按内容宽，长文字固定成 260 滚动
  return Math.min(Math.max(natural, 180), 260);
}

export default function App() {
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<"pending" | "done">("pending");
  const [folded, setFolded] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [dialogValue, setDialogValue] = useState("");
  const [toast, setToast] = useState("");
  const [doneOpen, setDoneOpen] = useState<Record<string, boolean>>({});
  const toastTimer = useRef(0);
  const rowsRef = useRef<HTMLDivElement | null>(null);
  const layoutRef = useRef<Map<string, RowMeta>>(new Map());
  const dragRef = useRef<{ id: string; active: boolean; startX: number; startY: number } | null>(null);
  const dropRef = useRef<DropTarget | null>(null);
  const lastClickRef = useRef<{ id: string; time: number } | null>(null);
  const nativeMenuActions = useRef(new Map<string, () => void>());
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTargetState] = useState<DropTarget | null>(null);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [imageSizes, setImageSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [today, setToday] = useState(dayOf(new Date()));
  // 搜索栏: 打开状态、关键词、命中和当前定位项
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searchEcho, setSearchEcho] = useState("");
  const [searchCurrent, setSearchCurrent] = useState<string | null>(null);
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchTimer = useRef(0);
  const searchSeq = useRef(0);
  const searchComposing = useRef(false);
  const searchListId = useRef("");

  // 窗口内容区大小: 图片皮肤按 cover 裁切要用
  useEffect(() => {
    const update = () => {
      setFrameSize({
        width: Math.max(1, window.innerWidth - 48),
        height: Math.max(1, window.innerHeight - 48),
      });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // 跨天 / 窗口重新获得焦点时刷新“今天”，超期标记才不会是昨天的
  useEffect(() => {
    const tick = () => setToday(dayOf(new Date()));
    const timer = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);

  const imageSkinUrl = (() => {
    const skinInfo = state?.palette?.skin as { mode?: string; url?: string } | null | undefined;
    return skinInfo && skinInfo.mode === "image" && skinInfo.url ? skinInfo.url : "";
  })();

  const foldedLabel = foldedLabelOf(state?.conf || {});
  const foldedEffects = foldedEffectsOf(state?.conf || {});
  const marqueeOn = foldedEffects.includes("marquee");
  const foldedEffectsKey = foldedEffects.join(",");

  // 记下底图原始尺寸, cover + zoom 才能算得跟主线一样
  useEffect(() => {
    if (!imageSkinUrl || imageSizes[imageSkinUrl]) return;
    const image = new Image();
    image.onload = () => {
      setImageSizes((prev) => ({
        ...prev,
        [imageSkinUrl]: { width: image.naturalWidth, height: image.naturalHeight },
      }));
    };
    image.src = imageSkinUrl;
  }, [imageSkinUrl, imageSizes]);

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
      } catch {
        if (!alive) return;
        // 后端还在后台启动, 先把窗口显示出来
        setError("正在启动…");
        timer = window.setTimeout(boot, 1500);
      }
    };
    boot();
    window.todoApi?.onFolded((value) => setFolded(value));
    window.todoApi?.onStateChanged((next) => {
      setState(next);
      applyPalette(next.palette);
      setError("");
    });
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!dialog) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setDialog(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog]);

  // Ctrl+F 打开搜索栏：折叠状态下先把窗口展开
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") return;
      if (dialog) return;
      event.preventDefault();
      if (folded) void unfoldForSearch();
      setSearchOpen(true);
      setSearchFocusTick((tick) => tick + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, folded]);

  // 点了命中行以后焦点不在输入框里，Esc 也要能关搜索
  useEffect(() => {
    if (!searchOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || dialog) return;
      const target = event.target as HTMLElement | null;
      if (target && target.closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      closeSearch();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [searchOpen, dialog]);

  // 搜索栏渲染出来以后再聚焦。首帧可能还在 boot 占位，等数据到了再补一次；
  // 按键当下 ref 还是空的，直接 focus 会落空。
  useEffect(() => {
    if (!searchOpen || folded) return;
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, [searchOpen, searchFocusTick, folded, state !== null]);

  // 关键词变化后去后端搜标题 + 便签内容（90ms 防抖，输入快了不重复问）
  useEffect(() => {
    if (!searchOpen) return;
    const keyword = searchQuery.trim();
    if (!keyword) {
      setSearchHits([]);
      setSearchEcho("");
      setSearchCurrent(null);
      return;
    }
    window.clearTimeout(searchTimer.current);
    const seq = ++searchSeq.current;
    // 中文输入法还没上屏时先别搜，等组合结束再发（否则会闪一下拼音的 0 结果）
    const attempt = () => {
      if (searchComposing.current) {
        searchTimer.current = window.setTimeout(attempt, 120);
        return;
      }
      invoke<{ hits: SearchHit[] }>("search_items", keyword)
        .then((result) => {
          if (seq !== searchSeq.current) return;
          const hits = result.hits || [];
          setSearchHits(hits);
          setSearchEcho(keyword);
          setSearchCurrent((prev) =>
            prev && hits.some((hit) => hit.id === prev) ? prev : hits[0]?.id ?? null
          );
        })
        .catch((err) => {
          if (seq !== searchSeq.current) return;
          setSearchHits([]);
          setSearchEcho(keyword);
          setSearchCurrent(null);
          showToast(`搜索失败：${(err as Error).message}`);
        });
    };
    searchTimer.current = window.setTimeout(attempt, 90);
    return () => window.clearTimeout(searchTimer.current);
  }, [searchOpen, searchQuery, state]);

  // 当前定位项变了就滚到可见位置
  useEffect(() => {
    if (!searchOpen || !searchCurrent) return;
    const row = rowsRef.current?.querySelector<HTMLElement>(".row.hit.current");
    if (row) row.scrollIntoView({ block: "nearest" });
  }, [searchCurrent, searchHits, searchOpen]);

  // 切到别的清单就收起搜索，避免结果指向另一个清单
  useEffect(() => {
    if (!state) return;
    if (!searchListId.current) {
      searchListId.current = state.current;
      return;
    }
    if (state.current !== searchListId.current) {
      searchListId.current = state.current;
      closeSearch();
    }
  }, [state?.current]);

  // 系统菜单里点了某一项: 主进程把 id 发回来, 这里执行对应动作
  useEffect(() => {
    window.todoApi?.onMenuAction((id) => {
      const action = nativeMenuActions.current.get(id);
      nativeMenuActions.current.clear();
      action?.();
    });
  }, []);

  useEffect(() => {
    const onPointerDown = () => {
      window.todoApi?.notifyMainClick();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  // 启动时就是收起状态 / 刚切到收起：告诉主进程把窗口收成顶栏那么宽。
  // 必须等数据回来、顶栏真正渲染出来再量; 只依赖 folded 的话, 启动收起时
  // 会在占位界面就量一次(量不到 → 兜底太窄), 之后数据到了也不再重算。
  useEffect(() => {
    if (!folded || !state) return;
    const timer = window.setTimeout(async () => {
      await window.todoApi?.setFolded(true, foldedBarWidth(foldedLabel, marqueeOn));
      // 万一字体回退/亚像素差让标题真的被省略，就按缺的宽度再补一次。
      // 跑马灯是故意让文字超出再滚动的，不用补宽。
      const title = document.querySelector<HTMLElement>(".frame .title");
      const bar = document.querySelector<HTMLElement>(".titlebar");
      if (!marqueeOn && title && bar && title.scrollWidth > title.clientWidth + 1) {
        const extra = title.scrollWidth - title.clientWidth;
        const content = bar.getBoundingClientRect().width;
        void window.todoApi?.setFolded(true, Math.ceil(content + extra + 6));
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [folded, Boolean(state), foldedLabel, marqueeOn, foldedEffectsKey]);

  function showToast(text: string) {
    window.clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = window.setTimeout(() => setToast(""), 1800);
  }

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
      showToast(`操作失败：${(err as Error).message}`);
      return null;
    } finally {
      setBusy(false);
    }
  }

  /**
   * 用系统菜单弹菜单: 不受窗口边界限制
   * @param items 菜单项
   * @param position 固定弹出位置(窗口内坐标); 不传就跟着鼠标
   */
  function openNativeMenu(
    items: MenuItem[],
    position?: { x: number; y: number }
  ) {
    const actions = new Map<string, () => void>();
    nativeMenuActions.current = actions;
    const template: NativeMenuItem[] = [];
    items.forEach((item, index) => {
      if (item.separator) {
        template.push({ type: "separator" });
        return;
      }
      const id = `item${index}`;
      if (item.action) actions.set(id, item.action);
      template.push({
        id,
        label: item.label || "",
        enabled: !item.disabled,
        type: item.checked === undefined ? "normal" : "checkbox",
        checked: Boolean(item.checked),
      });
    });
    void window.todoApi?.popupMenu(template, position);
  }

  function askText(title: string, value: string, onOk: (value: string) => void) {
    setDialogValue(value);
    setDialog({ kind: "prompt", title, value, onOk });
  }

  function askConfirm(message: string, onOk: () => void) {
    setDialog({ kind: "confirm", message, onOk });
  }

  /**
   * 打开「预期完成时间」对话框
   * @param id 任务 id
   */
  function openDueDialog(id: string) {
    const item = itemById(id);
    if (!item) return;
    const due = item.due || "";
    setDialogValue(due);
    setDialog({
      kind: "date",
      title: "预期完成时间",
      value: due,
      onOk: (value) => run("set_due", id, value),
    });
  }

  function submitDialog() {
    if (!dialog) return;
    if (dialog.kind === "date") {
      setDialog(null);
      dialog.onOk(dialogValue);
      return;
    }
    if (dialog.kind === "prompt") {
      const value = dialogValue.trim();
      if (!value) return;
      setDialog(null);
      dialog.onOk(value);
      return;
    }
    if (dialog.kind === "confirm") {
      setDialog(null);
      dialog.onOk();
    }
  }

  async function toggleItem(id: string) {
    await run("toggle_item", id);
  }

  /** 打开 AI 完成任务的审阅对话框 */
  function openReviewDialog(id: string) {
    const item = itemById(id);
    if (!item) return;
    setDialog({
      kind: "review",
      itemId: id,
      title: item.text,
      count: Math.max(1, Number(item.review_count) || 1),
    });
  }

  /** 审阅通过 AI 完成的任务 */
  async function approveReview(id: string) {
    const next = await run("review_approve", id);
    if (next) showToast("已通过");
  }

  /** 驳回 AI 完成的任务并退回未完成 */
  async function rejectReview(id: string) {
    const next = await run("review_reject", id);
    if (next) showToast("已驳回，任务已退回未完成");
  }

  /** 一键通过当前清单里所有待审阅项 */
  async function approveAllReviews() {
    if (!state) return;
    const next = await run("review_approve_all", currentList(state).id);
    if (next) showToast("已全部通过");
  }

  async function setOpen(id: string, open: boolean) {
    await run("set_open", id, open);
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

  /** 删除任务前先弹确认框（右键菜单和 Delete 键共用） */
  function confirmDelete(id: string) {
    const item = itemById(id);
    if (!item) return;
    askConfirm(
      item.children.length
        ? `删除「${item.text}」及它的子项？`
        : `删除「${item.text}」？`,
      () => run("delete_item", id)
    );
  }

  // 选中任务后按 Delete 直接删（正在输入时不抢按键）
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete" || event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target && target.closest("input, textarea, [contenteditable='true']")) return;
      if (!selected || dialog) return;
      event.preventDefault();
      confirmDelete(selected);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, dialog, state]);

  function updateDrop(target: DropTarget | null) {
    dropRef.current = target;
    setDropTargetState(target);
  }

  function subtreeHas(item: Item, targetId: string): boolean {
    if (item.id === targetId) return true;
    return item.children.some((child) => subtreeHas(child, targetId));
  }

  function commitDrop() {
    const drag = dragRef.current;
    const target = dropRef.current;
    if (!drag || !drag.active || !target) return;
    const meta = layoutRef.current.get(target.id);
    if (!meta) return;
    let parentId = meta.parentId;
    let index = meta.underIndex + (target.mode === "after" ? 1 : 0);
    if (target.mode === "inside") {
      parentId = meta.id;
      index = meta.item.children.length;
    }
    run("move_item", drag.id, parentId, index);
  }

  function sortModeFor(target: "pending" | "done"): string {
    const conf = state?.conf || {};
    const value = target === "done" ? conf.sort_mode_done : conf.sort_mode_pending;
    const fallback = target === "done" ? "time" : "manual";
    return String(value || fallback);
  }

  /**
   * 行点击：自己记时间判定双击。
   * 窗口从别的程序激活时的第一次点击不会合成 dblclick，靠自己判更可靠。
   * @param id 任务 id
   */
  function onRowClick(id: string) {
    setSelected(id);
    const now = Date.now();
    const last = lastClickRef.current;
    lastClickRef.current = { id, time: now };
    if (last && last.id === id && now - last.time < 520) {
      lastClickRef.current = null;
      window.todoApi?.openNote(id);
    }
  }

  function onRowPointerDown(event: ReactPointerEvent<HTMLDivElement>, id: string) {
    if (event.button !== 0 || !state) return;
    if (sortModeFor(tab) !== "manual") return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, textarea, .edit, .box, .chev, .note, .pin")) {
      return;
    }
    const item = itemById(id);
    if (!item) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const drag = { id, active: false, startX, startY };
    dragRef.current = drag;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* 某些合成事件不支持捕获，忽略即可 */
    }

    const move = (ev: PointerEvent) => {
      if (!drag.active) {
        if (Math.abs(ev.clientX - startX) < 5 && Math.abs(ev.clientY - startY) < 5) {
          return;
        }
        drag.active = true;
        setDragId(id);
        setSelected(id);
      }
      const box = rowsRef.current;
      if (box) {
        const rect = box.getBoundingClientRect();
        if (ev.clientY < rect.top + 24) box.scrollTop -= 10;
        else if (ev.clientY > rect.bottom - 24) box.scrollTop += 10;
      }
      const under = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const rowEl = under?.closest(".row") as HTMLElement | null;
      const targetId = rowEl?.dataset.id;
      if (!targetId || targetId === id || subtreeHas(item, targetId)) {
        updateDrop(null);
        return;
      }
      const meta = layoutRef.current.get(targetId);
      if (!meta) {
        updateDrop(null);
        return;
      }
      const rect = rowEl.getBoundingClientRect();
      const ratio = (ev.clientY - rect.top) / Math.max(1, rect.height);
      let mode: DropTarget["mode"] = ratio < 0.5 ? "before" : "after";
      if (meta.hasKids && ratio >= 0.28 && ratio <= 0.72) mode = "inside";
      updateDrop({ id: targetId, mode });
    };

    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (drag.active) commitDrop();
      dragRef.current = null;
      setDragId(null);
      updateDrop(null);
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  async function commitEdit(id: string, text: string) {
    setEditing(null);
    const item = itemById(id);
    if (!item || text.trim() === item.text) return;
    await run("set_text", id, text.trim());
  }

  async function addItem() {
    if (searchOpen) closeSearch();
    if (tab !== "pending") {
      setTab("pending");
      await run("set_conf", { tab: "pending" });
    }
    const next = await run("add_item", "");
    if (next?.new_id) setEditing(next.new_id);
  }

  async function addChild(id: string) {
    if (searchOpen) closeSearch();
    if (tab !== "pending") {
      setTab("pending");
      await run("set_conf", { tab: "pending" });
    }
    const next = await run("add_item", id);
    if (next?.new_id) setEditing(next.new_id);
  }

  async function toggleFold() {
    const next = !folded;
    setFolded(next);
    await window.todoApi?.setFolded(next, next ? foldedBarWidth(foldedLabel, marqueeOn) : 0);
    await run("set_conf", { collapsed: next });
  }

  /** 收起状态下按 Ctrl+F：先把窗口展开，搜索栏才露得出来 */
  async function unfoldForSearch() {
    setFolded(false);
    await window.todoApi?.setFolded(false, 0);
    await run("set_conf", { collapsed: false });
  }

  /** 关掉搜索栏并清空关键词，列表恢复原样 */
  function closeSearch() {
    searchSeq.current += 1;
    window.clearTimeout(searchTimer.current);
    setSearchOpen(false);
    setSearchQuery("");
    setSearchHits([]);
    setSearchEcho("");
    setSearchCurrent(null);
  }

  /**
   * 找某个任务的祖先 id 链（从根到父级）
   * @param id 任务 id
   */
  function parentChainOf(id: string): string[] {
    if (!state) return [];
    const walk = (items: Item[], trail: string[]): string[] | null => {
      for (const item of items) {
        if (item.id === id) return trail;
        const found = walk(item.children, [...trail, item.id]);
        if (found) return found;
      }
      return null;
    };
    return walk(currentList(state).items, []) || [];
  }

  /**
   * 展开任务的父级并选中它（搜索结果定位、搜索里重命名时用）
   * @param id 任务 id
   */
  async function revealTask(id: string) {
    // 命中项在已完成里而当前停在未完成页时，先翻到对应页签，不然收完搜索还是看不到
    const target = itemById(id);
    if (target?.done && tab !== "done") {
      setTab("done");
      await run("set_conf", { tab: "done" });
    }
    for (const parentId of parentChainOf(id)) {
      const parent = itemById(parentId);
      if (parent && !parent.open) await run("set_open", parentId, true);
    }
    setSelected(id);
  }

  /**
   * 点搜索结果：定位到该任务（父级自动展开），搜索栏保持打开
   * @param hit 命中的任务
   */
  async function pickSearchHit(hit: SearchHit) {
    setSearchCurrent(hit.id);
    await revealTask(hit.id);
  }

  /**
   * 在命中之间循环切换（Enter / ↓ 下一条，Shift+Enter / ↑ 上一条）
   * @param delta 1 下一条，-1 上一条
   */
  function stepSearch(delta: number) {
    if (!searchHits.length) return;
    const index = searchHits.findIndex((hit) => hit.id === searchCurrent);
    const next = (Math.max(0, index) + delta + searchHits.length) % searchHits.length;
    setSearchCurrent(searchHits[next].id);
  }

  function openListMenu(event: ReactMouseEvent<HTMLElement>) {
    event.stopPropagation();
    if (!state) return;
    const list = currentList(state);
    const rect = event.currentTarget.getBoundingClientRect();
    const items: MenuItem[] = state.lists.map((entry) => ({
      label: entry.name,
      checked: entry.id === state.current,
      action: () => run("select_list", entry.id),
    }));
    items.push({ separator: true });
    items.push({
      label: "新建清单…",
      action: () => askText("新建清单", "新清单", (value) => run("add_list", value)),
    });
    items.push({
      label: "重命名当前清单…",
      action: () => askText("重命名清单", list.name, (value) =>
        run("rename_list", list.id, value)),
    });
    items.push({
      label: "删除当前清单…",
      danger: true,
      action: () => askConfirm(
        `删除清单「${list.name}」？里面的任务会一起移走（30 天后彻底删除）`,
        () => run("delete_list", list.id)
      ),
    });
    items.push({ separator: true });
    const extra = state.hidden_count + state.deleted_count;
    items.push({
      label: extra ? `清单管理…（${extra} 项已隐藏/删除）` : "清单管理…",
      action: () => window.todoApi?.openManager(),
    });
    items.push({
      label: "甘特图…",
      action: () => window.todoApi?.openGantt(),
    });
    // 顶部这个是下拉菜单: 固定在标题按钮下面, 不跟鼠标
    openNativeMenu(items, { x: rect.left, y: rect.bottom + 2 });
  }

  function openHeaderMenu(event: ReactMouseEvent) {
    event.preventDefault();
    if (!state) return;
    const conf = state.conf;
    openNativeMenu([
      { label: "设置…", action: () => window.todoApi?.openSettings() },
      { separator: true },
      { label: "清单管理…", action: () => window.todoApi?.openManager() },
      { label: "甘特图…", action: () => window.todoApi?.openGantt() },
      { label: "隐藏", action: () => window.todoApi?.hide() },
      { separator: true },
      {
        label: "总在最前",
        checked: Boolean(conf.topmost),
        action: async () => {
          const next = !conf.topmost;
          await window.todoApi?.setTopmost(next);
          await run("set_conf", { topmost: next });
        },
      },
      {
        label: "锁定窗口大小",
        checked: Boolean(conf.resize_locked),
        action: () => run("set_conf", { resize_locked: !conf.resize_locked }),
      },
      { label: "开机自启", action: () => showToast("开机自启下一步接入") },
      { label: "退出", danger: true, action: () => window.todoApi?.quit() },
    ]);
  }

  function openRowMenu(event: ReactMouseEvent, id: string) {
    event.preventDefault();
    const item = itemById(id);
    if (!item || !state) return;
    const manual = sortModeFor(item.done ? "done" : "pending") === "manual";
    openNativeMenu([
      { label: "新建任务", action: addItem },
      { label: "新建子任务", action: () => addChild(id) },
      ...(item.pending_review ? [
        {
          label: `审阅 AI 完成（${item.review_count} 项）…`,
          action: () => openReviewDialog(id),
        },
        { separator: true },
      ] : []),
      {
        label: "重命名",
        action: () => {
          if (!searchOpen) {
            setEditing(id);
            return;
          }
          // 搜索结果里没有原地编辑框：先收起搜索、展开父级再改名
          closeSearch();
          void revealTask(id).then(() => setEditing(id));
        },
      },
      {
        label: item.due ? `预期完成：${item.due}…` : "设置预期完成时间…",
        action: () => openDueDialog(id),
      },
      {
        label: item.pinned ? "取消钉住" : "钉到最前",
        action: () => run("toggle_pin", id),
      },
      { separator: true },
      {
        label: "上移",
        disabled: !manual,
        action: () => run("move_task", id, -1),
      },
      {
        label: "下移",
        disabled: !manual,
        action: () => run("move_task", id, 1),
      },
      {
        label: "删除",
        danger: true,
        action: () => confirmDelete(id),
      },
      { separator: true },
      { label: "全部展开", action: () => run("set_all_open", true) },
      { label: "全部折叠", action: () => run("set_all_open", false) },
    ]);
  }

  /** 右键列表空白处: 面板也能弹出菜单，不用非得点在某一条上 */
  function openBlankMenu(event: ReactMouseEvent) {
    event.preventDefault();
    openNativeMenu([
      { label: "新建任务", action: addItem },
      { separator: true },
      { label: "全部展开", action: () => setAllOpen(true) },
      { label: "全部折叠", action: () => setAllOpen(false) },
      { separator: true },
      { label: "清单管理…", action: () => window.todoApi?.openManager() },
      { label: "甘特图…", action: () => window.todoApi?.openGantt() },
    ]);
  }

  /**
   * 拖左边 / 右边 / 下边改窗口大小
   * @param event 按下事件
   * @param mode w 左边，e 右边，s 下边
   */
  async function onGripDown(
    event: ReactPointerEvent<HTMLDivElement>,
    mode: "w" | "e" | "s" = "e"
  ) {
    event.preventDefault();
    event.stopPropagation();
    const start = {
      x: event.screenX,
      y: event.screenY,
      left: window.screenX,
      top: window.screenY,
      w: window.outerWidth,
      h: window.outerHeight,
    };
    let last = 0;
    const move = (ev: PointerEvent) => {
      const now = Date.now();
      if (now - last < 16) return;
      last = now;
      const dx = ev.screenX - start.x;
      const dy = ev.screenY - start.y;
      let width = start.w;
      let height = start.h;
      let x = start.left;
      let y = start.top;
      if (mode === "e") width = start.w + dx;
      if (mode === "w") {
        width = start.w - dx;
        x = start.left + dx;
      }
      if (mode === "s") height = start.h + dy;
      window.todoApi?.resize(width, height, x, y);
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
      <div className="frame boot">
        <div className="loading">
          <span className="spinner" />
          <span>{error || "正在启动…"}</span>
        </div>
      </div>
    );
  }

  const list = currentList(state);
  const sortMode = sortModeFor(tab);
  const overdueTotal = listOverdue(list.items, today);
  const progress = state.progress[1]
    ? Math.round((state.progress[0] / state.progress[1]) * 100)
    : 0;
  const rowProps: Omit<RowProps, "item" | "depth"> = {
    today,
    editing,
    selected,
    onToggle: toggleItem,
    onOpen: setOpen,
    onStartEdit: setEditing,
    onCommitEdit: commitEdit,
    onCancelEdit: () => setEditing(null),
    onSelect: setSelected,
    onRowClick,
    onContext: openRowMenu,
    onOpenNote: (id: string) => window.todoApi?.openNote(id),
    onReview: openReviewDialog,
    dragId,
    dropTarget,
    onRowPointerDown,
  };

  const pending = orderedRoots(
    list.items.filter((item) => !item.done),
    sortMode,
    "pending"
  );
  const doneRoots = orderedRoots(
    list.items.filter((item) => item.done),
    sortMode,
    "done"
  );
  const doneGroups = sortMode === "time" ? buildGroups(doneRoots) : [];

  // 待审阅任务（扁平列出，不管它在未完成页的哪一层子任务里都能直接看到）
  const reviewItems: Array<{ item: Item; path: string }> = [];
  const collectReview = (items: Item[], trail: string[]) => {
    for (const item of items) {
      if (item.review_status === "pending") {
        reviewItems.push({ item, path: trail.join(" › ") });
      }
      collectReview(item.children, [...trail, item.text]);
    }
  };
  collectReview(list.items, []);

  /**
   * 底栏「展开/折叠」：未完成页（和已完成页的手动排序）靠任务的 open 字段，
   * 已完成页按时间分组时是天/月/年分组的本地开合，得连 doneOpen 一起设，
   * 否则点在已完成页没反应。
   */
  function setAllOpen(open: boolean) {
    if (tab === "done" && sortMode === "time") {
      const map: Record<string, boolean> = {};
      const walk = (nodes: Group[]) => {
        for (const node of nodes) {
          map[`${node.kind}:${node.key}`] = open;
          walk(node.children);
        }
      };
      walk(doneGroups);
      setDoneOpen((prev) => ({ ...prev, ...map }));
    }
    void run("set_all_open", open);
  }

  const layout = new Map<string, RowMeta>();
  if (sortMode === "manual") {
    const walkLayout = (
      display: Item[],
      parentList: Item[],
      parentId: string,
      depth: number
    ) => {
      for (const item of display) {
        layout.set(item.id, {
          id: item.id,
          parentId,
          underIndex: parentList.indexOf(item),
          depth,
          hasKids: item.children.length > 0,
          item,
        });
        if (item.open && item.children.length) {
          walkLayout(pinnedFirst(item.children), item.children, item.id, depth + 1);
        }
      }
    };
    walkLayout(tab === "pending" ? pending : doneRoots, list.items, "", 0);
  }
  layoutRef.current = layout;

  const palette = state.palette;
  const skin = (palette.skin ?? null) as Skin | null;
  const radius = Number(palette.radius) || 10;
  const borderMode = String(palette.border_mode || "none");
  const borderWidth = borderMode === "none" ? 1 : Math.max(1, Number(palette.border_width) || 1);
  const borderColor = String(
    borderMode === "none" ? palette.border || "transparent" : palette.border_color || "transparent"
  );
  let skinStyle: CSSProperties | null = null;
  if (skin && skin.mode === "image" && skin.url) {
    const zoom = Math.max(1, Math.min(3, Number(skin.zoom) || 1));
    const offset = skin.offset || [0, 0];
    const natural = imageSizes[skin.url];
    const areaW = frameSize.width || 1;
    const areaH = frameSize.height || 1;
    let size = `${Math.round(zoom * 100)}%`;
    if (natural && natural.width > 0 && natural.height > 0) {
      // 跟主线 crop_skin_image 一样: 先 cover 铺满, 再乘 zoom, 多出来的部分按 offset 取景
      const scale = Math.max(areaW / natural.width, areaH / natural.height) * zoom;
      size = `${Math.ceil(natural.width * scale)}px ${Math.ceil(natural.height * scale)}px`;
    }
    skinStyle = {
      backgroundImage: `url(${skin.url})`,
      backgroundSize: size,
      backgroundPosition: `${50 + (Number(offset[0]) || 0) * 50}% ${50 + (Number(offset[1]) || 0) * 50}%`,
      backgroundRepeat: "no-repeat",
      opacity: 1 - Math.min(0.6, Number(skin.alpha) || 0),
    };
  } else if (skin && skin.mode === "gradient") {
    const start = String(skin.start || "#17181d");
    const end = String(skin.end || "#2a2a40");
    if (skin.glass) {
      const tint = Math.max(0.15, Math.min(0.9, Number(skin.tint) || 0.55));
      const light = skin.clear ? hexToRgba(start, tint) : start;
      const dark = skin.clear ? hexToRgba(end, tint) : end;
      // 液态玻璃: 底色渐变上再叠几团高光/色斑, 配合磨砂膜有玻璃感
      skinStyle = {
        backgroundImage:
          `radial-gradient(circle at 14% 16%, rgba(255,255,255,${skin.clear ? 0.5 : 0.85}) 0%, rgba(255,255,255,0) 44%),`
          + ` radial-gradient(circle at 86% 12%, rgba(196,151,255,${skin.clear ? 0.32 : 0.5}) 0%, rgba(196,151,255,0) 46%),`
          + ` radial-gradient(circle at 68% 92%, rgba(134,239,172,${skin.clear ? 0.24 : 0.38}) 0%, rgba(134,239,172,0) 50%),`
          + ` radial-gradient(circle at 24% 78%, rgba(120,190,255,${skin.clear ? 0.3 : 0.55}) 0%, rgba(120,190,255,0) 38%),`
          + ` linear-gradient(${cssGradientAngle(skin.angle)}, ${light}, ${dark})`,
      };
    } else {
      skinStyle = {
        backgroundImage: `linear-gradient(${cssGradientAngle(skin.angle)}, ${start}, ${end})`,
      };
    }
  }
  const frameClasses = ["frame"];
  if (folded) frameClasses.push("folded");
  if (skinStyle) frameClasses.push("skin-on");
  if (skin && skin.clear) frameClasses.push("glass-clear");
  if (palette.bars_split) frameClasses.push("bars-split");

  const pendingNodes: JSX.Element[] = [];
  let shownDay = "";
  for (const item of pending) {
    if (sortMode === "time") {
      const day = (item.created || "").slice(0, 10);
      if (day !== shownDay) {
        shownDay = day;
        pendingNodes.push(
          <div className="sep" key={`sep-${day || "none"}`}>{fmtDay(day)}</div>
        );
      }
    }
    pendingNodes.push(<TreeItem {...rowProps} key={item.id} item={item} depth={0} />);
  }

  // 搜索栏展示用状态（命中回包前先显示「…」，避免一闪而过的“没有找到”）
  const searchKeyword = searchQuery.trim();
  const searchReady = searchKeyword !== "" && searchEcho === searchKeyword;
  const shownHits = searchReady ? searchHits : [];
  const hitIndex = searchHits.findIndex((hit) => hit.id === searchCurrent);
  const hitCount = !searchReady
    ? "…"
    : searchHits.length
      ? `${hitIndex + 1}/${searchHits.length}`
      : "0";
  const hitClass = !searchReady ? " all" : searchHits.length ? "" : " none";
  const canStep = searchReady && searchHits.length > 0;
  const pendingHits = shownHits.filter((hit) => !hit.done);
  const doneHits = shownHits.filter((hit) => hit.done);

  return (
    <div
      className={frameClasses.join(" ")}
      style={{ borderRadius: radius, borderWidth, borderColor }}
    >
      {skinStyle ? <div className="skin-layer" style={skinStyle} /> : null}
      {skinStyle ? (
        <div className={`skin-scrim${skin?.scrim === "off" ? " off" : ""}${skin?.clear ? " clear" : skin?.glass ? " glass" : ""}${skin?.frosted ? " frosted" : ""}`} />
      ) : null}
      <div
        className="titlebar drag"
        onContextMenu={openHeaderMenu}
      >
        <button
          className={`title-btn${folded ? "" : " no-drag"}`}
          onClick={folded ? undefined : openListMenu}
          title={folded ? `${foldedLabel}（拖动这里可挪窗口）` : "切换清单"}
        >
          <span className="dot" style={{ background: list.color }} />
          {folded ? (
            <FoldedTitle text={foldedLabel} effects={foldedEffects} />
          ) : (
            <span className="title">{list.name}</span>
          )}
          {!folded ? <span className="chev-down">▾</span> : null}
        </button>
        {!folded && state.conf.show_stat ? (
          <span className="stat">
            {state.counts.pending} 项未完成
            {overdueTotal ? (
              <span className="overdue"> · {overdueTotal} 项超期</span>
            ) : null}
            {state.review_pending ? (
              <span className="review-stat"> · {state.review_pending} 项待审</span>
            ) : null}
          </span>
        ) : null}
        <button className="fold no-drag" onClick={toggleFold} title={folded ? "展开" : "折叠"}>
          {folded ? "▾" : "▴"}
        </button>
      </div>

      {!folded ? (
        <>
          <div
            className={`searchbar${searchOpen ? "" : " collapsed"}`}
            aria-hidden={!searchOpen}
          >
            <div className="search-field">
              <svg
                className="search-ico"
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              >
                <circle cx="7" cy="7" r="4.4" />
                <path d="M10.4 10.4 14 14" />
              </svg>
              <input
                ref={searchInputRef}
                className="search-input"
                placeholder="搜索待办、便签…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onCompositionStart={() => {
                  searchComposing.current = true;
                }}
                onCompositionEnd={() => {
                  searchComposing.current = false;
                }}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") {
                    event.preventDefault();
                    stepSearch(event.shiftKey ? -1 : 1);
                  } else if (event.key === "ArrowDown") {
                    event.preventDefault();
                    stepSearch(1);
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    stepSearch(-1);
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    closeSearch();
                  }
                }}
              />
            </div>
            {searchKeyword ? (
              <span
                className={`hits${hitClass}`}
                title={`共 ${searchHits.length} 个命中`}
              >
                {hitCount}
              </span>
            ) : null}
            <button
              className="nav"
              disabled={!canStep}
              title="上一个 (Shift+Enter)"
              onClick={() => stepSearch(-1)}
            >
              ↑
            </button>
            <button
              className="nav"
              disabled={!canStep}
              title="下一个 (Enter)"
              onClick={() => stepSearch(1)}
            >
              ↓
            </button>
            <button className="nav nav-close" title="关闭 (Esc)" onClick={closeSearch}>
              ✕
            </button>
          </div>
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
          <div
            className="rows"
            ref={rowsRef}
            onContextMenu={(event) => {
              // 行上的右键已经自己处理了, 这里只管空白处
              if ((event.target as HTMLElement).closest(".row")) return;
              openBlankMenu(event);
            }}
          >
            {error ? <div className="banner">{error}</div> : null}
            {!searchOpen && reviewItems.length ? (
              <div className="review-panel">
                <div className="review-bar">
                  <span className="review-bar-text">
                    AI 已完成 {reviewItems.length} 项，等你审阅
                  </span>
                  <button onClick={() => void approveAllReviews()}>全部通过</button>
                </div>
                {reviewItems.map((entry) => (
                  <div className="review-item" key={entry.item.id}>
                    <span
                      className="review-item-text"
                      title={entry.path ? `${entry.path} › ${entry.item.text}` : entry.item.text}
                    >
                      {entry.item.text}
                    </span>
                    <button
                      className="review-item-btn danger"
                      onClick={() => void rejectReview(entry.item.id)}
                    >
                      驳回
                    </button>
                    <button
                      className="review-item-btn primary"
                      onClick={() => void approveReview(entry.item.id)}
                    >
                      通过
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            {searchOpen && searchKeyword ? (
              <>
                {pendingHits.map((hit) => (
                  <HitRow
                    key={hit.id}
                    hit={hit}
                    query={searchKeyword}
                    today={today}
                    current={searchCurrent === hit.id}
                    selected={selected === hit.id}
                    onPick={(entry) => void pickSearchHit(entry)}
                    onToggle={toggleItem}
                    onOpenNote={(id) => window.todoApi?.openNote(id)}
                    onContext={openRowMenu}
                    onReview={openReviewDialog}
                  />
                ))}
                {doneHits.length ? <div className="sep">已完成</div> : null}
                {doneHits.map((hit) => (
                  <HitRow
                    key={hit.id}
                    hit={hit}
                    query={searchKeyword}
                    today={today}
                    current={searchCurrent === hit.id}
                    selected={selected === hit.id}
                    onPick={(entry) => void pickSearchHit(entry)}
                    onToggle={toggleItem}
                    onOpenNote={(id) => window.todoApi?.openNote(id)}
                    onContext={openRowMenu}
                    onReview={openReviewDialog}
                  />
                ))}
                {!searchReady ? (
                  <div className="empty">
                    <i>搜索中…</i>
                  </div>
                ) : null}
                {searchReady && searchHits.length === 0 ? (
                  <div className="empty">
                    <b>没有找到「{searchKeyword}」</b>
                    <i>换个关键词，或检查是否在已完成里</i>
                  </div>
                ) : null}
              </>
            ) : tab === "pending" ? (
              <>
                {pendingNodes}
                {pending.length === 0 ? (
                  <div className="empty">没有未完成的任务</div>
                ) : null}
              </>
            ) : sortMode === "time" ? (
              <>
                {doneGroups.map((node) => (
                  <DoneGroup
                    key={`${node.kind}:${node.key}`}
                    node={node}
                    depth={0}
                    rowProps={rowProps}
                    openMap={doneOpen}
                    onToggle={(key, open) =>
                      setDoneOpen((prev) => ({ ...prev, [key]: open }))
                    }
                  />
                ))}
                {doneRoots.length === 0 ? (
                  <div className="empty">还没有已完成的任务</div>
                ) : null}
              </>
            ) : (
              <>
                {doneRoots.map((item) => (
                  <TreeItem {...rowProps} key={item.id} item={item} depth={0} />
                ))}
                {doneRoots.length === 0 ? (
                  <div className="empty">还没有已完成的任务</div>
                ) : null}
              </>
            )}
          </div>
          <div className="footer">
            <button className="act no-drag" onClick={addItem} disabled={busy}>
              <span className="plus">＋</span>新建
            </button>
            <button className="act no-drag" onClick={() => setAllOpen(true)}>
              展开
            </button>
            <button className="act no-drag" onClick={() => setAllOpen(false)}>
              折叠
            </button>
            <span className="grow" />
            <button
              className="gear no-drag"
              title="设置"
              onClick={() => window.todoApi?.openSettings()}
            >
              ⚙
            </button>
          </div>
        </>
      ) : null}

      {!folded && !state.conf.resize_locked ? (
        <>
          {/* 左边、右边、下边各留一条能把窗口拉大拉小的把手 */}
          <div
            className="resize-edge resize-w no-drag"
            onPointerDown={(event) => onGripDown(event, "w")}
          />
          <div
            className="resize-edge resize-e no-drag"
            onPointerDown={(event) => onGripDown(event, "e")}
          />
          <div
            className="resize-edge resize-s no-drag"
            onPointerDown={(event) => onGripDown(event, "s")}
          />
        </>
      ) : null}

      <RowTextHint />

      {dialog ? (
        <div
          className="dialog-mask"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null);
          }}
        >
          <div className="dialog">
            <div className="dialog-title">
              {dialog.kind === "confirm"
                ? "请确认"
                : dialog.kind === "review"
                  ? "审阅 AI 完成的任务"
                  : dialog.title}
            </div>
            {dialog.kind === "review" ? (
              <>
                <div className="review-dialog-task">「{dialog.title}」</div>
                <div className="dialog-msg">
                  AI 把 {dialog.count} 项标记为已完成。通过后保持完成；驳回会把它们退回未完成。
                </div>
              </>
            ) : dialog.kind === "prompt" ? (
              <input
                className="dialog-input"
                autoFocus
                value={dialogValue}
                onChange={(event) => setDialogValue(event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") submitDialog();
                  if (event.key === "Escape") setDialog(null);
                }}
              />
            ) : dialog.kind === "date" ? (
              <>
                <input
                  className="dialog-input"
                  type="date"
                  autoFocus
                  value={dialogValue}
                  onChange={(event) => setDialogValue(event.target.value)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") submitDialog();
                    if (event.key === "Escape") setDialog(null);
                  }}
                />
                <div className="dialog-quick">
                  <button className="ghost" onClick={() => setDialogValue(dayOf(new Date()))}>今天</button>
                  <button className="ghost" onClick={() => setDialogValue(offsetDay(1))}>明天</button>
                  <button className="ghost" onClick={() => setDialogValue(nextMonday())}>下周一</button>
                  <button className="ghost" onClick={() => setDialogValue("")}>清除</button>
                </div>
              </>
            ) : (
              <div className="dialog-msg">{dialog.message}</div>
            )}
            {dialog.kind === "review" ? (
              <div className="dialog-actions">
                <button className="ghost" onClick={() => setDialog(null)}>稍后</button>
                <button
                  className="ghost danger"
                  onClick={() => {
                    const id = dialog.itemId;
                    setDialog(null);
                    void rejectReview(id);
                  }}
                >
                  驳回重开
                </button>
                <button
                  className="primary"
                  autoFocus
                  onClick={() => {
                    const id = dialog.itemId;
                    setDialog(null);
                    void approveReview(id);
                  }}
                >
                  通过
                </button>
              </div>
            ) : (
              <div className="dialog-actions">
                <button className="ghost" onClick={() => setDialog(null)}>取消</button>
                <button
                  className={`primary${dialog.kind === "confirm" ? " danger" : ""}`}
                  autoFocus={dialog.kind === "confirm"}
                  onClick={submitDialog}
                >
                  {dialog.kind === "confirm" ? "删除" : "确定"}
                </button>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
