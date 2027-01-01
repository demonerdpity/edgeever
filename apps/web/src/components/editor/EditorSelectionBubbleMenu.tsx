import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { useTranslation } from "react-i18next";
import {
  Baseline,
  Bold,
  Code2,
  Copy,
  Eraser,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link,
  Link2,
  List,
  ListOrdered,
  MessageSquarePlus,
  Pilcrow,
  Quote,
  RemoveFormatting,
  Sigma,
  SquareCode,
  Strikethrough,
  Trash2,
} from "lucide-react";
import {
  HIGHLIGHT_COLORS,
  TEXT_COLOR_PRESETS,
  generateAnnotationId,
} from "@edgeever/shared";
import { cn } from "@/lib/utils";
import { useIsEditorTabActive } from "@/lib/editor-tabs-store";
import { dispatchAnnotationOpen } from "./editor-annotation-events";
import { useEditorFallbackLabels } from "./EditorInDocActionMenu";
import { SelectionAiActions } from "./SelectionAiActions";

type SelectionSubPanel = "block" | "highlight" | "textColor" | "annotation" | null;

type SelectionAnnotation = { id: string; comment: string };

const readSelectionAnnotation = (editor: Editor): SelectionAnnotation | null => {
  if (!editor.isActive("annotation")) return null;
  const attributes = editor.getAttributes("annotation");
  const id = typeof attributes.id === "string" ? attributes.id : "";
  if (!id) return null;
  return { id, comment: typeof attributes.comment === "string" ? attributes.comment : "" };
};

const preventSelectionLoss = (event: { preventDefault: () => void }) => event.preventDefault();

const formatButtonClassName = (active: boolean) =>
  cn(
    "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100",
    active && "bg-slate-200/80 text-slate-900 dark:bg-slate-700 dark:text-slate-100",
  );

const swatchButtonClassName = (active: boolean) =>
  cn(
    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition hover:bg-slate-100 dark:hover:bg-slate-800",
    active && "ring-1 ring-slate-400 dark:ring-slate-500",
  );

const panelRowClassName = "mt-1 flex items-center gap-1 border-t border-[var(--workspace-divider)] px-1 pb-0.5 pt-1.5";

