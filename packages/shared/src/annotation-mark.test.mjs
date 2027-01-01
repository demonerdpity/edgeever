import { afterEach, describe, expect, test } from "bun:test";
import { Editor } from "@tiptap/core";
import { parseHTML } from "linkedom";
import { createEdgeEverDocumentExtensions } from "./document-extensions.ts";
import { docToMarkdown, markdownToDoc } from "./content.ts";
import { createEdgeEverMarkdownMathematics } from "./mathematics-markdown.ts";
import { prepareNativeEditorContent, UNSUPPORTED_MARK_TYPE } from "./mobile-content-compatibility.ts";
import {
  ANNOTATION_INLINE_CARD_CLASS,
  ANNOTATION_INLINE_PLUGIN_KEY,
  ANNOTATION_MARK_NAME,
  buildInlineAnnotationDecorations,
  collectDocumentAnnotations,
  createStableAnnotationId,
  generateAnnotationId,
} from "./annotation-mark.ts";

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

const createEditor = (content) =>
  new Editor({
    extensions: createEdgeEverDocumentExtensions({ mathematics: createEdgeEverMarkdownMathematics() }),
    content,
  });

const annotationId = (doc) =>
  textNodes(doc).find((node) => node.marks?.some((mark) => mark.type === ANNOTATION_MARK_NAME))
    ?.marks.find((mark) => mark.type === ANNOTATION_MARK_NAME).attrs.id;

describe("annotation markdown round trip", () => {
  test("parses and serializes CriticMarkup annotations", () => {
    const source = "{==被批注正文==}{>>这是批注<<}";
    const { doc, again } = roundTrip(source);
    expect(textNodes(doc).map((node) => node.text)).toEqual(["被批注正文"]);
    expect(textNodes(doc)[0].marks.map((mark) => mark.type)).toEqual([ANNOTATION_MARK_NAME]);
    expect(textNodes(doc)[0].marks[0].attrs.comment).toBe("这是批注");
    expect(annotationId(doc)).toMatch(/^ann_[0-9a-f]{8}$/);
    expect(docToMarkdown(doc)).toBe(source);
    expect(again).toEqual(doc);
  });

  test("keeps inline formatting inside the annotated text", () => {
    const source = "{==**加粗重点**==}{>>含格式批注<<}";
    const { doc, again } = roundTrip(source);
    expect(markedTexts(doc, "bold")).toEqual(["加粗重点"]);
    expect(markedTexts(doc, ANNOTATION_MARK_NAME)).toEqual(["加粗重点"]);
    expect(textNodes(doc)[0].marks.map((mark) => mark.type).sort()).toEqual([ANNOTATION_MARK_NAME, "bold"]);
    expect(docToMarkdown(doc)).toBe(source);
    expect(again).toEqual(doc);
  });

  test("leaves incomplete or empty CriticMarkup literal", () => {
    for (const source of ["{==只有正文==}", "{====}{>>空正文<<}", "{==正文==}{>><<}"]) {
      const doc = markdownToDoc(source);
      expect(markedTexts(doc, ANNOTATION_MARK_NAME), source).toEqual([]);
      expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
    }
  });

  test("drops the markup when an annotation has no comment", () => {
    expect(docToMarkdown({
      type: "doc",
      content: [{
        type: "paragraph",
        content: [{
          type: "text",
          text: "正文",
          marks: [{ type: ANNOTATION_MARK_NAME, attrs: { id: "ann_00000000", comment: null } }],
        }],
      }],
    })).toBe("正文");
  });

  test("generates unique ids for new annotations", () => {
    const ids = new Set(Array.from({ length: 20 }, () => generateAnnotationId()));
    expect(ids.size).toBe(20);
    for (const id of ids) expect(id).toMatch(/^ann_[0-9a-f]{8}$/);
  });

  test("derives the same id from the same text and comment", () => {
    expect(createStableAnnotationId("正文", "批注")).toBe(createStableAnnotationId("正文", "批注"));
    expect(createStableAnnotationId("正文", "批注")).not.toBe(createStableAnnotationId("正文", "另一个"));
  });
});

describe("collectDocumentAnnotations", () => {
  const collect = (doc) => {
    const editor = createEditor(doc);
    try {
      return collectDocumentAnnotations(editor.state.doc);
    } finally {
      editor.destroy();
    }
  };

  test("lists annotations in document order and merges split marks", () => {
    const doc = markdownToDoc(
      "{==第一处==}{>>批注一<<} 中间 {==第二处==}{>>批注二<<}",
    );
    // Split one annotation over two text nodes by inserting plain text in between.
    const split = {
      type: "doc",
      content: [{
        type: "paragraph",
        content: [
          { type: "text", text: "前半", marks: [{ type: ANNOTATION_MARK_NAME, attrs: { id: "ann_split01", comment: "同一条" } }] },
          { type: "text", text: "中间" },
          { type: "text", text: "后半", marks: [{ type: ANNOTATION_MARK_NAME, attrs: { id: "ann_split01", comment: "同一条" } }] },
        ],
      }],
    };

    const annotations = collect(doc);
    expect(annotations.map((annotation) => annotation.quote)).toEqual(["第一处", "第二处"]);
    expect(annotations.map((annotation) => annotation.comment)).toEqual(["批注一", "批注二"]);
    expect(annotations[0].from).toBeLessThan(annotations[1].from);

    const merged = collect(split);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ id: "ann_split01", quote: "前半 后半", comment: "同一条" });
  });
});

