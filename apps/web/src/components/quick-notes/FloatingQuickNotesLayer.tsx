import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FolderInput,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { DEFAULT_MEMO_TITLE } from "@edgeever/shared";
import {
  bringFloatingQuickNoteToFront,
  clampFloatingQuickNotePosition,
  clampFloatingQuickNoteSize,
  moveFloatingQuickNote,
  resizeFloatingQuickNote,
  toggleCollapseFloatingQuickNote,
  unfloatQuickNote,
  useFloatingQuickNotes,
  type FloatingQuickNoteWindow,
} from "@/lib/floating-quick-notes-store";
import type { EdgeEverRepository } from "@/lib/repository";
import { cn } from "@/lib/utils";

const LAYER_BASE_Z_INDEX = 40;
const HEADER_ACTION_CLASS_NAME =
  "flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-slate-400 transition-colors hover:bg-[var(--workspace-hover)] hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300";

type QuickNoteBodyBlock =
  | { type: "text" | "heading" | "list" | "code"; text: string }
  | { type: "image"; alt: string; src: string };

const isSafeFloatingImageSrc = (src: string) =>
  /^(https?:\/\/|\/|edgeever-resource:|blob:)/i.test(src.trim());

/** Just enough Markdown for a reference card: headings, bullets, images and fenced code. */
const buildQuickNoteBodyBlocks = (markdown: string): QuickNoteBodyBlock[] => {
  const blocks: QuickNoteBodyBlock[] = [];
  let codeLines: string[] | null = null;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("```")) {
      if (codeLines) {
        blocks.push({ type: "code", text: codeLines.join("\n") });
        codeLines = null;
      } else {
        codeLines = [];
      }
      continue;
    }
    if (codeLines) {
      codeLines.push(rawLine);
      continue;
    }
    if (!line) continue;
    const image = line.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
    if (image && isSafeFloatingImageSrc(image[2])) {
      blocks.push({ type: "image", alt: image[1], src: image[2] });
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      blocks.push({ type: "heading", text: heading[1] });
      continue;
    }
    const listItem = line.match(/^([-*+]|\d+\.)\s+(.*)$/);
    if (listItem) {
      blocks.push({ type: "list", text: listItem[2] });
      continue;
    }
    blocks.push({ type: "text", text: line });
  }

  if (codeLines && codeLines.length > 0) blocks.push({ type: "code", text: codeLines.join("\n") });
  return blocks;
};

const QuickNoteBody = ({ markdown }: { markdown: string }) => {
  const blocks = useMemo(() => buildQuickNoteBodyBlocks(markdown), [markdown]);

  return (
    <div className="space-y-1.5">
      {blocks.map((block, index) => {
        if (block.type === "image") {
          return (
            <img
              key={index}
              src={block.src}
              alt={block.alt}
              loading="lazy"
              className="max-h-48 w-auto max-w-full rounded-md border border-[var(--workspace-divider)] object-contain"
            />
          );
        }
        if (block.type === "code") {
          return (
            <pre
              key={index}
              className="overflow-x-auto rounded-md bg-[var(--workspace-sidebar)] p-2 font-mono text-[11px] leading-relaxed text-slate-700"
            >
              {block.text}
            </pre>
          );
        }
        if (block.type === "heading") {
          return (
            <p key={index} className="text-[13px] font-semibold leading-5 text-slate-900">
              {block.text}
            </p>
          );
        }
        if (block.type === "list") {
          return (
            <p key={index} className="flex gap-1.5">
              <span className="shrink-0 text-slate-400" aria-hidden="true">•</span>
              <span className="min-w-0 break-words">{block.text}</span>
            </p>
          );
        }
        return (
          <p key={index} className="whitespace-pre-wrap break-words">
            {block.text}
          </p>
        );
      })}
    </div>
  );
};

