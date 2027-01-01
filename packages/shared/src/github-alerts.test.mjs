import { describe, expect, test } from "bun:test";
import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { docToMarkdown, markdownToDoc } from "./content.ts";
import { createEdgeEverDocumentExtensions } from "./document-extensions.ts";
import { EdgeEverGitHubAlerts, parseGitHubAlertMarker, restoreGitHubAlertMarkers } from "./github-alerts.ts";
import { createEdgeEverMarkdownMathematics } from "./mathematics-markdown.ts";

const schema = getSchema(createEdgeEverDocumentExtensions({
  mathematics: createEdgeEverMarkdownMathematics(),
}));
const plugins = EdgeEverGitHubAlerts.config.addProseMirrorPlugins.call(EdgeEverGitHubAlerts);

const decorationsFor = (markdown) => {
  const state = EditorState.create({
    doc: schema.nodeFromJSON(markdownToDoc(markdown)),
    plugins,
  });
  return { state, found: plugins[0].props.decorations(state).find() };
};

describe("GitHub alert markers", () => {
  test("reads every standard marker, including lower case", () => {
    expect(parseGitHubAlertMarker("[!NOTE] 正文")).toEqual({ kind: "note", markerLength: 7 });
    expect(parseGitHubAlertMarker("[!TIP]\n正文")).toEqual({ kind: "tip", markerLength: 6 });
    expect(parseGitHubAlertMarker("[!important] 正文")).toEqual({ kind: "important", markerLength: 12 });
    expect(parseGitHubAlertMarker("[!WARNING] 正文")).toEqual({ kind: "warning", markerLength: 10 });
    expect(parseGitHubAlertMarker("[!Caution] 正文")).toEqual({ kind: "caution", markerLength: 10 });
    expect(parseGitHubAlertMarker("[!NOTE]")).toEqual({ kind: "note", markerLength: 7 });
  });

  test("ignores text that is not a marker at the paragraph start", () => {
    expect(parseGitHubAlertMarker("普通引用")).toBeNull();
    expect(parseGitHubAlertMarker("前 [!NOTE] 后")).toBeNull();
    expect(parseGitHubAlertMarker("[!NOTE]没有空格")).toBeNull();
    expect(parseGitHubAlertMarker("[!REMEMBER] 正文")).toBeNull();
    expect(parseGitHubAlertMarker("")).toBeNull();
  });

  test("keeps every callout as plain standard Markdown", () => {
    for (const kind of ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION", "warning"]) {
      const markdown = `> [!${kind}]\n> 小心玻璃。\n>\n> 第二段`;
      const doc = markdownToDoc(markdown);
      const serialized = docToMarkdown(doc);
      expect(serialized).toContain(`> [!${kind}]`);
      // The serializer escapes brackets; exports must not carry that escape.
      expect(serialized).not.toContain("\\[!");
      expect(markdownToDoc(serialized)).toEqual(doc);
    }
  });

  test("keeps a literal escaped marker in ordinary prose untouched", () => {
    const markdown = "正文里提到转义标记 \\[!WARNING\\] 时应当原样保留。";
    expect(restoreGitHubAlertMarkers(markdown)).toBe(markdown);
    // A real alert at the start of the quote line is still restored.
    expect(restoreGitHubAlertMarkers("> \\[!WARNING\\]\n> 小心玻璃。")).toContain("> [!WARNING]");
  });

  test("marks each quote and its marker without touching the text", () => {
    for (const kind of ["note", "tip", "important", "warning", "caution"]) {
      const marker = `[!${kind.toUpperCase()}]`;
      const { state, found } = decorationsFor(`> ${marker}\n> 小心玻璃。`);
      expect(found).toHaveLength(2);
      const [quote, tag] = found;
      expect(quote.type.attrs.class).toBe(`edgeever-callout edgeever-callout-${kind}`);
      expect(quote.type.attrs["data-callout-kind"]).toBe(kind);
      expect([quote.from, quote.to]).toEqual([0, state.doc.content.size]);
      expect(tag.type.attrs.class).toBe("edgeever-callout-tag");
      expect(tag.type.attrs["data-callout-kind"]).toBe(kind);
      expect(state.doc.textBetween(tag.from, tag.to)).toBe(marker);
    }
  });

  test("leaves ordinary quotes and markers outside the first line alone", () => {
    expect(decorationsFor("> 普通引用").found).toHaveLength(0);
    expect(decorationsFor("> 引用\n> [!NOTE] 后置标记").found).toHaveLength(0);
    expect(decorationsFor("正文").found).toHaveLength(0);
  });
});
