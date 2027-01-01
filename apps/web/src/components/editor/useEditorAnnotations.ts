import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import type { Editor } from "@tiptap/react";
import {
  ANNOTATION_INLINE_CARD_CLASS,
  ANNOTATION_MARK_CLASS,
  collectDocumentAnnotations,
} from "@edgeever/shared";
import { getEditorTabViewState, saveEditorTabViewState } from "@/lib/editor-tabs-store";
import { isEditorTabActive } from "@/lib/editor-tabs-store";
import { isEditorReady } from "./editor-pane-helpers";
import { EDITOR_ANNOTATION_OPEN_EVENT } from "./editor-annotation-events";

const annotationIdFromTarget = (target: EventTarget | null) => {
  const element = target instanceof Element
    ? target.closest(`.${ANNOTATION_MARK_CLASS}[data-annotation-id]`)
    : null;
  const id = element?.getAttribute("data-annotation-id") ?? "";
  return id || null;
};

/**
 * Opens annotations on the desktop rail and mirrors the open/hovered state as
 * `data-annotation-*` attributes so the theme CSS can highlight the sentence
 * without re-rendering ProseMirror marks.
 */
const restoredOpenAnnotationIds = (memoId: string) =>
  getEditorTabViewState(memoId)?.openAnnotationIds ?? [];

