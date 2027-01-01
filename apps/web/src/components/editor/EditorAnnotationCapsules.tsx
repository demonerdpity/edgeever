import { useTranslation } from "react-i18next";
import type { AnnotationOutOfView } from "./EditorAnnotationRail";

/**
 * Scrolls nothing by itself: it tells the reader how many open annotations are
 * outside the viewport and jumps back to the nearest of them.
 */
export const EditorAnnotationCapsules = ({
  outOfView,
  onJump,
  onCloseAll,
}: {
  outOfView: AnnotationOutOfView;
  onJump: (id: string) => void;
  onCloseAll: () => void;
}) => {
  const { t } = useTranslation();
  if (outOfView.above.length === 0 && outOfView.below.length === 0) return null;

  return (
    <div
      data-editor-annotation-capsules=""
      className="pointer-events-none absolute bottom-4 left-4 z-30 flex flex-col items-start gap-1"
    >
      {(["above", "below"] as const).map((direction) => {
        const ids = outOfView[direction];
        if (ids.length === 0) return null;
        // Document order: the last card above and the first card below are the closest.
        const nearestId = direction === "above" ? ids[ids.length - 1]! : ids[0]!;
        return (
          <div
            key={direction}
            className="pointer-events-auto flex items-center gap-1 rounded-full border border-[var(--ee-annotation-rail-border)] bg-[var(--ee-annotation-rail-bg)] py-1 pl-2.5 pr-1 text-[11px] text-slate-600 shadow-sm"
          >
            <button
              type="button"
              className="flex items-center gap-1 hover:text-slate-900"
              title={t("editorToolbar.annotationJump")}
              onClick={() => onJump(nearestId)}
            >
              <span aria-hidden="true">{direction === "above" ? "↑" : "↓"}</span>
              {t(
                direction === "above" ? "editorToolbar.annotationAbove" : "editorToolbar.annotationBelow",
                { total: ids.length },
              )}
            </button>
            <button
              type="button"
              className="rounded-full px-1.5 leading-none text-slate-400 hover:text-slate-700"
              aria-label={t("editorToolbar.annotationCloseAll")}
              onClick={onCloseAll}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
};
