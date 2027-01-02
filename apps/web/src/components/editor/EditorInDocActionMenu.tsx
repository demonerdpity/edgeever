import { useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { flip, offset, shift, useFloating, type VirtualElement } from "@floating-ui/react-dom";
import { useEditorState, type Editor } from "@tiptap/react";
import { useTranslation } from "react-i18next";
import { prefersChineseContent } from "@/lib/bilingual-content-locale";
import {
  Bell,
  BrainCircuit,
  CalendarClock,
  ChartNoAxesCombined,
  Check,
  ClipboardPaste,
  ClipboardType,
  Copy,
  FileCode2,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Link,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Mic,
  Minus,
  Paperclip,
  PenTool,
  Pilcrow,
  Puzzle,
  Quote,
  Redo2,
  RemoveFormatting,
  Scissors,
  Search,
  Shapes,
  Sigma,
  Sparkles,
  SquareCode,
  Table,
  Undo2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { copyHtmlToClipboard, copyTextToClipboard } from "@/lib/clipboard";
import { readTableClipboard } from "@/lib/editor-table-clipboard";
import { DIAGRAM_TEMPLATES, insertEditorDiagramTemplate } from "@/lib/editor-diagram-templates";
import { getPreferredCodeBlockLanguage } from "@/lib/code-block";
import type { EditorToolbarPluginTaskAction } from "@/components/EditorToolbar";

export type EditorInDocActionMenuProps = {
  editor: Editor | null;
  open: boolean;
  mode: "context" | "insert";
  anchor: { x: number; y: number } | null;
  readOnly?: boolean;
  markdownMode?: boolean;
  onClose: () => void;
  onPickAttachment?: () => void;
  onRecordAudio?: () => void;
  recordingAudio?: boolean;
  onPickExternalLink?: () => void;
  onPickNoteLink?: () => void;
  onPickMathFormula?: () => void;
  onInsertEmbeddedWhiteboard?: () => void;
  onInsertEmbeddedDrawio?: () => void;
  onInsertEmbeddedMindMap?: () => void;
  onToggleMarkdownMode?: () => void;
  pluginTaskActions?: EditorToolbarPluginTaskAction[];
};

/** Native table/image menus handle their own right click; the rest opens the in-document menu. */
export const shouldOpenInDocContextMenu = (
  event: { defaultPrevented: boolean; shiftKey: boolean },
  readOnly: boolean,
): boolean => !readOnly && !event.defaultPrevented && !event.shiftKey;

/** A few menu entries have no catalog key yet; keep them localized without touching every locale file. */
const FALLBACK_LABELS = {
  zh: {
    cut: "剪切",
    copy: "复制",
    pasteAsPlainText: "粘贴为纯文本",
    clearFormatting: "清除格式",
    emptyLine: "插入内容或排版（也可右键呼出）",
    searchPlaceholder: "搜索选项…",
    noMatches: "未找到匹配项",
  },
  en: {
    cut: "Cut",
    copy: "Copy",
    pasteAsPlainText: "Paste as plain text",
    clearFormatting: "Clear formatting",
    emptyLine: "Insert, format, or right-click",
    searchPlaceholder: "Search actions…",
    noMatches: "No matching actions",
  },
};

export const useEditorFallbackLabels = () => {
  const { i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language ?? "zh-CN";
  return prefersChineseContent(language) ? FALLBACK_LABELS.zh : FALLBACK_LABELS.en;
};

const PLUGIN_TASK_ICONS = {
  "calendar-clock": CalendarClock,
  "list-todo": ListTodo,
  bell: Bell,
  sparkles: Sparkles,
  puzzle: Puzzle,
} as const;

const DIAGRAM_KEYWORDS: Record<(typeof DIAGRAM_TEMPLATES)[number]["id"], string[]> = {
  "mermaid-flowchart": ["mermaid", "flowchart", "diagram", "流程图", "图表"],
  "mermaid-sequence": ["mermaid", "sequence", "diagram", "时序图", "图表"],
  "mermaid-mindmap": ["mermaid", "mindmap", "diagram", "思维导图", "图表"],
  "d2-architecture": ["d2", "architecture", "diagram", "架构图", "图表"],
};

type MenuItem = {
  key: string;
  icon: ComponentType<{ className?: string }>;
  label: string;
  keywords?: string[];
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

/** Blank query keeps every item; otherwise match label, key and keywords case-insensitively. */
export const filterInDocMenuItems = <T extends { key: string; label: string; keywords?: string[] }>(
  items: T[],
  query: string,
): T[] => {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return items;
  return items.filter((item) => [item.label, item.key, ...(item.keywords ?? [])]
    .some((value) => value.toLocaleLowerCase().includes(term)));
};

const isActiveIn = (editor: Editor, name: string, attributes?: Record<string, unknown>) => {
  try {
    return attributes ? editor.isActive(name, attributes) : editor.isActive(name);
  } catch {
    return false;
  }
};

const MenuRow = ({
  item,
  highlighted = false,
  onHighlight,
  rowRef,
}: {
  item: MenuItem;
  highlighted?: boolean;
  onHighlight?: (key: string) => void;
  rowRef?: (node: HTMLButtonElement | null) => void;
}) => {
  const Icon = item.icon;
  return (
    <button
      ref={rowRef}
      type="button"
      role="menuitem"
      data-editor-in-doc-menu-item={item.key}
      disabled={item.disabled}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-slate-700 transition",
        "disabled:pointer-events-none disabled:opacity-40 dark:text-slate-200",
        highlighted
          ? "bg-[var(--workspace-sidebar-selection)] text-slate-900 hover:bg-[var(--workspace-sidebar-selection)] dark:bg-[var(--workspace-sidebar-selection)] dark:text-slate-100 dark:hover:bg-[var(--workspace-sidebar-selection)]"
          : cn("hover:bg-slate-100 dark:hover:bg-slate-800", item.active && "bg-slate-100/80 text-slate-900 dark:bg-slate-800"),
        item.active && "font-medium",
      )}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={() => {
        if (!item.disabled) onHighlight?.(item.key);
      }}
      onClick={item.onSelect}
    >
      <Icon className="h-4 w-4 shrink-0 text-slate-500" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.active ? <Check className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" /> : null}
    </button>
  );
};

/**
 * Office-style in-document menu, shared by the empty-line insert trigger and the body right click.
 * Every entry keeps its icon on the left and its explanation on the right.
 */
export const EditorInDocActionMenu = (props: EditorInDocActionMenuProps) => {
  if (!props.open || !props.anchor) return null;
  return (
    <EditorInDocActionMenuContent
      key={`${props.mode}:${props.anchor.x}:${props.anchor.y}`}
      {...props}
      anchor={props.anchor}
    />
  );
};

const EditorInDocActionMenuContent = ({
  editor,
  open,
  mode,
  anchor,
  readOnly = false,
  markdownMode = false,
  onClose,
  onPickAttachment,
  onRecordAudio,
  recordingAudio = false,
  onPickExternalLink,
  onPickNoteLink,
  onPickMathFormula,
  onInsertEmbeddedWhiteboard,
  onInsertEmbeddedDrawio,
  onInsertEmbeddedMindMap,
  onToggleMarkdownMode,
  pluginTaskActions = [],
}: EditorInDocActionMenuProps & { anchor: { x: number; y: number } }) => {
  const { t } = useTranslation();
  const fallback = useEditorFallbackLabels();
  const activeEditor = editor && !editor.isDestroyed ? editor : null;
  const editable = Boolean(activeEditor) && !readOnly;

  const [query, setQuery] = useState("");
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const [pinyinKeys, setPinyinKeys] = useState<{ query: string; keys: string[] } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const groupsRef = useRef<MenuItem[][]>([]);

  const state = useEditorState({
    editor: activeEditor,
    selector: ({ editor: current }) => {
      if (!current || current.isDestroyed) return null;
      return {
        hasSelection: !current.state.selection.empty,
        canUndo: current.can().undo(),
        canRedo: current.can().redo(),
        paragraph: !isActiveIn(current, "heading"),
        heading1: isActiveIn(current, "heading", { level: 1 }),
        heading2: isActiveIn(current, "heading", { level: 2 }),
        heading3: isActiveIn(current, "heading", { level: 3 }),
        bulletList: isActiveIn(current, "bulletList"),
        orderedList: isActiveIn(current, "orderedList"),
        taskList: isActiveIn(current, "taskList"),
        blockquote: isActiveIn(current, "blockquote"),
        codeBlock: isActiveIn(current, "codeBlock"),
        taskItem: isActiveIn(current, "taskItem"),
      };
    },
  });

  const reference = useMemo<VirtualElement | null>(
    () => (anchor
      ? {
        getBoundingClientRect: () => ({
          x: anchor.x,
          y: anchor.y,
          width: 0,
          height: 0,
          top: anchor.y,
          right: anchor.x,
          bottom: anchor.y,
          left: anchor.x,
        }),
      }
      : null),
    [anchor],
  );
  const { refs, floatingStyles, isPositioned } = useFloating({
    placement: "bottom-start",
    strategy: "fixed",
    middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8, crossAxis: true })],
    elements: { reference },
  });

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (refs.floating.current?.contains(event.target as Node)) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", onClose);
    };
  }, [open, onClose, refs.floating]);

  // Only the insert trigger and a collapsed right click own the keyboard; keep the selection visible on text right click.
  // Wait for `isPositioned` so the input is no longer `visibility: hidden` (Chromium ignores focus on hidden inputs).
  useEffect(() => {
    if (!isPositioned) return;
    if (mode !== "insert" && state?.hasSelection) return;
    const frame = requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [isPositioned, mode, state?.hasSelection]);

  const run = (command: (current: Editor) => void) => {
    if (!activeEditor || !editable) return;
    command(activeEditor);
    onClose();
  };

  const pick = (callback: () => void) => () => {
    if (!editable) return;
    onClose();
    callback();
  };

  const copySelection = async () => {
    if (!activeEditor) return;
    const { dom, text } = activeEditor.view.serializeForClipboard(activeEditor.state.selection.content());
    try {
      await copyHtmlToClipboard(dom.innerHTML, text);
    } catch {
      await copyTextToClipboard(text);
    }
  };

  const pasteClipboard = async (asPlainText: boolean) => {
    if (!activeEditor || !editable) return;
    const desktop = window.edgeeverDesktop;
    try {
      const { html, text } = desktop?.isAvailable && desktop.readClipboard
        ? await desktop.readClipboard()
        : await readTableClipboard(navigator.clipboard);
      if (activeEditor.isDestroyed) return;
      if (html && !asPlainText) activeEditor.view.pasteHTML(html);
      else if (text) activeEditor.view.pasteText(text);
      activeEditor.commands.focus();
    } catch {
      // Clipboard permission denied: leave the document untouched.
    }
  };

  const groups: MenuItem[][] = [];

  if (mode === "context") {
    const editItems: MenuItem[] = [
      {
        key: "cut",
        icon: Scissors,
        label: fallback.cut,
        keywords: ["cut", "剪切"],
        disabled: !editable || !state?.hasSelection,
        onSelect: () => {
          onClose();
          void copySelection().finally(() => {
            if (!activeEditor?.isDestroyed) activeEditor?.chain().focus().deleteSelection().run();
          });
        },
      },
      {
        key: "copy",
        icon: Copy,
        label: fallback.copy,
        keywords: ["copy", "复制"],
        disabled: !state?.hasSelection,
        onSelect: () => {
          onClose();
          void copySelection();
        },
      },
      { key: "paste", icon: ClipboardPaste, label: t("editor.paste"), keywords: ["paste", "粘贴"], disabled: !editable, onSelect: () => { onClose(); void pasteClipboard(false); } },
      {
        key: "paste-plain",
        icon: ClipboardType,
        label: fallback.pasteAsPlainText,
        keywords: ["paste-plain", "paste", "plain", "纯文本", "粘贴"],
        disabled: !editable,
        onSelect: () => { onClose(); void pasteClipboard(true); },
      },
      { key: "undo", icon: Undo2, label: t("editorToolbar.undo"), keywords: ["undo", "撤销"], disabled: !editable || !state?.canUndo, onSelect: () => run((current) => { current.chain().focus().undo().run(); }) },
      { key: "redo", icon: Redo2, label: t("editorToolbar.redo"), keywords: ["redo", "重做"], disabled: !editable || !state?.canRedo, onSelect: () => run((current) => { current.chain().focus().redo().run(); }) },
    ];
    if (state?.hasSelection) {
      editItems.push({
        key: "clear-formatting",
        icon: RemoveFormatting,
        label: fallback.clearFormatting,
        keywords: ["clear-formatting", "clear", "format", "清除格式"],
        disabled: !editable,
        onSelect: () => run((current) => { current.chain().focus().unsetAllMarks().run(); }),
      });
    }
    groups.push(editItems);
  }

  const blockItems: MenuItem[] = [
    { key: "paragraph", icon: Pilcrow, label: t("editorToolbar.paragraph"), keywords: ["paragraph", "text", "正文", "文本", "段落"], active: state?.paragraph, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().setParagraph().run(); }) },
    { key: "heading-1", icon: Heading1, label: t("editorToolbar.heading1"), keywords: ["heading-1", "h1", "标题"], active: state?.heading1, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().setHeading({ level: 1 }).run(); }) },
    { key: "heading-2", icon: Heading2, label: t("editorToolbar.heading2"), keywords: ["heading-2", "h2", "标题"], active: state?.heading2, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().setHeading({ level: 2 }).run(); }) },
    { key: "heading-3", icon: Heading3, label: t("editorToolbar.heading3"), keywords: ["heading-3", "h3", "标题"], active: state?.heading3, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().setHeading({ level: 3 }).run(); }) },
    { key: "bullet-list", icon: List, label: t("editorToolbar.bulletList"), keywords: ["bullet-list", "bullet", "list", "无序列表", "列表"], active: state?.bulletList, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().toggleBulletList().run(); }) },
    { key: "ordered-list", icon: ListOrdered, label: t("editorToolbar.orderedList"), keywords: ["ordered-list", "ordered", "list", "有序列表", "列表"], active: state?.orderedList, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().toggleOrderedList().run(); }) },
    { key: "task-list", icon: ListTodo, label: t("editorToolbar.taskList"), keywords: ["task-list", "task", "todo", "list", "待办", "任务", "列表"], active: state?.taskList, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().toggleTaskList().run(); }) },
    { key: "blockquote", icon: Quote, label: t("editorToolbar.quote"), keywords: ["blockquote", "quote", "引用"], active: state?.blockquote, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().toggleBlockquote().run(); }) },
    {
      key: "code-block",
      icon: SquareCode,
      label: t("editorToolbar.codeBlock"),
      keywords: ["code-block", "code", "代码"],
      active: state?.codeBlock,
      disabled: !editable,
      onSelect: () => run((current) => {
        current.chain().focus()
          .toggleCodeBlock(current.isActive("codeBlock") ? undefined : { language: getPreferredCodeBlockLanguage() })
          .run();
      }),
    },
  ];
  if (state?.taskItem && pluginTaskActions.length > 0) {
    for (const action of pluginTaskActions) {
      blockItems.push({
        key: `plugin-${action.key}`,
        icon: PLUGIN_TASK_ICONS[action.icon] ?? ListTodo,
        label: action.title,
        disabled: !editable,
        onSelect: pick(action.onRun),
      });
    }
  }
  groups.push(blockItems);

  const insertItems: MenuItem[] = DIAGRAM_TEMPLATES.map((template) => ({
    key: `diagram-${template.id}`,
    icon: ChartNoAxesCombined,
    label: t(template.labelKey),
    keywords: DIAGRAM_KEYWORDS[template.id],
    disabled: !editable,
    onSelect: () => run((current) => insertEditorDiagramTemplate(current, template)),
  }));
  insertItems.push({
    key: "table",
    icon: Table,
    label: t("editorToolbar.insertTable"),
    keywords: ["table", "表格"],
    disabled: !editable,
    onSelect: () => run((current) => { current.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); }),
  });
  if (onPickMathFormula) {
    insertItems.push({ key: "math", icon: Sigma, label: t("editorToolbar.math"), keywords: ["math", "latex", "formula", "公式"], disabled: !editable, onSelect: pick(onPickMathFormula) });
  }
  if (onPickAttachment) {
    insertItems.push({ key: "attachment", icon: Paperclip, label: t("editorToolbar.attachment"), keywords: ["attachment", "file", "image", "upload", "附件", "图片"], disabled: !editable, onSelect: pick(onPickAttachment) });
  }
  if (onRecordAudio) {
    insertItems.push({
      key: "voice-recording",
      icon: Mic,
      label: recordingAudio ? t("voiceRecorder.stopAndInsert") : t("editorToolbar.voiceRecording"),
      keywords: ["voice", "mic", "audio", "语音", "录音"],
      active: recordingAudio,
      disabled: !editable,
      onSelect: pick(onRecordAudio),
    });
  }
  if (onInsertEmbeddedWhiteboard) {
    insertItems.push({ key: "embedded-whiteboard", icon: PenTool, label: t("editorToolbar.embeddedWhiteboard"), keywords: ["whiteboard", "draw", "白板"], disabled: !editable, onSelect: pick(onInsertEmbeddedWhiteboard) });
  }
  if (onInsertEmbeddedDrawio) {
    insertItems.push({ key: "embedded-drawio", icon: Shapes, label: t("editorToolbar.embeddedDrawio"), keywords: ["drawio", "draw.io", "diagram", "flowchart", "architecture", "工程图", "流程图", "架构图"], disabled: !editable, onSelect: pick(onInsertEmbeddedDrawio) });
  }
  if (onInsertEmbeddedMindMap) {
    insertItems.push({ key: "embedded-mindmap", icon: BrainCircuit, label: t("editorToolbar.embeddedMindmap"), keywords: ["mindmap", "xmind", "脑图", "思维导图"], disabled: !editable, onSelect: pick(onInsertEmbeddedMindMap) });
  }
  if (onPickNoteLink) {
    insertItems.push({ key: "note-link", icon: Link2, label: t("editorToolbar.noteLink"), keywords: ["note-link", "双链", "笔记链接"], disabled: !editable, onSelect: pick(onPickNoteLink) });
  }
  if (onPickExternalLink) {
    insertItems.push({ key: "external-link", icon: Link, label: t("editorToolbar.externalLink"), keywords: ["external-link", "url", "外链"], disabled: !editable, onSelect: pick(onPickExternalLink) });
  }
  insertItems.push({
    key: "divider",
    icon: Minus,
    label: t("editorToolbar.horizontalRule"),
    keywords: ["divider", "hr", "分隔线"],
    disabled: !editable,
    onSelect: () => run((current) => { current.chain().focus().setHorizontalRule().run(); }),
  });
  groups.push(insertItems);

  if (mode === "context" && onToggleMarkdownMode) {
    groups.push([{
      key: "markdown-mode",
      icon: markdownMode ? FileText : FileCode2,
      label: markdownMode ? t("editorToolbar.richText") : t("editorToolbar.markdown"),
      keywords: ["toggle-markdown", "markdown", "source", "源码"],
      onSelect: pick(onToggleMarkdownMode),
    }]);
  }

  const trimmedQuery = query.trim();
  const literalHasMatches = groups.some((items) => filterInDocMenuItems(items, query).length > 0);
  const wantsPinyin = trimmedQuery.length > 0 && !literalHasMatches && /[a-z].*[a-z]/u.test(trimmedQuery);
  groupsRef.current = groups;

  useEffect(() => {
    if (!wantsPinyin) {
      setPinyinKeys(null);
      return;
    }
    let cancelled = false;
    const term = trimmedQuery.toLowerCase();
    void import("@/lib/pinyin-search")
      .then((pinyin) => {
        if (cancelled) return;
        const keys = groupsRef.current.flat()
          .filter((item) => [item.key, item.label, ...(item.keywords ?? [])]
            .some((value) => pinyin.matchPinyin(pinyin.indexText(value.replace(/\s/gu, "")), term).length > 0))
          .map((item) => item.key);
        setPinyinKeys({ query, keys });
      })
      .catch(() => {
        if (!cancelled) setPinyinKeys({ query, keys: [] });
      });
    return () => { cancelled = true; };
  }, [wantsPinyin, query, trimmedQuery]);

  const pinyinSet = wantsPinyin && pinyinKeys?.query === query ? new Set(pinyinKeys.keys) : null;
  const visibleGroups = groups
    .map((items) => (pinyinSet
      ? items.filter((item) => pinyinSet.has(item.key))
      : filterInDocMenuItems(items, query)))
    .filter((items) => items.length > 0);

  const enabledItems = visibleGroups.flat().filter((item) => !item.disabled);
  const activeKey = highlightedKey && enabledItems.some((item) => item.key === highlightedKey)
    ? highlightedKey
    : enabledItems[0]?.key ?? null;

  const moveHighlight = (step: number) => {
    if (enabledItems.length === 0) return;
    const index = enabledItems.findIndex((item) => item.key === activeKey);
    const next = enabledItems[(index + step + enabledItems.length) % enabledItems.length];
    setHighlightedKey(next.key);
    rowRefs.current.get(next.key)?.scrollIntoView({ block: "nearest" });
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      moveHighlight(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      enabledItems.find((item) => item.key === activeKey)?.onSelect();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      activeEditor?.commands.focus();
    }
  };

  return createPortal(
    <div
      ref={refs.setFloating}
      role="menu"
      data-editor-in-doc-menu={mode}
      aria-label={t("editorToolbar.toolbar")}
      className="fixed z-50 flex max-h-[min(72vh,520px)] flex-col overflow-hidden rounded-xl border border-[var(--workspace-divider)] bg-card/98 shadow-[0_8px_28px_rgba(30,28,24,0.12)] backdrop-blur-sm dark:shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
      style={{ ...floatingStyles, width: 236, visibility: isPositioned ? "visible" : "hidden" }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <div className="shrink-0 border-b border-[var(--workspace-divider)] p-1.5" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center gap-1.5 rounded-lg bg-slate-100/70 px-2 py-1 dark:bg-slate-800/60">
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <input
            ref={searchInputRef}
            data-editor-in-doc-menu-search=""
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlightedKey(null);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder={fallback.searchPlaceholder}
            aria-label={fallback.searchPlaceholder}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {visibleGroups.length === 0 ? (
          <div className="px-2 py-6 text-center text-[13px] text-slate-400">{fallback.noMatches}</div>
        ) : visibleGroups.map((items, index) => (
          <div key={items[0].key} className={cn("flex flex-col gap-0.5", index > 0 && "mt-1 border-t border-[var(--workspace-divider)] pt-1")}>
            {items.map((item) => (
              <MenuRow
                key={item.key}
                item={item}
                highlighted={item.key === activeKey}
                onHighlight={setHighlightedKey}
                rowRef={(node) => {
                  if (node) rowRefs.current.set(item.key, node);
                  else rowRefs.current.delete(item.key);
                }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
};

const TRIGGER_SIZE = 20;
const TRIGGER_GAP = 6;

const caretParagraphElement = (editor: Editor, position: number): HTMLElement | null => {
  const { node } = editor.view.domAtPos(position);
  const element = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
  const paragraph = element?.closest<HTMLElement>("p");
  return paragraph && editor.view.dom.contains(paragraph) ? paragraph : null;
};

/** Lightweight "insert here" button in the left gutter of an empty paragraph. */
export const EditorEmptyLineMenuTrigger = ({
  editor,
  scrollContainer,
  readOnly,
  isActiveTab = true,
  onOpenMenu,
}: {
  editor: Editor | null;
  scrollContainer: HTMLElement | null;
  readOnly: boolean;
  isActiveTab?: boolean;
  onOpenMenu: (anchor: { x: number; y: number }) => void;
}) => {
  const fallback = useEditorFallbackLabels();
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!editor || readOnly || !isActiveTab || !scrollContainer) {
      setPosition(null);
      return;
    }
    let frame = 0;
    // One animation frame at a time; the trigger only reads rects, never measures in a loop.
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const { selection } = editor.state;
        const parent = selection.$from.parent;
        if (editor.isDestroyed || !editor.isEditable || !editor.isFocused
          || !selection.empty || parent.type.name !== "paragraph" || parent.content.size > 0) {
          setPosition(null);
          return;
        }
        const paragraph = caretParagraphElement(editor, selection.from);
        if (!paragraph) {
          setPosition(null);
          return;
        }
        const containerRect = scrollContainer.getBoundingClientRect();
        const paragraphRect = paragraph.getBoundingClientRect();
        if (paragraphRect.height <= 0
          || paragraphRect.bottom < containerRect.top + 4
          || paragraphRect.top > containerRect.bottom - 4) {
          setPosition(null);
          return;
        }
        const left = Math.max(containerRect.left + 4, paragraphRect.left - TRIGGER_SIZE - 6);
        const top = paragraphRect.top + paragraphRect.height / 2 - TRIGGER_SIZE / 2;
        setPosition((current) => (current && current.left === left && current.top === top ? current : { left, top }));
      });
    };

    editor.on("selectionUpdate", update);
    editor.on("transaction", update);
    editor.on("focus", update);
    editor.on("blur", update);
    scrollContainer.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      editor.off("selectionUpdate", update);
      editor.off("transaction", update);
      editor.off("focus", update);
      editor.off("blur", update);
      scrollContainer.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [editor, readOnly, isActiveTab, scrollContainer]);

  if (!position) return null;

  return createPortal(
    <button
      type="button"
      data-editor-empty-line-trigger=""
      title={fallback.emptyLine}
      aria-label={fallback.emptyLine}
      className="fixed z-40 flex items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
      style={{ left: position.left, top: position.top, width: TRIGGER_SIZE, height: TRIGGER_SIZE }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onOpenMenu({ x: position.left, y: position.top + TRIGGER_SIZE + TRIGGER_GAP })}
    >
      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
    </button>,
    document.body,
  );
};
