import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { invoke, loadState, notifyReady } from "./api";
import { applyPalette } from "./palette";
import type { State } from "./types";
import "./gantt.css";

// 窗口是透明圆角的，启动时先按主进程传过来的当前配色铺底，避免先闪一下深色
const BOOT_BG = (() => {
  const query = window.location.hash.split("?")[1] || "";
  return new URLSearchParams(query).get("bg") || "";
})();
if (BOOT_BG) {
  document.documentElement.style.setProperty("--bg", BOOT_BG);
}

type Unit = "day" | "week" | "month" | "year";

type GanttTask = {
  id: string;
  text: string;
  list_id: string;
  list_name: string;
  list_color: string;
  hidden: boolean;
  depth: number;
  parent_id: string;
  created: string;
  completed: string;
  start: string;
  end: string;
  done: boolean;
  status: "done" | "pending";
};

type GanttData = {
  tasks: GanttTask[];
  today: string;
  count: number;
};

type Column = { start: number; end: number; width: number; offset: number };

type DisplayRow = {
  key: string;
  tasks: GanttTask[];
  childOf?: GanttTask;
};

type Layout = {
  unit: Unit;
  colW: number;
  columns: Column[];
  width: number;
  from: number;
  to: number;
  position: (time: number) => number;
  todayPos: number;
  todayVisible: boolean;
};

const DAY_MS = 86400000;

const UNIT_INFO: Record<Unit, { label: string }> = {
  day: { label: "日" },
  week: { label: "周" },
  month: { label: "月" },
  year: { label: "年" },
};

/** 各粒度的列宽范围：列宽按“把历史铺满窗口”算，算出来再卡在这个范围里 */
const COL_MIN: Record<Unit, number> = { day: 18, week: 24, month: 40, year: 70 };
const COL_MAX: Record<Unit, number> = { day: 80, week: 120, month: 200, year: 600 };

function pad(value: number) {
  return String(value).padStart(2, "0");
}

/**
 * 把后端返回的 "YYYY-MM-DD HH:MM:SS" 转成时间戳
 * @param text 日期时间字符串
 */
function parseTime(text?: string): number {
  const raw = String(text || "").trim();
  if (raw.length < 10) return 0;
  const stamp = new Date(raw.replace(" ", "T")).getTime();
  return Number.isFinite(stamp) ? stamp : 0;
}

/**
 * 对齐到所在日 / 周（周一起） / 月 / 年的起点
 * @param unit 时间粒度
 * @param time 时间戳
 */
function alignStart(unit: Unit, time: number): number {
  const date = new Date(time);
  if (unit === "day") {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  }
  if (unit === "week") {
    const shift = (date.getDay() + 6) % 7;
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() - shift).getTime();
  }
  if (unit === "month") {
    return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
  }
  return new Date(date.getFullYear(), 0, 1).getTime();
}

/**
 * 往前 / 往后挪若干个粒度单位
 * @param unit 时间粒度
 * @param time 起始时间戳
 * @param delta 挪几个单位，可以是负数
 */
function stepUnit(unit: Unit, time: number, delta = 1): number {
  const date = new Date(time);
  if (unit === "day") date.setDate(date.getDate() + delta);
  else if (unit === "week") date.setDate(date.getDate() + delta * 7);
  else if (unit === "month") date.setMonth(date.getMonth() + delta);
  else date.setFullYear(date.getFullYear() + delta);
  return date.getTime();
}

/**
 * 历史范围：起点多留一个单位做左边距，终点包住今天所在的单位
 * @param unit 时间粒度
 * @param tasks 当前筛选后的任务
 * @param todayTime 现在的时间戳
 */
function rangeOf(unit: Unit, tasks: GanttTask[], todayTime: number): { from: number; to: number } {
  let min = 0;
  let max = 0;
  for (const task of tasks) {
    const start = parseTime(task.start);
    const end = parseTime(task.end);
    if (start && (!min || start < min)) min = start;
    if (end && end > max) max = end;
  }
  if (!min) min = todayTime;
  // 当前日期永远放到最右边
  max = Math.max(max, todayTime);
  const from = alignStart(unit, min);
  let to = stepUnit(unit, alignStart(unit, max), 1);
  if (to <= from) to = stepUnit(unit, from, 1);
  return { from, to };
}

