import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ANNOTATION_MARK_CLASS, collectDocumentAnnotations } from "@edgeever/shared";
import { cn } from "@/lib/utils";

/** Matches the row's `gap-4`, so the dashed connectors only cross the gap. */
const ANNOTATION_GAP_PX = 16;
/** Tufte margin: a card never sits closer than this to the one above it. */
const CARD_MIN_GAP_PX = 8;
const CARD_ANCHOR_OFFSET_PX = 4;
const CARD_HEIGHT_ESTIMATE_PX = 56;

type RailCard = {
  id: string;
  top: number;
  anchorMidY: number;
  height: number;
};

export type AnnotationOutOfView = {
  above: string[];
  below: string[];
};

const sameLayout = (left: RailCard[], right: RailCard[]) =>
  left.length === right.length
  && left.every((card, index) => {
    const other = right[index]!;
    return card.id === other.id
      && Math.round(card.top) === Math.round(other.top)
      && Math.round(card.anchorMidY) === Math.round(other.anchorMidY)
      && Math.round(card.height) === Math.round(other.height);
  });

/**
 * Desktop mirror of the document outline: the same rail width, font and flow,
 * holding one card per open annotation and dashed connectors that only cross
 * the gap between the rail and the article. Nothing is measured while scrolling.
 */
