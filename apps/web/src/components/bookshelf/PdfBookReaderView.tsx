import type {
  BookAnnotation,
  BookAnnotationColor,
  BookBacklinkMemo,
  BookRecord,
} from "@edgeever/shared";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { loadPdfJs } from "@/components/pdf/pdfjs-loader";
import { createPdfDocumentOptions } from "@/components/pdf/pdf-wasm-options";
import {
  BOOK_ANNOTATION_SWATCHES,
  buildWavyUnderlineBg,
  getBookAnnotationMarkStyle,
  getBookCitationUnderlineStyle,
  type BookUnciteRequest,
} from "@/lib/books/book-annotation-styles";
import type { BookReaderPreferences } from "@/lib/books/book-reader-preferences";
import { computeAutoCropBox, type AutoCropBox } from "@/lib/books/pdf-crop";
import { cn } from "@/lib/utils";
import { BookCitationPopover, type BookCitationTarget } from "./BookCitationPopover";
import {
  BookSelectionMenu,
  type BookMarkKind,
  type BookSelectionDraft,
  type BookSelectionRect,
} from "./BookSelectionMenu";
import type { BookTocNode } from "./BookSidebarPane";
import type { ReaderLocationReport } from "./EpubReaderView";

export interface PdfHighlightRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfAnchor {
  format: "pdf";
  page: number;
  rects?: PdfHighlightRect[];
  quote?: string;
}

export interface PdfBookReaderViewProps {
  bytes: Uint8Array;
  book: BookRecord;
  preferences: BookReaderPreferences;
  pdfZoom: number;
  annotations: BookAnnotation[];
  initialLocation: string | null;
  jumpTarget: { loc: string; nonce: number } | null;
  onJumpConsumed?: (nonce: number) => void;
  searchQuery: string;
  searchActiveIndex: number;
  onSearchResultCount?: (count: number) => void;
  onTocReady: (toc: BookTocNode[]) => void;
  onLocationChange: (state: ReaderLocationReport) => void;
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
  onUpdateAnnotation: (
    annotation: BookAnnotation,
    patch: { kind?: BookMarkKind; color?: BookAnnotationColor; note?: string },
  ) => void | Promise<void>;
  onDeleteAnnotation: (annotationId: string) => void | Promise<void>;
  /** Notes that cite this book; their passages are underlined even without a saved annotation. */
  backlinks?: BookBacklinkMemo[];
  onOpenBacklinkInSplit?: (memoId: string) => void;
  onRequestUncite?: (payload: BookUnciteRequest) => void;
}

interface PdfCitationLayer {
  key: string;
  /** Saved highlight rectangles, or null when they have to be derived from the quote text. */
  rects: PdfHighlightRect[] | null;
  quote: string;
}

interface CitationGroupSeed {
  loc: string | null;
  quote: string;
  notes: Array<{ memoId: string; memoTitle: string }>;
}

interface PdfSearchHit {
  page: number;
  occurrenceInPage: number;
}

const ZERO_CROP: AutoCropBox = { top: 0, right: 0, bottom: 0, left: 0 };
const EMPTY_CITATIONS: PdfCitationLayer[] = [];
const FLASH_DURATION_MS = 1800;
const PROGRAMMATIC_SCROLL_COOLDOWN_MS = 500;

/** Citation underlines are flat overlays, so the text padding of the mark style is dropped. */
const { paddingBottom: _citationPadding, ...CITATION_OVERLAY_STYLE } = getBookCitationUnderlineStyle();

const normalizePageRects = (
  pageBox: DOMRect,
  clientRects: ArrayLike<DOMRect>,
): PdfHighlightRect[] => {
  const rects: PdfHighlightRect[] = [];
  for (const rect of Array.from(clientRects)) {
    if (rect.width < 1 || rect.height < 1) continue;
    const x = Math.min(1, Math.max(0, (rect.left - pageBox.left) / pageBox.width));
    const y = Math.min(1, Math.max(0, (rect.top - pageBox.top) / pageBox.height));
    const right = Math.min(1, Math.max(0, (rect.right - pageBox.left) / pageBox.width));
    const bottom = Math.min(1, Math.max(0, (rect.bottom - pageBox.top) / pageBox.height));
    const w = right - x;
    const h = bottom - y;
    if (w <= 0.001 || h <= 0.001) continue;
    rects.push({
      x: Math.round(x * 10000) / 10000,
      y: Math.round(y * 10000) / 10000,
      w: Math.round(w * 10000) / 10000,
      h: Math.round(h * 10000) / 10000,
    });
  }
  return rects;
};

const parsePdfAnchor = (raw: string | null | undefined): PdfAnchor | null => {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "page" in parsed) {
      const obj = parsed as Partial<PdfAnchor>;
      if (typeof obj.page === "number" && Number.isFinite(obj.page)) {
        const rects = Array.isArray(obj.rects)
          ? obj.rects.filter(
              (r): r is PdfHighlightRect =>
                Boolean(r) &&
                typeof r.x === "number" &&
                typeof r.y === "number" &&
                typeof r.w === "number" &&
                typeof r.h === "number",
            )
          : undefined;
        return {
          format: "pdf",
          page: Math.max(1, Math.floor(obj.page)),
          ...(rects && rects.length > 0 ? { rects } : {}),
          ...(typeof obj.quote === "string" ? { quote: obj.quote } : {}),
        };
      }
    }
  } catch {
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric >= 1) {
      return { format: "pdf", page: Math.floor(numeric) };
    }
  }
  return null;
};