/**
 * 从起点到“今天”一共有多少个粒度单位（最后一格是部分格子）
 * @param unit 时间粒度
 * @param from 起点
 * @param todayTime 现在的时间戳
 */
function effectiveUnits(unit: Unit, from: number, todayTime: number): number {
  let cursor = from;
  let count = 0;
  while (cursor < todayTime && count < 6000) {
    const next = stepUnit(unit, cursor, 1);
    if (next >= todayTime) {
      count += (todayTime - cursor) / (next - cursor);
      break;
    }
    count += 1;
    cursor = next;
  }
  return Math.max(0.2, count);
}

/**
 * 把整段历史（到“今天”为止）铺满窗口算出来的默认列宽，再卡到最小值 / 最大值之间
 * @param unit 时间粒度
 * @param tasks 当前筛选后的任务
 * @param todayTime 现在的时间戳
 * @param available 时间轴可用宽度
 */
function fitColWidth(
  unit: Unit,
  tasks: GanttTask[],
  todayTime: number,
  available: number
): number {
  const { from } = rangeOf(unit, tasks, todayTime);
  const fit = available / effectiveUnits(unit, from, todayTime);
  return Math.min(COL_MAX[unit], Math.max(COL_MIN[unit], fit));
}

/**
 * 按给定列宽算出时间轴：列、像素宽度、任意时间点落在哪
 * @param unit 时间粒度
 * @param tasks 当前筛选后的任务
 * @param todayTime 现在的时间戳
 * @param colW 列宽
 */
function buildLayout(
  unit: Unit,
  tasks: GanttTask[],
  todayTime: number,
  colW: number
): Layout {
  const { from, to } = rangeOf(unit, tasks, todayTime);

  const columns: Column[] = [];
  let cursor = from;
  let guard = 0;
  while (cursor < todayTime && guard < 6000) {
    const next = stepUnit(unit, cursor, 1);
    const end = Math.min(next, todayTime);
    const ratio = (end - cursor) / (next - cursor);
    const offset = columns.length
      ? columns[columns.length - 1].offset + columns[columns.length - 1].width
      : 0;
    columns.push({ start: cursor, end, width: colW * ratio, offset });
    cursor = next;
    guard += 1;
  }
  const width = columns.length
    ? columns[columns.length - 1].offset + columns[columns.length - 1].width
    : 0;

  /**
   * 时间点 -> 时间轴上的像素位置
   * @param time 时间戳
   */
  function position(time: number): number {
    if (!columns.length) return 0;
    if (time <= columns[0].start) return 0;
    if (time >= width && time >= todayTime) return width;
    let lo = 0;
    let hi = columns.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (time >= columns[mid].end) lo = mid + 1;
      else hi = mid;
    }
    const column = columns[lo];
    const ratio = (time - column.start) / (column.end - column.start);
    return column.offset + Math.max(0, Math.min(1, ratio)) * column.width;
  }

  const todayPos = width;
  return {
    unit,
    colW,
    columns,
    width,
    from,
    to,
    position,
    todayPos,
    todayVisible: todayTime >= from,
  };
}

/**
 * 把任务压进尽量少的行：前一个任务结束得早，后一个任务就能接在同一行后面。
 * 按开始时间排序后做首次适配（区间图的最优着色）。
 * @param tasks 当前筛选后的任务
 * @returns 每一行里按时间先后排好的任务
 */