describe("annotation commands", () => {
  test("setAnnotation applies the mark with a generated id", () => {
    const editor = createEditor({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "正文" }] }] });
    try {
      editor.commands.setTextSelection({ from: 1, to: 3 });
      expect(editor.chain().setAnnotation({ comment: "新批注" }).run()).toBe(true);
      const [text] = textNodes(editor.getJSON());
      expect(text.marks).toEqual([{
        type: ANNOTATION_MARK_NAME,
        attrs: { id: expect.stringMatching(/^ann_[0-9a-f]{8}$/), comment: "新批注" },
      }]);
      expect(text.text).toBe("正文");
    } finally {
      editor.destroy();
    }
  });

  test("rejects an empty comment", () => {
    const editor = createEditor({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "正文" }] }] });
    try {
      editor.commands.setTextSelection({ from: 1, to: 3 });
      expect(editor.chain().setAnnotation({ comment: "   " }).run()).toBe(false);
      expect(markedTexts(editor.getJSON(), ANNOTATION_MARK_NAME)).toEqual([]);
    } finally {
      editor.destroy();
    }
  });

  test("updateAnnotationComment rewrites the comment and keeps the text", () => {
    const editor = createEditor({
      type: "doc",
      content: [{
        type: "paragraph",
        content: [{ type: "text", text: "正文", marks: [{ type: ANNOTATION_MARK_NAME, attrs: { id: "ann_aaaaaaa1", comment: "旧批注" } }] }],
      }],
    });
    try {
      expect(editor.chain().updateAnnotationComment("ann_aaaaaaa1", "新批注").run()).toBe(true);
      const [text] = textNodes(editor.getJSON());
      expect(text.text).toBe("正文");
      expect(text.marks).toEqual([{
        type: ANNOTATION_MARK_NAME,
        attrs: { id: "ann_aaaaaaa1", comment: "新批注" },
      }]);
      expect(editor.chain().updateAnnotationComment("ann_missing", "无").run()).toBe(false);
    } finally {
      editor.destroy();
    }
  });

  test("removeAnnotationById drops the mark but keeps the text", () => {
    const editor = createEditor({
      type: "doc",
      content: [{
        type: "paragraph",
        content: [
          { type: "text", text: "保留", marks: [{ type: ANNOTATION_MARK_NAME, attrs: { id: "ann_aaaaaaa1", comment: "批注" } }] },
          { type: "text", text: "正文" },
        ],
      }],
    });
    try {
      expect(editor.chain().removeAnnotationById("ann_aaaaaaa1").run()).toBe(true);
      const [text] = textNodes(editor.getJSON());
      expect(text.text).toBe("保留正文");
      expect(text.marks).toBeUndefined();
    } finally {
      editor.destroy();
    }
  });
});

describe("annotation mark on native editors", () => {
  test("prepareNativeEditorContent keeps the annotation mark intact", () => {
    const prepared = prepareNativeEditorContent({
      type: "doc",
      content: [{
        type: "paragraph",
        content: [{
          type: "text",
          text: "正文",
          marks: [{ type: ANNOTATION_MARK_NAME, attrs: { id: "ann_aaaaaaa1", comment: "批注" } }],
        }],
      }],
    });
    const [text] = textNodes(prepared);
    expect(text.marks).toEqual([{
      type: ANNOTATION_MARK_NAME,
      attrs: { id: "ann_aaaaaaa1", comment: "批注" },
    }]);
    expect(text.marks.some((mark) => mark.type === UNSUPPORTED_MARK_TYPE)).toBe(false);
  });
});

const annotatedDoc = (id = "ann_aaaaaaa1", comment = "段下批注") => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "正文", marks: [{ type: ANNOTATION_MARK_NAME, attrs: { id, comment } }] }],
    },
    { type: "paragraph", content: [{ type: "text", text: "下一段" }] },
  ],
});

const DOM_GLOBAL_KEYS = [
  "window",
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "MouseEvent",
  "MutationObserver",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "getComputedStyle",
];