const resolveOutlineToToc = async (
  pdfDoc: PDFDocumentProxy,
): Promise<BookTocNode[]> => {
  const outline = await pdfDoc.getOutline().catch(() => null);
  if (!outline || outline.length === 0) return [];

  let counter = 0;
  const resolvePageNumber = async (dest: unknown): Promise<number> => {
    try {
      const resolved =
        typeof dest === "string"
          ? await pdfDoc.getDestination(dest)
          : Array.isArray(dest)
            ? dest
            : null;
      if (!resolved || resolved.length === 0) return 1;
      const ref = resolved[0];
      if (typeof ref === "number") return Math.max(1, ref + 1);
      if (ref && typeof ref === "object") {
        const index = await pdfDoc.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
        return Math.max(1, index + 1);
      }
    } catch {
      // Ignore unresolvable outline destination.
    }
    return 1;
  };

  type OutlineItem = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>[number];
  const walk = async (items: OutlineItem[]): Promise<BookTocNode[]> => {
    const nodes: BookTocNode[] = [];
    for (const item of items) {
      counter += 1;
      const pageNumber = await resolvePageNumber(item.dest);
      const children =
        item.items && item.items.length > 0 ? await walk(item.items) : undefined;
      nodes.push({
        id: `pdf-outline-${counter}`,
        label: item.title?.trim() || `P.${pageNumber}`,
        pageNumber,
        location: JSON.stringify({ format: "pdf", page: pageNumber } satisfies PdfAnchor),
        ...(children && children.length > 0 ? { children } : {}),
      });
    }
    return nodes;
  };

  return walk(outline);
};

interface PdfBookPageProps {
  pdfjs: typeof import("pdfjs-dist");
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  containerWidth: number;
  fitWidth: boolean;
  zoom: number;
  autoCrop: boolean;
  isSpread: boolean;
  virtualize: boolean;
  pageAnnotations: Array<{ annotation: BookAnnotation; rects: PdfHighlightRect[] }>;
  pageCitations: PdfCitationLayer[];
  flashRects: PdfHighlightRect[] | null;
  flashPage: boolean;
  searchQuery: string;
  activeSearchOccurrenceOnPage: number | null;
  onSelectText: (draft: BookSelectionDraft) => void;
  onClickAnnotation: (annotation: BookAnnotation, rect: BookSelectionRect) => void;
  onClickCitation: (key: string, rect: BookSelectionRect) => void;
  onPageVisible?: (pageNumber: number, ratio: number) => void;
  registerPageElement?: (pageNumber: number, el: HTMLDivElement | null) => void;
}

