/**
 * 便签里的本地文件路径：识别、显示信息、插入格式
 *
 * 便签正文里就是纯文本路径（不新增字段），这里负责把 `C:\…\a.xlsx`、
 * `\\nas\共享\图纸.dwg`、带引号的 `"C:\My Files\b.pdf"` 找出来，
 * 并提供文件名 / 目录 / 扩展名给界面显示。
 */

export type FileRef = {
  /** 在整段正文里的起始下标 */
  start: number;
  /** 结束下标（不含） */
  end: number;
  /** 去掉外层引号的完整路径 */
  path: string;
  /** 正文里的原始片段（带引号时含引号），删除/替换时用 */
  token: string;
  /** 是否由引号包起来（路径里有空格时用） */
  quoted: boolean;
};

export type FileStat = {
  exists: boolean;
  isDir: boolean;
};

export type FileStats = Record<string, FileStat>;

/** 识别成文件链接的扩展名 */
export const FILE_EXT_SRC = [
  "xlsx?", "docx?", "pptx?", "pdf", "csv", "txt", "md", "log",
  "zip", "rar", "7z", "gz", "tar",
  "dwg", "dxf", "step", "stp", "igs", "iges", "sldprt", "sldasm", "stl", "obj",
  "png", "jpe?g", "gif", "bmp", "webp", "svg",
  "mp4", "avi", "mov", "wmv", "mkv", "mp3", "wav", "flac",
  "exe", "bat", "cmd", "ps1", "ini", "json", "xml", "html?",
  "py", "js", "ts", "java", "c", "cpp", "h",
].join("|");

/** `C:\` 或 `D:/` */
const DRIVE_SRC = "[A-Za-z]:[\\\\/]";
/** `\\server\` */
const UNC_SRC = "\\\\\\\\[^\\s\\\\/]+[\\\\/]";
/** 路径片段结束：空白、常见中英文标点、右括号 */
const TAIL_LOOKAHEAD = "(?=$|[\\s，。、；：,;）)\\]】」』])";

const QUOTED_RE = new RegExp(`"((?:${DRIVE_SRC}|${UNC_SRC})[^"\\r\\n]*)"`, "g");
const BARE_FILE_RE = new RegExp(
  `(?:${DRIVE_SRC}|${UNC_SRC})[^\\r\\n<>"|?*]*?\\.(?:${FILE_EXT_SRC})${TAIL_LOOKAHEAD}`,
  "gi"
);
const BARE_DIR_RE = new RegExp(
  `(?:${DRIVE_SRC}|${UNC_SRC})[^\\s\\r\\n<>"|?*]*[\\\\/]${TAIL_LOOKAHEAD}`,
  "g"
);

/** 预览渲染用的一整段文件片段：带引号的路径 / 带扩展名的文件 / 结尾带斜杠的目录 */
export const FILE_TOKEN_SRC = [
  `"(?:${DRIVE_SRC}|${UNC_SRC})[^"\\r\\n]*"`,
  `(?:${DRIVE_SRC}|${UNC_SRC})[^\\r\\n<>"|?*]*?\\.(?:${FILE_EXT_SRC})${TAIL_LOOKAHEAD}`,
  `(?:${DRIVE_SRC}|${UNC_SRC})[^\\s\\r\\n<>"|?*]*[\\\\/]${TAIL_LOOKAHEAD}`,
].join("|");

/**
 * 判断一段路径像不像文件/文件夹（防止 `"C:\随便一句"` 也被当成链接）
 * @param path 去掉引号后的路径
 */
export function isPathToken(path: string): boolean {
  if (/[\\/]$/.test(path)) return true;
  return new RegExp(`\\.(?:${FILE_EXT_SRC})$`, "i").test(path);
}

/**
 * 找出一段正文里的所有本地文件路径
 * @param text 正文或其中一行
 * @param base 这段文字在整篇正文里的起始下标（整行渲染时用，便于回写原文）
 */
export function findFileRefs(text: string, base = 0): FileRef[] {
  const found: FileRef[] = [];

  QUOTED_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = QUOTED_RE.exec(text)) !== null) {
    const path = match[1];
    if (!isPathToken(path)) continue;
    found.push({
      start: base + match.index,
      end: base + match.index + match[0].length,
      path,
      token: match[0],
      quoted: true,
    });
  }

  const bare: FileRef[] = [];
  const collect = (pattern: RegExp) => {
    pattern.lastIndex = 0;
    let hit: RegExpExecArray | null;
    while ((hit = pattern.exec(text)) !== null) {
      const path = hit[0];
      bare.push({
        start: base + hit.index,
        end: base + hit.index + path.length,
        path,
        token: path,
        quoted: false,
      });
    }
  };
  collect(BARE_FILE_RE);
  collect(BARE_DIR_RE);

  // 同一位置优先长的（文件优先于它所在的目录），再按出现顺序排
  bare.sort((left, right) => left.start - right.start || right.end - left.end);
  const taken: Array<[number, number]> = found.map((ref) => [ref.start, ref.end]);
  for (const ref of bare) {
    const overlap = taken.some(([from, to]) => ref.start < to && ref.end > from);
    if (overlap) continue;
    taken.push([ref.start, ref.end]);
    found.push(ref);
  }

  found.sort((left, right) => left.start - right.start);
  return found;
}

/**
 * 路径的显示信息
 * @param path 完整路径（可以带结尾斜杠）
 */
export function fileInfo(path: string) {
  const clean = path.replace(/[\\/]+$/, "");
  const cut = Math.max(clean.lastIndexOf("\\"), clean.lastIndexOf("/"));
  const name = cut >= 0 ? clean.slice(cut + 1) : clean;
  const dir = cut >= 0 ? clean.slice(0, cut + 1) : "";
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return {
    name: name || clean || path,
    dir,
    ext,
    isDir: /[\\/]$/.test(path),
  };
}

/**
 * 文件胶囊上的类型徽标文字
 * @param path 完整路径
 */
export function fileBadge(path: string): string {
  const info = fileInfo(path);
  if (info.isDir) return "DIR";
  if (!info.ext) return "FILE";
  return info.ext.slice(0, 4).toUpperCase();
}

/**
 * 文件胶囊的颜色分组（CSS 里的 .ftype.xxx）
 * @param path 完整路径
 */
export function fileKind(path: string): string {
  const { ext, isDir } = fileInfo(path);
  if (isDir) return "dir";
  if (["xlsx", "xls", "csv"].includes(ext)) return "xls";
  if (["docx", "doc"].includes(ext)) return "doc";
  if (ext === "pdf") return "pdf";
  if (["dwg", "dxf", "step", "stp", "igs", "iges", "sldprt", "sldasm", "stl", "obj"].includes(ext)) return "cad";
  if (["zip", "rar", "7z", "gz", "tar"].includes(ext)) return "zip";
  if (["png", "jpg", "jpeg", "gif", "bmp", "webp", "svg"].includes(ext)) return "img";
  return "file";
}

/**
 * 把一个路径变成便签里插入的写法：有空格就用英文引号包起来
 * @param path 完整路径
 */
export function pathToken(path: string): string {
  if (/\s/.test(path)) return `"${path}"`;
  return path;
}
