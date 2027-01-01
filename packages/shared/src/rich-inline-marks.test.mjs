import { describe, expect, test } from "bun:test";
import { createChainableState, Editor } from "@tiptap/core";
import { createEdgeEverDocumentExtensions } from "./document-extensions.ts";
import { createEdgeEverMarkdownManager, docToMarkdown, docToText, markdownToDoc } from "./content.ts";
import { createEdgeEverMarkdownMathematics } from "./mathematics-markdown.ts";
import { prepareNativeEditorContent, UNSUPPORTED_MARK_TYPE } from "./mobile-content-compatibility.ts";
import {
  HIGHLIGHT_COLORS,
  TEXT_COLOR_PRESETS,
  isHighlightColor,
  isTextColorPreset,
} from "./rich-inline-marks.ts";

const textNodes = (doc) => {
  const nodes = [];
  const visit = (node) => {
    if (typeof node.text === "string") nodes.push(node);
    node.content?.forEach(visit);
  };
  visit(doc);
  return nodes;
};

const markedTexts = (doc, markName) =>
  textNodes(doc)
    .filter((node) => node.marks?.some((mark) => mark.type === markName))
    .map((node) => node.text);

const roundTrip = (markdown) => {
  const doc = markdownToDoc(markdown);
  return { doc, again: markdownToDoc(docToMarkdown(doc)) };
};

describe("rich inline mark constants", () => {
  test("validates highlight colors and text color presets", () => {
    expect(HIGHLIGHT_COLORS).toEqual(["yellow", "green", "blue", "pink", "purple"]);
    expect(TEXT_COLOR_PRESETS).toEqual(["amber", "rose", "sage", "slate", "violet", "muted"]);
    for (const color of HIGHLIGHT_COLORS) expect(isHighlightColor(color)).toBe(true);
    for (const color of TEXT_COLOR_PRESETS) expect(isTextColorPreset(color)).toBe(true);
    expect(isHighlightColor("amber")).toBe(false);
    expect(isTextColorPreset("yellow")).toBe(false);
    expect(isTextColorPreset(null)).toBe(false);
  });
});

describe("rich inline markdown round trip", () => {
  test("parses and serializes ==highlight==", () => {
    const { doc, again } = roundTrip("==高亮==");
    expect(textNodes(doc).map((node) => node.text)).toEqual(["高亮"]);
    expect(textNodes(doc)[0].marks).toEqual([{ type: "highlight", attrs: { color: "yellow" } }]);
    expect(docToMarkdown(doc)).toBe("==高亮==");
    expect(again).toEqual(doc);
  });

  test("keeps bold inside a highlight", () => {
    const { doc, again } = roundTrip("==**加粗高亮**==");
    const [text] = textNodes(doc);
    expect(text.text).toBe("加粗高亮");
    expect(text.marks.map((mark) => mark.type).sort()).toEqual(["bold", "highlight"]);
    expect(again).toEqual(doc);
  });

  test("keeps the color of <mark data-ee-highlight> spans", () => {
    const { doc, again } = roundTrip('<mark data-ee-highlight="green">绿色高亮</mark>');
    expect(textNodes(doc)[0].marks).toEqual([{ type: "highlight", attrs: { color: "green" } }]);
    expect(docToMarkdown(doc)).toBe('<mark data-ee-highlight="green">绿色高亮</mark>');
    expect(again).toEqual(doc);
  });

  test("treats a bare <mark> span as the default highlight color", () => {
    const doc = markdownToDoc("<mark>暖黄</mark>");
    expect(textNodes(doc)[0].marks).toEqual([{ type: "highlight", attrs: { color: "yellow" } }]);
    expect(docToMarkdown(doc)).toBe("==暖黄==");
  });

  test("parses and serializes <span data-ee-color> presets", () => {
    const { doc, again } = roundTrip('<span data-ee-color="amber">暖琥珀文字</span>');
    expect(textNodes(doc)[0].marks).toEqual([{ type: "textColor", attrs: { color: "amber" } }]);
    expect(docToMarkdown(doc)).toBe('<span data-ee-color="amber">暖琥珀文字</span>');
    expect(again).toEqual(doc);
  });

  test("ignores unknown colors instead of rendering them", () => {
    const doc = markdownToDoc('<span data-ee-color="neon">普通文字</span>');
    expect(markedTexts(doc, "textColor")).toEqual([]);

    const colored = markdownToDoc("正文");
    const withUnknown = {
      ...colored,
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "正文", marks: [{ type: "textColor", attrs: { color: "neon" } }] }],
        },
      ],
    };
    expect(docToMarkdown(withUnknown)).toBe("正文");
  });

  test("nests highlight, bold, and text colors", () => {
    const source = '<mark data-ee-highlight="green">**重点**与<span data-ee-color="sage">绿字</span></mark>';
    const { doc, again } = roundTrip(source);
    expect(again).toEqual(doc);
    expect(markedTexts(doc, "highlight").join("")).toBe("重点与绿字");
    expect(markedTexts(doc, "textColor")).toEqual(["绿字"]);
    expect(markedTexts(doc, "bold")).toEqual(["重点"]);
    expect(docToMarkdown(doc)).toBe(source);
  });

  test("keeps ambiguous equals runs literal", () => {
    for (const source of ["===粗===", "====空====", "==a=b==", "== 有空隙 ==", "a == b ==", "==跨\n行=="]) {
      const doc = markdownToDoc(source);
      expect(markedTexts(doc, "highlight"), source).toEqual([]);
      expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
    }
  });

  test("keeps highlight inside a code span literal", () => {
    const doc = markdownToDoc("`==高亮==`");
    expect(markedTexts(doc, "highlight")).toEqual([]);
    expect(markedTexts(doc, "code")).toEqual(["==高亮=="]);
  });
});