const FormatButton = ({
  action,
  label,
  active = false,
  expanded,
  onClick,
  children,
}: {
  action: string;
  label: string;
  active?: boolean;
  expanded?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    aria-pressed={active || undefined}
    aria-expanded={expanded}
    data-editor-selection-action={action}
    className={formatButtonClassName(active)}
    onMouseDown={preventSelectionLoss}
    onClick={onClick}
  >
    {children}
  </button>
);

type EditorSelectionBubbleMenuProps = {
  editor: Editor;
  memoId?: string | null;
  aiActionsEnabled: boolean;
  onExplain: () => void;
  onTranslate: () => void;
  onAsk: () => void;
  onCopyMarkdown: () => void;
  onPickExternalLink?: () => void;
  externalLinkActive?: boolean;
  onPickNoteLink?: () => void;
  onPickMathFormula?: () => void;
};

/** Only the visible kept-alive tab renders the selection bubble, avoiding duplicate DOM nodes. */
export const EditorSelectionBubbleMenu = (props: EditorSelectionBubbleMenuProps) => {
  const isActive = useIsEditorTabActive(props.memoId);
  if (!isActive) return null;
  return <EditorSelectionBubbleMenuContent {...props} />;
};

/** Floating formatting, highlight, semantic color and annotation menu for a text selection. */
const EditorSelectionBubbleMenuContent = ({
  editor,
  aiActionsEnabled,
  onExplain,
  onTranslate,
  onAsk,
  onCopyMarkdown,
  onPickExternalLink,
  externalLinkActive = false,
  onPickNoteLink,
  onPickMathFormula,
}: EditorSelectionBubbleMenuProps) => {
  const { t } = useTranslation();
  const fallbackLabels = useEditorFallbackLabels();
  const cardRef = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<SelectionSubPanel>(null);
  const [annotationDraft, setAnnotationDraft] = useState("");
  const [targetAnnotationId, setTargetAnnotationId] = useState<string | null>(null);

  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const highlight = current.isActive("highlight") ? current.getAttributes("highlight") : null;
      const textColor = current.isActive("textColor") ? current.getAttributes("textColor") : null;
      return {
        bold: current.isActive("bold"),
        italic: current.isActive("italic"),
        strike: current.isActive("strike"),
        code: current.isActive("code"),
        highlightColor: typeof highlight?.color === "string" ? highlight.color : null,
        textColor: typeof textColor?.color === "string" ? textColor.color : null,
        annotation: readSelectionAnnotation(current) !== null,
        paragraph: !current.isActive("heading"),
        heading1: current.isActive("heading", { level: 1 }),
        heading2: current.isActive("heading", { level: 2 }),
        heading3: current.isActive("heading", { level: 3 }),
        bulletList: current.isActive("bulletList"),
        orderedList: current.isActive("orderedList"),
        blockquote: current.isActive("blockquote"),
        codeBlock: current.isActive("codeBlock"),
      };
    },
  });

  // A new selection starts from a clean sub-panel instead of carrying a draft over.
  useEffect(() => {
    const resetPanel = () => {
      setPanel(null);
      setAnnotationDraft("");
      setTargetAnnotationId(null);
    };
    editor.on("selectionUpdate", resetPanel);
    return () => {
      editor.off("selectionUpdate", resetPanel);
    };
  }, [editor]);

  const closeAnnotationPanel = () => {
    setPanel(null);
    setAnnotationDraft("");
    setTargetAnnotationId(null);
  };

  const togglePanel = (next: Exclude<SelectionSubPanel, null>) => {
    if (panel === next) {
      setPanel(null);
      return;
    }
    if (next === "annotation") {
      const annotation = readSelectionAnnotation(editor);
      setTargetAnnotationId(annotation?.id ?? null);
      setAnnotationDraft(annotation?.comment ?? "");
    }
    setPanel(next);
  };

  const saveAnnotation = () => {
    const comment = annotationDraft.trim();
    if (!comment) return;
    if (targetAnnotationId) {
      editor.chain().focus().updateAnnotationComment(targetAnnotationId, comment).run();
      dispatchAnnotationOpen(targetAnnotationId);
    } else {
      const id = generateAnnotationId();
      editor.chain().focus().setAnnotation({ id, comment }).run();
      dispatchAnnotationOpen(id);
    }
    closeAnnotationPanel();
  };

  const removeAnnotation = () => {
    if (!targetAnnotationId) return;
    editor.chain().focus().removeAnnotationById(targetAnnotationId).run();
    closeAnnotationPanel();
  };

  const cancelAnnotation = () => {
    closeAnnotationPanel();
    editor.commands.focus();
  };

  const handleAnnotationKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      saveAnnotation();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelAnnotation();
    }
  };

  const blockFormats = [
    { key: "paragraph", label: t("editorToolbar.paragraph"), icon: Pilcrow, active: active.paragraph, run: () => { editor.chain().focus().setParagraph().run(); } },
    { key: "heading1", label: t("editorToolbar.heading1"), icon: Heading1, active: active.heading1, run: () => { editor.chain().focus().setHeading({ level: 1 }).run(); } },
    { key: "heading2", label: t("editorToolbar.heading2"), icon: Heading2, active: active.heading2, run: () => { editor.chain().focus().setHeading({ level: 2 }).run(); } },
    { key: "heading3", label: t("editorToolbar.heading3"), icon: Heading3, active: active.heading3, run: () => { editor.chain().focus().setHeading({ level: 3 }).run(); } },
    { key: "bulletList", label: t("editorToolbar.bulletList"), icon: List, active: active.bulletList, run: () => { editor.chain().focus().toggleBulletList().run(); } },
    { key: "orderedList", label: t("editorToolbar.orderedList"), icon: ListOrdered, active: active.orderedList, run: () => { editor.chain().focus().toggleOrderedList().run(); } },
    { key: "blockquote", label: t("editorToolbar.quote"), icon: Quote, active: active.blockquote, run: () => { editor.chain().focus().toggleBlockquote().run(); } },
    { key: "codeBlock", label: t("editorToolbar.codeBlock"), icon: SquareCode, active: active.codeBlock, run: () => { editor.chain().focus().toggleCodeBlock().run(); } },
  ];

  return (
    <div
      ref={cardRef}
      data-editor-selection-bubble=""
      className="rounded-xl border border-[var(--workspace-divider)] bg-[var(--ee-diagram-surface,hsl(var(--card)))] p-1 shadow-[0_8px_24px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
    >
      <div
        role="toolbar"
        aria-label={t("editorToolbar.toolbar")}
        className="flex items-center gap-0.5"
      >
        <FormatButton
          action="block"
          label={t("editorToolbar.blockStyle")}
          active={panel === "block"}
          expanded={panel === "block"}
          onClick={() => togglePanel("block")}
        >
          <Heading className="h-3.5 w-3.5" />
        </FormatButton>
        <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-[var(--workspace-divider)]" />
        <FormatButton
          action="bold"
          label={t("editorToolbar.bold")}
          active={active.bold}
          onClick={() => { editor.chain().focus().toggleBold().run(); }}
        >
          <Bold className="h-3.5 w-3.5" />
        </FormatButton>
        <FormatButton
          action="italic"
          label={t("editorToolbar.italic")}
          active={active.italic}
          onClick={() => { editor.chain().focus().toggleItalic().run(); }}
        >
          <Italic className="h-3.5 w-3.5" />
        </FormatButton>
        <FormatButton
          action="strike"
          label={t("editorToolbar.strike")}
          active={active.strike}
          onClick={() => { editor.chain().focus().toggleStrike().run(); }}
        >
          <Strikethrough className="h-3.5 w-3.5" />
        </FormatButton>
        <FormatButton
          action="inlineCode"
          label={t("editorToolbar.inlineCode")}
          active={active.code}
          onClick={() => { editor.chain().focus().toggleCode().run(); }}
        >
          <Code2 className="h-3.5 w-3.5" />
        </FormatButton>
        <FormatButton
          action="highlight"
          label={t("editorToolbar.highlight")}
          active={active.highlightColor !== null}
          expanded={panel === "highlight"}
          onClick={() => togglePanel("highlight")}
        >
          <Highlighter className="h-3.5 w-3.5" />
        </FormatButton>
        <FormatButton
          action="textColor"
          label={t("editorToolbar.textColor")}
          active={active.textColor !== null}
          expanded={panel === "textColor"}
          onClick={() => togglePanel("textColor")}
        >
          <Baseline className="h-3.5 w-3.5" />
        </FormatButton>
        <FormatButton
          action="annotation"
          label={t("editorToolbar.annotation")}
          active={active.annotation}
          expanded={panel === "annotation"}
          onClick={() => togglePanel("annotation")}
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
        </FormatButton>
        {onPickExternalLink ? (
          <FormatButton
            action="externalLink"
            label={externalLinkActive ? t("editorToolbar.externalLinkEdit") : t("editorToolbar.externalLink")}
            active={externalLinkActive}
            onClick={onPickExternalLink}
          >
            <Link className="h-3.5 w-3.5" />
          </FormatButton>
        ) : null}
        {onPickNoteLink ? (
          <FormatButton action="noteLink" label={t("editorToolbar.noteLink")} onClick={onPickNoteLink}>
            <Link2 className="h-3.5 w-3.5" />
          </FormatButton>
        ) : null}
        {onPickMathFormula ? (
          <FormatButton action="math" label={t("editorToolbar.math")} onClick={onPickMathFormula}>
            <Sigma className="h-3.5 w-3.5" />
          </FormatButton>
        ) : null}
        <FormatButton
          action="clearFormatting"
          label={fallbackLabels.clearFormatting}
          onClick={() => { editor.chain().focus().unsetAllMarks().run(); }}
        >
          <RemoveFormatting className="h-3.5 w-3.5" />
        </FormatButton>
        {!aiActionsEnabled ? (
          <FormatButton action="copyMarkdown" label={t("editor.copySelectedMarkdown")} onClick={onCopyMarkdown}>
            <Copy className="h-3.5 w-3.5" />
          </FormatButton>
        ) : null}
        {aiActionsEnabled ? (
          <>
            <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-[var(--workspace-divider)]" />
            <SelectionAiActions
              embedded
              onExplain={onExplain}
              onTranslate={onTranslate}
              onAsk={onAsk}
              onCopyMarkdown={onCopyMarkdown}
            />
          </>
        ) : null}
      </div>
      {panel === "block" ? (
        <div className={panelRowClassName} data-editor-selection-panel="block">
          {blockFormats.map((format) => {
            const Icon = format.icon;
            return (
              <button
                key={format.key}
                type="button"
                title={format.label}
                aria-label={format.label}
                aria-pressed={format.active || undefined}
                data-editor-selection-block={format.key}
                className={formatButtonClassName(format.active)}
                onMouseDown={preventSelectionLoss}
                onClick={() => {
                  format.run();
                  setPanel(null);
                }}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
        </div>
      ) : null}
      {panel === "highlight" ? (
        <div className={panelRowClassName} data-editor-selection-panel="highlight">
          {HIGHLIGHT_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              title={t(`editorToolbar.highlightColors.${color}`)}
              aria-label={t(`editorToolbar.highlightColors.${color}`)}
              aria-pressed={active.highlightColor === color || undefined}
              className={swatchButtonClassName(active.highlightColor === color)}
              onMouseDown={preventSelectionLoss}
              onClick={() => {
                editor.chain().focus().setHighlight({ color }).run();
                setPanel(null);
              }}
            >
              <span
                className="h-4 w-4 rounded-full border border-black/10 dark:border-white/20"
                style={{ backgroundColor: `var(--ee-highlight-${color})` }}
              />
            </button>
          ))}
          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--workspace-divider)]" />
          <button
            type="button"
            title={t("editorToolbar.clearFormatColor")}
            aria-label={t("editorToolbar.clearFormatColor")}
            className={swatchButtonClassName(false)}
            onMouseDown={preventSelectionLoss}
            onClick={() => {
              editor.chain().focus().unsetHighlight().run();
              setPanel(null);
            }}
          >
            <Eraser className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}
      {panel === "textColor" ? (
        <div className={panelRowClassName} data-editor-selection-panel="textColor">
          {TEXT_COLOR_PRESETS.map((color) => (
            <button
              key={color}
              type="button"
              title={t(`editorToolbar.textColors.${color}`)}
              aria-label={t(`editorToolbar.textColors.${color}`)}
              aria-pressed={active.textColor === color || undefined}
              className={swatchButtonClassName(active.textColor === color)}
              onMouseDown={preventSelectionLoss}
              onClick={() => {
                editor.chain().focus().setTextColor(color).run();
                setPanel(null);
              }}
            >
              <span
                className="h-4 w-4 rounded-full"
                style={{ backgroundColor: `var(--ee-text-${color})` }}
              />
            </button>
          ))}
          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--workspace-divider)]" />
          <button
            type="button"
            title={t("editorToolbar.clearFormatColor")}
            aria-label={t("editorToolbar.clearFormatColor")}
            className={swatchButtonClassName(false)}
            onMouseDown={preventSelectionLoss}
            onClick={() => {
              editor.chain().focus().unsetTextColor().run();
              setPanel(null);
            }}
          >
            <Eraser className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}
      {panel === "annotation" ? (
        <div
          className="mt-1 w-72 max-w-[80vw] border-t border-[var(--workspace-divider)] px-1 pb-0.5 pt-1.5"
          data-editor-selection-panel="annotation"
        >
          <div className="flex items-center gap-1">
            <input
              autoFocus
              type="text"
              value={annotationDraft}
              aria-label={t("editorToolbar.annotationTitle")}
              placeholder={t("editorToolbar.annotationPlaceholder")}
              className="h-7 min-w-0 flex-1 rounded-md border border-[var(--workspace-divider)] bg-transparent px-2 text-xs text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:text-slate-100"
              onChange={(event) => setAnnotationDraft(event.target.value)}
              onKeyDown={handleAnnotationKeyDown}
              onBlur={(event) => {
                const next = event.relatedTarget;
                if (next instanceof Node && cardRef.current?.contains(next)) return;
                closeAnnotationPanel();
              }}
            />
            {targetAnnotationId ? (
              <button
                type="button"
                title={t("editorToolbar.annotationDelete")}
                aria-label={t("editorToolbar.annotationDelete")}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
                onMouseDown={preventSelectionLoss}
                onClick={removeAnnotation}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : null}
            <button
              type="button"
              title={t("editorToolbar.annotationSave")}
              aria-label={t("editorToolbar.annotationSave")}
              disabled={!annotationDraft.trim()}
              className="h-7 shrink-0 rounded-md bg-slate-800 px-2 text-xs font-medium text-slate-50 transition disabled:opacity-40 dark:bg-slate-200 dark:text-slate-900"
              onMouseDown={preventSelectionLoss}
              onClick={saveAnnotation}
            >
              {t("editorToolbar.annotationSave")}
            </button>
            <button
              type="button"
              title={t("editorToolbar.annotationCancel")}
              aria-label={t("editorToolbar.annotationCancel")}
              className="h-7 shrink-0 rounded-md px-2 text-xs text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              onMouseDown={preventSelectionLoss}
              onClick={cancelAnnotation}
            >
              {t("editorToolbar.annotationCancel")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
};
