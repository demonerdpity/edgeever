import { Extension, Mark, mergeAttributes } from "@tiptap/core";
import type {
  JSONContent,
  MarkdownParseHelpers,
  MarkdownParseResult,
  MarkdownRendererHelpers,
  MarkdownToken,
  MarkdownTokenizer,
} from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

export const ANNOTATION_MARK_NAME = "annotation" as const;
export const ANNOTATION_MARK_CLASS = "edgeever-annotation";
export const ANNOTATION_INLINE_CARD_CLASS = "edgeever-annotation-inline-card";

export type AnnotationAttributes = {
  id: string;
  comment: string;
};

/** One annotation as the rail or a card list needs it, in document order. */
export type DocumentAnnotation = AnnotationAttributes & {
  /** The annotated text. Marks split over several text nodes merge into one quote. */
  quote: string;
  from: number;
  to: number;
};

/** Narrow layouts expand annotations as italic cards below their paragraph. */
export type InlineAnnotationState = {
  enabled: boolean;
  openIds: ReadonlySet<string>;
};

type InlineAnnotationAction = {
  enabled?: boolean;
  toggleId?: string;
};

/**
 * FNV-1a over the annotated text and the comment. Parsing the same Markdown
 * twice therefore yields the same ids, which keeps Markdown round trips stable;
 * two byte-identical annotations share one id and deliberately merge.
 */
const hashAnnotationSource = (value: string) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
};

export const createStableAnnotationId = (quote: string, comment: string) =>
  `ann_${hashAnnotationSource(`${quote}\u0000${comment}`)}`;

/** Fresh id for a newly written annotation, so two annotations never collide. */
export const generateAnnotationId = (): string => {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 8)
    : Math.random().toString(16).slice(2, 10).padEnd(8, "0");
  return `ann_${random}`;
};

const readAnnotationAttributes = (mark: {
  type: { name: string };
  attrs: Record<string, unknown>;
}): AnnotationAttributes | null => {
  if (mark.type.name !== ANNOTATION_MARK_NAME) return null;
  const id = typeof mark.attrs?.id === "string" ? mark.attrs.id.trim() : "";
  if (!id) return null;
  return {
    id,
    comment: typeof mark.attrs?.comment === "string" ? mark.attrs.comment : "",
  };
};

type AnnotationTextRange = AnnotationAttributes & {
  from: number;
  to: number;
  text: string;
};

const collectAnnotationTextRanges = (
  doc: ProseMirrorNode,
  id?: string,
): AnnotationTextRange[] => {
  const ranges: AnnotationTextRange[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    for (const mark of node.marks) {
      const attributes = readAnnotationAttributes(mark);
      if (!attributes) continue;
      if (id !== undefined && attributes.id !== id) continue;
      ranges.push({
        ...attributes,
        from: pos,
        to: pos + node.nodeSize,
        text: node.text,
      });
      break;
    }
  });
  return ranges;
};

/** Annotations of one document, deduplicated by id and in document order. */
export const collectDocumentAnnotations = (doc: ProseMirrorNode): DocumentAnnotation[] => {
  const byId = new Map<string, DocumentAnnotation>();
  for (const range of collectAnnotationTextRanges(doc)) {
    const existing = byId.get(range.id);
    if (!existing) {
      byId.set(range.id, {
        id: range.id,
        comment: range.comment,
        quote: range.text,
        from: range.from,
        to: range.to,
      });
      continue;
    }
    existing.quote += existing.to === range.from ? range.text : ` ${range.text}`;
    existing.to = Math.max(existing.to, range.to);
    if (!existing.comment && range.comment) existing.comment = range.comment;
  }
  return [...byId.values()];
};

const createInlineAnnotationCard = (id: string, comment: string): HTMLElement => {
  const card = document.createElement("div");
  card.className = ANNOTATION_INLINE_CARD_CLASS;
  card.setAttribute("data-annotation-inline-id", id);
  card.setAttribute("contenteditable", "false");
  card.textContent = comment;
  return card;
};

/**
 * Widgets after each block that holds an open annotation. Building the set is
 * view-free, so a disabled or empty plugin costs nothing on every transaction.
 */
