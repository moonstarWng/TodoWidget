/** 日期相关的小工具：主界面和便签窗口共用 */

/**
 * 两位数补零
 * @param value 数字
 */
export function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * 取本地日期 YYYY-MM-DD
 * @param date 日期对象
 */
export function dayOf(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * 两个 YYYY-MM-DD 相差的天数（to - from，按自然日，不受夏令时影响）
 * @param from 起始日期
 * @param to 结束日期
 */
export function dayDiff(from: string, to: string): number {
  const parse = (value: string) => {
    const [year, month, day] = value.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((parse(to) - parse(from)) / 86400000);
}

export type DueInfo = { kind: "late" | "today"; label: string; days?: number };

/**
 * 任务的到期提示：只标超期和今天到期，远期不打扰
 * @param item 任务（只用到 due / done）
 * @param today 今天的 YYYY-MM-DD
 */
export function dueInfo(
  item: { due: string; done: boolean },
  today: string
): DueInfo | null {
  if (!item.due || item.done) return null;
  if (item.due < today) {
    const days = Math.max(1, dayDiff(item.due, today));
    return { kind: "late", label: `超期 ${days} 天`, days };
  }
  if (item.due === today) return { kind: "today", label: "今天到期" };
  return null;
}

/**
 * 快捷日期：offset 天后的 YYYY-MM-DD
 * @param offset 天数，负数表示往前
 */
export function offsetDay(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return dayOf(date);
}

/** 下周一（今天是周一就取 7 天后） */
export function nextMonday(): string {
  const date = new Date();
  const delta = ((8 - date.getDay()) % 7) || 7;
  date.setDate(date.getDate() + delta);
  return dayOf(date);
}

/**
 * 时间戳压成短格式：12-01 09:30；跨年补年份 2025-12-01 09:30
 * @param stamp 后端返回的 YYYY-MM-DD HH:mm:ss
 * @param today 今天的 YYYY-MM-DD
 */
export function fmtStamp(stamp: string, today: string): string {
  const clean = String(stamp || "").trim();
  if (!clean) return "—";
  const date = clean.slice(0, 10);
  const time = clean.slice(11, 16);
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  const display = sameYear ? date.slice(5) : date;
  return time ? `${display} ${time}` : display;
}
