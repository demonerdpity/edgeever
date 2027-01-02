import type { BookAnnotation, BookAnnotationColor, BookAnnotationKind } from "@edgeever/shared";
import { BOOK_ANNOTATION_COLORS } from "@edgeever/shared";
import {
  Check,
  Copy,
  Highlighter,
  MessageSquarePlus,
  Quote,
  Trash2,
  Underline,
  Waves,
  X,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

export type BookMarkKind = Exclude<BookAnnotationKind, "bookmark">;

export interface BookSelectionRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface BookSelectionDraft {
  quote: string;
  anchor: string;
  locationLabel: string;
  rect: BookSelectionRect;
}

export interface BookAnnotationSwatch {
  dot: string;
  highlightBg: string;
  lineColor: string;
  cardBorder: string;
  flashGlow: string;
}

export const BOOK_ANNOTATION_SWATCHES: Record<BookAnnotationColor, BookAnnotationSwatch> = {
  amber: {
    dot: "#d8a24a",
    highlightBg: "rgba(232, 185, 92, 0.30)",
    lineColor: "#c88a2e",
    cardBorder: "#d8a24a",
    flashGlow: "rgba(232, 185, 92, 0.55)",
  },
  sage: {
    dot: "#7ba37d",
    highlightBg: "rgba(130, 178, 134, 0.28)",
    lineColor: "#5c8c60",
    cardBorder: "#7ba37d",
    flashGlow: "rgba(130, 178, 134, 0.52)",
  },
  sky: {
    dot: "#6f9ec4",
    highlightBg: "rgba(120, 170, 212, 0.28)",
    lineColor: "#4e84b0",
    cardBorder: "#6f9ec4",
    flashGlow: "rgba(120, 170, 212, 0.52)",
  },
  rose: {
    dot: "#cf838d",
    highlightBg: "rgba(218, 136, 148, 0.28)",
    lineColor: "#ba6572",
    cardBorder: "#cf838d",
    flashGlow: "rgba(218, 136, 148, 0.52)",
  },
  lavender: {
    dot: "#9e8cc4",
    highlightBg: "rgba(166, 146, 208, 0.28)",
    lineColor: "#826db0",
    cardBorder: "#9e8cc4",
    flashGlow: "rgba(166, 146, 208, 0.52)",
  },
};

export const getBookAnnotationMarkStyle = (
  kind: BookAnnotationKind,
  color: BookAnnotationColor,
): CSSProperties => {
  const swatch = BOOK_ANNOTATION_SWATCHES[color] ?? BOOK_ANNOTATION_SWATCHES.amber;
  if (kind === "underline") {
    return {
      backgroundColor: "transparent",
      borderBottom: `2px solid ${swatch.lineColor}`,
      borderRadius: "1px",
      paddingBottom: "1px",
    };
  }
  if (kind === "wavy") {
    return {
      backgroundColor: "transparent",
      textDecorationLine: "underline",
      textDecorationStyle: "wavy",
      textDecorationColor: swatch.lineColor,
      textUnderlineOffset: "3px",
      textDecorationThickness: "1.5px",
    };
  }
  return {
    backgroundColor: swatch.highlightBg,
    borderRadius: "3px",
    padding: "0 1px",
  };
};

export interface BookSelectionMenuProps {
  selection: BookSelectionDraft | null;
  editingAnnotation?: {
    annotation: BookAnnotation;
    rect: BookSelectionRect;
  } | null;
  onCiteToNote: (payload: {
    quote: string;
    anchor: string;
    locationLabel: string;
  }) => void;
  onCreateAnnotation: (payload: {
    kind: BookMarkKind;
    color: BookAnnotationColor;
    quote: string;
    note: string;
    anchor: string;
    locationLabel: string;
  }) => void | Promise<void>;
  onUpdateAnnotation?: (
    annotation: BookAnnotation,
    patch: {
      kind?: BookMarkKind;
      color?: BookAnnotationColor;
      note?: string;
    },
  ) => void | Promise<void>;
  onDeleteAnnotation?: (annotationId: string) => void | Promise<void>;
  onClose: () => void;
}

const MARK_KINDS: readonly BookMarkKind[] = ["highlight", "underline", "wavy"];

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 10;

export const BookSelectionMenu = ({
  selection,
  editingAnnotation = null,
  onCiteToNote,
  onCreateAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onClose,
}: BookSelectionMenuProps) => {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const activeTarget = editingAnnotation
    ? {
        mode: "edit" as const,
        rect: editingAnnotation.rect,
        quote: editingAnnotation.annotation.quote,
        anchor: editingAnnotation.annotation.anchor,
        locationLabel: editingAnnotation.annotation.locationLabel,
        annotation: editingAnnotation.annotation,
      }
    : selection
      ? {
          mode: "create" as const,
          rect: selection.rect,
          quote: selection.quote,
          anchor: selection.anchor,
          locationLabel: selection.locationLabel,
          annotation: null,
        }
      : null;

  const [selectedKind, setSelectedKind] = useState<BookMarkKind>("highlight");
  const [selectedColor, setSelectedColor] = useState<BookAnnotationColor>("amber");
  const [thoughtOpen, setThoughtOpen] = useState(false);
  const [thoughtDraft, setThoughtDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  const targetIdentity = editingAnnotation
    ? `edit:${editingAnnotation.annotation.id}`
    : selection
      ? `create:${selection.anchor}:${selection.quote}`
      : "";

  useEffect(() => {
    setCopied(false);
    setSaving(false);
    if (editingAnnotation) {
      const ann = editingAnnotation.annotation;
      setSelectedKind(ann.kind === "bookmark" ? "highlight" : ann.kind);
      setSelectedColor(ann.color);
      setThoughtDraft(ann.note ?? "");
      setThoughtOpen(Boolean(ann.note));
    } else {
      setThoughtDraft("");
      setThoughtOpen(false);
    }
  }, [targetIdentity, editingAnnotation]);

  useEffect(() => {
    if (!thoughtOpen) return;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [thoughtOpen]);

  const hasActiveTarget = Boolean(activeTarget);
  const targetLeft = activeTarget?.rect.left;
  const targetTop = activeTarget?.rect.top;
  const targetRight = activeTarget?.rect.right;
  const targetBottom = activeTarget?.rect.bottom;

  useLayoutEffect(() => {
    if (
      !hasActiveTarget ||
      !menuRef.current ||
      targetLeft === undefined ||
      targetTop === undefined ||
      targetRight === undefined ||
      targetBottom === undefined
    ) {
      return;
    }
    const menuRect = menuRef.current.getBoundingClientRect();
    const anchorCenterX = (targetLeft + targetRight) / 2;

    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - menuRect.width - VIEWPORT_MARGIN);
    const left = Math.min(maxLeft, Math.max(VIEWPORT_MARGIN, anchorCenterX - menuRect.width / 2));

    let top = targetTop - menuRect.height - ANCHOR_GAP;
    if (top < VIEWPORT_MARGIN) {
      top = Math.min(
        window.innerHeight - menuRect.height - VIEWPORT_MARGIN,
        targetBottom + ANCHOR_GAP,
      );
    }
    top = Math.max(VIEWPORT_MARGIN, top);

    const nextLeft = Math.round(left);
    const nextTop = Math.round(top);
    setCoords((prev) =>
      prev.left === nextLeft && prev.top === nextTop ? prev : { left: nextLeft, top: nextTop },
    );
  }, [hasActiveTarget, targetLeft, targetTop, targetRight, targetBottom, thoughtOpen]);

  useEffect(() => {
    if (!hasActiveTarget) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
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
  }, [hasActiveTarget, onClose]);

  if (!activeTarget || typeof document === "undefined") return null;

  const kindLabel = (kind: BookMarkKind) => {
    if (kind === "underline") return t("bookshelf.underline");
    if (kind === "wavy") return t("bookshelf.wavy");
    return t("bookshelf.highlight");
  };

  const handleSelectKind = async (kind: BookMarkKind) => {
    setSelectedKind(kind);
    if (activeTarget.mode === "edit" && activeTarget.annotation && onUpdateAnnotation) {
      setSaving(true);
      try {
        await onUpdateAnnotation(activeTarget.annotation, { kind });
      } finally {
        setSaving(false);
      }
    }
  };

  const handleSelectColor = async (color: BookAnnotationColor) => {
    setSelectedColor(color);
    if (activeTarget.mode === "edit" && activeTarget.annotation && onUpdateAnnotation) {
      setSaving(true);
      try {
        await onUpdateAnnotation(activeTarget.annotation, { color });
      } finally {
        setSaving(false);
      }
      return;
    }
    if (thoughtOpen) return;
    setSaving(true);
    try {
      await onCreateAnnotation({
        kind: selectedKind,
        color,
        quote: activeTarget.quote,
        note: "",
        anchor: activeTarget.anchor,
        locationLabel: activeTarget.locationLabel,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveThought = async () => {
    const trimmed = thoughtDraft.trim();
    setSaving(true);
    try {
      if (activeTarget.mode === "edit" && activeTarget.annotation && onUpdateAnnotation) {
        await onUpdateAnnotation(activeTarget.annotation, {
          kind: selectedKind,
          color: selectedColor,
          note: trimmed,
        });
      } else {
        await onCreateAnnotation({
          kind: selectedKind,
          color: selectedColor,
          quote: activeTarget.quote,
          note: trimmed,
          anchor: activeTarget.anchor,
          locationLabel: activeTarget.locationLabel,
        });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCite = () => {
    onCiteToNote({
      quote: activeTarget.quote,
      anchor: activeTarget.anchor,
      locationLabel: activeTarget.locationLabel,
    });
    onClose();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeTarget.quote);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Ignore clipboard failures in restricted contexts.
    }
  };

  const handleDelete = async () => {
    if (activeTarget.mode !== "edit" || !activeTarget.annotation || !onDeleteAnnotation) return;
    setSaving(true);
    try {
      await onDeleteAnnotation(activeTarget.annotation.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleThoughtKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void handleSaveThought();
    }
  };

  const preventSelectionLoss = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("textarea, input")) return;
    event.preventDefault();
  };

  return createPortal(
    <div
      ref={menuRef}
      role="toolbar"
      aria-label={t("bookshelf.highlights")}
      style={{ left: coords.left, top: coords.top }}
      onMouseDown={preventSelectionLoss}
      className={cn(
        "fixed z-50 max-w-[min(calc(100vw-1.5rem),28rem)] rounded-xl border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] p-1.5 text-slate-800 shadow-[0_10px_30px_rgba(30,24,18,0.14),0_2px_6px_rgba(30,24,18,0.06)] backdrop-blur-sm dark:shadow-[0_12px_32px_rgba(0,0,0,0.5)]",
      )}
    >
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={handleCite}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 text-xs font-medium text-amber-900 transition hover:bg-amber-500/25 dark:bg-amber-400/20 dark:text-amber-200 dark:hover:bg-amber-400/30"
          title={t("bookshelf.citeToNote")}
        >
          <Quote className="h-3.5 w-3.5 shrink-0" />
          <span>{t("bookshelf.citeToNote")}</span>
        </button>

        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--workspace-divider)]" />

        <div className="flex items-center gap-0.5" role="group">
          {MARK_KINDS.map((kind) => {
            const active = selectedKind === kind;
            const Icon = kind === "highlight" ? Highlighter : kind === "underline" ? Underline : Waves;
            return (
              <button
                key={kind}
                type="button"
                disabled={saving}
                aria-label={kindLabel(kind)}
                aria-pressed={active}
                title={kindLabel(kind)}
                onClick={() => void handleSelectKind(kind)}
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                  active && "bg-[var(--workspace-selection)] text-slate-900",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 px-0.5" role="group">
          {BOOK_ANNOTATION_COLORS.map((color) => {
            const swatch = BOOK_ANNOTATION_SWATCHES[color];
            const active = selectedColor === color;
            return (
              <button
                key={color}
                type="button"
                disabled={saving}
                aria-label={`${kindLabel(selectedKind)} ${color}`}
                aria-pressed={active}
                onClick={() => void handleSelectColor(color)}
                className={cn(
                  "flex h-5 w-5 items-center justify-center rounded-full transition hover:scale-110",
                  active && "ring-2 ring-slate-500/70 ring-offset-1 ring-offset-[var(--workspace-editor)]",
                )}
              >
                <span
                  className="h-3.5 w-3.5 rounded-full border border-black/10 dark:border-white/15"
                  style={{ backgroundColor: swatch.dot }}
                />
              </button>
            );
          })}
        </div>

        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--workspace-divider)]" />

        <button
          type="button"
          onClick={() => setThoughtOpen((prev) => !prev)}
          aria-expanded={thoughtOpen}
          title={t("bookshelf.addThought")}
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-slate-600 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900",
            thoughtOpen && "bg-[var(--workspace-selection)] text-slate-900",
          )}
        >
          <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
          <span>{t("bookshelf.addThought")}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleCopy()}
          title={copied ? t("common.copied") : t("editor.resourceActions.copy")}
          aria-label={copied ? t("common.copied") : t("editor.resourceActions.copy")}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
        </button>

        {activeTarget.mode === "edit" && onDeleteAnnotation ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleDelete()}
            title={t("bookshelf.removeAnnotation")}
            aria-label={t("bookshelf.removeAnnotation")}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      {thoughtOpen ? (
        <div className="mt-1.5 border-t border-[var(--workspace-divider)] pt-1.5">
          <textarea
            ref={inputRef}
            rows={2}
            value={thoughtDraft}
            onChange={(event) => setThoughtDraft(event.target.value)}
            onKeyDown={handleThoughtKeyDown}
            placeholder={t("bookshelf.thoughtPlaceholder")}
            className="w-full resize-none rounded-lg border border-[var(--workspace-divider)] bg-transparent px-2.5 py-1.5 text-xs leading-relaxed text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400"
          />
          <div className="mt-1.5 flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setThoughtOpen(false)}
              className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-800"
            >
              <X className="h-3 w-3" />
              <span>{t("common.cancel")}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveThought()}
              className="inline-flex h-6 items-center rounded-md bg-[var(--brand-green)] px-2.5 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {t("bookshelf.saveThought")}
            </button>
          </div>
        </div>
      ) : null}
    </div>,
    document.body,
  );
};