export const buildInlineAnnotationDecorations = (
  doc: ProseMirrorNode,
  openIds: ReadonlySet<string>,
): DecorationSet => {
  if (openIds.size === 0) return DecorationSet.empty;

  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const openComments = new Map<string, string>();
    node.forEach((child) => {
      if (!child.isText) return;
      for (const mark of child.marks) {
        const attributes = readAnnotationAttributes(mark);
        if (attributes && openIds.has(attributes.id) && !openComments.has(attributes.id)) {
          openComments.set(attributes.id, attributes.comment);
        }
      }
    });
    if (openComments.size === 0) return false;
    for (const [id, comment] of openComments) {
      decorations.push(
        Decoration.widget(
          pos + node.nodeSize,
          () => createInlineAnnotationCard(id, comment),
          { side: 1, key: `annotation-inline:${id}`, ignoreSelection: true },
        ),
      );
    }
    return false;
  });

  return decorations.length === 0 ? DecorationSet.empty : DecorationSet.create(doc, decorations);
};

export const ANNOTATION_INLINE_PLUGIN_KEY = new PluginKey<InlineAnnotationState>("edgeeverInlineAnnotation");
const ANNOTATION_INLINE_META = "edgeeverAnnotationInline";

export const createInlineAnnotationExpansionPlugin = (
  options: { enabled?: boolean } = {},
) =>
  new Plugin<InlineAnnotationState>({
    key: ANNOTATION_INLINE_PLUGIN_KEY,
    state: {
      init: () => ({ enabled: options.enabled === true, openIds: new Set<string>() }),
      apply(tr, value) {
        const action = tr.getMeta(ANNOTATION_INLINE_META) as InlineAnnotationAction | undefined;
        if (!action) return value;
        const enabled = typeof action.enabled === "boolean" ? action.enabled : value.enabled;
        if (!enabled) {
          // Narrow layouts only: turning it off drops every expanded card too.
          return { enabled: false, openIds: new Set() };
        }
        if (!action.toggleId || !action.toggleId.length) {
          return { enabled: true, openIds: value.openIds };
        }
        const openIds = new Set(value.openIds);
        if (openIds.has(action.toggleId)) openIds.delete(action.toggleId);
        else openIds.add(action.toggleId);
        return { enabled: true, openIds };
      },
    },
    props: {
      decorations(state) {
        const pluginState = ANNOTATION_INLINE_PLUGIN_KEY.getState(state);
        if (!pluginState?.enabled || pluginState.openIds.size === 0) return DecorationSet.empty;
        return buildInlineAnnotationDecorations(state.doc, pluginState.openIds);
      },
    },
  });

/** Toggles the card below the tapped annotation; returns true when it handled the click. */export const handleInlineAnnotationClick = (view: EditorView, event: MouseEvent): boolean => {
  const pluginState = ANNOTATION_INLINE_PLUGIN_KEY.getState(view.state);
  if (!pluginState?.enabled) return false;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return false;

  const card = target.closest(`.${ANNOTATION_INLINE_CARD_CLASS}`);
  if (card) {
    const id = card.getAttribute("data-annotation-inline-id") ?? "";
    if (!id) return false;
    view.dispatch(view.state.tr.setMeta(ANNOTATION_INLINE_META, { toggleId: id }));
    return true;
  }

  // A drag-selection that ends on an annotation must stay a selection.
  if (!view.state.selection.empty) return false;
  const mark = target.closest(`.${ANNOTATION_MARK_CLASS}[data-annotation-id]`);
  const id = mark?.getAttribute("data-annotation-id") ?? "";
  if (!id) return false;
  view.dispatch(view.state.tr.setMeta(ANNOTATION_INLINE_META, { toggleId: id }));
  return true;
};

/** CriticMarkup: `{==annotated text==}{>>the comment<<}`. */
const ANNOTATION_MARKDOWN_SYNTAX = /^\{==([^\n]+?)==\}\{>>([^\n]+?)<<\}/;

export const edgeEverAnnotationMarkdownTokenizer: MarkdownTokenizer = {
  name: ANNOTATION_MARK_NAME,
  level: "inline",
  start: (source: string) => source.indexOf("{=="),
  tokenize: (source: string, _tokens: MarkdownToken[], lexer) => {
    if (!source.startsWith("{==")) return undefined;
    const match = ANNOTATION_MARKDOWN_SYNTAX.exec(source);
    if (!match) return undefined;
    const quote = match[1] ?? "";
    const comment = match[2] ?? "";
    if (!quote.trim() || !comment.trim()) return undefined;
    return {
      type: ANNOTATION_MARK_NAME,
      raw: match[0],
      id: createStableAnnotationId(quote, comment),
      comment,
      tokens: lexer.inlineTokens(quote),
    };
  },
};

/**
 * Marks cannot own ProseMirror plugins, so the narrow-layout cards ride on
 * their own extension. Android enables it; the Web enables it on narrow panes.
 */
