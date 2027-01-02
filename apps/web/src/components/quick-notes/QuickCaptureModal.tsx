import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import Placeholder from "@tiptap/extension-placeholder";
import { useTranslation } from "react-i18next";
import { PictureInPicture2, X, Zap } from "lucide-react";
import type { TFunction } from "i18next";
import {
  createEdgeEverDocumentExtensions,
  docToMarkdown,
  emptyDoc,
  type MemoDetail,
  type TiptapDoc,
  type TiptapNode,
} from "@edgeever/shared";
import { EdgeEverLink } from "@edgeever/shared/editor-link";
import { createEdgeEverMathematics } from "@edgeever/shared/mathematics";
import { NEW_IMAGE_WIDTH_PERCENT } from "@edgeever/shared/image-display";
import { Button } from "@/components/ui/button";
import { codeBlockLowlight, EdgeEverCodeBlock } from "@/lib/code-block";
import { copyTextToClipboard } from "@/lib/clipboard";
import { applyPlainTextTab } from "@/lib/editor-shortcuts";
import { cn } from "@/lib/utils";
import { prefersChineseContent } from "@/lib/bilingual-content-locale";
import { compressImageForUpload } from "@/lib/image-compression";
import {
  clearQuickCaptureDraft,
  extractQuickCaptureTags,
  hasMeaningfulQuickCaptureContent,
  readQuickCaptureDraft,
  writeQuickCaptureDraft,
} from "@/lib/quick-capture-draft";
import { insertUploadedResources } from "@/lib/resource-insertion";
import { getResourceInsertionTarget, type ResourceInsertionTarget } from "@/lib/resource-insertion-target";
import type { EdgeEverRepository } from "@/lib/repository";
import { ThemeBlock } from "@/components/ThemeBlock";
import { EditableImageGallery } from "@/components/editor/ImageGallery";
import { FileAttachment } from "@/components/editor/FileAttachment";
import { PdfAttachment } from "@/components/editor/PdfAttachment";
import { ResizableImage } from "@/components/editor/ResizableImage";
import { ImageUploadPlaceholderExtension } from "@/components/editor/image-upload-placeholder";
import {
  getResourceFilesFromDataTransfer,
  handleResourceFileDrop,
} from "@/components/editor/editor-pane-helpers";
import { EditorSelectionBubbleMenu } from "@/components/editor/EditorSelectionBubbleMenu";
import {
  EditorEmptyLineMenuTrigger,
  EditorInDocActionMenu,
  shouldOpenInDocContextMenu,
} from "@/components/editor/EditorInDocActionMenu";
import { useAiBubbleMenu } from "@/components/editor/useAiBubbleMenu";
import { captureRichImageSelection, selectionToMarkdown } from "@/components/editor/note-image-selection";
import {
  createSlashCommandExtension,
  type SlashCommandId,
  type SlashCommandLabels,
} from "@/components/editor/SlashCommandMenu";
import { deriveQuickNoteTitle } from "./PromoteQuickNoteDialog";

export type QuickCaptureModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repository: EdgeEverRepository;
  inboxNotebookId: string | null;
  imageCompressionEnabled: boolean;
  onSaved: (memo: MemoDetail, options: { andFloat: boolean }) => void;
};

const DRAFT_WRITE_DELAY_MS = 400;

const isImageFile = (file: File) => file.type.startsWith("image/");

const noop = () => {};

const QUICK_CAPTURE_DISABLED_SLASH_COMMANDS: ReadonlySet<SlashCommandId> = new Set([
  "ai",
  "voice-recording",
  "external-link",
  "note-link",
  "bookmark-card",
  "inline-math",
  "block-math",
  "embedded-whiteboard",
  "embedded-drawio",
  "embedded-mindmap",
]);

