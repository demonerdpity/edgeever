import { describe, expect, test } from "bun:test";
import {
  DEFAULT_DARK_TITLEBAR_THEME,
  DEFAULT_LIGHT_TITLEBAR_THEME,
  WINDOWS_TITLEBAR_HEIGHT,
  applyWindowThemeToWindow,
  createWindowChromeOptions,
  isCustomWindowsTitleBarSupported,
  normalizeWindowThemePayload,
} from "./window-titlebar.mjs";

const createFakeWindow = (overrides = {}) => {
  const calls = [];
  return {
    calls,
    isDestroyed: () => false,
    setBackgroundColor: (value) => calls.push(["setBackgroundColor", value]),
    setTitleBarOverlay: (value) => calls.push(["setTitleBarOverlay", value]),
    ...overrides,
  };
};

describe("windows title bar support", () => {
  test("only Windows uses the overlay title bar", () => {
    expect(isCustomWindowsTitleBarSupported("win32")).toBe(true);
    expect(isCustomWindowsTitleBarSupported("darwin")).toBe(false);
    expect(isCustomWindowsTitleBarSupported("linux")).toBe(false);
  });
});

describe("window theme payload validation", () => {
  test("accepts hex colors and lowercases them", () => {
    expect(normalizeWindowThemePayload({
      backgroundColor: "#EAE6DE",
      symbolColor: "#494640",
      appearance: "light",
    })).toEqual({
      backgroundColor: "#eae6de",
      symbolColor: "#494640",
      appearance: "light",
      themeSource: "light",
    });
    expect(normalizeWindowThemePayload({
      backgroundColor: "#141311",
      symbolColor: "#E2DDD3",
      appearance: "dark",
      themeSource: "system",
    })).toEqual({
      backgroundColor: "#141311",
      symbolColor: "#e2ddd3",
      appearance: "dark",
      themeSource: "system",
    });
  });

  test("defaults a missing appearance to light", () => {
    expect(normalizeWindowThemePayload({ backgroundColor: "#141311", symbolColor: "#e2ddd3" })).toEqual({
      backgroundColor: "#141311",
      symbolColor: "#e2ddd3",
      appearance: "light",
      themeSource: "light",
    });
    expect(normalizeWindowThemePayload({
      backgroundColor: "#141311",
      symbolColor: "#e2ddd3",
      appearance: null,
    })).toEqual({
      backgroundColor: "#141311",
      symbolColor: "#e2ddd3",
      appearance: "light",
      themeSource: "light",
    });
  });

  test("rejects invalid colors and appearances", () => {
    expect(normalizeWindowThemePayload(null)).toBeNull();
    expect(normalizeWindowThemePayload("dark")).toBeNull();
    expect(normalizeWindowThemePayload(["#eae6de", "#494640"])).toBeNull();
    expect(normalizeWindowThemePayload({ backgroundColor: "#eae6d", symbolColor: "#494640" })).toBeNull();
    expect(normalizeWindowThemePayload({ backgroundColor: "rgb(1,2,3)", symbolColor: "#494640" })).toBeNull();
    expect(normalizeWindowThemePayload({ backgroundColor: "#eae6de", symbolColor: "#49464000" })).toBeNull();
    expect(normalizeWindowThemePayload({ backgroundColor: "#eae6de" })).toBeNull();
    expect(normalizeWindowThemePayload({
      backgroundColor: "#eae6de",
      symbolColor: "#494640",
      appearance: "sepia",
    })).toBeNull();
    expect(normalizeWindowThemePayload({
      backgroundColor: "#eae6de",
      symbolColor: "#494640",
      appearance: "light",
      themeSource: "auto",
    })).toBeNull();
  });
});

