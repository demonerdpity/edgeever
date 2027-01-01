import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { getEditorChromeStyles } from "../components/local-tiptap/editor-chrome-styles";
import {
  getMobilePaletteColors,
  resolveMobileThemeColor,
  resolveMobileThemeStyles,
} from "./mobile-theme-colors";
import { MOBILE_APP_PALETTES, type MobileAppPalette } from "./preferences";

describe("mobile theme colors", () => {
  test("maps neutral charcoal and semantic foreground colors in the default warm palette", () => {
    expect(resolveMobileThemeColor("#2a3037", "dark")).toBe("#E8E4DC");
    expect(resolveMobileThemeColor("#0f172a", "dark")).toBe("#E8E4DC");
    expect(resolveMobileThemeColor("#525b66", "dark")).toBe("#B8B1A5");
    expect(resolveMobileThemeColor("#92400E", "dark")).toBe("#fde68a");
    expect(resolveMobileThemeColor("#1d4ed8", "dark")).toBe("#93c5fd");
  });

  test("maps charcoal surfaces, primary buttons, and semantic borders in the default warm palette", () => {
    expect(resolveMobileThemeColor("#f7f8fa", "dark", "background")).toBe("#141311");
    expect(resolveMobileThemeColor("#ffffff", "dark", "background")).toBe("#23211E");
    expect(resolveMobileThemeColor("#2a3037", "dark", "background")).toBe("#3E3A33");
    expect(resolveMobileThemeColor("#45494e", "dark", "background")).toBe("#3E3A33");
    expect(resolveMobileThemeColor("#525252", "dark", "background")).toBe("#3E3A33");
    expect(resolveMobileThemeColor("#e8ecf0", "dark", "background")).toBe("#3A3630");
    expect(resolveMobileThemeColor("#ffffff", "dark", "border")).toBe("#23211E");
    expect(resolveMobileThemeColor("#45494e", "dark", "border")).toBe("#4A453E");
    expect(resolveMobileThemeColor("#525252", "dark", "border")).toBe("#4A453E");
    expect(resolveMobileThemeColor("#fef3c7", "dark", "background")).toBe("#78350f");
    expect(resolveMobileThemeColor("#eff6ff", "dark", "background")).toBe("#172554");
    expect(resolveMobileThemeColor("#bfdbfe", "dark", "border")).toBe("#1e3a8a");
  });

  test("maps light-mode neutral surfaces and the slate accent onto the warm paper palette", () => {
    expect(resolveMobileThemeColor("#f8fafc", "light", "background")).toBe("#F7F4EE");
    expect(resolveMobileThemeColor("#ffffff", "light", "background")).toBe("#FAF8F3");
    expect(resolveMobileThemeColor("#e2e8f0", "light", "border")).toBe("#E2DDD3");
    expect(resolveMobileThemeColor("#2a3037", "light")).toBe("#2E2D2A");
    expect(resolveMobileThemeColor("#64748b", "light")).toBe("#575350");
    expect(resolveMobileThemeColor("#12c578", "light", "background")).toBe("#5B7285");
    expect(resolveMobileThemeColor("#16a06e", "light", "foreground")).toBe("#5B7285");
  });

  test("resolves StyleSheet-shaped records for both light and dark palettes", () => {
    const styles = { card: { backgroundColor: "#ffffff", borderColor: "#e2e8f0", color: "#2a3037" } };
    expect(resolveMobileThemeStyles(styles, "light")).toEqual({
      card: { backgroundColor: "#FAF8F3", borderColor: "#E2DDD3", color: "#2E2D2A" },
    });
    expect(resolveMobileThemeStyles(styles, "dark")).toEqual({
      card: { backgroundColor: "#23211E", borderColor: "#2E2C27", color: "#E8E4DC" },
    });
    expect(resolveMobileThemeStyles(styles, "dark", "linear-slate")).toEqual({
      card: { backgroundColor: "#1B1E24", borderColor: "#2A2E38", color: "#E7E9EE" },
    });
  });

  test("maps every built-in palette's light and dark core colors", () => {
    const expected: Record<MobileAppPalette, {
      light: { canvas: string; card: string; accent: string };
      dark: { canvas: string; card: string; accent: string };
    }> = {
      "claude-warm": {
        light: { canvas: "#F7F4EE", card: "#FAF8F3", accent: "#5B7285" },
        dark: { canvas: "#141311", card: "#23211E", accent: "#8CA3B8" },
      },
      "morandi-blue": {
        light: { canvas: "#EFF2F6", card: "#F9FBFD", accent: "#4A7298" },
        dark: { canvas: "#161B22", card: "#202833", accent: "#7AA2C9" },
      },
      "mist-violet": {
        light: { canvas: "#F3F1F7", card: "#FBF9FD", accent: "#7B63A6" },
        dark: { canvas: "#181620", card: "#252232", accent: "#A792D1" },
      },
      "linear-slate": {
        light: { canvas: "#F1F2F4", card: "#FFFFFF", accent: "#5E6AD2" },
        dark: { canvas: "#111215", card: "#1B1E24", accent: "#818CF8" },
      },
      "everforest-sage": {
        light: { canvas: "#F2EFE4", card: "#FAF8F0", accent: "#5B8A68" },
        dark: { canvas: "#1E2320", card: "#29302B", accent: "#83B08E" },
      },
    };
    for (const [palette, modes] of Object.entries(expected) as Array<[MobileAppPalette, typeof expected[MobileAppPalette]]>) {
      for (const theme of ["light", "dark"] as const) {
        const colors = getMobilePaletteColors(theme, palette);
        expect({
          palette,
          theme,
          canvas: colors.canvas,
          card: colors.card,
          accent: colors.accent,
        }).toEqual({ palette, theme, ...modes[theme] });
        // Original neutral surfaces, borders, text and brand green resolve to this palette.
        expect(resolveMobileThemeColor("#f8fafc", theme, "background", palette)).toBe(modes[theme].canvas);
        expect(resolveMobileThemeColor("#ffffff", theme, "background", palette)).toBe(modes[theme].card);
        expect(resolveMobileThemeColor("#e2e8f0", theme, "border", palette)).toBe(colors.border);
        expect(resolveMobileThemeColor("#2a3037", theme, "foreground", palette)).toBe(colors.text);
        expect(resolveMobileThemeColor("#12c578", theme, "background", palette)).toBe(modes[theme].accent);
        expect(resolveMobileThemeColor("#16a06e", theme, "foreground", palette)).toBe(modes[theme].accent);
      }
    }
  });

  test("claude-warm keeps its warm paper sidebar, border and charcoal text tokens", () => {
    expect(getMobilePaletteColors("light", "claude-warm")).toMatchObject({
      canvas: "#F7F4EE",
      sidebar: "#F7F4EE",
      card: "#FAF8F3",
      border: "#E2DDD3",
      accent: "#5B7285",
      text: "#2E2D2A",
    });
    expect(getMobilePaletteColors("dark", "claude-warm")).toMatchObject({
      canvas: "#141311",
      card: "#23211E",
      border: "#2E2C27",
      accent: "#8CA3B8",
      text: "#E8E4DC",
    });
  });

  test("keeps update dot source colors in the workspace styles for palette resolution", () => {
    const workspaceStyles = readFileSync(new URL("../screens/workspace-styles.ts", import.meta.url), "utf8");
    const settingsView = readFileSync(new URL("../screens/WorkspaceSettingsView.tsx", import.meta.url), "utf8");

    expect(workspaceStyles).toMatch(/bottomNavBadge:\s*\{[^}]*backgroundColor:\s*"#12c578"/);
    expect(workspaceStyles).toMatch(/updateDot:\s*\{[^}]*backgroundColor:\s*"#12c578"/);
    expect(settingsView).toMatch(/updateDot:\s*\{[^}]*backgroundColor:\s*"#12c578"/);
    expect(resolveMobileThemeColor("#12c578", "dark", "background")).toBe("#8CA3B8");
    expect(resolveMobileThemeColor("#12c578", "light", "background")).toBe("#5B7285");
  });

  test("keeps mobile icons and structured table free of pure black and navy dark surfaces", () => {
    const iconsSource = readFileSync(new URL("../components/icons.tsx", import.meta.url), "utf8");
    const tableSource = readFileSync(new URL("./mobile-structured-table.ts", import.meta.url), "utf8");

    expect(iconsSource).not.toContain('"#000000"');
    expect(tableSource).not.toContain('"#0b1120"');
    expect(tableSource).not.toContain('"#111827"');
    expect(tableSource).not.toContain('"#18181b"');
    expect(tableSource).not.toContain('"#27272a"');
  });

  test("generates editor chrome styles with the selected palette and PHYCAT reading details", () => {
    for (const palette of MOBILE_APP_PALETTES) {
      for (const theme of ["light", "dark"] as const) {
        const colors = getMobilePaletteColors(theme, palette);
        const css = getEditorChromeStyles(theme, palette, { viewer: true });
        expect(css).toContain(`--ee-bg: ${colors.canvas};`);
        expect(css).toContain(`--ee-card: ${colors.card};`);
        expect(css).toContain(`--ee-accent: ${colors.accent};`);
        expect(css).toContain("background: var(--ee-accent-soft);");
        expect(css).toContain("border-left: 3px solid var(--ee-accent);");
        expect(css).toContain("border-radius: 12px;");
        expect(css).toContain(".edgeever-editor-shell .edgeever-editor-content .tableWrapper");
      }
    }
    expect(getEditorChromeStyles("light")).toBe(getEditorChromeStyles("light", "claude-warm"));
  });
});
