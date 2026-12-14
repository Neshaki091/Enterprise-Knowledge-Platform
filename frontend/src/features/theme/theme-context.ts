import { createContext, useContext } from "react";

/** Chế độ người dùng chọn; "system" theo `prefers-color-scheme` của thiết bị. */
export type ThemeMode = "light" | "dark" | "system";

/** Chế độ thực tế đang áp dụng lên `<html>`. */
export type ResolvedTheme = "light" | "dark";

export interface ThemeContextValue {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  toggle: () => void;
}

export const THEME_STORAGE_KEY = "ekp.ui.theme";

export const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Truy cập theme hiện tại; ném lỗi sớm nếu component nằm ngoài provider. */
export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme phải nằm trong <ThemeProvider>");
  return context;
}
