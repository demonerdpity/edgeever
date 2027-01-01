import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readGlobalsCss } from "../styles/read-globals-css.mjs";
import { contrastRatio } from "./color-contrast";
import {
  DEFAULT_CUSTOM_DARK_COLORS,
  DEFAULT_CUSTOM_LIGHT_COLORS,
  MERMAID_THEME_PREFERENCES,
  normalizeMermaidThemePreference,
  resolveMermaidTheme,
} from "../components/ThemeProvider";

const BUILT_IN_EDITOR_THEMES = [
  "minimal-emerald",
  "outline-emerald",
  "wechat-green",
  "modern-mint",
];

const readDarkThemeTokens = (theme) => {
  const css = readFileSync(new URL(`../styles/editor-themes/${theme}.css`, import.meta.url), "utf8");
  const selector = `:root.dark .edgeever-editor[data-editor-theme="${theme}"]:not([data-editor-theme="default"])`;
  const blockStart = css.indexOf(`${selector} {`);
  expect(blockStart).toBeGreaterThanOrEqual(0);
  const blockEnd = css.indexOf("}", blockStart);
  const block = css.slice(blockStart, blockEnd);
  const tokens = Object.fromEntries(
    [...block.matchAll(/--editor-theme-([\w-]+):\s*(#[\da-f]{6}|var\([^;]+\));/gi)].map((match) => [match[1], match[2]])
  );
  return { block, css, tokens };
};

describe("dark theme contracts", () => {
  test("default custom editor themes meet their contrast thresholds", () => {
    for (const colors of [DEFAULT_CUSTOM_LIGHT_COLORS, DEFAULT_CUSTOM_DARK_COLORS]) {
      expect(contrastRatio(colors.text, colors.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.muted, colors.soft)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.heading, colors.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.accent, colors.background)).toBeGreaterThanOrEqual(3);
    }
  });

  test("public shares and divided surfaces have explicit dark rules", () => {
    const css = readGlobalsCss();
    const memoCard = readFileSync(new URL("../components/MemoCard.tsx", import.meta.url), "utf8");
    expect(css).toContain(":root.dark .edgeever-public-share .ProseMirror");
    expect(css).toContain("color: hsl(var(--foreground));");
    expect(css).toContain("--workspace-memo-divider: #383530;");
    expect(css).toContain(":root.dark .edgeever-workspace-memo-list .edgeever-memo-divider");
    expect(memoCard).toContain("edgeever-memo-divider");
    expect(memoCard).not.toContain("dark:lg:border-slate-300");
    expect(memoCard).not.toContain("dark:lg:border-slate-300/70");
  });

  test("components do not add a second dark: color path on top of theme tokens", () => {
    const css = readGlobalsCss();
    const notebookPane = [
      readFileSync(new URL("../components/NotebookPane.tsx", import.meta.url), "utf8"),
      readFileSync(new URL("../components/notebook-pane/SidebarPrimitives.tsx", import.meta.url), "utf8"),
      readFileSync(new URL("../components/notebook-pane/SyncStatusBar.tsx", import.meta.url), "utf8"),
    ].join("\n");
    const companion = readFileSync(new URL("../components/CompanionActionCard.tsx", import.meta.url), "utf8");
    const badge = readFileSync(new URL("../components/ui/badge.tsx", import.meta.url), "utf8");

    expect(css).not.toContain('[class~="bg-white"]');
    expect(css).not.toContain('[class~="bg-slate-50"]');
    expect(css).not.toContain('[class~="text-slate-700"]');
    expect(css).not.toContain("--dark-utility-alpha");
    expect(notebookPane).not.toContain("dark:bg-slate-");
    expect(companion).not.toContain("dark:text-slate-");
    expect(badge).not.toContain("dark:bg-slate-");
  });

  test("workspace dark surfaces stay warm and bundled editor themes blend into the canvas", () => {
    const css = readGlobalsCss();

    expect(css).toContain("--workspace-canvas: #161513;");
    expect(css).toContain("--workspace-sidebar: #1c1b18;");
    expect(css).toContain("--workspace-memo-list: #201e1b;");
    expect(css).toContain("--workspace-editor: #23211e;");
    expect(css).toContain("--workspace-selection: #2e2b26;");
    expect(css).toContain("--workspace-hover: color-mix(in srgb, var(--workspace-sidebar) 90%, white);");
    expect(css).toContain("--slate-500-rgb: 155 149 139;");
    expect(css).toContain(':not([data-editor-theme="custom"])');
    expect(css).toContain("--editor-theme-bg: var(--workspace-editor);");
    expect(contrastRatio("#e8e4dc", "#23211e")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#a3a3a3", "#23211e")).toBeGreaterThanOrEqual(4.5);
  });

  test("dark chrome uses workspace tokens instead of leftover blue-slate", () => {
    const css = readGlobalsCss();

    expect(css).toContain("--tooltip-bg: color-mix(in srgb, hsl(var(--card)) 88%, white);");
    expect(css).toContain("--scrollbar-thumb: rgb(var(--slate-500-rgb) / 0.32);");
    expect(css).toContain("--search-match: rgb(var(--amber-400-rgb) / 0.3);");
    expect(css).toContain(":root.dark .ProseMirror .edgeever-mermaid-preview");
    expect(css).toContain("background: var(--workspace-editor);");
    expect(css).toContain("border-color: var(--workspace-divider);");
    expect(css).not.toContain("background: #0f172a;");
    expect(css).not.toContain("border-color: #334155;");
    expect(css).toContain(":root.dark .edgeever-paper");
    expect(css).toContain("--tw-ring-offset-color: var(--workspace-canvas);");
  });

  test("every bundled editor theme has a complete accessible dark palette", () => {
    for (const theme of BUILT_IN_EDITOR_THEMES) {
      const { tokens } = readDarkThemeTokens(theme);

      expect(tokens.bg).toBe("var(--workspace-editor)");
      expect(contrastRatio(tokens.text, "#23211e")).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens.heading, "#23211e")).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens.accent, "#23211e")).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(tokens.muted, tokens.soft)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens["code-text"], tokens["code-bg"])).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("automatic Mermaid themes follow the resolved appearance", () => {
    expect(resolveMermaidTheme("auto", "light")).toBe("zinc-light");
    expect(resolveMermaidTheme("auto", "dark")).toBe("zinc-dark");
    expect(resolveMermaidTheme("zinc-dark", "light")).toBe("zinc-dark");
  });

  test("maps retired Mermaid preferences to the original brightness", () => {
    expect(MERMAID_THEME_PREFERENCES).toEqual(["auto", "zinc-light", "zinc-dark"]);
    for (const name of ["tokyo-night-light", "catppuccin-latte", "nord-light", "github-light", "solarized-light"]) {
      expect(normalizeMermaidThemePreference(name)).toBe("zinc-light");
    }
    for (const name of ["tokyo-night", "tokyo-night-storm", "catppuccin-mocha", "nord", "dracula", "github-dark", "solarized-dark", "one-dark"]) {
      expect(normalizeMermaidThemePreference(name)).toBe("zinc-dark");
    }
    for (const name of [null, "auto", "unknown", "constructor"]) {
      expect(normalizeMermaidThemePreference(name)).toBe("auto");
    }
  });

  test("appearance changes stay out of the editor React render path", () => {
    const editorPane = [
      readFileSync(new URL("../components/EditorPane.tsx", import.meta.url), "utf8"),
      readFileSync(new URL("../components/editor/EditorPaneCanvas.tsx", import.meta.url), "utf8"),
    ].join("\n");
    const editorThemeCss = readFileSync(new URL("../styles/editor-themes/base.css", import.meta.url), "utf8");

    expect(editorPane).toContain('data-editor-theme="default"');
    expect(editorPane).toContain("noteProseCssVariables(noteProse)");
    expect(editorPane).not.toContain("useEditorTheme()");
    expect(editorPane).not.toContain("resolvedTheme");
    expect(editorThemeCss).toContain(':root.dark .edgeever-editor[data-editor-theme="custom"]:not([data-editor-theme="default"])');
    expect(editorThemeCss).toContain("--editor-theme-dark-bg");
  });

  test("standalone mobile editor overrides light body text and chrome in dark mode", () => {
    const mobileCss = readFileSync(new URL("../styles/mobile-markdown-editor.css", import.meta.url), "utf8");

    expect(mobileCss).toMatch(/:root\.dark \.edgeever-mobile-tiptap-content,\s*html\.dark \.edgeever-mobile-tiptap-content \{\s*color: #f8fafc;\s*\}/);
    expect(mobileCss).toContain(":root.dark .edgeever-mobile-tiptap-content hr {");
    expect(mobileCss).toContain(":root.dark .mobile-editor-notebook-sheet-header h2 {");
    expect(mobileCss).toContain(":root.dark .mobile-editor-notebook-option {");
    expect(contrastRatio("#f8fafc", "#0f172a")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#e2e8f0", "#1e293b")).toBeGreaterThanOrEqual(4.5);
  });
});