/** linkedom is enough to mount a real view, which is what registers the plugin. */
const installDomGlobals = () => {
  const originals = new Map(
    DOM_GLOBAL_KEYS.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  const win = parseHTML("<!doctype html><html><body></body></html>").window;
  const assign = (key, value) => {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  assign("window", win);
  assign("document", win.document);
  assign("HTMLElement", win.HTMLElement);
  assign("Element", win.Element);
  assign("Node", win.Node);
  assign("Event", win.Event);
  assign("MouseEvent", win.MouseEvent);
  assign("MutationObserver", win.MutationObserver);
  assign("requestAnimationFrame", () => 0);
  assign("cancelAnimationFrame", () => {});
  assign("getComputedStyle", () => ({ getPropertyValue: () => "" }));

  return () => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
};

const createMountedEditor = (content, options = {}) => {
  const host = document.createElement("div");
  document.body.append(host);
  return new Editor({
    element: host,
    extensions: createEdgeEverDocumentExtensions({
      mathematics: createEdgeEverMarkdownMathematics(),
      ...options,
    }),
    content,
  });
};

describe("inline annotation expansion", () => {
  let restoreDom = null;
  afterEach(() => {
    restoreDom?.();
    restoreDom = null;
  });

  test("stays disabled until a native or narrow editor switches it on", () => {
    restoreDom = installDomGlobals();
    const editor = createMountedEditor(annotatedDoc());
    try {
      expect(ANNOTATION_INLINE_PLUGIN_KEY.getState(editor.state)).toEqual({ enabled: false, openIds: new Set() });
      expect(buildInlineAnnotationDecorations(editor.state.doc, new Set()).find()).toEqual([]);

      editor.chain().toggleAnnotationInlineOpen("ann_aaaaaaa1").run();
      expect(ANNOTATION_INLINE_PLUGIN_KEY.getState(editor.state).openIds.size).toBe(0);

      editor.chain().setAnnotationInlineExpansion(true).run();
      editor.chain().toggleAnnotationInlineOpen("ann_aaaaaaa1").run();
      const state = ANNOTATION_INLINE_PLUGIN_KEY.getState(editor.state);
      expect(state.enabled).toBe(true);
      expect([...state.openIds]).toEqual(["ann_aaaaaaa1"]);
    } finally {
      editor.destroy();
    }
  });

  test("drops every expanded card when it is switched off again", () => {
    restoreDom = installDomGlobals();
    const editor = createMountedEditor(annotatedDoc());
    try {
      editor.chain().setAnnotationInlineExpansion(true).run();
      editor.chain().toggleAnnotationInlineOpen("ann_aaaaaaa1").run();
      expect(ANNOTATION_INLINE_PLUGIN_KEY.getState(editor.state).openIds.size).toBe(1);
      editor.chain().setAnnotationInlineExpansion(false).run();
      expect(ANNOTATION_INLINE_PLUGIN_KEY.getState(editor.state)).toEqual({ enabled: false, openIds: new Set() });
    } finally {
      editor.destroy();
    }
  });

  test("renders the open card into the paragraph that holds the annotation", () => {
    restoreDom = installDomGlobals();
    const editor = createMountedEditor(annotatedDoc(), { annotationInlineExpansion: true });
    try {
      editor.chain().toggleAnnotationInlineOpen("ann_aaaaaaa1").run();
      const cards = editor.view.dom.querySelectorAll(`.${ANNOTATION_INLINE_CARD_CLASS}`);
      expect(cards).toHaveLength(1);
      expect(cards[0].getAttribute("data-annotation-inline-id")).toBe("ann_aaaaaaa1");
      expect(cards[0].textContent).toBe("段下批注");
      expect(textNodes(editor.getJSON()).map((node) => node.text)).toEqual(["正文", "下一段"]);
    } finally {
      editor.destroy();
    }
  });

  test("puts one card after the paragraph that holds the open annotation", () => {
    const editor = createEditor(annotatedDoc());
    try {
      const decorations = buildInlineAnnotationDecorations(editor.state.doc, new Set(["ann_aaaaaaa1"]));
      const found = decorations.find();
      expect(found).toHaveLength(1);
      // The first paragraph opens at 0 and the card sits right after it.
      expect(found[0].from).toBe(4);
      expect(found[0].to).toBe(4);
      expect(typeof found[0].type.toDOM).toBe("function");
    } finally {
      editor.destroy();
    }
  });

  test("builds a non-editable card that does not touch the document", () => {
    const editor = createEditor(annotatedDoc("ann_ccccccc3", "斜体卡片"));
    const originalDocument = globalThis.document;
    globalThis.document = parseHTML("<!doctype html><html><body></body></html>").document;
    try {
      const [decoration] = buildInlineAnnotationDecorations(
        editor.state.doc,
        new Set(["ann_ccccccc3"]),
      ).find();
      const card = decoration.type.toDOM();
      expect(card.className).toBe(ANNOTATION_INLINE_CARD_CLASS);
      expect(card.getAttribute("data-annotation-inline-id")).toBe("ann_ccccccc3");
      expect(card.getAttribute("contenteditable")).toBe("false");
      expect(card.textContent).toBe("斜体卡片");
      expect(textNodes(editor.getJSON()).map((node) => node.text)).toEqual(["正文", "下一段"]);
    } finally {
      globalThis.document = originalDocument;
      editor.destroy();
    }
  });
});