export const useEditorAnnotations = ({
  editor,
  memoId,
  enabled,
  inlineMode,
  isActiveTab = true,
}: {
  editor: Editor | null;
  memoId: string;
  /** Markdown source and plain-text modes have no rendered marks to point at. */
  enabled: boolean;
  /** Narrow layouts expand annotations as cards below the paragraph. */
  inlineMode: boolean;
  /** Hidden kept-alive tabs must not open annotations requested by the visible tab. */
  isActiveTab?: boolean;
}) => {
  const [openAnnotationIds, setOpenAnnotationIds] = useState<string[]>(() => restoredOpenAnnotationIds(memoId));
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(null);

  // Switching notes restores the annotations that were open on that tab. The state
  // is adjusted during render so effects below already attribute it to the new memo.
  const restoredMemoIdRef = useRef(memoId);
  // The editor reuses one document instance; until the new note hydrates, its marks belong to the old note.
  const documentReadyForMemoRef = useRef(false);
  if (restoredMemoIdRef.current !== memoId) {
    restoredMemoIdRef.current = memoId;
    documentReadyForMemoRef.current = false;
    setOpenAnnotationIds(restoredOpenAnnotationIds(memoId));
    setHoveredAnnotationId(null);
  }

  useEffect(() => {
    saveEditorTabViewState(memoId, { openAnnotationIds });
  }, [memoId, openAnnotationIds]);

  const previousInlineModeRef = useRef(inlineMode);
  useEffect(() => {
    if (previousInlineModeRef.current === inlineMode) return;
    previousInlineModeRef.current = inlineMode;
    setOpenAnnotationIds([]);
    setHoveredAnnotationId(null);
  }, [inlineMode]);

  const syncDocumentRef = useRef<() => void>(() => undefined);
  // Hydration swaps the document after this component's effects run, so wait one
  // frame before pruning restored ids against the document's marks.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      documentReadyForMemoRef.current = true;
      syncDocumentRef.current();
    });
    return () => cancelAnimationFrame(frame);
  }, [memoId, editor]);

  useEffect(() => {
    if (!isEditorReady(editor)) return;
    editor.commands.setAnnotationInlineExpansion(inlineMode);
  }, [editor, inlineMode, memoId]);

  // The toolbar creates the annotation; the rail opens it right away.
  useEffect(() => {
    if (!isActiveTab) return;
    const handleOpen = (event: Event) => {
      if (!isEditorTabActive(memoId)) return;
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (typeof id !== "string" || !id || inlineMode) return;
      setOpenAnnotationIds((current) => (current.includes(id) ? current : [...current, id]));
    };
    window.addEventListener(EDITOR_ANNOTATION_OPEN_EVENT, handleOpen);
    return () => window.removeEventListener(EDITOR_ANNOTATION_OPEN_EVENT, handleOpen);
  }, [inlineMode, isActiveTab, memoId]);

  const closeAnnotation = useCallback((id: string) => {
    setOpenAnnotationIds((current) => current.filter((value) => value !== id));
    setHoveredAnnotationId((current) => (current === id ? null : current));
  }, []);

  const closeAllAnnotations = useCallback(() => {
    setOpenAnnotationIds([]);
    setHoveredAnnotationId(null);
  }, []);

  const updateAnnotationComment = useCallback((id: string, comment: string) => {
    if (!isEditorReady(editor)) return;
    editor.chain().updateAnnotationComment(id, comment).run();
  }, [editor]);

  const removeAnnotation = useCallback((id: string) => {
    closeAnnotation(id);
    if (!isEditorReady(editor)) return;
    editor.chain().removeAnnotationById(id).run();
  }, [editor, closeAnnotation]);

  const jumpToAnnotation = useCallback((id: string) => {
    if (!isEditorReady(editor)) return;
    const element = editor.view.dom.querySelector(`.${ANNOTATION_MARK_CLASS}[data-annotation-id="${id}"]`);
    element?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [editor]);

  /** Returns true when the click toggled an annotation instead of moving the caret. */
  const handleClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!enabled || !isEditorReady(editor)) return false;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return false;

    if (inlineMode) {
      const card = target.closest(`.${ANNOTATION_INLINE_CARD_CLASS}`);
      if (!card && !editor.state.selection.empty) return false;
      const id = card?.getAttribute("data-annotation-inline-id") || annotationIdFromTarget(target);
      if (!id) return false;
      // Memo hydration can recreate EditorState; ensure inline expansion is on before toggling.
      editor.commands.setAnnotationInlineExpansion(true);
      editor.commands.toggleAnnotationInlineOpen(id);
      return true;
    }

    const id = annotationIdFromTarget(target);
    // A drag selection that ends on the annotation must stay a selection.
    if (!id || !editor.state.selection.empty) return false;
    setOpenAnnotationIds((current) => (
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
    ));
    return true;
  }, [editor, enabled, inlineMode]);

  const handleHover = useCallback((target: EventTarget | null) => {
    if (!enabled || inlineMode) return;
    setHoveredAnnotationId(annotationIdFromTarget(target));
  }, [enabled, inlineMode]);

  // Marks are re-rendered on every document change, so the attributes are
  // restored after updates as well as when the open set changes.
  useLayoutEffect(() => {
    if (!enabled || !isEditorReady(editor)) return;
    const syncAttributes = () => {
      const openIds = new Set(openAnnotationIds);
      for (const element of editor.view.dom.querySelectorAll<HTMLElement>(`.${ANNOTATION_MARK_CLASS}`)) {
        const id = element.dataset.annotationId ?? "";
        if (openIds.has(id)) element.dataset.annotationOpen = "true";
        else delete element.dataset.annotationOpen;
        if (id && id === hoveredAnnotationId) element.dataset.annotationHovered = "true";
        else delete element.dataset.annotationHovered;
      }
    };
    const syncDocument = () => {
      if (!isEditorReady(editor)) return;
      syncAttributes();
      if (!documentReadyForMemoRef.current) return;
      const presentIds = new Set(collectDocumentAnnotations(editor.state.doc).map((annotation) => annotation.id));
      setOpenAnnotationIds((current) => (
        current.every((id) => presentIds.has(id)) ? current : current.filter((id) => presentIds.has(id))
      ));
    };
    syncDocumentRef.current = syncDocument;
    syncDocument();
    editor.on("update", syncDocument);
    return () => {
      syncDocumentRef.current = () => undefined;
      editor.off("update", syncDocument);
    };
  }, [editor, enabled, openAnnotationIds, hoveredAnnotationId]);

  return {
    openAnnotationIds,
    hoveredAnnotationId,
    setHoveredAnnotationId,
    closeAnnotation,
    closeAllAnnotations,
    updateAnnotationComment,
    removeAnnotation,
    jumpToAnnotation,
    handleClickCapture,
    handleHover,
  };
};
