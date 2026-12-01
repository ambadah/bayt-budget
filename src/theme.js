// Theme: follows the system by default, remembers an explicit choice.

const KEY = "bayt:theme";
export const MODES = ["system", "light", "dark"];

const media = window.matchMedia?.("(prefers-color-scheme: dark)");

export function stored() {
  try {
    const v = localStorage.getItem(KEY);
    return MODES.includes(v) ? v : "system";
  } catch {
    return "system";
  }
}

/** The theme actually in effect right now. */
export function resolved(mode = stored()) {
  if (mode === "system") return media?.matches ? "dark" : "light";
  return mode;
}

export function apply(mode = stored()) {
  const theme = resolved(mode);
  document.documentElement.dataset.theme = theme;
  // Keep the iOS status bar and Android toolbar in step with the page.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#11181B" : "#F7F7F5");
  return theme;
}

export function set(mode) {
  try {
    if (mode === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
  } catch {}
  return apply(mode);
}

/** Re-apply when the OS flips, but only while we are following it. */
export function watch(onChange) {
  media?.addEventListener?.("change", () => {
    if (stored() === "system") {
      apply("system");
      onChange?.();
    }
  });
}