export const EdgeEverAnnotationExpansion = Extension.create<{ enabled: boolean }>({
  name: "edgeeverAnnotationExpansion",

  addOptions() {
    return { enabled: false };
  },

  addProseMirrorPlugins() {
    return [createInlineAnnotationExpansionPlugin({ enabled: this.options.enabled })];
  },
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    annotation: {
      setAnnotation: (attributes: { id?: string; comment: string }) => ReturnType;
      updateAnnotationComment: (id: string, comment: string) => ReturnType;
      removeAnnotationById: (id: string) => ReturnType;
      setAnnotationInlineExpansion: (enabled: boolean) => ReturnType;
      toggleAnnotationInlineOpen: (id: string) => ReturnType;
    };
  }
}

/**
 * Tufte-style margin annotation: `data-annotation-id` and
 * `data-annotation-comment` carry everything, so the Markdown codec, Web,
 * Android and the public share all agree without inline styles.
 */
export const EdgeEverAnnotation = Mark.create({
  name: ANNOTATION_MARK_NAME,
  // Serializes outside `==highlight==` and text colors.
  priority: 102,
  inclusive: false,
  // One annotation per run: re-annotating selected text replaces the old note.
  excludes: ANNOTATION_MARK_NAME,

  addOptions() {
    return { HTMLAttributes: {} };
  },

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          element.getAttribute("data-annotation-id")
          || createStableAnnotationId(
            element.textContent ?? "",
            element.getAttribute("data-annotation-comment") ?? "",
          ),
        renderHTML: (attributes: Record<string, unknown>) =>
          typeof attributes.id === "string" && attributes.id
            ? { "data-annotation-id": attributes.id }
            : {},
      },
      comment: {
        default: "",
        parseHTML: (element: HTMLElement) => element.getAttribute("data-annotation-comment") ?? "",
        renderHTML: (attributes: Record<string, unknown>) =>
          typeof attributes.comment === "string" && attributes.comment
            ? { "data-annotation-comment": attributes.comment }
            : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-annotation-comment]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(this.options.HTMLAttributes, { class: ANNOTATION_MARK_CLASS }, HTMLAttributes),
      0,
    ];
  },

  addCommands() {
    return {
      setAnnotation: (attributes) => ({ commands }) => {
        const comment = attributes.comment.trim();
        if (!comment) return false;
        return commands.setMark(this.name, {
          id: attributes.id?.trim() || generateAnnotationId(),
          comment,
        });
      },
      updateAnnotationComment: (id, comment) => ({ tr, dispatch }) => {
        const nextComment = comment.trim();
        if (!id || !nextComment) return false;
        const ranges = collectAnnotationTextRanges(tr.doc, id);
        if (ranges.length === 0) return false;
        if (dispatch) {
          for (const range of ranges) {
            tr.addMark(range.from, range.to, this.type.create({ id, comment: nextComment }));
          }
        }
        return true;
      },
      removeAnnotationById: (id) => ({ tr, dispatch }) => {
        if (!id) return false;
        const ranges = collectAnnotationTextRanges(tr.doc, id);
        if (ranges.length === 0) return false;
        if (dispatch) {
          for (const range of ranges) tr.removeMark(range.from, range.to, this.type);
        }
        return true;
      },
      setAnnotationInlineExpansion: (enabled) => ({ tr, dispatch }) => {
        if (dispatch) tr.setMeta(ANNOTATION_INLINE_META, { enabled });
        return true;
      },
      toggleAnnotationInlineOpen: (id) => ({ tr, dispatch }) => {
        if (!id) return false;
        if (dispatch) tr.setMeta(ANNOTATION_INLINE_META, { toggleId: id });
        return true;
      },
    };
  },

  markdownTokenName: ANNOTATION_MARK_NAME,

  markdownTokenizer: edgeEverAnnotationMarkdownTokenizer,

  parseMarkdown: (token: MarkdownToken, helpers: MarkdownParseHelpers): MarkdownParseResult =>
    helpers.applyMark(ANNOTATION_MARK_NAME, helpers.parseInline(token.tokens || []), {
      id: typeof token.id === "string" && token.id
        ? token.id
        : createStableAnnotationId(String(token.raw ?? ""), String(token.comment ?? "")),
      comment: typeof token.comment === "string" ? token.comment : "",
    }),

  renderMarkdown: (node: JSONContent, helpers: MarkdownRendererHelpers) => {
    const children = helpers.renderChildren(node);
    const comment = typeof node.attrs?.comment === "string" ? node.attrs.comment : "";
    // Newlines and `<<` would break the `{>>…<<}` delimiters.
    const safeComment = comment.replace(/\s*\n\s*/g, " ").replace(/<{2}/g, "< <").trim();
    if (!safeComment) return children;
    return `{==${children}==}{>>${safeComment}<<}`;
  },
});