const PdfBookPage = ({
  pdfjs,
  pdfDoc,
  pageNumber,
  containerWidth,
  fitWidth,
  zoom,
  autoCrop,
  isSpread,
  virtualize,
  pageAnnotations,
  pageCitations,
  flashRects,
  flashPage,
  searchQuery,
  activeSearchOccurrenceOnPage,
  onSelectText,
  onClickAnnotation,
  onClickCitation,
  onPageVisible,
  registerPageElement,
}: PdfBookPageProps) => {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [inRange, setInRange] = useState(!virtualize);
  const [pageProxy, setPageProxy] = useState<PDFPageProxy | null>(null);
  const [baseSize, setBaseSize] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });
  const [cropBox, setCropBox] = useState<AutoCropBox>(ZERO_CROP);
  const [textLayerVersion, setTextLayerVersion] = useState(0);
  const [derivedCitationRects, setDerivedCitationRects] = useState<Record<string, PdfHighlightRect[]>>({});
  const cropComputedRef = useRef(false);

  useEffect(() => {
    registerPageElement?.(pageNumber, outerRef.current);
    return () => registerPageElement?.(pageNumber, null);
  }, [pageNumber, registerPageElement]);

  // Virtualization observer for scroll mode.
  useEffect(() => {
    if (!virtualize) {
      setInRange(true);
      return;
    }
    const node = outerRef.current;
    if (!node) return;
    const renderObserver = new IntersectionObserver(
      ([entry]) => {
        setInRange(Boolean(entry?.isIntersecting));
      },
      { rootMargin: "900px 0px" },
    );
    renderObserver.observe(node);

    const visibilityObserver = onPageVisible
      ? new IntersectionObserver(
          ([entry]) => {
            if (entry) onPageVisible(pageNumber, entry.isIntersecting ? entry.intersectionRatio : 0);
          },
          { threshold: [0, 0.25, 0.5, 0.75, 1] },
        )
      : null;
    visibilityObserver?.observe(node);

    return () => {
      renderObserver.disconnect();
      visibilityObserver?.disconnect();
    };
  }, [onPageVisible, pageNumber, virtualize]);

  // Load page proxy only when within virtualization window.
  useEffect(() => {
    if (!inRange) {
      setPageProxy(null);
      return;
    }
    let cancelled = false;
    void pdfDoc
      .getPage(pageNumber)
      .then((loaded) => {
        if (cancelled) return;
        const vp = loaded.getViewport({ scale: 1 });
        setBaseSize({ width: vp.width, height: vp.height });
        setPageProxy(loaded);
      })
      .catch(() => {
        // Ignore cancelled page loads.
      });
    return () => {
      cancelled = true;
    };
  }, [inRange, pageNumber, pdfDoc]);

  const effectiveCrop = autoCrop ? cropBox : ZERO_CROP;
  const visibleWidthRatio = Math.max(0.2, 1 - effectiveCrop.left - effectiveCrop.right);
  const visibleHeightRatio = Math.max(0.2, 1 - effectiveCrop.top - effectiveCrop.bottom);

  const cssScale = useMemo(() => {
    const safeWidth = Math.max(220, containerWidth);
    if (!fitWidth) return Math.min(2.5, Math.max(0.5, zoom));
    const availableWidth = isSpread
      ? Math.max(200, (safeWidth - 48) / 2)
      : Math.max(220, safeWidth - 32);
    const targetPageWidth = baseSize.width * visibleWidthRatio;
    return Math.min(2.5, Math.max(0.25, availableWidth / Math.max(1, targetPageWidth)));
  }, [baseSize.width, containerWidth, fitWidth, isSpread, visibleWidthRatio, zoom]);

  const pageCssWidth = Math.floor(baseSize.width * cssScale);
  const pageCssHeight = Math.floor(baseSize.height * cssScale);
  const clippedWidth = Math.floor(pageCssWidth * visibleWidthRatio);
  const clippedHeight = Math.floor(pageCssHeight * visibleHeightRatio);

  // Render canvas + TextLayer.
  useEffect(() => {
    if (!inRange || !pageProxy) return;
    const canvas = canvasRef.current;
    const textLayerEl = textLayerRef.current;
    if (!canvas || !textLayerEl) return;

    const outputScale = Math.min(window.devicePixelRatio || 1, 2);
    const renderViewport = pageProxy.getViewport({ scale: cssScale * outputScale });
    const cssViewport = pageProxy.getViewport({ scale: cssScale });
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: autoCrop });
    if (!context) return;

    canvas.width = Math.max(1, Math.floor(renderViewport.width));
    canvas.height = Math.max(1, Math.floor(renderViewport.height));
    canvas.style.width = `${pageCssWidth}px`;
    canvas.style.height = `${pageCssHeight}px`;

    let cancelled = false;
    const renderTask = pageProxy.render({
      canvas,
      canvasContext: context,
      viewport: renderViewport,
    });

    void renderTask.promise
      .then(() => {
        if (cancelled) return;
        if (autoCrop && !cropComputedRef.current) {
          cropComputedRef.current = true;
          try {
            const imgData = context.getImageData(0, 0, canvas.width, canvas.height);
            const box = computeAutoCropBox(imgData);
            setCropBox(box);
          } catch {
            // Ignore canvas readback failures.
          }
        }
      })
      .catch(() => {
        // Ignore RenderingCancelledException.
      });

    // Build interactive PDF.js v6 TextLayer aligned to CSS viewport.
    textLayerEl.innerHTML = "";
    textLayerEl.style.setProperty("--total-scale-factor", String(cssScale));
    textLayerEl.style.width = `${pageCssWidth}px`;
    textLayerEl.style.height = `${pageCssHeight}px`;

    const textLayer = new pdfjs.TextLayer({
      textContentSource: pageProxy.streamTextContent(),
      container: textLayerEl,
      viewport: cssViewport,
    });
    void textLayer
      .render()
      .then(() => {
        if (!cancelled) setTextLayerVersion((v) => v + 1);
      })
      .catch(() => {
        // Ignore cancelled text layer render.
      });

    return () => {
      cancelled = true;
      renderTask.cancel();
      textLayer.cancel();
    };
  }, [autoCrop, cssScale, inRange, pageCssHeight, pageCssWidth, pageProxy, pdfjs]);

  // Highlight search matches inside the rendered TextLayer spans (including cross-span matches).
  useEffect(() => {
    const textLayerEl = textLayerRef.current;
    if (!textLayerEl) return;
    const q = searchQuery.trim().toLowerCase();
    const spans = Array.from(textLayerEl.querySelectorAll<HTMLSpanElement>("span"));
    for (const span of spans) {
      span.style.backgroundColor = "";
      span.style.outline = "";
      span.style.borderRadius = "";
    }
    if (!q || spans.length === 0) return;

    const buildSpanMap = (separator: string) => {
      const segments: Array<{ span: HTMLSpanElement; start: number; end: number }> = [];
      let fullText = "";
      for (const span of spans) {
        const text = (span.textContent ?? "").toLowerCase();
        if (!text) continue;
        if (separator && fullText.length > 0 && !fullText.endsWith(" ") && !text.startsWith(" ")) {
          fullText += separator;
        }
        const start = fullText.length;
        fullText += text;
        segments.push({ span, start, end: fullText.length });
      }
      return { fullText, segments };
    };

    const findMatches = (text: string) => {
      const matches: Array<{ start: number; end: number }> = [];
      let cursor = 0;
      while (cursor < text.length) {
        const idx = text.indexOf(q, cursor);
        if (idx === -1) break;
        matches.push({ start: idx, end: idx + q.length });
        cursor = idx + Math.max(1, q.length);
      }
      return matches;
    };

    let mapped = buildSpanMap("");
    let matches = findMatches(mapped.fullText);
    if (matches.length === 0) {
      mapped = buildSpanMap(" ");
      matches = findMatches(mapped.fullText);
    }

    matches.forEach((match, occurrence) => {
      const isCurrent = activeSearchOccurrenceOnPage === occurrence;
      for (const seg of mapped.segments) {
        if (seg.end <= match.start || seg.start >= match.end) continue;
        if (isCurrent) {
          seg.span.style.backgroundColor = "rgba(234, 152, 46, 0.45)";
          seg.span.style.outline = "1.5px solid rgba(202, 120, 22, 0.85)";
        } else if (!seg.span.style.outline) {
          seg.span.style.backgroundColor = "rgba(234, 196, 98, 0.28)";
        }
        seg.span.style.borderRadius = "2px";
      }
    });
  }, [activeSearchOccurrenceOnPage, cssScale, pageProxy, searchQuery, textLayerVersion]);

  // Cited passages saved without rectangles are located through the rendered text layer.
  useEffect(() => {
    const textLayerEl = textLayerRef.current;
    const innerEl = innerRef.current;
    if (!textLayerEl || !innerEl) return;
    const pending = pageCitations.filter((citation) => !citation.rects?.length && citation.quote.trim());
    if (pending.length === 0) {
      setDerivedCitationRects((prev) => (Object.keys(prev).length > 0 ? {} : prev));
      return;
    }
    const pageBox = innerEl.getBoundingClientRect();
    if (pageBox.width <= 0 || pageBox.height <= 0) return;

    const spans = Array.from(textLayerEl.querySelectorAll<HTMLSpanElement>("span"))
      .map((span) => ({ span, text: (span.textContent ?? "").replace(/\s+/g, " ").trim() }))
      .filter((entry) => entry.text.length > 0);
    const flatText = spans.map((entry) => entry.text).join(" ").toLowerCase();

    const next: Record<string, PdfHighlightRect[]> = {};
    for (const citation of pending) {
      const quote = citation.quote.replace(/\s+/g, " ").trim().toLowerCase();
      const index = flatText.indexOf(quote);
      if (index === -1) continue;
      const end = index + quote.length;
      const rects: PdfHighlightRect[] = [];
      let cursor = 0;
      for (const entry of spans) {
        const start = cursor;
        const entryEnd = start + entry.text.length;
        cursor = entryEnd + 1; // +1 for the joining space
        if (start >= end) break;
        if (entryEnd <= index) continue;
        rects.push(...normalizePageRects(pageBox, entry.span.getClientRects()));
      }
      if (rects.length > 0) next[citation.key] = rects;
    }
    setDerivedCitationRects(next);
  }, [cssScale, pageCitations, textLayerVersion]);

  const handleTextLayerClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    if (pageAnnotations.length === 0 && pageCitations.length === 0) return;

    const innerEl = innerRef.current;
    if (!innerEl) return;
    const pageBox = innerEl.getBoundingClientRect();
    if (pageBox.width <= 0 || pageBox.height <= 0) return;

    const nx = (event.clientX - pageBox.left) / pageBox.width;
    const ny = (event.clientY - pageBox.top) / pageBox.height;

    for (let i = pageAnnotations.length - 1; i >= 0; i -= 1) {
      const { annotation, rects } = pageAnnotations[i];
      const hitRect = rects.find(
        (r) => nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h,
      );
      if (hitRect) {
        onClickAnnotation(annotation, {
          left: pageBox.left + hitRect.x * pageBox.width,
          top: pageBox.top + hitRect.y * pageBox.height,
          right: pageBox.left + (hitRect.x + hitRect.w) * pageBox.width,
          bottom: pageBox.top + (hitRect.y + hitRect.h) * pageBox.height,
        });
        return;
      }
    }

    // Citation underlines sit below the text layer, so they are hit-tested here too.
    for (const citation of pageCitations) {
      const rects = citation.rects ?? derivedCitationRects[citation.key] ?? [];
      const hitRect = rects.find(
        (r) => nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h,
      );
      if (hitRect) {
        onClickCitation(citation.key, {
          left: pageBox.left + hitRect.x * pageBox.width,
          top: pageBox.top + hitRect.y * pageBox.height,
          right: pageBox.left + (hitRect.x + hitRect.w) * pageBox.width,
          bottom: pageBox.top + (hitRect.y + hitRect.h) * pageBox.height,
        });
        return;
      }
    }
  };

  const handleMouseUp = () => {
    const innerEl = innerRef.current;
    const textLayerEl = textLayerRef.current;
    if (!innerEl || !textLayerEl) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!textLayerEl.contains(range.commonAncestorContainer)) return;

    const quote = sel.toString().replace(/\s+/g, " ").trim();
    if (!quote) return;

    const pageBox = innerEl.getBoundingClientRect();
    if (pageBox.width <= 0 || pageBox.height <= 0) return;

    const rawRects = Array.from(range.getClientRects());
    const rects: PdfHighlightRect[] = [];
    for (const r of rawRects) {
      if (r.width < 1 || r.height < 1) continue;
      const x = Math.min(1, Math.max(0, (r.left - pageBox.left) / pageBox.width));
      const y = Math.min(1, Math.max(0, (r.top - pageBox.top) / pageBox.height));
      const right = Math.min(1, Math.max(0, (r.right - pageBox.left) / pageBox.width));
      const bottom = Math.min(1, Math.max(0, (r.bottom - pageBox.top) / pageBox.height));
      const w = right - x;
      const h = bottom - y;
      if (w > 0.001 && h > 0.001) {
        rects.push({
          x: Math.round(x * 10000) / 10000,
          y: Math.round(y * 10000) / 10000,
          w: Math.round(w * 10000) / 10000,
          h: Math.round(h * 10000) / 10000,
        });
      }
    }

    const bounding = range.getBoundingClientRect();
    const anchor: PdfAnchor = {
      format: "pdf",
      page: pageNumber,
      rects,
      quote,
    };
    onSelectText({
      quote,
      anchor: JSON.stringify(anchor),
      locationLabel: `P.${pageNumber}`,
      rect: {
        left: bounding.left,
        top: bounding.top,
        right: bounding.right,
        bottom: bounding.bottom,
      },
    });
  };

  return (
    <div
      ref={outerRef}
      data-pdf-page={pageNumber}
      style={{ width: `${clippedWidth}px`, height: `${clippedHeight}px` }}
      className={cn(
        "relative shrink-0 overflow-hidden rounded-xs bg-white shadow-[0_2px_12px_rgba(15,23,42,0.08)] ring-1 ring-black/5 dark:shadow-[0_4px_18px_rgba(0,0,0,0.45)]",
        flashPage && "ring-2 ring-amber-400/90",
      )}
    >
      {inRange ? (
        <div
          ref={innerRef}
          style={{
            width: `${pageCssWidth}px`,
            height: `${pageCssHeight}px`,
            transform: autoCrop
              ? `translate(${-Math.round(effectiveCrop.left * pageCssWidth)}px, ${-Math.round(effectiveCrop.top * pageCssHeight)}px)`
              : undefined,
          }}
          className="relative select-none"
        >
          <canvas
            ref={canvasRef}
            className="block max-w-none bg-white"
            aria-label={`PDF ${pageNumber}`}
          />

          {/* Annotation Highlight Overlay */}
          <div className="pointer-events-none absolute inset-0 z-10">
            {pageAnnotations.map(({ annotation, rects }) => {
              const swatch =
                BOOK_ANNOTATION_SWATCHES[annotation.color] ?? BOOK_ANNOTATION_SWATCHES.amber;
              const markStyle = getBookAnnotationMarkStyle(annotation.kind, annotation.color);
              return rects.map((r, idx) => {
                const isUnderline = annotation.kind === "underline";
                const isWavy = annotation.kind === "wavy";
                return (
                  <button
                    key={`${annotation.id}-${idx}`}
                    type="button"
                    aria-label={annotation.quote || `P.${pageNumber}`}
                    onClick={(event) => {
                      const sel = window.getSelection();
                      if (sel && !sel.isCollapsed) return;
                      const rect = event.currentTarget.getBoundingClientRect();
                      onClickAnnotation(annotation, {
                        left: rect.left,
                        top: rect.top,
                        right: rect.right,
                        bottom: rect.bottom,
                      });
                    }}
                    style={{
                      left: `${r.x * 100}%`,
                      top: `${r.y * 100}%`,
                      width: `${r.w * 100}%`,
                      height: `${r.h * 100}%`,
                      backgroundColor:
                        isUnderline || isWavy ? "transparent" : markStyle.backgroundColor,
                      borderBottom: isUnderline ? markStyle.borderBottom : undefined,
                      backgroundImage: isWavy ? buildWavyUnderlineBg(swatch.lineColor) : undefined,
                      backgroundRepeat: isWavy ? "repeat-x" : undefined,
                      backgroundPosition: isWavy ? "left bottom" : undefined,
                      backgroundSize: isWavy ? "8px 4px" : undefined,
                    }}
                    className="pointer-events-auto absolute cursor-pointer rounded-[2px] transition hover:brightness-95"
                  />
                );
              });
            })}

            {pageCitations.map((citation) => {
              const rects = citation.rects ?? derivedCitationRects[citation.key] ?? [];
              return rects.map((r, idx) => (
                <button
                  key={`citation-${citation.key}-${idx}`}
                  type="button"
                  aria-label={citation.quote || `P.${pageNumber}`}
                  onClick={(event) => {
                    const sel = window.getSelection();
                    if (sel && !sel.isCollapsed) return;
                    const rect = event.currentTarget.getBoundingClientRect();
                    onClickCitation(citation.key, {
                      left: rect.left,
                      top: rect.top,
                      right: rect.right,
                      bottom: rect.bottom,
                    });
                  }}
                  style={{
                    ...CITATION_OVERLAY_STYLE,
                    left: `${r.x * 100}%`,
                    top: `${r.y * 100}%`,
                    width: `${r.w * 100}%`,
                    height: `${r.h * 100}%`,
                  }}
                  className="pointer-events-auto absolute cursor-pointer transition hover:brightness-95"
                />
              ));
            })}

            {flashRects?.map((r, idx) => (
              <div
                key={`flash-${idx}`}
                style={{
                  left: `${r.x * 100}%`,
                  top: `${r.y * 100}%`,
                  width: `${r.w * 100}%`,
                  height: `${r.h * 100}%`,
                  backgroundColor: BOOK_ANNOTATION_SWATCHES.amber.flashGlow,
                }}
                className="edgeever-pdf-flash absolute rounded-[3px]"
              />
            ))}
          </div>

          {/* Interactive PDF.js v6 TextLayer */}
          <div
            ref={textLayerRef}
            onClick={handleTextLayerClick}
            onMouseUp={handleMouseUp}
            className="edgeever-pdf-text-layer textLayer z-20"
          />
        </div>
      ) : null}
    </div>
  );
};

