import type { BookAnnotationColor, BookAnnotationKind } from "@edgeever/shared";
import type { CSSProperties } from "react";

/**
 * Single source of truth for how a marked passage looks in every reader
 * (EPUB, TXT, PDF) and in the sidebar, so the same annotation reads the same
 * everywhere.
 */
export type { BookUnciteRequest } from "@edgeever/shared";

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

/** Passages a note already cites; identical in EPUB, TXT and PDF. */
export const BOOK_CITATION_UNDERLINE_COLOR = "var(--brand-green, #2f7d5b)";

export const getBookCitationUnderlineStyle = (): CSSProperties => ({
  backgroundColor: `color-mix(in srgb, ${BOOK_CITATION_UNDERLINE_COLOR} 7%, transparent)`,
  borderBottom: `2px solid ${BOOK_CITATION_UNDERLINE_COLOR}`,
  borderRadius: "1px",
  paddingBottom: "1px",
});

/** PDF text sits in a canvas overlay, so wavy lines are drawn with an SVG tile. */
export const buildWavyUnderlineBg = (color: string): string => {
  const encoded = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4" viewBox="0 0 8 4"><path d="M0 3 Q2 0 4 3 T8 3" fill="none" stroke="${color}" stroke-width="1.35"/></svg>`,
  );
  return `url("data:image/svg+xml,${encoded}")`;
};
