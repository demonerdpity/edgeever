import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";

const GLOBAL_KEYS = ["window", "document"];
const originalDescriptors = new Map(
  GLOBAL_KEYS.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
const jsdom = new JSDOM("<!DOCTYPE html><html><body></body></html>");
globalThis.window = jsdom.window;
globalThis.document = jsdom.window.document;

let mod;
let theme;
let colors;

beforeAll(async () => {
  mod = await import("./d2-renderer.ts");
  theme = await import("./mermaid-theme.ts");
  colors = theme.defaultSemanticDiagramColors("zinc-light");
});

afterAll(async () => {
  await mod?.disposeD2Renderer();
  jsdom.window.close();
  for (const [key, descriptor] of originalDescriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

describe("injectD2SemanticClasses", () => {
  test("appends focus, secondary, dim, external and warn classes with themed colors", () => {
    const result = mod.injectD2SemanticClasses("A: OrderService\nA.class: focus\nA -> B", colors);
    expect(result).toContain("classes: {");
    expect(result).toContain("focus: {");
    expect(result).toContain(`stroke: "${colors.focusStroke}"`);
    expect(result).toContain("stroke-width: 3");
    expect(result).toContain("shadow: true");
    expect(result).toContain(`fill: "${colors.focusFill}"`);
    expect(result).toContain(`font-color: "${colors.focusText}"`);
    expect(result).toContain("dim: {");
    expect(result).toContain("secondary: {");
    expect(result).toContain("opacity: 0.72");
    expect(result).toContain("external: {");
    expect(result).toContain("stroke-dash: 4");
    expect(result).toContain("warn: {");
    expect(result).toContain(`stroke: "${colors.warnStroke}"`);
  });

  test("respects existing class definitions in either D2 class syntax", () => {
    const blockStyle = `classes: {\n  focus: {\n    style: { stroke: "#111111" }\n  }\n}\nA.class: focus`;
    const injectedBlock = mod.injectD2SemanticClasses(blockStyle, colors);
    expect(injectedBlock).toContain('stroke: "#111111"');
    expect(injectedBlock).not.toContain(`stroke: "${colors.focusStroke}"`);
    expect(injectedBlock).toContain("dim: {");

    const dottedStyle = `classes.focus: { style: { stroke: "#222222" } }\nA.class: focus`;
    const injectedDotted = mod.injectD2SemanticClasses(dottedStyle, colors);
    expect(injectedDotted).not.toContain(`stroke: "${colors.focusStroke}"`);
    expect(injectedDotted).toContain("warn: {");
  });

  test("returns source unchanged when all classes exist or the source is empty", () => {
    const allDefined = `classes: {\n  focus: {}\n  secondary: {}\n  dim: {}\n  external: {}\n  warn: {}\n}\nA`;
    expect(mod.injectD2SemanticClasses(allDefined, colors)).toBe(allDefined);
    expect(mod.injectD2SemanticClasses("   ", colors)).toBe("   ");
  });
});

describe("D2 error formatting and SVG sanitization", () => {
  test("formats D2 JSON diagnostics with line and column numbers", () => {
    const raw = JSON.stringify([
      { range: "index,0:0:0-0:5:5", errmsg: "index:1:1: connection missing destination" },
    ]);
    expect(mod.formatD2ErrorMessage(new Error(raw))).toBe("Line 1, column 1: connection missing destination");
    expect(mod.formatD2ErrorMessage(new Error("plain failure"))).toBe("plain failure");
  });

  test("strips scripts, event handlers and javascript URLs from SVG output", () => {
    const dirty = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)"><rect width="10" height="10"/></a></svg>';
    const clean = mod.sanitizeDiagramSvg(dirty);

    expect(clean).toContain("<svg");
    expect(clean).toContain("<rect");
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onload");
    expect(clean).not.toContain("javascript:");
  });
});

describe("real D2 rendering through ELK", () => {
  test("renders A.class: focus and B.class: dim with themed colors", async () => {
    const source = [
      "A: OrderService",
      "A.class: focus",
      "B: Payment",
      "B.class: dim",
      "A -> B: calls",
    ].join("\n");

    const svg = await mod.renderThemedD2Svg(source, { colors });

    expect(svg).toContain("<svg");
    expect(svg).toContain(`stroke="${colors.focusStroke}"`);
    expect(svg).toContain("stroke-width:3");
    expect(svg).toContain(`fill="${colors.focusFill}"`);
    expect(svg).toContain(colors.focusText);
    expect(svg).toContain(`stroke="${colors.dimStroke}"`);
    expect(svg).toContain(`fill="${colors.canvas}"`);
    expect(svg).toContain("OrderService");
    expect(svg).toContain("Payment");
    expect(svg).not.toContain("classes: {");
  }, 30_000);

  test("adapts the canvas and node colors to the dark palette", async () => {
    const darkColors = theme.resolveSemanticDiagramColors({
      mermaidTheme: "zinc-dark",
      appPalette: "claude-warm",
      resolvedTheme: "dark",
    });
    const svg = await mod.renderThemedD2Svg("A: API\nA.class: focus\nB: DB\nA -> B", { colors: darkColors });

    expect(svg).toContain(`fill="${darkColors.canvas}"`);
    expect(svg).toContain(`stroke="${darkColors.focusStroke}"`);
    expect(svg).toContain(`fill="${darkColors.surface}"`);
  }, 30_000);

  test("reports syntax errors with readable line information", async () => {
    await expect(mod.renderThemedD2Svg("A -> {", { colors })).rejects.toBeInstanceOf(mod.D2RenderError);
    try {
      await mod.renderThemedD2Svg("A -> {", { colors });
      throw new Error("expected D2 to reject invalid syntax");
    } catch (error) {
      expect(error.message).toContain("Line 1");
      expect(error.message).toContain("connection missing destination");
    }
  }, 30_000);
});