export const PdfBookReaderView = ({
  bytes,
  book,
  preferences,
  pdfZoom,
  annotations,
  initialLocation,
  jumpTarget,
  onJumpConsumed,
  searchQuery,
  searchActiveIndex,
  onSearchResultCount,
  onTocReady,
  onLocationChange,
  onCiteToNote,
  onCreateAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  backlinks = [],
  onOpenBacklinkInSplit,
  onRequestUncite,
}: PdfBookReaderViewProps) => {
  const { t } = useTranslation();
  const [pdfjsModule, setPdfjsModule] = useState<typeof import("pdfjs-dist") | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [containerWidth, setContainerWidth] = useState(720);
  const [selectionDraft, setSelectionDraft] = useState<BookSelectionDraft | null>(null);
  const [editingAnnotation, setEditingAnnotation] = useState<{
    annotation: BookAnnotation;
    rect: BookSelectionRect;
  } | null>(null);
  const [flashState, setFlashState] = useState<{
    page: number;
    rects: PdfHighlightRect[] | null;
    nonce: number;
  } | null>(null);
  const [searchHits, setSearchHits] = useState<PdfSearchHit[]>([]);
  const [citationTarget, setCitationTarget] = useState<BookCitationTarget | null>(null);
  const citationGroupsRef = useRef<Map<string, CitationGroupSeed>>(new Map());

  const hostRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const visibleRatiosRef = useRef<Map<number, number>>(new Map());
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const restoredBookRef = useRef<string | null>(null);
  const lastConsumedJumpRef = useRef<number | null>(null);
  const programmaticScrollUntilRef = useRef(0);

  const isScroll = preferences.layoutMode === "scroll";
  const isSpread = preferences.layoutMode === "spread" && containerWidth >= 760;

  // Measure container width.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const update = () => {
      const width = Math.floor(host.getBoundingClientRect().width);
      if (width > 0) setContainerWidth(width);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // Load PDF document using bytes.slice() so cached Uint8Array is never detached.
  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<(typeof import("pdfjs-dist"))["getDocument"]> | null = null;
    setLoadError(null);
    setPdfDoc(null);
    pageTextCacheRef.current.clear();

    void loadPdfJs()
      .then(async (pdfjs) => {
        if (cancelled) return;
        setPdfjsModule(pdfjs);
        loadingTask = pdfjs.getDocument(createPdfDocumentOptions({ data: bytes.slice() }));
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        setPdfDoc(doc);
        const toc = await resolveOutlineToToc(doc);
        if (!cancelled) onTocReady(toc);
      })
      .catch(() => {
        if (!cancelled) setLoadError(t("bookshelf.loadFailed"));
      });

    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [bytes, onTocReady, t]);

  const scrollToPage = useCallback(
    (page: number) => {
      const el = pageElementsRef.current.get(page);
      if (el) {
        programmaticScrollUntilRef.current = Date.now() + PROGRAMMATIC_SCROLL_COOLDOWN_MS;
        el.scrollIntoView({ behavior: "instant", block: "start" });
      }
    },
    [],
  );

  // Restore initial location once per book.
  useEffect(() => {
    if (!pdfDoc) return;
    if (restoredBookRef.current === book.id) return;
    restoredBookRef.current = book.id;

    const anchor = parsePdfAnchor(initialLocation);
    const targetPage = anchor ? Math.min(pdfDoc.numPages, Math.max(1, anchor.page)) : 1;
    if (isScroll && targetPage > 1) {
      programmaticScrollUntilRef.current = Date.now() + PROGRAMMATIC_SCROLL_COOLDOWN_MS;
    }
    setCurrentPage(targetPage);
    if (isScroll && targetPage > 1) {
      window.requestAnimationFrame(() => scrollToPage(targetPage));
    }
  }, [book.id, initialLocation, isScroll, pdfDoc, scrollToPage]);

  // Handle jumpTarget.
  useEffect(() => {
    if (!jumpTarget || !pdfDoc) return;
    if (lastConsumedJumpRef.current === jumpTarget.nonce) return;
    lastConsumedJumpRef.current = jumpTarget.nonce;

    const anchor = parsePdfAnchor(jumpTarget.loc);
    if (anchor) {
      const targetPage = Math.min(pdfDoc.numPages, Math.max(1, anchor.page));
      if (isScroll) {
        programmaticScrollUntilRef.current = Date.now() + PROGRAMMATIC_SCROLL_COOLDOWN_MS;
      }
      setCurrentPage(targetPage);
      if (isScroll) {
        window.requestAnimationFrame(() => scrollToPage(targetPage));
      }
      setFlashState({
        page: targetPage,
        rects: anchor.rects ?? null,
        nonce: jumpTarget.nonce,
      });
    }
    onJumpConsumed?.(jumpTarget.nonce);
  }, [isScroll, jumpTarget, onJumpConsumed, pdfDoc, scrollToPage]);

  useEffect(() => {
    if (!flashState) return;
    const timer = window.setTimeout(() => setFlashState(null), FLASH_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [flashState]);

  // Search PDF pages using getTextContent() with cache.
  useEffect(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !pdfDoc) {
      setSearchHits([]);
      onSearchResultCount?.(0);
      return;
    }

    let cancelled = false;
    void (async () => {
      const hits: PdfSearchHit[] = [];
      for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
        if (cancelled) return;
        let text = pageTextCacheRef.current.get(pageNum);
        if (text === undefined) {
          try {
            const page = await pdfDoc.getPage(pageNum);
            const content = await page.getTextContent();
            text = content.items
              .map((item) => ("str" in item ? item.str : ""))
              .join(" ")
              .toLowerCase();
            pageTextCacheRef.current.set(pageNum, text);
          } catch {
            text = "";
          }
        }
        let cursor = 0;
        let occ = 0;
        while (cursor < text.length) {
          const idx = text.indexOf(q, cursor);
          if (idx === -1) break;
          hits.push({ page: pageNum, occurrenceInPage: occ });
          occ += 1;
          cursor = idx + Math.max(1, q.length);
        }
      }
      if (!cancelled) {
        setSearchHits(hits);
        onSearchResultCount?.(hits.length);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [onSearchResultCount, pdfDoc, searchQuery]);

  const activeSearchHit =
    searchHits.length > 0
      ? searchHits[((searchActiveIndex % searchHits.length) + searchHits.length) % searchHits.length]
      : null;

  useEffect(() => {
    if (!activeSearchHit) return;
    setCurrentPage(activeSearchHit.page);
    if (isScroll) {
      scrollToPage(activeSearchHit.page);
    }
  }, [activeSearchHit, isScroll, scrollToPage]);

  // Report current page & progress.
  useEffect(() => {
    if (!pdfDoc) return;
    const totalPages = Math.max(1, pdfDoc.numPages);
    const progressPercent = Math.min(
      100,
      Math.max(0, Math.round((currentPage / totalPages) * 1000) / 10),
    );
    const loc: PdfAnchor = { format: "pdf", page: currentPage };
    onLocationChange({
      progressPercent,
      currentLocation: JSON.stringify(loc),
      totalUnits: totalPages,
      locationLabel: `P.${currentPage}`,
      pageNumber: currentPage,
      snippet: `${book.title} · P.${currentPage}`,
    });
  }, [book.title, currentPage, onLocationChange, pdfDoc]);

  // Group annotations by page.
  const annotationsByPage = useMemo(() => {
    const map = new Map<number, Array<{ annotation: BookAnnotation; rects: PdfHighlightRect[] }>>();
    for (const ann of annotations) {
      if (ann.kind === "bookmark") continue;
      const parsed = parsePdfAnchor(ann.anchor);
      if (!parsed || !parsed.rects || parsed.rects.length === 0) continue;
      const list = map.get(parsed.page) ?? [];
      list.push({ annotation: ann, rects: parsed.rects });
      map.set(parsed.page, list);
    }
    return map;
  }, [annotations]);

  // Cited passages, plus one group per passage so the popover can list every citing note.
  const citationsByPage = useMemo(() => {
    const byPage = new Map<number, PdfCitationLayer[]>();
    const groups = new Map<string, CitationGroupSeed>();
    for (const memo of backlinks) {
      for (const citation of memo.citations) {
        const anchor = parsePdfAnchor(citation.loc);
        if (!anchor) continue;
        const key = `${anchor.page}|${citation.loc ?? ""}`;
        const group = groups.get(key);
        if (group) {
          if (!group.notes.some((note) => note.memoId === memo.memoId)) {
            group.notes.push({ memoId: memo.memoId, memoTitle: memo.title });
          }
        } else {
          groups.set(key, {
            loc: citation.loc,
            quote: citation.quote.trim() || anchor.quote?.trim() || "",
            notes: [{ memoId: memo.memoId, memoTitle: memo.title }],
          });
        }
        const pageLayers = byPage.get(anchor.page) ?? [];
        if (!pageLayers.some((layer) => layer.key === key)) {
          pageLayers.push({ key, rects: anchor.rects ?? null, quote: citation.quote });
          byPage.set(anchor.page, pageLayers);
        }
      }
    }
    citationGroupsRef.current = groups;
    return byPage;
  }, [backlinks]);

  const handleClickCitation = useCallback((key: string, rect: BookSelectionRect) => {
    const seed = citationGroupsRef.current.get(key);
    if (!seed) return;
    setSelectionDraft(null);
    setEditingAnnotation(null);
    setCitationTarget({ ...seed, rect });
  }, []);

  const registerPageElement = useCallback((pageNum: number, el: HTMLDivElement | null) => {
    if (el) pageElementsRef.current.set(pageNum, el);
    else pageElementsRef.current.delete(pageNum);
  }, []);

  const handlePageVisible = useCallback((pageNum: number, ratio: number) => {
    if (ratio > 0) visibleRatiosRef.current.set(pageNum, ratio);
    else visibleRatiosRef.current.delete(pageNum);

    if (Date.now() < programmaticScrollUntilRef.current) return;

    let bestPage = pageNum;
    let bestRatio = -1;
    for (const [p, r] of visibleRatiosRef.current.entries()) {
      if (r > bestRatio || (r === bestRatio && p < bestPage)) {
        bestRatio = r;
        bestPage = p;
      }
    }
    if (bestRatio > 0) {
      setCurrentPage(bestPage);
    }
  }, []);

  const stepSize = isSpread ? 2 : 1;
  const goPrev = useCallback(() => {
    setSelectionDraft(null);
    setEditingAnnotation(null);
    setCitationTarget(null);
    setCurrentPage((prev) => Math.max(1, prev - stepSize));
  }, [stepSize]);

  const goNext = useCallback(() => {
    if (!pdfDoc) return;
    setSelectionDraft(null);
    setEditingAnnotation(null);
    setCitationTarget(null);
    setCurrentPage((prev) => Math.min(pdfDoc.numPages, prev + stepSize));
  }, [pdfDoc, stepSize]);

  // Arrow keys for paginated/spread modes.
  useEffect(() => {
    if (isScroll) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          target.getAttribute("role") === "separator")
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [goNext, goPrev, isScroll]);

  const handleSelectText = useCallback((draft: BookSelectionDraft) => {
    setEditingAnnotation(null);
    setSelectionDraft(draft);
  }, []);

  const handleClickAnnotation = useCallback((annotation: BookAnnotation, rect: BookSelectionRect) => {
    setSelectionDraft(null);
    setEditingAnnotation({ annotation, rect });
  }, []);

  const clearSelectionMenu = useCallback(() => {
    setSelectionDraft(null);
    setEditingAnnotation(null);
  }, []);

  if (loadError) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-rose-600 dark:text-rose-400">
        {loadError}
      </div>
    );
  }

  if (!pdfDoc || !pdfjsModule) {
    return (
      <div className="flex h-full items-center justify-center gap-2 p-8 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>{t("bookshelf.loadingBook")}</span>
      </div>
    );
  }

  const visiblePageNumbers: number[] = isScroll
    ? Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1)
    : isSpread
      ? (() => {
          const left = currentPage % 2 === 0 ? currentPage - 1 : currentPage;
          return left + 1 <= pdfDoc.numPages ? [left, left + 1] : [left];
        })()
      : [currentPage];

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col bg-[var(--workspace-canvas)] text-slate-800">
      <style>{`
        .edgeever-pdf-text-layer {
          color-scheme: only light;
          position: absolute;
          text-align: initial;
          inset: 0;
          overflow: clip;
          opacity: 1;
          line-height: 1;
          letter-spacing: normal;
          word-spacing: normal;
          text-size-adjust: none;
          transform-origin: 0 0;
          --min-font-size: 1;
          --text-scale-factor: calc(var(--total-scale-factor, 1) * var(--min-font-size));
          --min-font-size-inv: calc(1 / var(--min-font-size));
        }
        .edgeever-pdf-text-layer :is(span, br) {
          color: transparent;
          position: absolute;
          white-space: pre;
          cursor: text;
          transform-origin: 0% 0%;
          user-select: text;
        }
        .edgeever-pdf-text-layer > :not(.markedContent),
        .edgeever-pdf-text-layer .markedContent span:not(.markedContent) {
          z-index: 1;
          --font-height: 0;
          font-size: calc(var(--text-scale-factor) * var(--font-height));
          --scale-x: 1;
          --rotate: 0deg;
          transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
        }
        .edgeever-pdf-text-layer .markedContent {
          display: contents;
        }
        .edgeever-pdf-text-layer ::selection {
          background: rgba(216, 162, 74, 0.35);
          color: transparent;
        }
        .edgeever-pdf-flash {
          animation: edgeever-pdf-flash-pulse 1.8s ease-out;
          box-shadow: 0 0 0 4px rgba(232, 185, 92, 0.55);
        }
        @keyframes edgeever-pdf-flash-pulse {
          0% { box-shadow: 0 0 0 7px rgba(232, 185, 92, 0.8); opacity: 0.95; }
          45% { box-shadow: 0 0 0 4px rgba(232, 185, 92, 0.5); opacity: 0.75; }
          100% { box-shadow: 0 0 0 0 rgba(232, 185, 92, 0); opacity: 0; }
        }
      `}</style>

      <div
        ref={hostRef}
        className={cn(
          "min-h-0 flex-1 overflow-auto p-4",
          isScroll
            ? "flex flex-col items-center gap-4"
            : "flex items-start justify-center gap-4",
        )}
      >
        {visiblePageNumbers.map((pageNum) => (
          <PdfBookPage
            key={pageNum}
            pdfjs={pdfjsModule}
            pdfDoc={pdfDoc}
            pageNumber={pageNum}
            containerWidth={containerWidth}
            fitWidth={preferences.pdfFitWidth}
            zoom={pdfZoom}
            autoCrop={preferences.pdfAutoCrop}
            isSpread={isSpread}
            virtualize={isScroll}
            pageAnnotations={annotationsByPage.get(pageNum) ?? []}
            pageCitations={citationsByPage.get(pageNum) ?? EMPTY_CITATIONS}
            flashRects={flashState?.page === pageNum ? flashState.rects : null}
            flashPage={Boolean(flashState && flashState.page === pageNum && !flashState.rects)}
            searchQuery={searchQuery}
            activeSearchOccurrenceOnPage={
              activeSearchHit?.page === pageNum ? activeSearchHit.occurrenceInPage : null
            }
            onSelectText={handleSelectText}
            onClickAnnotation={handleClickAnnotation}
            onClickCitation={handleClickCitation}
            onPageVisible={isScroll ? handlePageVisible : undefined}
            registerPageElement={registerPageElement}
          />
        ))}
      </div>

      {!isScroll ? (
        <div className="flex h-10 shrink-0 items-center justify-between border-t border-[var(--workspace-divider)] bg-[var(--workspace-editor)] px-4 text-xs text-slate-500">
          <button
            type="button"
            onClick={goPrev}
            disabled={visiblePageNumbers[0] <= 1}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900 disabled:opacity-35"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>{t("bookshelf.prevPage")}</span>
          </button>
          <span className="tabular-nums">
            {visiblePageNumbers.length === 2
              ? `${visiblePageNumbers[0]}–${visiblePageNumbers[1]} / ${pdfDoc.numPages}`
              : `${currentPage} / ${pdfDoc.numPages}`}
          </span>
          <button
            type="button"
            onClick={goNext}
            disabled={visiblePageNumbers[visiblePageNumbers.length - 1] >= pdfDoc.numPages}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900 disabled:opacity-35"
          >
            <span>{t("bookshelf.nextPage")}</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      <BookSelectionMenu
        selection={selectionDraft}
        editingAnnotation={editingAnnotation}
        onCiteToNote={onCiteToNote}
        onCreateAnnotation={onCreateAnnotation}
        onUpdateAnnotation={onUpdateAnnotation}
        onDeleteAnnotation={onDeleteAnnotation}
        onClose={clearSelectionMenu}
      />

      <BookCitationPopover
        bookId={book.id}
        target={citationTarget}
        onClose={() => setCitationTarget(null)}
        onOpenInSplit={onOpenBacklinkInSplit}
        onRequestUncite={onRequestUncite}
      />
    </div>
  );
};
