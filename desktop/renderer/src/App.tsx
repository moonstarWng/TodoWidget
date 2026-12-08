import { useEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  JSX,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { invoke, loadState } from "./api";
import { applyPalette } from "./palette";
import type { Item, ListInfo, Skin, State } from "./types";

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
  | { kind: "confirm"; message: string; onOk: () => void };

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

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function dayOf(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function fmtDay(day: string) {
  if (!day) return "未知日期";
  const today = dayOf(new Date());
  const yesterday = dayOf(new Date(Date.now() - 86400000));
  if (day === today) return `今天 · ${day.slice(5)}`;
  if (day === yesterday) return `昨天 · ${day.slice(5)}`;
  return day;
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
  dragId: string | null;
  dropTarget: DropTarget | null;
  onRowPointerDown: (event: ReactPointerEvent<HTMLDivElement>, id: string) => void;
};

function Row(props: RowProps) {
  const { item, depth, editing } = props;
  const hasKids = item.children.length > 0;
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
      {item.pinned ? <span className="pin" title="置顶">📌</span> : null}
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

/**
 * 收起状态下横条需要多宽：按顶栏实际内容量出来（标题固定为「待办清单」），
 * 和老版 folded_width() 一样不留一大片空白。
 * 文字宽度用真实 DOM 量（canvas 量出来的和排版会有零点几像素差，偶尔就出省略号）。
 */
function foldedBarWidth(): number {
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
  ruler.textContent = "待办清单";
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
  return Math.ceil(total) + 6;
}

export default function App() {
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<"pending" | "done">("pending");
  const [folded, setFolded] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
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
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTargetState] = useState<DropTarget | null>(null);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [imageSizes, setImageSizes] = useState<Record<string, { width: number; height: number }>>({});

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

  const imageSkinUrl = (() => {
    const skinInfo = state?.palette?.skin as { mode?: string; url?: string } | null | undefined;
    return skinInfo && skinInfo.mode === "image" && skinInfo.url ? skinInfo.url : "";
  })();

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
        setError("后端未连接，正在重试…");
        timer = window.setTimeout(boot, 1500);
      }
    };
    boot();
    window.todoApi?.onFolded((value) => setFolded(value));
    window.todoApi?.onStateChanged((next) => {
      setState(next);
      applyPalette(next.palette);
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
      await window.todoApi?.setFolded(true, foldedBarWidth());
      // 万一字体回退/亚像素差让标题真的被省略，就按缺的宽度再补一次
      const title = document.querySelector<HTMLElement>(".frame .title");
      const bar = document.querySelector<HTMLElement>(".titlebar");
      if (title && bar && title.scrollWidth > title.clientWidth + 1) {
        const extra = title.scrollWidth - title.clientWidth;
        const content = bar.getBoundingClientRect().width;
        void window.todoApi?.setFolded(true, Math.ceil(content + extra + 6));
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [folded, Boolean(state)]);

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

  function openMenu(x: number, y: number, items: MenuItem[]) {
    const width = 200;
    const height = items.reduce((total, item) => total + (item.separator ? 9 : 30), 16);
    setMenu({
      x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
      items,
    });
  }

  function askText(title: string, value: string, onOk: (value: string) => void) {
    setDialogValue(value);
    setDialog({ kind: "prompt", title, value, onOk });
  }

  function askConfirm(message: string, onOk: () => void) {
    setDialog({ kind: "confirm", message, onOk });
  }

  function submitDialog() {
    if (!dialog) return;
    if (dialog.kind === "prompt") {
      const value = dialogValue.trim();
      if (!value) return;
      setDialog(null);
      dialog.onOk(value);
    } else {
      setDialog(null);
      dialog.onOk();
    }
  }

  async function toggleItem(id: string) {
    await run("toggle_item", id);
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
    if (tab !== "pending") {
      setTab("pending");
      await run("set_conf", { tab: "pending" });
    }
    const next = await run("add_item", "");
    if (next?.new_id) setEditing(next.new_id);
  }

  async function addChild(id: string) {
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
    await window.todoApi?.setFolded(next, next ? foldedBarWidth() : 0);
    await run("set_conf", { collapsed: next });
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
    openMenu(rect.left, rect.bottom + 2, items);
  }

  function openHeaderMenu(event: ReactMouseEvent) {
    event.preventDefault();
    if (!state) return;
    const conf = state.conf;
    openMenu(event.clientX, event.clientY, [
      { label: "设置…", action: () => window.todoApi?.openSettings() },
      { separator: true },
      { label: "清单管理…", action: () => window.todoApi?.openManager() },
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
    const item = itemById(id);
    if (!item || !state) return;
    const manual = sortModeFor(item.done ? "done" : "pending") === "manual";
    openMenu(event.clientX, event.clientY, [
      { label: "新建任务", action: addItem },
      { label: "新建子任务", action: () => addChild(id) },
      { label: "重命名", action: () => setEditing(id) },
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
        action: () => askConfirm(
          item.children.length
            ? `删除「${item.text}」及它的子项？`
            : `删除「${item.text}」？`,
          () => run("delete_item", id)
        ),
      },
      { separator: true },
      { label: "全部展开", action: () => run("set_all_open", true) },
      { label: "全部折叠", action: () => run("set_all_open", false) },
    ]);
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
      window.todoApi?.resize(
        start.w + (ev.clientX - start.x),
        start.h + (ev.clientY - start.y)
      );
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
      <div className="frame">
        <div className="loading">{error || "正在连接后端…"}</div>
      </div>
    );
  }

  const list = currentList(state);
  const sortMode = sortModeFor(tab);
  const progress = state.progress[1]
    ? Math.round((state.progress[0] / state.progress[1]) * 100)
    : 0;
  const rowProps: Omit<RowProps, "item" | "depth"> = {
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
          title={folded ? "待办清单（拖动这里可挪窗口）" : "切换清单"}
        >
          <span className="dot" style={{ background: list.color }} />
          <span className="title">{folded ? "待办清单" : list.name}</span>
          {!folded ? <span className="chev-down">▾</span> : null}
        </button>
        {!folded && state.conf.show_stat ? (
          <span className="stat">{state.counts.pending} 项未完成</span>
        ) : null}
        <button className="fold no-drag" onClick={toggleFold} title={folded ? "展开" : "折叠"}>
          {folded ? "▾" : "▴"}
        </button>
      </div>

      {!folded ? (
        <>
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
          <div className="rows" ref={rowsRef}>
            {error ? <div className="banner">{error}</div> : null}
            {tab === "pending" ? (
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
            {!state.conf.resize_locked ? (
              <div className="grip no-drag" onPointerDown={onGripDown} />
            ) : null}
          </div>
        </>
      ) : null}

      {menu ? (
        <>
          <div className="menu-mask" onMouseDown={() => setMenu(null)} />
          <div
            className="menu"
            style={{ left: menu.x, top: menu.y }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            {menu.items.map((item, index) =>
              item.separator ? (
                <div className="menu-sep" key={`sep-${index}`} />
              ) : (
                <button
                  key={`${item.label}-${index}`}
                  className={`menu-item${item.danger ? " danger" : ""}`}
                  disabled={item.disabled}
                  onClick={() => {
                    setMenu(null);
                    item.action?.();
                  }}
                >
                  <span className="menu-check">{item.checked ? "✓" : ""}</span>
                  {item.label}
                </button>
              )
            )}
          </div>
        </>
      ) : null}

      {dialog ? (
        <div
          className="dialog-mask"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null);
          }}
        >
          <div className="dialog">
            <div className="dialog-title">
              {dialog.kind === "prompt" ? dialog.title : "请确认"}
            </div>
            {dialog.kind === "prompt" ? (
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
            ) : (
              <div className="dialog-msg">{dialog.message}</div>
            )}
            <div className="dialog-actions">
              <button className="ghost" onClick={() => setDialog(null)}>取消</button>
              <button
                className={`primary${dialog.kind === "confirm" ? " danger" : ""}`}
                autoFocus={dialog.kind === "confirm"}
                onClick={submitDialog}
              >
                {dialog.kind === "prompt" ? "确定" : "删除"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
