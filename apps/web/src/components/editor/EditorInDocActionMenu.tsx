import { useEffect, useMemo, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { flip, offset, shift, useFloating, type VirtualElement } from "@floating-ui/react-dom";
import { useEditorState, type Editor } from "@tiptap/react";
import { useTranslation } from "react-i18next";
import {
  Bell,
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
  },
  en: {
    cut: "Cut",
    copy: "Copy",
    pasteAsPlainText: "Paste as plain text",
    clearFormatting: "Clear formatting",
    emptyLine: "Insert, format, or right-click",
  },
};

export const useEditorFallbackLabels = () => {
  const { i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language ?? "zh-CN";
  return language.toLowerCase().startsWith("zh") ? FALLBACK_LABELS.zh : FALLBACK_LABELS.en;
};

const PLUGIN_TASK_ICONS = {
  "calendar-clock": CalendarClock,
  "list-todo": ListTodo,
  bell: Bell,
  sparkles: Sparkles,
  puzzle: Puzzle,
} as const;

type MenuItem = {
  key: string;
  icon: ComponentType<{ className?: string }>;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

const isActiveIn = (editor: Editor, name: string, attributes?: Record<string, unknown>) => {
  try {
    return attributes ? editor.isActive(name, attributes) : editor.isActive(name);
  } catch {
    return false;
  }
};

const MenuRow = ({ item }: { item: MenuItem }) => {
  const Icon = item.icon;
  return (
    <button
      type="button"
      role="menuitem"
      data-editor-in-doc-menu-item={item.key}
      disabled={item.disabled}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-slate-700 transition",
        "hover:bg-slate-100 disabled:pointer-events-none disabled:opacity-40",
        "dark:text-slate-200 dark:hover:bg-slate-800",
        item.active && "bg-slate-100/80 font-medium text-slate-900 dark:bg-slate-800",
      )}
      onMouseDown={(event) => event.preventDefault()}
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
  return <EditorInDocActionMenuContent {...props} anchor={props.anchor} />;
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
  onToggleMarkdownMode,
  pluginTaskActions = [],
}: EditorInDocActionMenuProps & { anchor: { x: number; y: number } }) => {
  const { t } = useTranslation();
  const fallback = useEditorFallbackLabels();
  const activeEditor = editor && !editor.isDestroyed ? editor : null;
  const editable = Boolean(activeEditor) && !readOnly;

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

  if (!open || !anchor) return null;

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
        disabled: !state?.hasSelection,
        onSelect: () => {
          onClose();
          void copySelection();
        },
      },
      { key: "paste", icon: ClipboardPaste, label: t("editor.paste"), disabled: !editable, onSelect: () => { onClose(); void pasteClipboard(false); } },
      {
        key: "paste-plain",
        icon: ClipboardType,
        label: fallback.pasteAsPlainText,
        disabled: !editable,
        onSelect: () => { onClose(); void pasteClipboard(true); },
      },
      { key: "undo", icon: Undo2, label: t("editorToolbar.undo"), disabled: !editable || !state?.canUndo, onSelect: () => run((current) => { current.chain().focus().undo().run(); }) },
      { key: "redo", icon: Redo2, label: t("editorToolbar.redo"), disabled: !editable || !state?.canRedo, onSelect: () => run((current) => { current.chain().focus().redo().run(); }) },
    ];
    if (state?.hasSelection) {
      editItems.push({
        key: "clear-formatting",
        icon: RemoveFormatting,
        label: fallback.clearFormatting,
        disabled: !editable,
        onSelect: () => run((current) => { current.chain().focus().unsetAllMarks().run(); }),
      });
    }
    groups.push(editItems);
  }

  const blockItems: MenuItem[] = [
    { key: "paragraph", icon: Pilcrow, label: t("editorToolbar.paragraph"), active: state?.paragraph, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().setParagraph().run(); }) },
    { key: "heading-1", icon: Heading1, label: t("editorToolbar.heading1"), active: state?.heading1, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().setHeading({ level: 1 }).run(); }) },
    { key: "heading-2", icon: Heading2, label: t("editorToolbar.heading2"), active: state?.heading2, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().setHeading({ level: 2 }).run(); }) },
    { key: "heading-3", icon: Heading3, label: t("editorToolbar.heading3"), active: state?.heading3, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().setHeading({ level: 3 }).run(); }) },
    { key: "bullet-list", icon: List, label: t("editorToolbar.bulletList"), active: state?.bulletList, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().toggleBulletList().run(); }) },
    { key: "ordered-list", icon: ListOrdered, label: t("editorToolbar.orderedList"), active: state?.orderedList, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().toggleOrderedList().run(); }) },
    { key: "task-list", icon: ListTodo, label: t("editorToolbar.taskList"), active: state?.taskList, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().toggleTaskList().run(); }) },
    { key: "blockquote", icon: Quote, label: t("editorToolbar.quote"), active: state?.blockquote, disabled: !editable, onSelect: () => run((current) => { current.chain().focus().toggleBlockquote().run(); }) },
    {
      key: "code-block",
      icon: SquareCode,
      label: t("editorToolbar.codeBlock"),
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
    disabled: !editable,
    onSelect: () => run((current) => insertEditorDiagramTemplate(current, template)),
  }));
  insertItems.push({
    key: "table",
    icon: Table,
    label: t("editorToolbar.insertTable"),
    disabled: !editable,
    onSelect: () => run((current) => { current.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); }),
  });
  if (onPickMathFormula) {
    insertItems.push({ key: "math", icon: Sigma, label: t("editorToolbar.math"), disabled: !editable, onSelect: pick(onPickMathFormula) });
  }
  if (onPickAttachment) {
    insertItems.push({ key: "attachment", icon: Paperclip, label: t("editorToolbar.attachment"), disabled: !editable, onSelect: pick(onPickAttachment) });
  }
  if (onRecordAudio) {
    insertItems.push({
      key: "voice-recording",
      icon: Mic,
      label: recordingAudio ? t("voiceRecorder.stopAndInsert") : t("editorToolbar.voiceRecording"),
      active: recordingAudio,
      disabled: !editable,
      onSelect: pick(onRecordAudio),
    });
  }
  if (onInsertEmbeddedWhiteboard) {
    insertItems.push({ key: "embedded-whiteboard", icon: PenTool, label: t("editorToolbar.embeddedWhiteboard"), disabled: !editable, onSelect: pick(onInsertEmbeddedWhiteboard) });
  }
  if (onPickNoteLink) {
    insertItems.push({ key: "note-link", icon: Link2, label: t("editorToolbar.noteLink"), disabled: !editable, onSelect: pick(onPickNoteLink) });
  }
  if (onPickExternalLink) {
    insertItems.push({ key: "external-link", icon: Link, label: t("editorToolbar.externalLink"), disabled: !editable, onSelect: pick(onPickExternalLink) });
  }
  insertItems.push({
    key: "divider",
    icon: Minus,
    label: t("editorToolbar.horizontalRule"),
    disabled: !editable,
    onSelect: () => run((current) => { current.chain().focus().setHorizontalRule().run(); }),
  });
  groups.push(insertItems);

  if (mode === "context" && onToggleMarkdownMode) {
    groups.push([{
      key: "markdown-mode",
      icon: markdownMode ? FileText : FileCode2,
      label: markdownMode ? t("editorToolbar.richText") : t("editorToolbar.markdown"),
      onSelect: pick(onToggleMarkdownMode),
    }]);
  }

  return createPortal(
    <div
      ref={refs.setFloating}
      role="menu"
      data-editor-in-doc-menu={mode}
      aria-label={t("editorToolbar.toolbar")}
      className="fixed z-50 max-h-[min(72vh,520px)] overflow-y-auto rounded-xl border border-[var(--workspace-divider)] bg-card/98 p-1.5 shadow-[0_8px_28px_rgba(30,28,24,0.12)] backdrop-blur-sm dark:shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
      style={{ ...floatingStyles, width: 236, visibility: isPositioned ? "visible" : "hidden" }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {groups.filter((items) => items.length > 0).map((items, index) => (
        <div key={items[0].key} className={cn("flex flex-col gap-0.5", index > 0 && "mt-1 border-t border-[var(--workspace-divider)] pt-1")}>
          {items.map((item) => <MenuRow key={item.key} item={item} />)}
        </div>
      ))}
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
