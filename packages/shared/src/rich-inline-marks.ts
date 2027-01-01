import { Extension, InputRule, Mark, mergeAttributes } from "@tiptap/core";
import type {
  JSONContent,
  MarkdownParseHelpers,
  MarkdownParseResult,
  MarkdownRendererHelpers,
  MarkdownToken,
  MarkdownTokenizer,
} from "@tiptap/core";
import type { MarkType } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

export const HIGHLIGHT_COLORS = ["yellow", "green", "blue", "pink", "purple"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];
export const DEFAULT_HIGHLIGHT_COLOR: HighlightColor = "yellow";

export const TEXT_COLOR_PRESETS = ["amber", "rose", "sage", "slate", "violet", "muted"] as const;
export type TextColorPreset = (typeof TEXT_COLOR_PRESETS)[number];

export const isHighlightColor = (value: unknown): value is HighlightColor =>
  typeof value === "string" && (HIGHLIGHT_COLORS as readonly string[]).includes(value);

export const isTextColorPreset = (value: unknown): value is TextColorPreset =>
  typeof value === "string" && (TEXT_COLOR_PRESETS as readonly string[]).includes(value);

const HIGHLIGHT_MARK_NAME = "highlight" as const;
const TEXT_COLOR_MARK_NAME = "textColor" as const;

/** `<mark data-ee-highlight="green">text</mark>` (and the bare `<mark>` form). */
const HIGHLIGHT_TAG_PATTERN = /^<mark(?:\s+data-ee-highlight="([a-z]+)")?\s*>([^\n]*?)<\/mark>/i;
/** `<span data-ee-color="amber">text</span>`; inline spans never wrap a line break. */
const TEXT_COLOR_TAG_PATTERN = /^<span\s+data-ee-color="([a-z]+)"\s*>([^\n]*?)<\/span>/i;

export const edgeEverHighlightMarkdownTokenizer: MarkdownTokenizer = {
  name: HIGHLIGHT_MARK_NAME,
  level: "inline",
  start: (source: string) => {
    const delimited = source.indexOf("==");
    const tagged = source.indexOf("<mark");
    if (delimited < 0) return tagged;
    if (tagged < 0) return delimited;
    return Math.min(delimited, tagged);
  },
  tokenize: (source: string, _tokens: MarkdownToken[], lexer) => {
    if (source.startsWith("<mark")) {
      const match = HIGHLIGHT_TAG_PATTERN.exec(source);
      if (!match) return undefined;
      return {
        type: HIGHLIGHT_MARK_NAME,
        raw: match[0],
        color: isHighlightColor(match[1]) ? match[1] : DEFAULT_HIGHLIGHT_COLOR,
        tokens: lexer.inlineTokens(match[2] ?? ""),
      };
    }

    if (!source.startsWith("==")) return undefined;
    const closing = source.indexOf("==", 2);
    if (closing < 0) return undefined;

    const inner = source.slice(2, closing);
    // `===`, `====`, cross-line spans, `=`-bearing text, and padded content stay literal.
    if (!inner || inner.includes("=") || inner.includes("\n") || /^\s|\s$/.test(inner)) return undefined;
    if (source[closing + 2] === "=") return undefined;

    return {
      type: HIGHLIGHT_MARK_NAME,
      raw: source.slice(0, closing + 2),
      color: DEFAULT_HIGHLIGHT_COLOR,
      tokens: lexer.inlineTokens(inner),
    };
  },
};

export const edgeEverTextColorMarkdownTokenizer: MarkdownTokenizer = {
  name: TEXT_COLOR_MARK_NAME,
  level: "inline",
  start: (source: string) => source.indexOf("<span data-ee-color="),
  tokenize: (source: string, _tokens: MarkdownToken[], lexer) => {
    if (!source.startsWith("<span")) return undefined;
    const match = TEXT_COLOR_TAG_PATTERN.exec(source);
    if (!match || !isTextColorPreset(match[1])) return undefined;
    return {
      type: TEXT_COLOR_MARK_NAME,
      raw: match[0],
      color: match[1],
      tokens: lexer.inlineTokens(match[2] ?? ""),
    };
  },
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    highlight: {
      setHighlight: (attributes?: { color?: HighlightColor }) => ReturnType;
      toggleHighlight: (attributes?: { color?: HighlightColor }) => ReturnType;
      unsetHighlight: () => ReturnType;
    };
    textColor: {
      setTextColor: (color: TextColorPreset) => ReturnType;
      toggleTextColor: (color: TextColorPreset) => ReturnType;
      unsetTextColor: () => ReturnType;
    };
  }
}

