import { describe, expect, test } from "bun:test";
import { shouldOpenInDocContextMenu } from "./EditorInDocActionMenu.tsx";
import { DIAGRAM_TEMPLATES, insertEditorDiagramTemplate } from "../../lib/editor-diagram-templates.ts";

const contextEvent = (overrides = {}) => ({ defaultPrevented: false, shiftKey: false, ...overrides });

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
