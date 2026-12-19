import type { DiffsThemeNames, ThemesType } from "@pierre/diffs";

export const DIFF_THEME: ThemesType = {
  dark: "pierre-dark",
  light: "pierre-light",
} satisfies Record<"dark" | "light", DiffsThemeNames>;

/** Options shared by every diff/file surface in the app. */
export const BASE_DIFF_OPTIONS = {
  theme: DIFF_THEME,
  themeType: "system",
  overflow: "scroll",
  lineDiffType: "word",
} as const;
