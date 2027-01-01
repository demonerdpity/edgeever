import { describe, expect, test } from "bun:test";
import { MERMAID_THEME_PALETTES } from "../components/ThemeProvider";
import {
  APP_PALETTE_ACCENTS,
  defaultSemanticDiagramColors,
  getAccentColorSet,
  getOfficialMermaidThemeVariables,
  hasMermaidCustomLayout,
  injectMermaidSemanticClasses,
  resolveSemanticDiagramColors,
} from "./mermaid-theme";

const colors = defaultSemanticDiagramColors("zinc-light");

describe("injectMermaidSemanticClasses", () => {
  test("defines focus, secondary, dim, external and warn classes for flowcharts", () => {
    const result = injectMermaidSemanticClasses("flowchart LR\n  A --> B", colors);

    expect(result).toContain(
      "classDef focus fill:#eef2f5,stroke:#5b7285,stroke-width:2.5px,color:#44596a,font-weight:bold",
    );
    expect(result).toContain("classDef secondary fill:#ffffff,stroke:#d4d4d8,color:#3f3f46");
    expect(result).toContain("classDef dim fill:#ffffff,stroke:#d4d4d8,color:#3f3f46");
    expect(result).toContain(
      "classDef external fill:#eef2f7,stroke:#94a3b8,stroke-dasharray:5 4,color:#475569",
    );
    expect(result).toContain("classDef warn fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#92400e");
  });

  test("recognizes graph, state and class diagrams after frontmatter, comments and init directives", () => {
    const sources = [
      "graph TD\n  A --> B",
      "stateDiagram-v2\n  [*] --> Idle",
      "classDiagram\n  class Order",
      `---\ntitle: Flow\n---\n%%{init: {"theme": "base"}}%%\n%% note\nflowchart TD\n  A --> B`,
    ];
    for (const source of sources) {
      expect(injectMermaidSemanticClasses(source, colors)).toContain("classDef focus");
    }
  });

  test("keeps user-defined classDefs and stays idempotent", () => {
    const source = "flowchart TD\n  A --> B\n  classDef focus fill:#000,stroke:#fff\n  classDef warn fill:#900";
    const once = injectMermaidSemanticClasses(source, colors);

    expect(once).toContain("classDef focus fill:#000,stroke:#fff");
    expect(once).not.toContain("classDef focus fill:#eef2f5");
    expect(once).toContain("classDef warn fill:#900");
    expect(once).not.toContain("classDef warn fill:#fef3c7");
    expect(once).toContain("classDef dim ");

    const twice = injectMermaidSemanticClasses(once, colors);
    expect(twice).toBe(once);
  });

  test("leaves diagram types without classDef support untouched", () => {
    const unsupported = [
      "sequenceDiagram\n  A->>B: hi",
      "mindmap\n  root((Root))",
      "gantt\n  title Plan\n  section A\n  Task :a1, 2026-01-01, 3d",
      "pie title Share\n  \"A\" : 60",
      "erDiagram\n  USER ||--o{ ORDER : places",
      "gitGraph\n  commit",
      "timeline\n  2026 : Launch",
      "journey\n  title Day\n  section Go\n    Make tea: 5: Me",
      "quadrantChart\n  x-axis Low --> High",
      "xychart-beta\n  bar [1, 2]",
    ];
    for (const source of unsupported) {
      expect(injectMermaidSemanticClasses(source, colors)).toBe(source);
    }
  });
});

describe("hasMermaidCustomLayout", () => {
  test("detects frontmatter and init directive layout overrides", () => {
    expect(hasMermaidCustomLayout("flowchart TD\n  A --> B")).toBe(false);
    expect(hasMermaidCustomLayout(`%%{init: {"layout": "dagre"}}%%\nflowchart TD\n  A --> B`)).toBe(true);
    expect(hasMermaidCustomLayout("---\nconfig:\n  layout: elk\n---\nflowchart TD\n  A --> B")).toBe(true);
  });
});

describe("semantic diagram colors", () => {
  test("follow the active app palette accent and light/dark canvas", () => {
    const blue = resolveSemanticDiagramColors({
      mermaidTheme: "zinc-light",
      appPalette: "morandi-blue",
      resolvedTheme: "light",
    });
    expect(blue.mode).toBe("light");
    expect(blue.canvas).toBe(MERMAID_THEME_PALETTES["zinc-light"].bg);
    expect(blue.focusStroke).toBe(APP_PALETTE_ACCENTS["morandi-blue"].light.accent);

    const dark = resolveSemanticDiagramColors({
      mermaidTheme: "zinc-dark",
      appPalette: "claude-warm",
      resolvedTheme: "dark",
    });
    expect(dark.mode).toBe("dark");
    expect(dark.canvas).toBe(MERMAID_THEME_PALETTES["zinc-dark"].bg);
    expect(dark.focusStroke).toBe("#8ca3b8");
    expect(dark.externalFill).toBe("#242a32");

    // An explicit light Mermaid theme on a dark page keeps light-canvas accents.
    const overridden = resolveSemanticDiagramColors({
      mermaidTheme: "zinc-light",
      appPalette: "claude-warm",
      resolvedTheme: "dark",
    });
    expect(overridden.focusStroke).toBe(APP_PALETTE_ACCENTS["claude-warm"].light.accent);
  });

  test("reads accent colors from active CSS variables and falls back on invalid values", () => {
    const vars = {
      "--brand-green": "#123456",
      "--brand-green-soft": "#eeeeee",
      "--brand-green-border": "#abcdef",
      "--brand-green-text": "rgb(10, 20, 30)",
    };
    expect(getAccentColorSet("claude-warm", "light", (name) => vars[name] ?? null)).toEqual({
      accent: "#123456",
      soft: "#eeeeee",
      border: "#abcdef",
      text: "rgb(10, 20, 30)",
    });
    expect(getAccentColorSet("claude-warm", "light", (name) =>
      name === "--brand-green" ? "url(javascript:alert(1))" : null,
    )).toEqual(APP_PALETTE_ACCENTS["claude-warm"].light);
  });

  test("applies the active accent to accent-bearing Mermaid theme variables only when provided", () => {
    const palette = MERMAID_THEME_PALETTES["zinc-light"];
    const accent = APP_PALETTE_ACCENTS["everforest-sage"].light;

    expect(getOfficialMermaidThemeVariables(palette).signalColor).toBe(palette.accent);
    expect(getOfficialMermaidThemeVariables(palette, accent)).toMatchObject({
      signalColor: accent.accent,
      activationBorderColor: accent.accent,
      sequenceNumberColor: accent.accent,
      background: palette.bg,
    });
  });
});