/**
 * Highlight mark. The color lives in `data-ee-highlight` only, so the theme CSS
 * decides the actual tint for light and dark mode and `DOMPurify` never sees an
 * inline `style`. Leaving `excludes` unset keeps it combinable with every other
 * mark while still letting a new color replace the previous one.
 */
export const EdgeEverHighlight = Mark.create({
  name: HIGHLIGHT_MARK_NAME,
  // Serializes outermost (`==**bold**==`) so a re-parsed note keeps the same
  // mark order, which keeps Markdown round trips byte-stable.
  priority: 101,

  addOptions() {
    return { HTMLAttributes: {} };
  },

  addAttributes() {
    return {
      color: {
        default: DEFAULT_HIGHLIGHT_COLOR,
        parseHTML: (element: HTMLElement) => {
          const value = element.getAttribute("data-ee-highlight");
          return isHighlightColor(value) ? value : DEFAULT_HIGHLIGHT_COLOR;
        },
        renderHTML: (attributes: Record<string, unknown>) => ({
          "data-ee-highlight": isHighlightColor(attributes.color) ? attributes.color : DEFAULT_HIGHLIGHT_COLOR,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "mark" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["mark", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), 0];
  },

  addCommands() {
    return {
      setHighlight: (attributes) => ({ commands }) =>
        commands.setMark(this.name, { color: attributes?.color ?? DEFAULT_HIGHLIGHT_COLOR }),
      toggleHighlight: (attributes) => ({ commands }) =>
        commands.toggleMark(this.name, { color: attributes?.color ?? DEFAULT_HIGHLIGHT_COLOR }),
      unsetHighlight: () => ({ commands }) => commands.unsetMark(this.name),
    };
  },

  markdownTokenName: HIGHLIGHT_MARK_NAME,

  markdownTokenizer: edgeEverHighlightMarkdownTokenizer,

  parseMarkdown: (token: MarkdownToken, helpers: MarkdownParseHelpers): MarkdownParseResult =>
    helpers.applyMark(HIGHLIGHT_MARK_NAME, helpers.parseInline(token.tokens || []), {
      color: isHighlightColor(token.color) ? token.color : DEFAULT_HIGHLIGHT_COLOR,
    }),

  renderMarkdown: (node: JSONContent, helpers: MarkdownRendererHelpers) => {
    const children = helpers.renderChildren(node);
    const color = node.attrs?.color;
    return isHighlightColor(color) && color !== DEFAULT_HIGHLIGHT_COLOR
      ? `<mark data-ee-highlight="${color}">${children}</mark>`
      : `==${children}==`;
  },
});

/**
 * Semantic text color mark. Preset names (not hex values) are stored in
 * `data-ee-color`, so the same note keeps readable contrast in both themes.
 */
export const EdgeEverTextColor = Mark.create({
  name: TEXT_COLOR_MARK_NAME,
  // Same reason as the highlight: a fixed, early rank keeps round trips stable.
  priority: 101,

  addOptions() {
    return { HTMLAttributes: {} };
  },

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = element.getAttribute("data-ee-color");
          return isTextColorPreset(value) ? value : null;
        },
        renderHTML: (attributes: Record<string, unknown>) =>
          isTextColorPreset(attributes.color) ? { "data-ee-color": attributes.color } : {},
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-ee-color]",
        getAttrs: (element: HTMLElement) => (isTextColorPreset(element.getAttribute("data-ee-color")) ? null : false),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), 0];
  },

  addCommands() {
    return {
      setTextColor: (color) => ({ commands }) =>
        isTextColorPreset(color) ? commands.setMark(this.name, { color }) : false,
      toggleTextColor: (color) => ({ commands }) =>
        isTextColorPreset(color) ? commands.toggleMark(this.name, { color }) : false,
      unsetTextColor: () => ({ commands }) => commands.unsetMark(this.name),
    };
  },

  markdownTokenName: TEXT_COLOR_MARK_NAME,

  markdownTokenizer: edgeEverTextColorMarkdownTokenizer,

  parseMarkdown: (token: MarkdownToken, helpers: MarkdownParseHelpers): MarkdownParseResult =>
    helpers.applyMark(TEXT_COLOR_MARK_NAME, helpers.parseInline(token.tokens || []), {
      color: isTextColorPreset(token.color) ? token.color : null,
    }),

  renderMarkdown: (node: JSONContent, helpers: MarkdownRendererHelpers) => {
    const children = helpers.renderChildren(node);
    const color = node.attrs?.color;
    return isTextColorPreset(color) ? `<span data-ee-color="${color}">${children}</span>` : children;
  },
});