const buildSlashCommandLabels = (t: TFunction): SlashCommandLabels => ({
  menu: t("slashMenu.menu"),
  empty: t("slashMenu.empty"),
  close: t("slashMenu.close"),
  groups: {
    suggested: t("slashMenu.groups.suggested"),
    basic: t("slashMenu.groups.basic"),
    insert: t("slashMenu.groups.insert"),
  },
  items: {
    ai: t("slashMenu.items.ai"),
    paragraph: t("editorToolbar.paragraph"),
    "heading-1": t("editorToolbar.heading1"),
    "heading-2": t("editorToolbar.heading2"),
    "heading-3": t("editorToolbar.heading3"),
    "heading-4": t("editorToolbar.heading4"),
    "heading-5": t("editorToolbar.heading5"),
    "heading-6": t("editorToolbar.heading6"),
    "bullet-list": t("editorToolbar.bulletList"),
    "ordered-list": t("editorToolbar.orderedList"),
    "task-list": t("editorToolbar.taskList"),
    blockquote: t("editorToolbar.quote"),
    "code-block": t("editorToolbar.codeBlock"),
    divider: t("editorToolbar.horizontalRule"),
    fold: t("editorToolbar.fold"),
    table: t("editorToolbar.table"),
    "inline-math": t("editorToolbar.math"),
    "block-math": t("editorToolbar.blockMath"),
    "current-date": t("slashMenu.items.currentDate"),
    "current-time": t("slashMenu.items.currentTime"),
    "current-date-time": t("slashMenu.items.currentDateTime"),
    attachment: t("editorToolbar.attachment"),
    "voice-recording": t("editorToolbar.voiceRecording"),
    "note-link": t("editorToolbar.noteLink"),
    "external-link": t("editorToolbar.externalLink"),
    "bookmark-card": t("slashMenu.items.bookmarkCard"),
    "embedded-whiteboard": t("editorToolbar.embeddedWhiteboard"),
    "embedded-drawio": t("editorToolbar.embeddedDrawio"),
    "embedded-mindmap": t("editorToolbar.embeddedMindmap"),
    "mermaid-flowchart": t("editorToolbar.diagramFlowchart"),
    "mermaid-sequence": t("editorToolbar.diagramSequence"),
    "mermaid-mindmap": t("editorToolbar.diagramMindmap"),
    "d2-architecture": t("editorToolbar.diagramD2"),
  },
});