const createParagraphEditor = (content) =>
  new Editor({
    extensions: createEdgeEverDocumentExtensions({ mathematics: createEdgeEverMarkdownMathematics() }),
    content,
  });

/**
 * Headless editors have no ProseMirror view, so the input-rule plugin never
 * mounts. Replays exactly what `applyRule()` does: pick the first matching rule,
 * hand the handler the same range, and dispatch its transaction.
 */
const simulateTyping = (editor, text, from = 1) => {
  const extension = editor.extensionManager.extensions.find((item) => item.name === "edgeeverTyporaInlineRules");
  const rules = extension.config.addInputRules.call({ editor, type: null, options: {}, storage: {} });
  for (const rule of rules) {
    const match = rule.find.exec(text);
    if (!match) continue;
    const tr = editor.state.tr;
    const state = createChainableState({ state: editor.state, transaction: tr });
    const range = { from: from - (match[0].length - text.length), to: from + text.length };
    if (rule.handler({ state, range, match }) === null || !tr.steps.length) continue;
    editor.view.dispatch(tr);
    return true;
  }
  return false;
};

const typeTypora = (text) => {
  const editor = createParagraphEditor({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
  try {
    editor.commands.setTextSelection(text.length + 1);
    const converted = simulateTyping(editor, text);
    return { json: editor.getJSON(), storedMarks: editor.state.storedMarks, converted };
  } finally {
    editor.destroy();
  }
};

describe("Typora inline shortcuts for unspaced Chinese text", () => {
  test.each([
    ["结合==重点==", "highlight", "重点", "结合重点"],
    ["这是**加粗**", "bold", "加粗", "这是加粗"],
    ["这是*斜体*", "italic", "斜体", "这是斜体"],
    ["这是~~删除~~", "strike", "删除", "这是删除"],
    ["这是`code`", "code", "code", "这是code"],
  ])("converts %s", (source, markName, content, expectedText) => {
    const { json, converted } = typeTypora(source);
    expect(converted).toBe(true);
    expect(markedTexts(json, markName)).toEqual([content]);
    expect(textNodes(json).map((node) => node.text).join("")).toBe(expectedText);
  });

  test("clears the new mark from stored marks so typing does not inherit it", () => {
    const { storedMarks } = typeTypora("结合==重点==");
    expect(storedMarks ?? []).toEqual([]);
    const bold = typeTypora("这是**加粗**");
    expect((bold.storedMarks ?? []).map((mark) => mark.type.name)).toEqual([]);
  });

  test("applies bold and italic to ***content***", () => {
    const { json } = typeTypora("这是***粗斜体***");
    const text = textNodes(json).at(-1);
    expect(text.text).toBe("粗斜体");
    expect(text.marks.map((mark) => mark.type).sort()).toEqual(["bold", "italic"]);
  });

  test("keeps a highlight color default of yellow", () => {
    const { json } = typeTypora("结合==重点==");
    expect(textNodes(json).at(-1).marks).toEqual([{ type: "highlight", attrs: { color: "yellow" } }]);
  });

  test("does not convert half-typed delimiter runs", () => {
    for (const source of ["***hello*", "***hello**", "==half=", "这是**加粗*"]) {
      const { json, converted } = typeTypora(source);
      expect(converted, source).toBe(false);
      expect(textNodes(json).map((node) => node.text).join(""), source).toBe(source);
      expect(textNodes(json).every((node) => !node.marks?.length), source).toBe(true);
    }
  });

  test("does not convert inside a code block", () => {
    const editor = createParagraphEditor({
      type: "doc",
      content: [{ type: "codeBlock", content: [{ type: "text", text: "这是**加粗**" }] }],
    });
    try {
      editor.commands.setTextSelection(8);
      expect(simulateTyping(editor, "这是**加粗**")).toBe(false);
      expect(docToText(editor.getJSON())).toBe("这是**加粗**");
      expect(textNodes(editor.getJSON()).every((node) => !node.marks?.length)).toBe(true);
    } finally {
      editor.destroy();
    }
  });

  test("does not convert text that is already inline code", () => {
    const editor = createParagraphEditor({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "这是**加粗**", marks: [{ type: "code" }] }],
        },
      ],
    });
    try {
      editor.commands.setTextSelection(9);
      expect(simulateTyping(editor, "这是**加粗**")).toBe(false);
      expect(markedTexts(editor.getJSON(), "bold")).toEqual([]);
    } finally {
      editor.destroy();
    }
  });

  test("parses the same syntax from saved Markdown", () => {
    const manager = createEdgeEverMarkdownManager({ mathematics: createEdgeEverMarkdownMathematics(), markdown: true });
    const doc = manager.parse("结合==重点==分析");
    expect(markedTexts(doc, "highlight")).toEqual(["重点"]);
    expect(manager.parse(docToMarkdown(doc))).toEqual(doc);
  });
});

describe("native editor content compatibility", () => {
  test("keeps highlight and textColor marks instead of downgrading them", () => {
    const doc = markdownToDoc('==高亮== 与 <span data-ee-color="rose">玫瑰</span>');
    const prepared = prepareNativeEditorContent(doc);
    expect(markedTexts(prepared, "highlight")).toEqual(["高亮"]);
    expect(markedTexts(prepared, "textColor")).toEqual(["玫瑰"]);
    expect(markedTexts(prepared, UNSUPPORTED_MARK_TYPE)).toEqual([]);
  });
});
