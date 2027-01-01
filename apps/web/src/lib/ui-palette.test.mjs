import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { readGlobalsCss } from "../styles/read-globals-css.mjs";
import { contrastRatio } from "./color-contrast";

const globals = readGlobalsCss();

describe("application color system", () => {
  test("uses one soft neutral slate accent throughout the application", () => {
    const mobileEditor = readFileSync(new URL("../styles/mobile-markdown-editor.css", import.meta.url), "utf8");

    expect(globals).toContain("--brand-green: #5b7285;");
    expect(globals).toContain("--brand-green-500-rgb: 91 114 133;");
    expect(globals).not.toContain("--brand-green: #00a82d;");
    expect(globals).not.toContain("--brand-green: #c96442;");
    expect(mobileEditor).toContain("color: #16a06e;");
    expect(contrastRatio("#44596a", "#eef2f5")).toBeGreaterThanOrEqual(4.5);
  });

  test("keeps menus, switches, solid buttons, and secondary icons in ink", () => {
    const button = readFileSync(new URL("../components/ui/button.tsx", import.meta.url), "utf8");
    const switchSource = readFileSync(new URL("../components/ui/switch.tsx", import.meta.url), "utf8");
    const checkbox = readFileSync(new URL("../components/ui/checkbox.tsx", import.meta.url), "utf8");
    const settings = readFileSync(new URL("../components/SettingsPane.tsx", import.meta.url), "utf8");

    expect(button).toContain('solid: "bg-primary/85 text-primary-foreground hover:bg-primary/95 border-primary/85"');
    expect(button).not.toContain("bg-emerald-500");

    expect(globals).toContain("--primary: 36 8% 14%;");
    expect(globals).toContain("--accent: 40 20% 88%;");
    expect(globals).toContain("--accent-foreground: 36 8% 12%;");
    expect(globals).not.toContain("--primary: 0 0% 9%;");
    expect(globals).not.toContain("--accent-foreground: 0 0% 7%;");
    expect(globals).not.toContain("--accent-foreground: 158 70% 25%;");
    expect(globals).toContain("--switch-track-on: var(--brand-green-text);");
    expect(globals).toContain("--checkbox-on: var(--brand-green-text);");
    expect(globals).toContain("--switch-thumb-on: var(--workspace-editor);");
    expect(switchSource).toContain("data-[state=checked]:bg-[var(--switch-track-on)]");
    expect(switchSource).not.toContain("bg-emerald-500");
    expect(checkbox).toContain("data-[state=checked]:bg-[var(--checkbox-on)]");
    expect(checkbox).not.toContain("bg-emerald-500");
    expect(settings).not.toContain("text-emerald-");
    expect(contrastRatio("#ffffff", "#525252")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#ffffff", "#24292f")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#121315", "#e8e8e8")).toBeGreaterThanOrEqual(4.5);
  });

  test("keeps structured table chrome and controls free of brand green", () => {
    const componentsDir = new URL("../components/", import.meta.url);
    const forbiddenGreenPattern = /(?:emerald|green)-\d|--brand-green|#16a06e|#12c578|#36d98e/i;
    const tableChromeFiles = [
      ...readdirSync(componentsDir)
        .filter((name) => /^Table.*\.tsx$/.test(name) && name !== "TableChartView.tsx")
        .sort(),
      "PublicTableFormPage.tsx",
      "dialogs/TableFormDialog.tsx",
    ];

    const violations = tableChromeFiles.flatMap((relativePath) => {
      const source = readFileSync(new URL(relativePath, componentsDir), "utf8");
      const match = source.match(forbiddenGreenPattern);
      return match ? [`${relativePath}: ${match[0]}`] : [];
    });

    expect(tableChromeFiles.length).toBeGreaterThan(10);
    expect(violations).toEqual([]);
  });

  test("keeps the light workspace on warm paper while preserving text hierarchy", () => {
    expect(globals).toContain("--workspace-canvas: #eae6de;");
    expect(globals).toContain("--workspace-sidebar: #f7f4ee;");
    expect(globals).toContain("--workspace-memo-list: #f6f3ec;");
    expect(globals).toContain("--workspace-editor: #f7f4ee;");
    expect(globals).toContain("--workspace-selection: #d6dde8;");
    expect(globals).toContain("--workspace-sidebar-selection: #d6dde8;");
    expect(globals).toContain("--workspace-selection: var(--workspace-sidebar-selection);");
    expect(globals).not.toContain("--tooltip-fg: #6b726e;");
    // Panes stay within a hair of each other (no pure-white cut-out), while the
    // paper blocks clearly separate from the warm gray canvas between them.
    expect(contrastRatio("#f7f4ee", "#f6f3ec")).toBeGreaterThanOrEqual(1.005);
    expect(contrastRatio("#f6f3ec", "#f7f4ee")).toBeGreaterThanOrEqual(1.005);
    expect(contrastRatio("#eae6de", "#f7f4ee")).toBeGreaterThanOrEqual(1.08);
    // The blue-gray selection still reads clearly on every light pane.
    expect(contrastRatio("#d6dde8", "#f6f3ec")).toBeGreaterThanOrEqual(1.08);
    expect(contrastRatio("#d6dde8", "#f7f4ee")).toBeGreaterThanOrEqual(1.08);
    expect(globals).toContain("--color-workspace-canvas: var(--workspace-canvas);");
    expect(globals).toContain("--workspace-hover: #eeebe4;");
    expect(globals).toMatch(/\.edgeever-workspace-sidebar-footer \{\s*background: var\(--workspace-sidebar\);/);
    expect(globals).toContain("--slate-500-rgb: 125 120 111;");
    expect(globals).toContain("--slate-800-rgb: 73 70 64;");
    expect(globals).toContain("--slate-900-rgb: 61 59 55;");
    expect(globals).toContain("--slate-950-rgb: 46 45 42;");
    expect(globals).not.toContain("--slate-950-rgb: 10 10 10;");
    expect(globals).toContain("--amber-50-rgb: 255 251 235;");
    expect(globals).toContain("--amber-300-rgb: 252 211 77;");
    expect(globals).toContain("--amber-400-rgb: 251 191 36;");
    expect(globals).toContain("--amber-500-rgb: 245 158 11;");
    expect(globals).toContain("--rose-50-rgb: 255 241 242;");
    expect(globals).toContain("--rose-400-rgb: 251 113 133;");
    expect(globals).not.toContain("--slate-500-rgb: 100 116 139;");
    expect(contrastRatio("#24292f", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#737373", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#2e2d2a", "#f7f4ee")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#575350", "#f7f4ee")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#575350", "#f7f4ee")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#5b7285", "#f7f4ee")).toBeGreaterThanOrEqual(3);
  });

  test("keeps dark workspace surfaces distinct and warm", () => {
    expect(globals).toContain("--workspace-canvas: #141311;");
    expect(globals).toContain("--workspace-sidebar: #1e1d1a;");
    expect(globals).toContain("--workspace-memo-list: #201e1b;");
    expect(globals).toContain("--workspace-editor: #1e1d1a;");
    expect(globals).toContain("--foreground: 40 12% 89%;");
    expect(globals).toContain("--border: 40 9% 18%;");
    expect(globals).toContain("--amber-300-rgb: 180 83 9;");
    expect(globals).not.toContain("scrollbar-color: rgba(100, 116, 139, 0.18)");
    expect(contrastRatio("#e8e4dc", "#1e1d1a")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#a3a3a3", "#1e1d1a")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#a0a0a0", "#1e1d1a")).toBeGreaterThanOrEqual(4.5);
  });
});
