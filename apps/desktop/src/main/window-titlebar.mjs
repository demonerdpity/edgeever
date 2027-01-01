// Borderless Windows title bar: the renderer paints its own 32px bar over the
// native window controls overlay, so the chrome follows the app theme instead
// of showing a white system caption strip.

export const WINDOWS_TITLEBAR_HEIGHT = 32;

export const DEFAULT_LIGHT_TITLEBAR_THEME = Object.freeze({
  backgroundColor: "#eae6de",
  symbolColor: "#494640",
  appearance: "light",
});

export const DEFAULT_DARK_TITLEBAR_THEME = Object.freeze({
  backgroundColor: "#141311",
  symbolColor: "#e2ddd3",
  appearance: "dark",
});

const HEX_COLOR = /^#[0-9a-f]{6}$/;

const normalizeHexColor = (value) => {
  if (typeof value !== "string") return null;
  const color = value.trim().toLowerCase();
  return HEX_COLOR.test(color) ? color : null;
};

export const isCustomWindowsTitleBarSupported = (platform = process.platform) =>
  platform === "win32";

export const normalizeWindowThemePayload = (input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const backgroundColor = normalizeHexColor(input.backgroundColor);
  const symbolColor = normalizeHexColor(input.symbolColor);
  if (!backgroundColor || !symbolColor) return null;
  const appearance = input.appearance ?? "light";
  if (appearance !== "light" && appearance !== "dark") return null;
  const themeSource = input.themeSource ?? appearance;
  if (themeSource !== "system" && themeSource !== "light" && themeSource !== "dark") return null;
  return { backgroundColor, symbolColor, appearance, themeSource };
};

export const createWindowChromeOptions = ({
  platform = process.platform,
  shouldUseDarkColors = false,
  theme = null,
} = {}) => {
  const resolved = normalizeWindowThemePayload(theme)
    ?? (shouldUseDarkColors ? DEFAULT_DARK_TITLEBAR_THEME : DEFAULT_LIGHT_TITLEBAR_THEME);
  // Every platform paints the themed color behind the first frame, so the
  // window never flashes white while the renderer boots.
  if (!isCustomWindowsTitleBarSupported(platform)) {
    return { backgroundColor: resolved.backgroundColor };
  }
  return {
    backgroundColor: resolved.backgroundColor,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: resolved.backgroundColor,
      symbolColor: resolved.symbolColor,
      height: WINDOWS_TITLEBAR_HEIGHT,
    },
  };
};

export const applyWindowThemeToWindow = (
  window,
  theme,
  { platform = process.platform, skipBackgroundColor = false } = {},
) => {
  const normalized = normalizeWindowThemePayload(theme);
  if (!window || window.isDestroyed?.() || !normalized) return false;
  if (!skipBackgroundColor) window.setBackgroundColor?.(normalized.backgroundColor);
  if (isCustomWindowsTitleBarSupported(platform)) {
    try {
      window.setTitleBarOverlay?.({
        color: normalized.backgroundColor,
        symbolColor: normalized.symbolColor,
        height: WINDOWS_TITLEBAR_HEIGHT,
      });
    } catch {
      // Old Windows versions and special windows reject the overlay.
      return false;
    }
  }
  return true;
};