export const EditorAnnotationRail = ({
  editor,
  openIds,
  hoveredId,
  scrollContainer,
  onHover,
  onClose,
  onUpdateComment,
  onDelete,
  onOutOfViewChange,
}: {
  editor: Editor;
  openIds: string[];
  hoveredId: string | null;
  scrollContainer: HTMLDivElement | null;
  onHover: (id: string | null) => void;
  onClose: (id: string) => void;
  onUpdateComment: (id: string, comment: string) => void;
  onDelete: (id: string) => void;
  onOutOfViewChange: (outOfView: AnnotationOutOfView) => void;
}) => {
  const { t } = useTranslation();
  const railRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const [layout, setLayout] = useState<RailCard[]>([]);
  const [connectorWidth, setConnectorWidth] = useState(ANNOTATION_GAP_PX);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [comments, setComments] = useState<Record<string, string>>({});

  const measureLayout = useCallback(() => {
    const rail = railRef.current;
    const root = editor.view?.dom as HTMLElement | undefined;
    if (!rail || !root) return;
    const railRect = rail.getBoundingClientRect();
    const railTop = railRect.top;
    // The article may be narrower than the gap it was given; the connector stops
    // at the text, never over it.
    const width = Math.max(ANNOTATION_GAP_PX, Math.round(root.getBoundingClientRect().left - railRect.right));
    setConnectorWidth((current) => (Math.abs(current - width) < 1 ? current : width));
    const anchors: Array<{ id: string; anchorTop: number; anchorMidY: number }> = [];
    for (const id of openIds) {
      const anchor = root.querySelector(`.${ANNOTATION_MARK_CLASS}[data-annotation-id="${id}"]`);
      if (!anchor) continue;
      const rect = anchor.getBoundingClientRect();
      anchors.push({
        id,
        anchorTop: rect.top - railTop,
        anchorMidY: rect.top + rect.height / 2 - railTop,
      });
    }
    anchors.sort((left, right) => left.anchorTop - right.anchorTop);

    const cards: RailCard[] = [];
    let previousBottom = 0;
    for (const anchor of anchors) {
      const height = cardRefs.current.get(anchor.id)?.offsetHeight || CARD_HEIGHT_ESTIMATE_PX;
      const top = Math.max(anchor.anchorTop - CARD_ANCHOR_OFFSET_PX, previousBottom + CARD_MIN_GAP_PX);
      cards.push({ id: anchor.id, top, anchorMidY: anchor.anchorMidY, height });
      previousBottom = top + height;
    }
    setLayout((current) => (sameLayout(current, cards) ? current : cards));
  }, [editor, openIds]);

  // Runs after each render so a card that wraps to a second line pulls the next
  // card down; the comparison above stops it after the first correction.
  useLayoutEffect(() => {
    measureLayout();
  });

  useEffect(() => {
    const refresh = () => {
      const next: Record<string, string> = {};
      for (const annotation of collectDocumentAnnotations(editor.state.doc)) {
        next[annotation.id] = annotation.comment;
      }
      setComments(next);
      measureLayout();
    };
    refresh();
    editor.on("update", refresh);
    const observer = scrollContainer && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(refresh)
      : null;
    if (observer && scrollContainer) observer.observe(scrollContainer);
    return () => {
      editor.off("update", refresh);
      observer?.disconnect();
    };
  }, [editor, scrollContainer, measureLayout]);

  useEffect(() => {
    if (!scrollContainer || typeof IntersectionObserver === "undefined") {
      onOutOfViewChange({ above: [], below: [] });
      return;
    }
    const rail = railRef.current;
    if (!rail) return;
    const observed = new Map<string, { visible: boolean; above: boolean }>();
    const report = () => {
      const above: string[] = [];
      const below: string[] = [];
      for (const [id, entry] of observed) {
        if (entry.visible) continue;
        (entry.above ? above : below).push(id);
      }
      onOutOfViewChange({ above, below });
    };
    const observer = new IntersectionObserver((records) => {
      for (const record of records) {
        const id = (record.target as HTMLElement).dataset.annotationCardId ?? "";
        if (!id) continue;
        observed.set(id, {
          visible: record.isIntersecting,
          above: record.boundingClientRect.bottom < (record.rootBounds?.top ?? 0),
        });
      }
      report();
    }, { root: scrollContainer });
    for (const element of rail.querySelectorAll<HTMLElement>("[data-annotation-card-id]")) {
      const id = element.dataset.annotationCardId ?? "";
      if (!id) continue;
      observed.set(id, { visible: true, above: false });
      observer.observe(element);
    }
    return () => {
      observer.disconnect();
    };
  }, [layout, scrollContainer, onOutOfViewChange]);

  useEffect(() => {
    if (editingId && !openIds.includes(editingId)) setEditingId(null);
  }, [editingId, openIds]);

  const startEditing = (id: string) => {
    setDraft(comments[id] ?? "");
    setEditingId(id);
  };

  const commitEditing = (id: string) => {
    const comment = draft.trim();
    if (comment) onUpdateComment(id, comment);
    setEditingId(null);
  };

  return (
    <div
      ref={railRef}
      data-editor-annotation-rail=""
      className="relative shrink-0 select-none self-stretch"
      style={{ width: "var(--editor-side-rail-width, 224px)" }}
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0"
        style={{ left: "100%", width: connectorWidth, overflow: "visible" }}
      >
        {layout.map((card) => {
          const cardMidY = card.top + card.height / 2;
          const highlighted = hoveredId === card.id;
          const handle = connectorWidth / 2;
          return (
            <path
              key={card.id}
              d={`M 0 ${cardMidY} C ${handle} ${cardMidY}, ${handle} ${card.anchorMidY}, ${connectorWidth} ${card.anchorMidY}`}
              fill="none"
              stroke="var(--ee-annotation-underline)"
              strokeWidth={highlighted ? 1.5 : 1}
              strokeDasharray="3 3"
              opacity={highlighted ? 0.92 : 0.48}
            />
          );
        })}
      </svg>

      {layout.map((card) => {
        const comment = comments[card.id] ?? "";
        const editing = editingId === card.id;
        const highlighted = hoveredId === card.id;
        return (
          <div
            key={card.id}
            ref={(element) => {
              if (element) cardRefs.current.set(card.id, element);
              else cardRefs.current.delete(card.id);
            }}
            data-annotation-card-id={card.id}
            style={{ top: card.top }}
            className={cn(
              "group absolute inset-x-0 rounded-[6px] border border-[var(--ee-annotation-rail-border)] bg-[var(--ee-annotation-rail-bg)] px-2.5 py-1.5 text-[12px] leading-5 text-slate-700 transition-colors",
              highlighted && "border-[var(--ee-annotation-underline-strong)]",
            )}
            onMouseEnter={() => onHover(card.id)}
            onMouseLeave={() => onHover(null)}
          >
            {editing ? (
              <div className="flex flex-col gap-1.5">
                <textarea
                  autoFocus
                  value={draft}
                  aria-label={t("editorToolbar.annotationTitle")}
                  placeholder={t("editorToolbar.annotationPlaceholder")}
                  className="min-h-16 w-full resize-none rounded-[4px] border border-[var(--ee-annotation-rail-border)] bg-transparent px-1.5 py-1 text-[12px] leading-5 outline-none focus:border-[var(--ee-annotation-underline-strong)]"
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setEditingId(null);
                      return;
                    }
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      commitEditing(card.id);
                    }
                  }}
                />
                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    className="rounded px-1.5 text-[11px] text-slate-500 hover:text-slate-800"
                    onClick={() => setEditingId(null)}
                  >
                    {t("editorToolbar.annotationCancel")}
                  </button>
                  <button
                    type="button"
                    className="rounded px-1.5 text-[11px] font-medium text-slate-700 hover:text-slate-900"
                    onClick={() => commitEditing(card.id)}
                  >
                    {t("editorToolbar.annotationSave")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-1.5">
                <button
                  type="button"
                  className="block min-w-0 flex-1 whitespace-pre-wrap break-words text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                  aria-label={t("editorToolbar.annotationCardLabel", { comment })}
                  onClick={() => onClose(card.id)}
                >
                  {comment}
                </button>
                <div className="flex shrink-0 items-center gap-0.5 pt-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                  <button
                    type="button"
                    title={t("editorToolbar.annotationEdit")}
                    aria-label={t("editorToolbar.annotationEdit")}
                    className="flex h-5 w-5 items-center justify-center rounded text-slate-400 transition-colors hover:bg-[var(--workspace-hover)] hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 dark:hover:text-slate-100"
                    onClick={(event) => {
                      event.stopPropagation();
                      startEditing(card.id);
                    }}
                  >
                    <Pencil className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    title={t("editorToolbar.annotationDelete")}
                    aria-label={t("editorToolbar.annotationDelete")}
                    className="flex h-5 w-5 items-center justify-center rounded text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(card.id);
                    }}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