describe("window chrome options", () => {
  test("uses the light paper title bar on Windows by default", () => {
    expect(createWindowChromeOptions({ platform: "win32", shouldUseDarkColors: false })).toEqual({
      backgroundColor: DEFAULT_LIGHT_TITLEBAR_THEME.backgroundColor,
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: DEFAULT_LIGHT_TITLEBAR_THEME.backgroundColor,
        symbolColor: DEFAULT_LIGHT_TITLEBAR_THEME.symbolColor,
        height: WINDOWS_TITLEBAR_HEIGHT,
      },
    });
  });

  test("uses the dark title bar when the system is dark", () => {
    expect(createWindowChromeOptions({ platform: "win32", shouldUseDarkColors: true })).toEqual({
      backgroundColor: DEFAULT_DARK_TITLEBAR_THEME.backgroundColor,
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: DEFAULT_DARK_TITLEBAR_THEME.backgroundColor,
        symbolColor: DEFAULT_DARK_TITLEBAR_THEME.symbolColor,
        height: WINDOWS_TITLEBAR_HEIGHT,
      },
    });
  });

  test("prefers the cached renderer theme over the system appearance", () => {
    expect(createWindowChromeOptions({
      platform: "win32",
      shouldUseDarkColors: true,
      theme: { backgroundColor: "#F2EFE4", symbolColor: "#494640", appearance: "light" },
    })).toEqual({
      backgroundColor: "#f2efe4",
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#f2efe4", symbolColor: "#494640", height: WINDOWS_TITLEBAR_HEIGHT },
    });
  });

  test("leaves the native frame alone outside Windows", () => {
    for (const platform of ["darwin", "linux"]) {
      expect(createWindowChromeOptions({ platform, shouldUseDarkColors: false })).toEqual({ backgroundColor: "#eae6de" });
      expect(createWindowChromeOptions({ platform, shouldUseDarkColors: true })).toEqual({ backgroundColor: "#141311" });
      expect(createWindowChromeOptions({
        platform,
        theme: { backgroundColor: "#181620", symbolColor: "#e2ddd3", appearance: "dark" },
      })).toEqual({ backgroundColor: "#181620" });
    }
  });
});

describe("applying a window theme", () => {
  test("sets the background and the Windows overlay", () => {
    const window = createFakeWindow();
    expect(applyWindowThemeToWindow(window, {
      backgroundColor: "#1E2320",
      symbolColor: "#E2DDD3",
      appearance: "dark",
    }, { platform: "win32" })).toBe(true);
    expect(window.calls).toEqual([
      ["setBackgroundColor", "#1e2320"],
      ["setTitleBarOverlay", { color: "#1e2320", symbolColor: "#e2ddd3", height: WINDOWS_TITLEBAR_HEIGHT }],
    ]);
  });

  test("keeps a transparent material window's background while updating the overlay", () => {
    const window = createFakeWindow();
    expect(applyWindowThemeToWindow(window, {
      backgroundColor: "#eae6de",
      symbolColor: "#494640",
      appearance: "light",
    }, { platform: "win32", skipBackgroundColor: true })).toBe(true);
    expect(window.calls).toEqual([
      ["setTitleBarOverlay", { color: "#eae6de", symbolColor: "#494640", height: WINDOWS_TITLEBAR_HEIGHT }],
    ]);
  });

  test("ignores destroyed windows and invalid themes", () => {
    const destroyed = createFakeWindow({ isDestroyed: () => true });
    expect(applyWindowThemeToWindow(destroyed, {
      backgroundColor: "#eae6de",
      symbolColor: "#494640",
      appearance: "light",
    }, { platform: "win32" })).toBe(false);
    expect(destroyed.calls).toEqual([]);
    const window = createFakeWindow();
    expect(applyWindowThemeToWindow(window, null, { platform: "win32" })).toBe(false);
    expect(applyWindowThemeToWindow(null, {
      backgroundColor: "#eae6de",
      symbolColor: "#494640",
      appearance: "light",
    }, { platform: "win32" })).toBe(false);
    expect(window.calls).toEqual([]);
  });

  test("only sets the background color outside Windows", () => {
    const window = createFakeWindow();
    expect(applyWindowThemeToWindow(window, {
      backgroundColor: "#f3f1f7",
      symbolColor: "#494640",
      appearance: "light",
    }, { platform: "darwin" })).toBe(true);
    expect(window.calls).toEqual([["setBackgroundColor", "#f3f1f7"]]);
  });

  test("reports failure when the overlay call throws", () => {
    const window = createFakeWindow({
      setTitleBarOverlay: () => { throw new Error("unsupported"); },
    });
    expect(applyWindowThemeToWindow(window, {
      backgroundColor: "#eae6de",
      symbolColor: "#494640",
      appearance: "light",
    }, { platform: "win32" })).toBe(false);
  });
});
