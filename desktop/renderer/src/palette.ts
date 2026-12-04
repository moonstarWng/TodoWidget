import type { Palette } from "./types";

export const PALETTE_KEYS = [
  "bg", "bg_alt", "head", "border", "group_bg", "hover", "fg", "fg_dim",
  "fg_faint", "accent", "done", "group", "sel", "tab_done",
  "head_bg", "foot_bg", "head_fg", "head_dim", "head_faint",
];

export function applyPalette(palette: Palette) {
  const root = document.documentElement;
  for (const key of PALETTE_KEYS) {
    const value = palette[key];
    if (typeof value === "string") {
      root.style.setProperty(`--${key.replace(/_/g, "-")}`, value);
    }
  }
}