function packLanes(tasks: GanttTask[]): GanttTask[][] {
  const sorted = [...tasks].sort((left, right) => {
    const leftStart = parseTime(left.start);
    const rightStart = parseTime(right.start);
    if (leftStart !== rightStart) return leftStart - rightStart;
    return parseTime(left.end) - parseTime(right.end);
  });
  const lanes: Array<{ end: number; tasks: GanttTask[] }> = [];
  for (const task of sorted) {
    const start = parseTime(task.start);
    const end = parseTime(task.end) || start;
    let placed = false;
    for (const lane of lanes) {
      // 前一个任务在这条开始之前就结束了，就能接在后面（首尾相接也可以）
      if (lane.end <= start) {
        lane.tasks.push(task);
        lane.end = Math.max(lane.end, end);
        placed = true;
        break;
      }
    }
    if (!placed) {
      lanes.push({ end, tasks: [task] });
    }
  }
  return lanes.map((lane) => lane.tasks);
}

/**
 * 表头的上层分组（日/周按月，月按年，年没有上层）
 * @param unit 时间粒度
 * @param columns 时间轴列
 */
function topGroups(
  unit: Unit,
  columns: Column[]
): Array<{ label: string; short: string; width: number }> {
  if (unit === "year") return [];
  const out: Array<{ label: string; short: string; width: number }> = [];
  let lastKey = "";
  for (const column of columns) {
    const date = new Date(column.start);
    const key = unit === "month"
      ? String(date.getFullYear())
      : `${date.getFullYear()}-${date.getMonth()}`;
    if (key !== lastKey) {
      const label = unit === "month"
        ? `${date.getFullYear()}年`
        : `${date.getFullYear()}年${date.getMonth() + 1}月`;
      const short = unit === "month"
        ? String(date.getFullYear())
        : `${date.getMonth() + 1}月`;
      out.push({ label, short, width: 0 });
      lastKey = key;
    }
    out[out.length - 1].width += column.width;
  }
  return out;
}

function columnLabel(unit: Unit, time: number, colW: number): string {
  const date = new Date(time);
  if (unit === "day") return String(date.getDate());
  if (unit === "week") {
    // 列太窄时只写日，月份看上面那行
    return colW < 32 ? String(date.getDate()) : `${date.getMonth() + 1}/${date.getDate()}`;
  }
  if (unit === "month") return `${date.getMonth() + 1}月`;
  return String(date.getFullYear());
}

