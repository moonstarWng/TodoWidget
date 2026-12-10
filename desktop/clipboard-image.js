const { app, clipboard } = require("electron");
const fs = require("fs");
const path = require("path");

// 剪贴板里可能出现的图片 MIME 和对应扩展名
const CLIPBOARD_IMAGE_EXTS = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
};
// 便签里支持的图片文件扩展名
const NOTE_IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;
// 存放文件名的原始剪贴板格式（资源管理器里复制文件时只有这个，没有位图）
const CLIPBOARD_FILENAME_FORMAT = 'electron application/osclipboard;format="FileNameW"';

/**
 * 读一个 ClipboardItem 里指定 MIME 的数据
 *
 * @param {object} item clipboard.read() 返回的 ClipboardItem
 * @param {string} mime 要取的类型（如 image/png）
 * @param {Function} log 日志函数
 * @returns {Promise<Buffer|null>} 取不到或为空时返回 null
 */
async function readClipboardBlob(item, mime, log) {
  try {
    const blob = await item.getType(mime);
    if (!blob) return null;
    const buffer = Buffer.from(await blob.arrayBuffer());
    return buffer.length ? buffer : null;
  } catch (err) {
    log("clipboard blob read failed:", mime, err.message);
    return null;
  }
}

/**
 * 从 raw FileNameW 数据里取第一个路径（UTF-16LE、多个路径以 \0 分隔）
 *
 * @param {Buffer} buffer FileNameW 的原始字节
 * @returns {string} 第一个路径，取不到返回空串
 */
function firstPathFromFileNameW(buffer) {
  if (!buffer || !buffer.length) return "";
  const text = buffer.toString("utf16le").replace(/\u0000+$/g, "");
  const first = text.split(/\u0000+/).find((part) => part.trim());
  return (first || "").trim();
}

/**
 * 在 text/uri-list 里找 file:// 开头的图片路径
 *
 * @param {string} text text/uri-list 的内容
 * @returns {string} 本地路径，取不到返回空串
 */
function imagePathFromUriList(text) {
  const lines = String(text || "").split(/\r?\n/);
  for (const line of lines) {
    const value = line.trim();
    if (!value.startsWith("file://")) continue;
    let filePath = "";
    try {
      filePath = decodeURIComponent(value.replace(/^file:\/\/\/?/i, ""));
    } catch (err) {
      continue;
    }
    filePath = filePath.replace(/\//g, path.sep);
    if (NOTE_IMAGE_RE.test(filePath)) return filePath;
  }
  return "";
}

/**
 * 剪贴板里是"复制的图片文件"时取出文件路径
 *
 * @param {Array<object>} items clipboard.read() 返回的 ClipboardItem 数组
 * @param {Function} log 日志函数
 * @returns {Promise<string>} 图片文件的绝对路径，没有返回空串
 */
async function clipboardImageFilePath(items, log) {
  for (const item of items) {
    const types = item.types || [];
    if (types.includes("text/uri-list")) {
      const blob = await readClipboardBlob(item, "text/uri-list", log);
      if (blob) {
        const filePath = imagePathFromUriList(blob.toString("utf8"));
        if (filePath) return filePath;
      }
    }
    if (types.includes(CLIPBOARD_FILENAME_FORMAT)) {
      const blob = await readClipboardBlob(item, CLIPBOARD_FILENAME_FORMAT, log);
      if (blob) {
        const filePath = firstPathFromFileNameW(blob);
        if (NOTE_IMAGE_RE.test(filePath)) return filePath;
      }
    }
    // 有的来源只给路径文本：只认整段就是一个图片路径的情况
    if (types.includes("text/plain")) {
      const blob = await readClipboardBlob(item, "text/plain", log);
      if (blob) {
        const text = blob.toString("utf8").trim();
        const isSingleLine = !/[\r\n]/.test(text);
        if (isSingleLine && NOTE_IMAGE_RE.test(text)) return text;
      }
    }
  }
  return "";
}

/**
 * 读剪贴板里的图片（截图位图 / 复制的图片文件），位图先写成临时 PNG。
 * Electron 45 起 clipboard 改用了 W3C 风格的异步 API：read() 返回 ClipboardItem，
 * 旧的 clipboard.readImage() / clipboard.read("FileNameW") 已经不存在了。
 *
 * @param {Function} log 日志函数
 * @returns {Promise<{source: string, temp: string}|null>} source 是图片文件路径，
 *   temp 非空表示这个临时文件用完要删
 */
async function readClipboardImage(log) {
  let items = [];
  try {
    items = await clipboard.read();
  } catch (err) {
    log("read clipboard failed:", err.message);
    return null;
  }
  for (const item of items) {
    const types = item.types || [];
    const imageType = types.find((type) => CLIPBOARD_IMAGE_EXTS[type]);
    if (!imageType) continue;
    const data = await readClipboardBlob(item, imageType, log);
    if (!data || data.length < 8) continue;
    const temp = path.join(
      app.getPath("temp"),
      `todo-paste-${Date.now()}${CLIPBOARD_IMAGE_EXTS[imageType]}`
    );
    await fs.promises.writeFile(temp, data);
    return { source: temp, temp };
  }
  const filePath = await clipboardImageFilePath(items, log);
  if (filePath) return { source: filePath, temp: "" };
  return null;
}

/**
 * 删掉读剪贴板时写出的临时图片
 *
 * @param {string} temp 临时文件路径，空串直接跳过
 * @param {Function} log 日志函数
 */
function removeTempImage(temp, log) {
  if (!temp) return;
  try {
    fs.rmSync(temp, { force: true });
  } catch (err) {
    log("remove paste temp failed:", err.message);
  }
}

module.exports = { readClipboardImage, removeTempImage };