const FloatingQuickNoteCard = ({
  floater,
  repository,
  onOpenFull,
  onPromote,
  onCopy,
  onDelete,
}: {
  floater: FloatingQuickNoteWindow;
  repository: EdgeEverRepository;
  onOpenFull: (memoId: string) => void;
  onPromote: (memoId: string) => void;
  onCopy: (memoId: string) => void;
  onDelete: (memoId: string) => void;
}) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [dragPosition, setDragPosition] = useState<{ x: number; y: number } | null>(null);
  const [dragSize, setDragSize] = useState<{ width: number; height: number } | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const resizeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originWidth: number;
    originHeight: number;
  } | null>(null);

  const memoQuery = useQuery({
    queryKey: ["quick-note-float", floater.memoId],
    queryFn: () => repository.getMemo(floater.memoId),
    networkMode: "offlineFirst",
    retry: false,
  });
  const memo = memoQuery.data?.memo ?? null;

  // A note that was permanently deleted (or moved to the trash) must not linger.
  const memoGone = Boolean(memo?.isDeleted) || memoQuery.isError;
  useEffect(() => {
    if (memoGone) unfloatQuickNote(floater.memoId);
  }, [floater.memoId, memoGone]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-floating-quick-note-action]")) return;
    bringFloatingQuickNoteToFront(floater.memoId);
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: floater.x,
      originY: floater.y,
    };
  };

  const handleHeaderPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setDragPosition(clampFloatingQuickNotePosition(
      { x: drag.originX + event.clientX - drag.startX, y: drag.originY + event.clientY - drag.startY },
      floater,
    ));
  };

  const endHeaderDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (dragPosition) moveFloatingQuickNote(floater.memoId, dragPosition.x, dragPosition.y);
    setDragPosition(null);
  };

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    bringFloatingQuickNoteToFront(floater.memoId);
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originWidth: floater.width,
      originHeight: floater.height,
    };
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    setDragSize(clampFloatingQuickNoteSize({
      width: resize.originWidth + event.clientX - resize.startX,
      height: resize.originHeight + event.clientY - resize.startY,
    }));
  };

  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    resizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (dragSize) resizeFloatingQuickNote(floater.memoId, dragSize.width, dragSize.height);
    setDragSize(null);
  };

  const handleCopy = async () => {
    onCopy(floater.memoId);
    setCopied(true);
  };

  const customTitle = memo?.title?.trim();
  const title = customTitle && customTitle !== DEFAULT_MEMO_TITLE ? customTitle : t("quickNotes.untitledPreview");
  const position = dragPosition ?? { x: floater.x, y: floater.y };
  const size = dragSize ?? { width: floater.width, height: floater.height };

  return (
    <article
      data-floating-quick-note={floater.memoId}
      className="pointer-events-auto absolute flex flex-col overflow-hidden rounded-xl border border-[var(--workspace-divider)] bg-card shadow-[0_18px_48px_rgba(15,23,42,0.16)]"
      style={{
        left: position.x,
        top: position.y,
        width: size.width,
        height: floater.collapsed ? undefined : size.height,
        zIndex: LAYER_BASE_Z_INDEX + floater.zIndex,
      }}
      onPointerDown={() => bringFloatingQuickNoteToFront(floater.memoId)}
    >
      <div
        className="flex h-8 shrink-0 touch-none select-none items-center gap-0.5 border-b border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)] px-1.5"
        style={{ cursor: dragPosition ? "grabbing" : "grab" }}
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={endHeaderDrag}
        onPointerCancel={endHeaderDrag}
        onDoubleClick={() => toggleCollapseFloatingQuickNote(floater.memoId)}
      >
        <Zap className="ml-0.5 h-3 w-3 shrink-0 text-[var(--brand-green-text)]" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate pl-0.5 text-[11px] font-medium text-slate-500" title={title}>
          {title}
        </span>
        <button
          type="button"
          data-floating-quick-note-action="copy"
          className={HEADER_ACTION_CLASS_NAME}
          title={t("quickNotes.copyMarkdown")}
          aria-label={t("quickNotes.copyMarkdown")}
          onClick={() => void handleCopy()}
        >
          {copied
            ? <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
        <button
          type="button"
          data-floating-quick-note-action="open"
          className={HEADER_ACTION_CLASS_NAME}
          title={t("quickNotes.openFull")}
          aria-label={t("quickNotes.openFull")}
          onClick={() => onOpenFull(floater.memoId)}
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-floating-quick-note-action="promote"
          className={HEADER_ACTION_CLASS_NAME}
          title={t("quickNotes.promoteToNote")}
          aria-label={t("quickNotes.promoteToNote")}
          onClick={() => onPromote(floater.memoId)}
        >
          <FolderInput className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-floating-quick-note-action="collapse"
          className={HEADER_ACTION_CLASS_NAME}
          title={t(floater.collapsed ? "quickNotes.expandFloat" : "quickNotes.collapseFloat")}
          aria-label={t(floater.collapsed ? "quickNotes.expandFloat" : "quickNotes.collapseFloat")}
          onClick={() => toggleCollapseFloatingQuickNote(floater.memoId)}
        >
          {floater.collapsed
            ? <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            : <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
        <button
          type="button"
          data-floating-quick-note-action="delete"
          className={cn(HEADER_ACTION_CLASS_NAME, "hover:text-rose-600")}
          title={t("quickNotes.deleteAfterUse")}
          aria-label={t("quickNotes.deleteAfterUse")}
          onClick={() => onDelete(floater.memoId)}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-floating-quick-note-action="close"
          className={HEADER_ACTION_CLASS_NAME}
          title={t("quickNotes.unfloatCard")}
          aria-label={t("quickNotes.unfloatCard")}
          onClick={() => unfloatQuickNote(floater.memoId)}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {floater.collapsed ? null : (
        <div className="min-h-0 flex-1 select-text overflow-y-auto px-3 py-2.5 text-[13px] leading-[1.75] text-slate-700">
          {memoQuery.isLoading ? (
            <p className="text-xs text-slate-400">{t("common.loading")}</p>
          ) : memo ? (
            <>
              {customTitle && customTitle !== DEFAULT_MEMO_TITLE ? (
                <p className="mb-1 text-[13px] font-semibold leading-5 text-slate-900">{customTitle}</p>
              ) : null}
              {memo.contentMarkdown.trim() ? (
                <QuickNoteBody markdown={memo.contentMarkdown} />
              ) : (
                <p className="text-xs text-slate-400">{t("quickNotes.untitledPreview")}</p>
              )}
              {memo.tags.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {memo.tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex max-w-full items-center rounded-full bg-[var(--workspace-sidebar-selection)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-slate-500"
                    >
                      <span className="truncate">#{tag}</span>
                    </span>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      )}

      {floater.collapsed ? null : (
        <div
          className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize touch-none"
          role="presentation"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={endResize}
          onPointerCancel={endResize}
        >
          <svg viewBox="0 0 16 16" className="h-full w-full text-slate-300" aria-hidden="true">
            <path d="M15 6 L6 15 M15 11 L11 15" stroke="currentColor" strokeWidth="1.5" fill="none" />
          </svg>
        </div>
      )}
    </article>
  );
};

/**
 * Session-wide overlay for floated quick notes. It sits outside every pane so
 * switching notebooks, notes, the board or the trash never unmounts a card.
 */
export const FloatingQuickNotesLayer = ({
  repository,
  onOpenFull,
  onPromote,
  onCopy,
  onDelete,
}: {
  repository: EdgeEverRepository;
  onOpenFull: (memoId: string) => void;
  onPromote: (memoId: string) => void;
  onCopy: (memoId: string) => void;
  onDelete: (memoId: string) => void;
}) => {
  const floatingWindows = useFloatingQuickNotes();
  if (floatingWindows.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-40" data-floating-quick-notes-layer="true">
      {floatingWindows.map((floater) => (
        <FloatingQuickNoteCard
          key={floater.memoId}
          floater={floater}
          repository={repository}
          onOpenFull={onOpenFull}
          onPromote={onPromote}
          onCopy={onCopy}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
};