type TyporaDelimiterRule = {
  marks: readonly string[];
  delimiter: string;
  find: RegExp;
  allowFlankingWhitespace?: boolean;
};

/**
 * Delimiters that also work when they touch CJK text (`结合==重点==分析`),
 * where StarterKit's `(?:^|\s)` rules never fire. Longer delimiters come first
 * so `***x***` never degrades into bold plus a stray delimiter.
 */
const TYPORA_DELIMITER_RULES: readonly TyporaDelimiterRule[] = [
  { marks: ["bold", "italic"], delimiter: "***", find: /(^|[^*])\*\*\*([^*\n]+)\*\*\*$/ },
  { marks: [HIGHLIGHT_MARK_NAME], delimiter: "==", find: /(^|[^=])==([^=\n]+)==$/ },
  { marks: ["bold"], delimiter: "**", find: /(^|[^*])\*\*([^*\n]+)\*\*$/ },
  { marks: ["italic"], delimiter: "*", find: /(^|[^*])\*([^*\n]+)\*$/ },
  { marks: ["strike"], delimiter: "~~", find: /(^|[^~])~~([^~\n]+)~~$/ },
  { marks: ["code"], delimiter: "`", find: /(^|[^`])`([^`\n]+)`$/, allowFlankingWhitespace: true },
];

/**
 * Converts a matched delimiter pair into a mark, dropping both delimiters and
 * keeping whatever character preceded the opening one. Stored marks are reset so
 * the next keystroke is not swallowed by the mark that was just applied.
 */
const createDelimiterInputRule = (rule: TyporaDelimiterRule) =>
  new InputRule({
    find: rule.find,
    handler: ({ state, range, match }) => {
      const tr = state.tr;
      const $from = tr.selection.$from;
      // Inside a code block every delimiter stays literal.
      if (!$from.parent.isTextblock || $from.parent.type.spec.code) return null;

      const content = match[2];
      if (!content) return null;
      if (!rule.allowFlankingWhitespace && /^\s|\s$/.test(content)) return null;

      const markTypes = rule.marks
        .map((name) => tr.doc.type.schema.marks[name])
        .filter((markType): markType is MarkType => Boolean(markType));
      if (markTypes.length !== rule.marks.length) return null;

      // Text that is already inline code must not gain emphasis.
      const codeType = tr.doc.type.schema.marks.code;
      if (codeType && !markTypes.includes(codeType) && tr.doc.rangeHasMark(range.from, range.to, codeType)) {
        return null;
      }

      const delimiterLength = rule.delimiter.length;
      const prefixLength = match[1]?.length ?? 0;
      const contentFrom = range.from + prefixLength + delimiterLength;
      const contentTo = contentFrom + content.length;
      // During live typing ProseMirror fires inputRules BEFORE inserting the
      // final closing character, so `range.to` stops 1 char before the end of
      // the full delimiter (`contentTo + delimiterLength - 1`). Clamp to
      // `range.to` so we never reject end-of-paragraph typing or eat text after
      // the caret.
      const closingDeleteEnd = Math.min(range.to, contentTo + delimiterLength);
      if (contentTo > tr.doc.content.size || closingDeleteEnd < contentTo) return null;

      if (closingDeleteEnd > contentTo) {
        tr.delete(contentTo, closingDeleteEnd);
      }
      markTypes.forEach((markType) => tr.addMark(contentFrom, contentTo, markType.create()));
      tr.delete(range.from + prefixLength, contentFrom);

      const caret = range.from + prefixLength + content.length;
      tr.setSelection(TextSelection.create(tr.doc, caret));
      const added = new Set(markTypes);
      tr.setStoredMarks(tr.doc.resolve(caret).marks().filter((mark) => !added.has(mark.type)));
    },
  });

/**
 * Typora-like inline shortcuts that stay out of the way of Chinese text typed
 * without spaces before and after the delimiters.
 */
export const EdgeEverTyporaInlineRules = Extension.create({
  name: "edgeeverTyporaInlineRules",

  addInputRules() {
    return TYPORA_DELIMITER_RULES.map(createDelimiterInputRule);
  },
});
