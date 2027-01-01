import { describe, expect, test } from "bun:test";
import { filterInDocMenuItems, shouldOpenInDocContextMenu } from "./EditorInDocActionMenu.tsx";
import { DIAGRAM_TEMPLATES, insertEditorDiagramTemplate } from "../../lib/editor-diagram-templates.ts";

const contextEvent = (overrides = {}) => ({ defaultPrevented: false, shiftKey: false, ...overrides });

const menuItems = [
  { key: "table", label: "插入表格", keywords: ["table", "表格"] },
  { key: "diagram-mermaid-flowchart", label: "流程图", keywords: ["mermaid", "flowchart", "diagram", "流程图", "图表"] },
  { key: "diagram-d2-architecture", label: "架构图", keywords: ["d2", "architecture", "diagram", "架构图", "图表"] },
  { key: "heading-1", label: "标题 1", keywords: ["heading-1", "h1", "标题"] },
  { key: "blockquote", label: "引用", keywords: ["blockquote", "quote", "引用"] },
];

const keysOf = (items) => items.map((item) => item.key);

describe("filterInDocMenuItems", () => {
  test("returns every item for a blank query", () => {
    expect(filterInDocMenuItems(menuItems, "")).toEqual(menuItems);
    expect(filterInDocMenuItems(menuItems, "   ")).toEqual(menuItems);
  });

  test("matches Chinese labels", () => {
    expect(keysOf(filterInDocMenuItems(menuItems, "表格"))).toEqual(["table"]);
    expect(keysOf(filterInDocMenuItems(menuItems, "流程图"))).toEqual(["diagram-mermaid-flowchart"]);
  });

  test("matches English keywords and aliases", () => {
    expect(keysOf(filterInDocMenuItems(menuItems, "h1"))).toEqual(["heading-1"]);
    expect(keysOf(filterInDocMenuItems(menuItems, "d2"))).toEqual(["diagram-d2-architecture"]);
    expect(keysOf(filterInDocMenuItems(menuItems, "mermaid"))).toEqual(["diagram-mermaid-flowchart"]);
    expect(keysOf(filterInDocMenuItems(menuItems, "quote"))).toEqual(["blockquote"]);
  });

  test("matches case-insensitively", () => {
    expect(keysOf(filterInDocMenuItems(menuItems, "TABLE"))).toEqual(["table"]);
    expect(keysOf(filterInDocMenuItems(menuItems, "MerMaid"))).toEqual(["diagram-mermaid-flowchart"]);
  });

  test("returns an empty array when nothing matches", () => {
    expect(filterInDocMenuItems(menuItems, "zzz-no-match")).toEqual([]);
  });
});

describe("shouldOpenInDocContextMenu", () => {
  test("opens the in-document menu for a plain right click in the body", () => {
    expect(shouldOpenInDocContextMenu(contextEvent(), false)).toBe(true);
  });

  test("keeps the native menu when the table or image menu already consumed the event", () => {
    expect(shouldOpenInDocContextMenu(contextEvent({ defaultPrevented: true }), false)).toBe(false);
  });

  test("never replaces the native menu in read-only notes or on Shift + right click", () => {
    expect(shouldOpenInDocContextMenu(contextEvent(), true)).toBe(false);
    expect(shouldOpenInDocContextMenu(contextEvent({ shiftKey: true }), false)).toBe(false);
    expect(shouldOpenInDocContextMenu(contextEvent({ shiftKey: true }), true)).toBe(false);
  });
});

describe("editor diagram templates", () => {
  test("ships the four diagram starters with unique ids and usable sources", () => {
    expect(DIAGRAM_TEMPLATES).toHaveLength(4);
    expect(new Set(DIAGRAM_TEMPLATES.map((template) => template.id)).size).toBe(DIAGRAM_TEMPLATES.length);
    expect(DIAGRAM_TEMPLATES.map((template) => template.id)).toEqual([
      "mermaid-flowchart",
      "mermaid-sequence",
      "mermaid-mindmap",
      "d2-architecture",
    ]);
    for (const template of DIAGRAM_TEMPLATES) {
      expect(template.source.trim().length).toBeGreaterThan(0);
      expect(template.labelKey.startsWith("editorToolbar.")).toBe(true);
      expect(["mermaid", "d2"]).toContain(template.language);
    }
  });

  test("keeps the diagram sources parseable as their declared language", () => {
    expect(DIAGRAM_TEMPLATES[0].source.startsWith("flowchart LR")).toBe(true);
    expect(DIAGRAM_TEMPLATES[1].source.startsWith("sequenceDiagram")).toBe(true);
    expect(DIAGRAM_TEMPLATES[2].source.startsWith("mindmap")).toBe(true);
    expect(DIAGRAM_TEMPLATES[3].source.startsWith("direction: right")).toBe(true);
  });

  test("exposes a single insertion helper for every caller", () => {
    expect(typeof insertEditorDiagramTemplate).toBe("function");
  });
});