function columnTitle(unit: Unit, time: number): string {
  const date = new Date(time);
  if (unit === "day") {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  if (unit === "week") {
    return `周 ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} 起`;
  }
  if (unit === "month") return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
  return `${date.getFullYear()} 年`;
}

function formatDateTime(time: number): string {
  if (!time) return "未知";
  const date = new Date(time);
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return `${day} ${clock}`;
}

/**
 * 任务周期的人话描述
 * @param start 开始时间戳
 * @param end 结束时间戳
 */
function formatSpan(start: number, end: number): string {
  const span = Math.max(0, end - start);
  const days = span / DAY_MS;
  if (days >= 730) return `${(days / 365.25).toFixed(1)} 年`;
  if (days >= 60) return `${Math.round(days / 30.44)} 个月`;
  if (days >= 1) return `${Math.round(days)} 天`;
  const hours = Math.max(1, Math.round(span / 3600000));
  return `${hours} 小时`;
}

function hexAlpha(color: string, alpha: number): string {
  const raw = String(color || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
    return `${raw}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
  }
  return `color-mix(in srgb, ${raw || "#5b9cff"} ${Math.round(alpha * 100)}%, transparent)`;
}

export default function GanttApp() {
  const [data, setData] = useState<GanttData | null>(null);
  const [error, setError] = useState("");
  const [booted, setBooted] = useState(false);
  const [minDelayDone, setMinDelayDone] = useState(false);
  const [unit, setUnit] = useState<Unit>("month");
  const [listFilter, setListFilter] = useState("all");
  const [stateLists, setStateLists] = useState<State["lists"]>([]);
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState<{
    task: GanttTask;
    x: number;
    y: number;
    kids: number;
    expanded: boolean;
  } | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const refreshTimer = useRef<number | null>(null);
  const readyRef = useRef(false);
  const unitTouched = useRef(false);
  const filterTouched = useRef(false);
  const lastScrollKey = useRef("");
  const hasScrolled = useRef(false);

  useEffect(() => {
    let alive = true;

    /** 拉一次甘特图数据 */
    const refresh = () => {
      invoke<GanttData>("gantt")
        .then((next) => {
          if (!alive) return;
          setData(next);
          setError("");
        })
        .catch((err: Error) => {
          if (alive) setError(`甘特图数据读取失败：${err.message}`);
        });
    };

    /** 套用主窗口状态：配色、清单列表、默认只看当前清单 */
    const applyState = (next: State) => {
      applyPalette(next.palette);
      setStateLists(next.lists);
      if (!filterTouched.current && next.current) {
        setListFilter(next.current);
      }
    };

    loadState()
      .then((next) => {
        if (!alive) return;
        applyState(next);
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setBooted(true);
      });
    refresh();

    window.todoApi?.onStateChanged((next) => {
      if (!alive) return;
      applyState(next);
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(refresh, 400);
    });

    return () => {
      alive = false;
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (event.target instanceof HTMLInputElement) {
        (event.target as HTMLInputElement).blur();
        return;
      }
      window.todoApi?.closeWindow();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 数据到得太快时 spinner 一闪而过，至少让加载态显示一下
  useEffect(() => {
    const timer = window.setTimeout(() => setMinDelayDone(true), 1000);
    return () => window.clearTimeout(timer);
  }, []);

  const todayTime = useMemo(
    () => parseTime(data?.today) || Date.now(),
    [data?.today]
  );

  const tasks = useMemo(() => {
    const all = data?.tasks || [];
    let pool = all;
    if (listFilter !== "all") {
      pool = pool.filter((task) => task.list_id === listFilter);
    }
    const needle = query.trim().toLowerCase();
    if (needle) {
      const byId = new Map(all.map((task) => [task.id, task]));
      const keep = new Set(
        pool
          .filter((task) => task.text.toLowerCase().includes(needle))
          .map((task) => task.id)
      );
      // 命中子任务时把上级链带上，否则根节点不显示、子任务也没法展开
      for (const id of Array.from(keep)) {
        let current = byId.get(id);
        let guard = 0;
        while (current && current.parent_id && byId.has(current.parent_id) && guard < 100) {
          current = byId.get(current.parent_id);
          if (!current) break;
          keep.add(current.id);
          guard += 1;
        }
      }
      pool = pool.filter((task) => keep.has(task.id));
    }
    return pool;
  }, [data, listFilter, query]);

  const hierarchy = useMemo(() => {
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const roots: GanttTask[] = [];
    const childrenByRoot = new Map<string, GanttTask[]>();
    for (const task of tasks) {
      if (!task.parent_id || !byId.has(task.parent_id)) {
        roots.push(task);
        continue;
      }
      let top = task;
      let guard = 0;
      while (top.parent_id && byId.has(top.parent_id) && guard < 100) {
        const parent = byId.get(top.parent_id);
        if (!parent) break;
        top = parent;
        guard += 1;
      }
      const bucket = childrenByRoot.get(top.id);
      if (bucket) bucket.push(task);
      else childrenByRoot.set(top.id, [task]);
    }
    return { roots, childrenByRoot };
  }, [tasks]);

  const expandableRoots = useMemo(
    () => hierarchy.roots.filter(
      (task) => (hierarchy.childrenByRoot.get(task.id)?.length || 0) > 0
    ),
    [hierarchy]
  );

  // 顶部根任务压行；展开的根任务，把它的子任务排期额外追加到它所在行的下面
  const displayRows = useMemo(() => {
    const rows: DisplayRow[] = [];
    for (const lane of packLanes(hierarchy.roots)) {
      rows.push({ key: `lane-${lane.map((task) => task.id).join("-")}`, tasks: lane });
      for (const root of lane) {
        if (!expanded.has(root.id)) continue;
        const kids = hierarchy.childrenByRoot.get(root.id);
        if (!kids || !kids.length) continue;
        packLanes(kids).forEach((kidLane, index) => {
          rows.push({
            key: `kids-${root.id}-${index}`,
            tasks: kidLane,
            childOf: root,
          });
        });
      }
    }
    return rows;
  }, [hierarchy, expanded]);

  const availableWidth = Math.max(480, window.innerWidth - 60);

  const layout = useMemo(() => {
    const colW = fitColWidth(unit, tasks, todayTime, availableWidth);
    return buildLayout(unit, tasks, todayTime, colW);
  }, [tasks, unit, todayTime]);

  // 历史很短、列宽又顶到最大值时，时间轴会铺不满窗口：整体靠右，
  // 保证“今天”还是在最右边，左边留白。
  const alignPad = Math.max(0, availableWidth - layout.width);

  const stats = useMemo(() => {
    const done = tasks.filter((task) => task.done).length;
    return { total: tasks.length, done, pending: tasks.length - done };
  }, [tasks]);

  const allExpanded = expandableRoots.length > 0
    && expandableRoots.every((task) => expanded.has(task.id));

  /**
   * 展开 / 收起一个根任务的子任务排期
   * @param id 根任务 id
   */
  function toggleExpand(id: string) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** 一次展开 / 收起全部带子任务的根任务 */
  function toggleAllExpand() {
    if (allExpanded) {
      setExpanded(new Set());
      return;
    }
    setExpanded(new Set(expandableRoots.map((task) => task.id)));
  }

  /**
   * 拖右下角调整窗口大小（窗口本身是透明的，不能只靠系统边缘）
   * @param event 按下事件
   */
  function onGripDown(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const start = {
      x: event.clientX,
      y: event.clientY,
      width: window.innerWidth,
      height: window.innerHeight,
    };
    let last = 0;
    const move = (ev: PointerEvent) => {
      const now = Date.now();
      if (now - last < 30) return;
      last = now;
      const width = Math.max(860, start.width + ev.clientX - start.x);
      const height = Math.max(480, start.height + ev.clientY - start.y);
      void window.todoApi?.resize(width, height);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const listOptions = useMemo(() => {
    const seen = new Map<string, { id: string; name: string; hidden: boolean }>();
    // 先放主窗口里的正常清单（没有任务也能选），再补隐藏清单
    for (const list of stateLists) {
      seen.set(list.id, { id: list.id, name: list.name, hidden: false });
    }
    for (const task of data?.tasks || []) {
      if (!seen.has(task.list_id)) {
        seen.set(task.list_id, {
          id: task.list_id,
          name: task.list_name,
          hidden: task.hidden,
        });
      }
    }
    return Array.from(seen.values());
  }, [data, stateLists]);

  useEffect(() => {
    if (!data || unitTouched.current) return;
    // 第一次打开（或换了清单）时，按当前清单的历史跨度挑默认粒度
    let min = 0;
    let max = 0;
    for (const task of tasks) {
      const start = parseTime(task.start);
      const end = parseTime(task.end);
      if (start && (!min || start < min)) min = start;
      if (end > max) max = end;
    }
    max = Math.max(max, todayTime);
    const days = min && max ? (max - min) / DAY_MS : 0;
    let next: Unit = "month";
    if (days <= 60) next = "day";
    else if (days <= 730) next = "week";
    else if (days > 3650) next = "year";
    setUnit(next);
  }, [data, listFilter, todayTime]);

  useEffect(() => {
    if (!data) return;
    if (!readyRef.current) {
      readyRef.current = true;
      notifyReady("gantt");
    }
  }, [data]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !data) return;
    // 第一次打开 / 换粒度 / 换清单时，把今天放到最右边；平时不打断用户浏览
    const key = `${unit}|${listFilter}`;
    if (hasScrolled.current && lastScrollKey.current === key) return;
    hasScrolled.current = true;
    lastScrollKey.current = key;
    const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    el.scrollLeft = maxLeft;
  }, [data, layout, unit, listFilter, todayTime]);

  /**
   * 切换时间粒度
   * @param next 新的粒度
   */
  function pickUnit(next: Unit) {
    unitTouched.current = true;
    setHover(null);
    setUnit(next);
  }

  function scrollToToday() {
    const el = scrollRef.current;
    if (!el || !layout.todayVisible) return;
    const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    el.scrollTo({ left: maxLeft, behavior: "smooth" });
  }

  const top = topGroups(layout.unit, layout.columns);
  const headerHeight = top.length ? 46 : 28;

  const styleVars = {
    "--col-w": `${layout.colW}px`,
  } as CSSProperties;

  if (!data || !booted || !minDelayDone) {
    return (
      <div className="gantt-frame loading">
        <div className="gantt-loading">
          <span className="gantt-spinner" />
          <span className="gantt-loading-text">{error || "加载中…"}</span>
        </div>
        <div className="gantt-grip" title="拖动调整大小" onPointerDown={onGripDown} />
      </div>
    );
  }

  return (
    <div className="gantt-frame">
      <div className="gantt-head drag">
        <span className="gantt-title">甘特图</span>
        <span className="gantt-sub">
          {data
            ? `共 ${stats.total} 项 · 已完成 ${stats.done} · 进行中 ${stats.pending} · 占用 ${displayRows.length} 行`
            : "加载中…"}
        </span>
        <span className="grow" />
        <button
          className="gantt-close no-drag"
          title="关闭"
          onClick={() => window.todoApi?.closeWindow()}
        >
          ×
        </button>
      </div>

      <div className="gantt-toolbar">
        <div className="gantt-units">
          {(Object.keys(UNIT_INFO) as Unit[]).map((key) => (
            <button
              key={key}
              className={`gantt-unit${unit === key ? " on" : ""}`}
              onClick={() => pickUnit(key)}
            >
              {UNIT_INFO[key].label}
            </button>
          ))}
        </div>
        <select
          className="gantt-select"
          value={listFilter}
          onChange={(event) => {
            filterTouched.current = true;
            setListFilter(event.target.value);
          }}
        >
          <option value="all">全部清单</option>
          {listOptions.map((list) => (
            <option key={list.id} value={list.id}>
              {list.name}
              {list.hidden ? "（已隐藏）" : ""}
            </option>
          ))}
        </select>
        <input
          className="gantt-search"
          placeholder="搜索任务…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          className="gantt-today-btn"
          disabled={!layout.todayVisible}
          onClick={scrollToToday}
        >
          回到今天
        </button>
        {layout.todayVisible ? (
          <span className="gantt-today-date">{String(data?.today || "").slice(0, 10)}</span>
        ) : null}
        {expandableRoots.length ? (
          <button className="gantt-expand-all" onClick={toggleAllExpand}>
            {allExpanded ? "收起子任务" : "展开子任务"}
          </button>
        ) : null}
        <span className="grow" />
        <span className="gantt-hint">悬停看任务 · 点根任务展开子任务</span>
        <span className="gantt-legend">
          <i className="gantt-legend-done" /> 已完成
          <i className="gantt-legend-pending" /> 进行中
        </span>
      </div>

      {error ? <div className="gantt-error">{error}</div> : null}

      <div className="gantt-scroll" ref={scrollRef}>
        {data ? (
          <div
            className="gantt-canvas"
            style={{
              ...styleVars,
              width: layout.width + alignPad,
              paddingLeft: alignPad,
            }}
          >
            <div className="gantt-headrow" style={{ height: headerHeight }}>
              <div className="gantt-track gantt-head-track" style={{ width: layout.width }}>
                {top.length ? (
                  <div className="gantt-top">
                    {top.map((group, index) => {
                      const text = group.width >= 90
                        ? group.label
                        : group.width >= 30
                          ? group.short
                          : "";
                      return (
                        <span
                          key={index}
                          className="gantt-top-cell"
                          style={{ width: group.width }}
                        >
                          {text ? <span className="gantt-top-label">{text}</span> : null}
                        </span>
                      );
                    })}
                  </div>
                ) : null}
                <div className={`gantt-bottom${top.length ? "" : " single"}`}>
                  {layout.columns.map((column) => {
                    const date = new Date(column.start);
                    const weekend = layout.unit === "day"
                      && (date.getDay() === 0 || date.getDay() === 6);
                    const isToday = todayTime >= column.start && todayTime < column.end;
                    return (
                      <span
                        key={column.start}
                        className={`gantt-col${weekend ? " weekend" : ""}${isToday ? " today" : ""}${layout.colW < 30 ? " tight" : ""}`}
                        style={{ width: column.width }}
                        title={columnTitle(layout.unit, column.start)}
                      >
                        {columnLabel(layout.unit, column.start, layout.colW)}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>

            {layout.todayVisible ? (
              <div
                className="gantt-today-line"
                style={{ left: alignPad + Math.max(0, layout.todayPos - 1), top: headerHeight }}
              />
            ) : null}

            <div className="gantt-rows">
              {displayRows.map((row) => (
                <div
                  className={`gantt-row gantt-lane-row${row.childOf ? " gantt-child-row" : ""}`}
                  key={row.key}
                >
                  <div className="gantt-track" style={{ width: layout.width }}>
                    {row.tasks.map((task) => {
                      const start = parseTime(task.start) || layout.from;
                      const end = parseTime(task.end) || start;
                      const leftPx = layout.position(start);
                      const widthPx = Math.max(5, layout.position(end) - leftPx);
                      const color = task.list_color || "#5b9cff";
                      const kids = row.childOf
                        ? undefined
                        : hierarchy.childrenByRoot.get(task.id);
                      const hasKids = Boolean(kids && kids.length);
                      const isExpanded = expanded.has(task.id);
                      return (
                        <div
                          className={`gantt-bar${task.done ? "" : " pending"}${hasKids ? " expandable" : ""}`}
                          key={task.id}
                          style={{
                            left: leftPx,
                            width: widthPx,
                            background: task.done ? color : hexAlpha(color, 0.22),
                            borderColor: color,
                          }}
                          onMouseEnter={(event) =>
                            setHover({
                              task,
                              x: event.clientX,
                              y: event.clientY,
                              kids: kids?.length || 0,
                              expanded: isExpanded,
                            })}
                          onMouseMove={(event) =>
                            setHover({
                              task,
                              x: event.clientX,
                              y: event.clientY,
                              kids: kids?.length || 0,
                              expanded: isExpanded,
                            })}
                          onMouseLeave={() => setHover(null)}
                          onClick={hasKids ? () => toggleExpand(task.id) : undefined}
                        >
                          {hasKids ? (
                            <i className={`gantt-caret${isExpanded ? " open" : ""}`} />
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
              {!displayRows.length ? (
                <div className="gantt-empty">
                  {query.trim() ? "没有匹配的任务" : "还没有任务记录"}
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="gantt-empty">{error || "加载中…"}</div>
        )}
      </div>

      {hover ? (
        <div
          className="gantt-tip"
          style={{
            left: Math.min(hover.x + 14, window.innerWidth - 260),
            top: Math.min(hover.y + 16, window.innerHeight - 140),
          }}
        >
          <div className="gantt-tip-title">{hover.task.text || "未命名"}</div>
          <div className="gantt-tip-row">
            {hover.task.list_name}
            <span className="gantt-tip-status">
              {hover.task.done ? "已完成" : "进行中"}
            </span>
          </div>
          <div className="gantt-tip-row">开始：{formatDateTime(parseTime(hover.task.start))}</div>
          <div className="gantt-tip-row">
            {hover.task.done ? "完成：" : "至今："}
            {formatDateTime(parseTime(hover.task.end))}
          </div>
          <div className="gantt-tip-row">
            用时：{formatSpan(parseTime(hover.task.start), parseTime(hover.task.end))}
          </div>
          {hover.kids ? (
            <div className="gantt-tip-row gantt-tip-action">
              {hover.expanded
                ? "点击收起子任务"
                : `点击展开 ${hover.kids} 个子任务`}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="gantt-grip" title="拖动调整大小" onPointerDown={onGripDown} />
    </div>
  );
}