/** Full rich editor, but only the parts a free-standing capture needs. */
const QuickCaptureDialog = ({
  onOpenChange,
  repository,
  inboxNotebookId,
  imageCompressionEnabled,
  onSaved,
}: Omit<QuickCaptureModalProps, "open">) => {
  const { t, i18n } = useTranslation();
  const preferZh = prefersChineseContent(i18n.resolvedLanguage ?? i18n.language);
  const initialDraft = useMemo(() => readQuickCaptureDraft(), []);
  const [draftRestored, setDraftRestored] = useState(() =>
    Boolean(initialDraft && (hasMeaningfulQuickCaptureContent(initialDraft.contentJson) || initialDraft.draftMemoId))
  );
  const [hasContent, setHasContent] = useState(() => hasMeaningfulQuickCaptureContent(initialDraft?.contentJson));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const draftMemoIdRef = useRef<string | null>(initialDraft?.draftMemoId ?? null);
  const draftMemoPromiseRef = useRef<Promise<string | null> | null>(null);
  const draftWriteTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [inDocMenu, setInDocMenu] = useState<{
    mode: "context" | "insert";
    anchor: { x: number; y: number };
  } | null>(null);
  const uploadFilesRef = useRef<(files: File[], target?: ResourceInsertionTarget) => Promise<boolean>>(async () => false);

  const mathematicsExtensions = useMemo(() => createEdgeEverMathematics(), []);
  const slashCommandLabelsRef = useRef(buildSlashCommandLabels(t));
  slashCommandLabelsRef.current = buildSlashCommandLabels(t);
  const slashCommandExtension = useMemo(() => createSlashCommandExtension({
    actions: {
      openAi: noop,
      openAttachmentPicker: () => fileInputRef.current?.click(),
      startVoiceRecording: noop,
      openExternalLinkPicker: noop,
      openNoteLinkPicker: noop,
      openMathFormula: noop,
      insertEmbeddedWhiteboard: noop,
      insertEmbeddedDrawio: noop,
      insertEmbeddedMindMap: noop,
    },
    getLabels: () => slashCommandLabelsRef.current,
    disabledIds: QUICK_CAPTURE_DISABLED_SLASH_COMMANDS,
  }), []);
  const aiBubbleMenu = useAiBubbleMenu();

  const persistDraft = useCallback((editor: Editor, draftMemoId: string | null) => {
    const contentJson = editor.getJSON() as TiptapDoc;
    writeQuickCaptureDraft({
      contentJson,
      contentMarkdown: docToMarkdown(contentJson),
      draftMemoId,
    });
  }, []);

  const editor = useEditor({
    extensions: [
      ...createEdgeEverDocumentExtensions({
        mathematics: mathematicsExtensions,
        codeBlock: false,
        starterKit: {
          codeBlock: false,
          link: false,
          dropcursor: { color: "#16A06E", width: 2 },
          trailingNode: false,
        },
        image: false,
        gallery: EditableImageGallery,
        pdf: PdfAttachment,
        file: FileAttachment,
        table: { table: { renderWrapper: true } },
      }),
      EdgeEverLink.configure({ openOnClick: false }),
      EdgeEverCodeBlock.configure({ lowlight: codeBlockLowlight, defaultLanguage: "plaintext" }),
      ThemeBlock,
      ResizableImage.configure({ allowBase64: false, inline: false }),
      ImageUploadPlaceholderExtension,
      Placeholder.configure({ placeholder: t("quickNotes.capturePlaceholder") }),
      slashCommandExtension,
    ],
    content: initialDraft?.contentJson ?? emptyDoc(),
    editable: true,
    editorProps: {
      attributes: {
        class: "edgeever-note-rich-editor prose prose-slate max-w-none min-h-[160px] focus:outline-none",
      },
      handleKeyDown: (view, event) => {
        if (event.key === "Tab" && applyPlainTextTab(view.state, view.dispatch, event.shiftKey)) {
          event.preventDefault();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const files = getResourceFilesFromDataTransfer(event.clipboardData).filter(isImageFile);
        if (files.length === 0) return false;
        event.preventDefault();
        void uploadFilesRef.current(files);
        return true;
      },
      handleDrop: (view, event) => handleResourceFileDrop(view, event, (files, position) => {
        void uploadFilesRef.current(files.filter(isImageFile), position);
        return true;
      }),
    },
    onUpdate: ({ editor: activeEditor }) => {
      setErrorMessage(null);
      setHasContent(hasMeaningfulQuickCaptureContent(activeEditor.getJSON()));
      if (draftWriteTimerRef.current !== null) window.clearTimeout(draftWriteTimerRef.current);
      draftWriteTimerRef.current = window.setTimeout(() => {
        draftWriteTimerRef.current = null;
        persistDraft(activeEditor, draftMemoIdRef.current);
      }, DRAFT_WRITE_DELAY_MS);
    },
  });

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => editor?.commands.focus("end"));
    return () => window.cancelAnimationFrame(frame);
  }, [editor]);

  useEffect(() => () => {
    if (draftWriteTimerRef.current !== null) window.clearTimeout(draftWriteTimerRef.current);
  }, []);

  /** The memo only exists once something needs uploading; an empty shell is removed again. */
  const ensureDraftMemo = async (): Promise<string | null> => {
    if (draftMemoIdRef.current) return draftMemoIdRef.current;
    if (!inboxNotebookId) return null;
    if (!draftMemoPromiseRef.current) {
      draftMemoPromiseRef.current = repository
        .createMemo({ notebookId: inboxNotebookId, isQuickNote: true, title: "", contentMarkdown: "" })
        .then(({ memo }) => {
          draftMemoIdRef.current = memo.id;
          return memo.id;
        })
        .catch((error) => {
          console.error("Failed to create the quick capture draft memo", error);
          return null;
        })
        .finally(() => {
          draftMemoPromiseRef.current = null;
        });
    }
    return draftMemoPromiseRef.current;
  };

  const uploadFiles = async (files: File[], target?: ResourceInsertionTarget) => {
    const images = files.filter(isImageFile);
    if (images.length === 0 || !editor) return false;
    const insertionTarget = target ?? getResourceInsertionTarget(editor.state.selection);
    const createdShellInThisCall = !draftMemoIdRef.current;
    setErrorMessage(null);
    setUploading((count) => count + 1);
    let memoId: string | null = null;
    try {
      memoId = await ensureDraftMemo();
      if (!memoId) {
        setErrorMessage(preferZh ? "图片上传失败，请稍后重试。" : "Failed to upload image. Please try again.");
        return false;
      }
      const nodes: TiptapNode[] = [];
      for (const file of images) {
        const uploadFile = imageCompressionEnabled ? (await compressImageForUpload(file)).file : file;
        const { resource } = await repository.uploadMemoResource(memoId, uploadFile);
        nodes.push({
          type: "image",
          attrs: {
            src: resource.url,
            alt: file.name,
            title: file.name,
            width: NEW_IMAGE_WIDTH_PERCENT,
          },
        });
      }
      editor.chain().focus().command(insertUploadedResources(insertionTarget, nodes, true)).run();
      persistDraft(editor, memoId);
      return true;
    } catch (error) {
      console.error("Failed to upload the quick capture image", error);
      if (createdShellInThisCall && memoId && !hasMeaningfulQuickCaptureContent(editor.getJSON())) {
        draftMemoIdRef.current = null;
        void repository.deleteMemo(memoId, true).catch(() => undefined);
      }
      setErrorMessage(
        error instanceof Error && error.message
          ? error.message
          : (preferZh ? "图片上传失败，请稍后重试。" : "Failed to upload image. Please try again."),
      );
      return false;
    } finally {
      setUploading((count) => Math.max(0, count - 1));
    }
  };
  uploadFilesRef.current = uploadFiles;

  const handleCopySelectedMarkdown = useCallback(() => {
    if (!editor) return;
    const markdown = selectionToMarkdown(captureRichImageSelection(editor));
    if (!markdown) return;
    void copyTextToClipboard(markdown);
  }, [editor]);

  const requestClose = useCallback(() => {
    if (!editor || saving) return;
    if (draftWriteTimerRef.current !== null) {
      window.clearTimeout(draftWriteTimerRef.current);
      draftWriteTimerRef.current = null;
    }
    const contentJson = editor.getJSON() as TiptapDoc;
    if (hasMeaningfulQuickCaptureContent(contentJson) || draftMemoIdRef.current) {
      persistDraft(editor, draftMemoIdRef.current);
    } else {
      clearQuickCaptureDraft();
    }
    onOpenChange(false);
  }, [editor, onOpenChange, persistDraft, saving]);

  const discardDraft = async () => {
    const draftMemoId = draftMemoIdRef.current;
    draftMemoIdRef.current = null;
    clearQuickCaptureDraft();
    setDraftRestored(false);
    setErrorMessage(null);
    editor?.commands.clearContent();
    setHasContent(false);
    if (draftMemoId) {
      await repository.deleteMemo(draftMemoId, true).catch((error) => {
        console.error("Failed to remove the unused quick capture draft", error);
      });
    }
  };

  const save = async ({ andFloat }: { andFloat: boolean }) => {
    if (!editor || saving || uploading > 0 || !hasContent) return;
    const contentJson = editor.getJSON() as TiptapDoc;
    const contentMarkdown = docToMarkdown(contentJson);
    const title = deriveQuickNoteTitle(contentMarkdown);
    const tags = extractQuickCaptureTags(contentMarkdown);
    setErrorMessage(null);
    setSaving(true);
    try {
      let savedMemo: MemoDetail;
      const draftMemoId = draftMemoIdRef.current;
      if (draftMemoId) {
        const { memo: latest } = await repository.getMemo(draftMemoId);
        const { memo: updated } = await repository.updateMemo(latest, {
          expectedRevision: latest.revision,
          expectedContentHash: latest.contentHash,
          editSessionId: `quick-capture:${latest.id}`,
          title,
          contentJson,
          contentMarkdown,
          tags,
          isQuickNote: true,
        });
        savedMemo = updated;
      } else {
        if (!inboxNotebookId) {
          setErrorMessage(preferZh ? "未找到可用笔记本，暂时无法保存。" : "No notebook is available to save this quick note.");
          return;
        }
        const { memo } = await repository.createMemo({
          notebookId: inboxNotebookId,
          title,
          contentJson,
          contentMarkdown,
          tags,
          isQuickNote: true,
        });
        savedMemo = memo;
      }
      clearQuickCaptureDraft();
      draftMemoIdRef.current = null;
      onOpenChange(false);
      onSaved(savedMemo, { andFloat });
    } catch (error) {
      console.error("Failed to save the quick capture", error);
      setErrorMessage(
        error instanceof Error && error.message
          ? error.message
          : (preferZh ? "保存失败，请稍后重试。" : "Failed to save. Please try again."),
      );
    } finally {
      setSaving(false);
    }
  };

  const saveDisabled = !hasContent || saving || uploading > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 px-4 pt-[14vh] backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={t("quickNotes.captureTitle")}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          if (inDocMenu) {
            event.preventDefault();
            event.stopPropagation();
            setInDocMenu(null);
            editor?.commands.focus();
            return;
          }
          if (document.querySelector("[data-slash-command-search], [data-editor-in-doc-menu]")) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          requestClose();
          return;
        }
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void save({ andFloat: false });
        }
      }}
    >
      <div className="flex w-full max-w-[680px] flex-col rounded-2xl border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] shadow-2xl">
        <div className="flex items-center gap-2 px-4 pb-1 pt-3">
          <Zap className="h-3.5 w-3.5 shrink-0 text-[var(--brand-green-text)]" aria-hidden="true" />
          <span className="text-xs font-semibold text-slate-500">{t("quickNotes.captureTitle")}</span>
          {draftRestored ? (
            <span className="flex items-center gap-1.5 rounded-full bg-[var(--workspace-hover)] px-2 py-0.5 text-[11px] font-medium text-slate-500">
              {t("quickNotes.draftRestored")}
              <button
                type="button"
                className="font-semibold text-slate-600 underline decoration-current/40 underline-offset-2 hover:text-slate-900"
                onClick={() => { void discardDraft(); }}
              >
                {t("quickNotes.clearDraft")}
              </button>
            </span>
          ) : null}
          {uploading > 0 ? (
            <span className="text-[11px] text-slate-400">{t("editor.uploadState.uploading")}</span>
          ) : null}
          <button
            type="button"
            className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-[var(--workspace-hover)] hover:text-slate-700"
            aria-label={t("common.close")}
            onClick={requestClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div
          ref={scrollContainerRef}
          className="max-h-[54vh] min-h-[160px] overflow-y-auto px-4 py-2"
          onContextMenu={(event) => {
            if (!editor || !shouldOpenInDocContextMenu({
              defaultPrevented: event.nativeEvent.defaultPrevented,
              shiftKey: event.shiftKey,
            }, false)) return;
            event.preventDefault();
            setInDocMenu({ mode: "context", anchor: { x: event.clientX, y: event.clientY } });
          }}
        >
          <EditorContent editor={editor} />
          {editor ? (
            <>
              <BubbleMenu editor={editor} shouldShow={aiBubbleMenu.shouldShow} options={aiBubbleMenu.options}>
                <EditorSelectionBubbleMenu
                  editor={editor}
                  memoId={null}
                  aiActionsEnabled={false}
                  onExplain={noop}
                  onTranslate={noop}
                  onAsk={noop}
                  onCopyMarkdown={handleCopySelectedMarkdown}
                />
              </BubbleMenu>
              <EditorEmptyLineMenuTrigger
                editor={editor}
                scrollContainer={scrollContainerRef.current}
                readOnly={false}
                onOpenMenu={(anchor) => setInDocMenu({ mode: "insert", anchor })}
              />
              <EditorInDocActionMenu
                editor={editor}
                open={Boolean(inDocMenu)}
                mode={inDocMenu?.mode ?? "context"}
                anchor={inDocMenu?.anchor ?? null}
                onClose={() => setInDocMenu(null)}
                onPickAttachment={() => fileInputRef.current?.click()}
              />
            </>
          ) : null}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (files.length > 0) void uploadFiles(files);
            }}
          />
        </div>

        {errorMessage ? (
          <p role="alert" className="px-4 pb-2 text-xs text-rose-600 dark:text-rose-400">
            {errorMessage}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-3 border-t border-[var(--workspace-divider)] px-4 py-2.5">
          <span className="truncate text-[11px] text-slate-400">{t("quickNotes.shortcutHint")}</span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className={cn("h-8 px-3 text-xs font-normal")}
              disabled={saveDisabled}
              onClick={() => { void save({ andFloat: true }); }}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? t("quickNotes.saving") : t("quickNotes.saveAndFloat")}
            </Button>
            <Button
              type="button"
              className="h-8 px-3 text-xs font-normal"
              disabled={saveDisabled}
              onClick={() => { void save({ andFloat: false }); }}
            >
              {saving ? t("quickNotes.saving") : t("quickNotes.confirmSave")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const QuickCaptureModal = ({ open, ...props }: QuickCaptureModalProps) => (
  open ? <QuickCaptureDialog {...props} /> : null
);
