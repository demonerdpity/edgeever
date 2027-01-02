import { Columns2, Unlink, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { BookUnciteRequest } from "@/lib/books/book-annotation-styles";
import { prefersChineseContent } from "@/lib/bilingual-content-locale";
import { cn } from "@/lib/utils";
import type { BookSelectionRect } from "./BookSelectionMenu";

export interface BookCitationNote {
  memoId: string;
  memoTitle: string;
}

/** One cited passage: the notes that quote it, plus where it sits on screen. */
export interface BookCitationTarget {
  rect: BookSelectionRect;
  loc: string | null;
  quote: string;
  notes: BookCitationNote[];
}

export interface BookCitationPopoverProps {
  bookId: string;
  target: BookCitationTarget | null;
  onClose: () => void;
  onOpenInSplit?: (memoId: string) => void;
  onRequestUncite?: (payload: BookUnciteRequest) => void;
}

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 8;

export const BookCitationPopover = ({
  bookId,
  target,
  onClose,
  onOpenInSplit,
  onRequestUncite,
}: BookCitationPopoverProps) => {
  const { t, i18n } = useTranslation();
  const preferZh = prefersChineseContent(i18n.resolvedLanguage ?? i18n.language);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  useLayoutEffect(() => {
    if (!target || !popoverRef.current) return;
    const rect = popoverRef.current.getBoundingClientRect();
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.width - VIEWPORT_MARGIN);
    const left = Math.min(
      maxLeft,
      Math.max(VIEWPORT_MARGIN, (target.rect.left + target.rect.right) / 2 - rect.width / 2),
    );
    let top = target.rect.top - rect.height - ANCHOR_GAP;
    if (top < VIEWPORT_MARGIN) {
      top = Math.min(window.innerHeight - rect.height - VIEWPORT_MARGIN, target.rect.bottom + ANCHOR_GAP);
    }
    const nextLeft = Math.round(left);
    const nextTop = Math.round(Math.max(VIEWPORT_MARGIN, top));
    setCoords((prev) => (prev.left === nextLeft && prev.top === nextTop ? prev : { left: nextLeft, top: nextTop }));
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (popoverRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, target]);

  if (!target || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={preferZh ? "已引用到笔记" : "Cited in notes"}
      style={{ left: coords.left, top: coords.top }}
      className={cn(
        "fixed z-50 w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] p-2 text-slate-800 shadow-[0_10px_30px_rgba(30,24,18,0.14),0_2px_6px_rgba(30,24,18,0.06)] backdrop-blur-sm dark:shadow-[0_12px_32px_rgba(0,0,0,0.5)]",
      )}
    >
      <div className="mb-1 flex items-center justify-between gap-2 px-1">
        <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
          {preferZh ? "引用了此段" : "Cited in"}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          title={t("common.close")}
          className="flex h-5 w-5 items-center justify-center rounded text-slate-400 transition hover:bg-[var(--workspace-hover)] hover:text-slate-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <ul className="space-y-0.5">
        {target.notes.map((note) => (
          <li
            key={note.memoId}
            className="flex items-center gap-1 rounded-lg px-1.5 py-1 transition hover:bg-[var(--workspace-hover)]"
          >
            <button
              type="button"
              onClick={() => onOpenInSplit?.(note.memoId)}
              disabled={!onOpenInSplit}
              title={note.memoTitle}
              className="min-w-0 flex-1 truncate text-left text-xs text-slate-700 disabled:cursor-default"
            >
              {note.memoTitle}
            </button>
            <button
              type="button"
              onClick={() => onOpenInSplit?.(note.memoId)}
              disabled={!onOpenInSplit}
              aria-label={preferZh ? "分屏查看" : "Open in split view"}
              title={preferZh ? "分屏查看" : "Open in split view"}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-500 transition hover:bg-[var(--workspace-selection)] hover:text-slate-900 disabled:opacity-40"
            >
              <Columns2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                onRequestUncite?.({
                  bookId,
                  memoId: note.memoId,
                  memoTitle: note.memoTitle,
                  loc: target.loc,
                  quote: target.quote,
                })
              }
              disabled={!onRequestUncite}
              aria-label={preferZh ? "取消引用" : "Remove citation"}
              title={preferZh ? "取消引用" : "Remove citation"}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
            >
              <Unlink className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </div>,
    document.body,
  );
};
