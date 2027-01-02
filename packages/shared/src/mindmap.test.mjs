import { describe, expect, test } from "bun:test";
import {
  createDefaultMindMapScene,
  createEmptyMindMapDocument,
  EMBEDDED_MINDMAP_PREVIEW_FILENAME,
  EMBEDDED_MINDMAP_SCENE_FILENAME,
  extractMindMapTexts,
  getMindMapSummary,
  hasMindMapDocumentMarker,
  isMindMapInternalResourceFilename,
  listMindMapResourceIds,
  MINDMAP_MARKER,
  MINDMAP_PREVIEW_FILENAME,
  MINDMAP_SCENE_FILENAME,
  parseMindMapDocument,
  serializeMindMapDocument,
} from "./index.ts";

describe("mindmap shared protocol and tree text extraction", () => {
  test("creates default scene and extracts stripped texts and node count recursively", () => {
    const defaultScene = createDefaultMindMapScene("产品路线图");
    expect(defaultScene.layout).toBe("logicalStructure");
    expect(defaultScene.root.data.text).toBe("产品路线图");
    expect(defaultScene.root.children).toEqual([]);

    const extracted = extractMindMapTexts({
      data: { text: "<p><b>Core</b> &amp; Vision</p>" },
      children: [
        {
          data: { text: "Phase 1<br/>MVP" },
          children: [
            { data: { text: "Offline Sync" } },
            { data: { text: "  Offline Sync " } },
          ],
        },
        {
          data: { text: "<span>Phase 2&nbsp;Scale</span>" },
        },
      ],
    });

    expect(extracted.nodeCount).toBe(5);
    expect(extracted.texts).toEqual([
      "Core & Vision",
      "Phase 1 MVP",
      "Offline Sync",
      "Phase 2 Scale",
    ]);
  });

  test("serializes, parses, and summarizes mind map documents", () => {
    const empty = createEmptyMindMapDocument();
    expect(empty).toEqual({
      schemaVersion: 1,
      engine: "simple-mind-map",
      nodeCount: 0,
      texts: [],
    });

    const markdown = serializeMindMapDocument({
      schemaVersion: 1,
      engine: "simple-mind-map",
      sceneResourceId: "res_mm_scene_1",
      previewResourceId: "res_mm_preview_1",
      nodeCount: 4,
      texts: ["Root Topic", "Branch A", "Branch A"],
    });

    expect(markdown).toContain("![Mind Map](/api/v1/resources/res_mm_preview_1/blob)");
    expect(markdown).toContain(`<!-- ${MINDMAP_MARKER}:`);
    expect(hasMindMapDocumentMarker(markdown)).toBe(true);
    expect(getMindMapSummary(markdown)).toEqual({ mindmap: true });
    expect(getMindMapSummary("plain markdown")).toEqual({ mindmap: false });

    const parsed = parseMindMapDocument(markdown);
    expect(parsed).toEqual({
      schemaVersion: 1,
      engine: "simple-mind-map",
      sceneResourceId: "res_mm_scene_1",
      previewResourceId: "res_mm_preview_1",
      nodeCount: 4,
      texts: ["Root Topic", "Branch A"],
    });

    expect(listMindMapResourceIds(markdown)).toEqual(["res_mm_scene_1", "res_mm_preview_1"]);
    expect(listMindMapResourceIds(parsed)).toEqual(["res_mm_scene_1", "res_mm_preview_1"]);
    expect(listMindMapResourceIds("plain note")).toEqual([]);
    expect(parseMindMapDocument("<!-- edgeever-mindmap-v1:broken -->")).toBeNull();
  });

  test("identifies mind map internal resource filenames", () => {
    expect(isMindMapInternalResourceFilename(MINDMAP_SCENE_FILENAME)).toBe(true);
    expect(isMindMapInternalResourceFilename(MINDMAP_PREVIEW_FILENAME)).toBe(true);
    expect(isMindMapInternalResourceFilename(EMBEDDED_MINDMAP_SCENE_FILENAME)).toBe(true);
    expect(isMindMapInternalResourceFilename(EMBEDDED_MINDMAP_PREVIEW_FILENAME)).toBe(true);
    expect(isMindMapInternalResourceFilename("notes.json")).toBe(false);
    expect(isMindMapInternalResourceFilename(undefined)).toBe(false);
  });
});
