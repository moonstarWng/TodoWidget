import type { Palette } from "./types";

export const PALETTE_KEYS = [
  "bg", "bg_alt", "head", "border", "group_bg", "hover", "fg", "fg_dim",
  "fg_faint", "accent", "done", "group", "sel", "tab_done",
  "head_bg", "foot_bg", "head_fg", "head_dim", "head_faint",
  "font_cn", "font_latin",
];

export function applyPalette(palette: Palette) {
  const root = document.documentElement;
  for (const key of PALETTE_KEYS) {
    const value = palette[key];
    if (typeof value === "string") {
      root.style.setProperty(`--${key.replace(/_/g, "-")}`, value);
    }
  }
  const quote = (name: string) => `"${name.replace(/"/g, "")}"`;
  const family = [palette.font_cn, palette.font_latin]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .map(quote);
  const fallback = '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif';
  root.style.setProperty(
    "--font-family",
    family.length ? `${family.join(", ")}, ${fallback}` : fallback
  );
}
