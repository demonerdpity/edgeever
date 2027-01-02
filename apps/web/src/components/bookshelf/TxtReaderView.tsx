import type {
  BookAnnotation,
  BookAnnotationColor,
  BookBacklinkMemo,
  BookRecord,
} from "@edgeever/shared";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  BOOK_ANNOTATION_SWATCHES,
  getBookCitationUnderlineStyle,
  type BookUnciteRequest,
} from "@/lib/books/book-annotation-styles";
import type { BookReaderPreferences } from "@/lib/books/book-reader-preferences";
import { parseTxtBook, type TxtChapter } from "@/lib/books/txt-parser";
import { highlightTxtHits } from "@/lib/books/txt-highlights";
import { cn } from "@/lib/utils";
import { BookCitationPopover, type BookCitationTarget } from "./BookCitationPopover";
import {
  BookSelectionMenu,
  getBookAnnotationMarkStyle,
  type BookMarkKind,
  type BookSelectionDraft,
  type BookSelectionRect,
} from "./BookSelectionMenu";
import type { BookTocNode } from "./BookSidebarPane";
import type { ReaderLocationReport } from "./EpubReaderView";

export interface TxtAnchor {
  format: "txt";
  chapterIndex: number;
  startOffset?: number;
  endOffset?: number;
  quote?: string;
  scrollRatio?: number;
  pageIndex?: number;
}

export interface TxtReaderViewProps {
  bytes: Uint8Array;
  book: BookRecord;
  preferences: BookReaderPreferences;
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

interface ParagraphRange {
  index: number;
  text: string;
  start: number;
  end: number;
}

interface TxtSearchHit {
  chapterIndex: number;
  start: number;
  end: number;
}

interface HighlightSpan {
  start: number;
  end: number;
  type: "annotation" | "search" | "flash" | "citation";
  annotation?: BookAnnotation;
  isActiveSearch?: boolean;
  /** Groups every note citing the same passage under one key. */
  citationKey?: string;
}

interface CitationGroupSeed {
  loc: string | null;
  quote: string;
  notes: Array<{ memoId: string; memoTitle: string }>;
}

const COLUMN_GAP = 48;
const FLASH_DURATION_MS = 1800;
const WHEEL_TURN_THROTTLE_MS = 260;
const WHEEL_TURN_DELTA_THRESHOLD = 12;

const parseTxtAnchor = (raw: string | null | undefined): TxtAnchor | null => {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "chapterIndex" in parsed) {
      const obj = parsed as Partial<TxtAnchor>;
      if (typeof obj.chapterIndex === "number" && Number.isFinite(obj.chapterIndex)) {
        return {
          format: "txt",
          chapterIndex: Math.max(0, Math.floor(obj.chapterIndex)),
          startOffset: typeof obj.startOffset === "number" ? obj.startOffset : undefined,
          endOffset: typeof obj.endOffset === "number" ? obj.endOffset : undefined,
          quote: typeof obj.quote === "string" ? obj.quote : undefined,
          scrollRatio: typeof obj.scrollRatio === "number" ? obj.scrollRatio : undefined,
          pageIndex: typeof obj.pageIndex === "number" ? obj.pageIndex : undefined,
        };
      }
    }
  } catch {
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric >= 0) {
      return { format: "txt", chapterIndex: Math.floor(numeric) };
    }
  }
  return null;
};

const buildChapterParagraphs = (chapter: TxtChapter): { fullText: string; ranges: ParagraphRange[] } => {
  const ranges: ParagraphRange[] = [];
  let cursor = 0;
  for (let i = 0; i < chapter.paragraphs.length; i += 1) {
    const text = chapter.paragraphs[i];
    const start = cursor;
    const end = start + text.length;
    ranges.push({ index: i, text, start, end });
    cursor = end + 1; // +1 for logical "\n" separator between paragraphs
  }
  return {
    fullText: chapter.paragraphs.join("\n"),
    ranges,
  };
};

const resolveAnnotationRange = (
  fullText: string,
  anchor: TxtAnchor,
  fallbackQuote: string,
): { start: number; end: number } | null => {
  const quote = (anchor.quote || fallbackQuote || "").trim();
  if (
    typeof anchor.startOffset === "number" &&
    typeof anchor.endOffset === "number" &&
    anchor.startOffset >= 0 &&
    anchor.endOffset > anchor.startOffset &&
    anchor.endOffset <= fullText.length
  ) {
    return { start: anchor.startOffset, end: anchor.endOffset };
  }
  if (!quote) return null;
  const idx = fullText.indexOf(quote);
  if (idx !== -1) return { start: idx, end: idx + quote.length };
  // Whitespace-tolerant fallback for quotes saved from a different line wrapping.
  const escaped = quote
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  try {
    const match = new RegExp(escaped, "i").exec(fullText);
    if (match?.index !== undefined) {
      return { start: match.index, end: match.index + match[0].length };
    }
  } catch {
    // Ignore malformed regex from extreme quotes.
  }
  return null;
};

const computeOffsetInParagraph = (paragraphEl: HTMLElement, node: Node, offset: number): number => {
  try {
    const range = document.createRange();
    range.selectNodeContents(paragraphEl);
    range.setEnd(node, offset);
    return range.toString().length;
  } catch {
    return 0;
  }
};

export const TxtReaderView = ({
  bytes,
  book,
  preferences,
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
}: TxtReaderViewProps) => {
  const { t } = useTranslation();
  const parsed = useMemo(() => parseTxtBook(bytes, book.title), [bytes, book.title]);

  const [chapterIndex, setChapterIndex] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [selectionDraft, setSelectionDraft] = useState<BookSelectionDraft | null>(null);
  const [editingAnnotation, setEditingAnnotation] = useState<{
    annotation: BookAnnotation;
    rect: BookSelectionRect;
  } | null>(null);
  const [flashRange, setFlashRange] = useState<{
    chapterIndex: number;
    start: number;
    end: number;
    nonce: number;
  } | null>(null);
  const [citationTarget, setCitationTarget] = useState<BookCitationTarget | null>(null);
  const citationGroupsRef = useRef<Map<string, CitationGroupSeed>>(new Map());

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const paginatedHostRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollRatioRef = useRef<number | null>(null);
  const pendingPageModeRef = useRef<"first" | "last" | number | null>(null);
  const restoredBookRef = useRef<string | null>(null);
  const lastConsumedJumpRef = useRef<number | null>(null);
  const lastWheelTurnRef = useRef(0);

  const isPaginated = preferences.layoutMode !== "scroll";
  const isSpread = preferences.layoutMode === "spread" && viewportSize.width >= 760;
  const columnsPerView = isSpread ? 2 : 1;

  // Report TOC to sidebar.
  useEffect(() => {
    const toc: BookTocNode[] = parsed.chapters.map((ch) => ({
      id: `txt-ch-${ch.index}`,
      label: ch.title,
      chapterIndex: ch.index,
      location: JSON.stringify({ format: "txt", chapterIndex: ch.index } satisfies TxtAnchor),
    }));
    onTocReady(toc);
  }, [onTocReady, parsed.chapters]);

  // Restore initial location once per book.
  useEffect(() => {
    if (parsed.chapters.length === 0) return;
    if (restoredBookRef.current === book.id) return;
    restoredBookRef.current = book.id;

    const anchor = parseTxtAnchor(initialLocation);
    if (anchor) {
      const clamped = Math.min(parsed.chapters.length - 1, Math.max(0, anchor.chapterIndex));
      setChapterIndex(clamped);
      if (typeof anchor.scrollRatio === "number") {
        pendingScrollRatioRef.current = anchor.scrollRatio;
      }
      if (typeof anchor.pageIndex === "number") {
        pendingPageModeRef.current = Math.max(0, anchor.pageIndex);
      }
    } else {
      setChapterIndex(0);
      setPageIndex(0);
    }
  }, [book.id, initialLocation, parsed.chapters.length]);

  // Measure paginated viewport container.
  useEffect(() => {
    if (!isPaginated) return;
    const host = paginatedHostRef.current;
    if (!host) return;
    const updateSize = () => {
      const rect = host.getBoundingClientRect();
      setViewportSize({
        width: Math.max(240, Math.floor(rect.width)),
        height: Math.max(240, Math.floor(rect.height)),
      });
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(host);
    return () => observer.disconnect();
  }, [isPaginated]);

  const currentChapter: TxtChapter | null = parsed.chapters[chapterIndex] ?? null;

  const { fullText: chapterFullText, ranges: paragraphRanges } = useMemo(() => {
    if (!currentChapter) return { fullText: "", ranges: [] as ParagraphRange[] };
    return buildChapterParagraphs(currentChapter);
  }, [currentChapter]);

  // Full-book search hits.
  const searchHits = useMemo<TxtSearchHit[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: TxtSearchHit[] = [];
    for (const ch of parsed.chapters) {
      const joined = ch.paragraphs.join("\n").toLowerCase();
      let cursor = 0;
      while (cursor < joined.length) {
        const idx = joined.indexOf(q, cursor);
        if (idx === -1) break;
        hits.push({ chapterIndex: ch.index, start: idx, end: idx + q.length });
        cursor = idx + Math.max(1, q.length);
      }
    }
    return hits;
  }, [parsed.chapters, searchQuery]);

  useEffect(() => {
    onSearchResultCount?.(searchHits.length);
  }, [onSearchResultCount, searchHits.length]);

  const activeSearchHit =
    searchHits.length > 0
      ? searchHits[((searchActiveIndex % searchHits.length) + searchHits.length) % searchHits.length]
      : null;

  useEffect(() => {
    if (!activeSearchHit) return;
    if (activeSearchHit.chapterIndex !== chapterIndex) {
      setChapterIndex(activeSearchHit.chapterIndex);
    }
  }, [activeSearchHit, chapterIndex]);

  // Handle jumpTarget.
  useEffect(() => {
    if (!jumpTarget || parsed.chapters.length === 0) return;
    if (lastConsumedJumpRef.current === jumpTarget.nonce) return;
    lastConsumedJumpRef.current = jumpTarget.nonce;

    const anchor = parseTxtAnchor(jumpTarget.loc);
    if (anchor) {
      pendingScrollRatioRef.current = null;
      pendingPageModeRef.current = null;
      const clamped = Math.min(parsed.chapters.length - 1, Math.max(0, anchor.chapterIndex));
      setChapterIndex(clamped);
      const targetChapter = parsed.chapters[clamped];
      if (targetChapter && (anchor.quote || typeof anchor.startOffset === "number")) {
        const { fullText } = buildChapterParagraphs(targetChapter);
        const resolved = resolveAnnotationRange(fullText, anchor, anchor.quote ?? "");
        if (resolved) {
          setFlashRange({
            chapterIndex: clamped,
            start: resolved.start,
            end: resolved.end,
            nonce: jumpTarget.nonce,
          });
        }
      } else if (typeof anchor.scrollRatio === "number") {
        pendingScrollRatioRef.current = anchor.scrollRatio;
      } else if (typeof anchor.pageIndex === "number") {
        pendingPageModeRef.current = anchor.pageIndex;
      } else {
        pendingScrollRatioRef.current = 0;
        pendingPageModeRef.current = "first";
      }
    }
    onJumpConsumed?.(jumpTarget.nonce);
  }, [jumpTarget, onJumpConsumed, parsed.chapters]);

  // Clear flash after animation finishes.
  useEffect(() => {
    if (!flashRange) return;
    const timer = window.setTimeout(() => setFlashRange(null), FLASH_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [flashRange]);

  const columnWidth = useMemo(() => {
    if (!isPaginated) return preferences.contentWidth;
    if (isSpread) {
      return Math.max(260, Math.floor((viewportSize.width - COLUMN_GAP * 3) / 2));
    }
    return Math.max(
      260,
      Math.min(preferences.contentWidth, Math.floor(viewportSize.width - COLUMN_GAP)),
    );
  }, [isPaginated, isSpread, preferences.contentWidth, viewportSize.width]);

  const pageStride = isSpread
    ? columnWidth * 2 + COLUMN_GAP * 2
    : columnWidth + COLUMN_GAP;

  const revealElementInView = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      if (isPaginated) {
        const contentEl = contentRef.current;
        if (!contentEl || pageStride <= 0) return;
        const contentRect = contentEl.getBoundingClientRect();
        const elRect = element.getBoundingClientRect();
        const offsetFromStart = elRect.left - contentRect.left;
        const targetPage = Math.max(0, Math.floor(offsetFromStart / pageStride));
        setPageIndex(targetPage);
      } else {
        element.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    },
    [isPaginated, pageStride],
  );

  const recomputePagination = useCallback(() => {
    if (!isPaginated || !contentRef.current || pageStride <= 0) {
      setPageCount(1);
      return;
    }
    const totalScrollWidth = contentRef.current.scrollWidth;
    const singleColumnStride = columnWidth + COLUMN_GAP;
    const totalColumns = Math.max(1, Math.round((totalScrollWidth + COLUMN_GAP) / singleColumnStride));
    const totalPages = Math.max(1, Math.ceil(totalColumns / columnsPerView));
    setPageCount(totalPages);

    const pending = pendingPageModeRef.current;
    if (pending !== null) {
      pendingPageModeRef.current = null;
      if (pending === "last") {
        setPageIndex(Math.max(0, totalPages - 1));
      } else if (pending === "first") {
        setPageIndex(0);
      } else {
        setPageIndex(Math.min(Math.max(0, totalPages - 1), Math.max(0, pending)));
      }
    } else {
      setPageIndex((prev) => Math.min(prev, Math.max(0, totalPages - 1)));
    }
  }, [columnWidth, columnsPerView, isPaginated, pageStride]);

  // Recompute pagination and scroll/flip to flash or active search match.
  useLayoutEffect(() => {
    recomputePagination();
    const frame = window.requestAnimationFrame(() => {
      recomputePagination();
      const contentEl = contentRef.current;
      if (!contentEl) return;

      const flashEl = contentEl.querySelector<HTMLElement>("[data-txt-flash='true']");
      if (flashEl) {
        revealElementInView(flashEl);
        return;
      }

      const activeSearchEl = contentEl.querySelector<HTMLElement>("[data-txt-search-active='true']");
      if (activeSearchEl) {
        revealElementInView(activeSearchEl);
        return;
      }

      if (!isPaginated && pendingScrollRatioRef.current !== null && scrollContainerRef.current) {
        const ratio = pendingScrollRatioRef.current;
        pendingScrollRatioRef.current = null;
        const container = scrollContainerRef.current;
        const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
        container.scrollTop = Math.round(maxScroll * Math.min(1, Math.max(0, ratio)));
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    activeSearchHit,
    chapterIndex,
    flashRange,
    isPaginated,
    preferences.contentWidth,
    preferences.fontSize,
    preferences.layoutMode,
    preferences.lineHeight,
    recomputePagination,
    revealElementInView,
    viewportSize.height,
    viewportSize.width,
  ]);

  const nativeHighlights = typeof Highlight !== "undefined" && typeof StaticRange !== "undefined"
    && typeof CSS !== "undefined" && Boolean(CSS.highlights);
  const chapterHits = useMemo(
    () => searchHits.filter((hit) => hit.chapterIndex === chapterIndex),
    [chapterIndex, searchHits],
  );
  // Passages cited by notes, resolved once per chapter render.
  const { citationSpans, citationGroups } = useMemo(() => {
    const spans: HighlightSpan[] = [];
    const groups = new Map<string, CitationGroupSeed>();
    for (const memo of backlinks) {
      for (const citation of memo.citations) {
        const anchor = parseTxtAnchor(citation.loc);
        if (!anchor || anchor.chapterIndex !== chapterIndex) continue;
        const range = resolveAnnotationRange(chapterFullText, anchor, citation.quote);
        if (!range) continue;
        const key = String(range.start);
        const existing = groups.get(key);
        if (existing) {
          if (!existing.notes.some((note) => note.memoId === memo.memoId)) {
            existing.notes.push({ memoId: memo.memoId, memoTitle: memo.title });
          }
          continue;
        }
        groups.set(key, {
          loc: citation.loc,
          quote: citation.quote.trim() || chapterFullText.slice(range.start, range.end),
          notes: [{ memoId: memo.memoId, memoTitle: memo.title }],
        });
        spans.push({ start: range.start, end: range.end, type: "citation", citationKey: key });
      }
    }
    return { citationSpans: spans, citationGroups: groups };
  }, [backlinks, chapterFullText, chapterIndex]);
  citationGroupsRef.current = citationGroups;

  // Keep a DOM anchor for navigation, but avoid thousands of marks for common words.
  const chapterSpans = useMemo<HighlightSpan[]>(() => {
    const spans: HighlightSpan[] = [];
    for (const ann of annotations) {
      if (ann.kind === "bookmark") continue;
      const anchor = parseTxtAnchor(ann.anchor);
      if (anchor?.chapterIndex !== chapterIndex) continue;
      const range = resolveAnnotationRange(chapterFullText, anchor, ann.quote);
      if (range) {
        spans.push({ start: range.start, end: range.end, type: "annotation", annotation: ann });
      }
    }
    for (const hit of chapterHits) {
      if (nativeHighlights && hit !== activeSearchHit) continue;
      const isActive =
        activeSearchHit?.chapterIndex === hit.chapterIndex &&
        activeSearchHit.start === hit.start;
      spans.push({
        start: hit.start,
        end: hit.end,
        type: "search",
        isActiveSearch: isActive,
      });
    }
    if (flashRange && flashRange.chapterIndex === chapterIndex) {
      spans.push({ start: flashRange.start, end: flashRange.end, type: "flash" });
    }
    // Citations never create a saved annotation, so they ride along as their own spans.
    spans.push(...citationSpans);
    return spans;
  }, [activeSearchHit, annotations, chapterFullText, chapterIndex, citationSpans, flashRange, chapterHits, nativeHighlights]);

  useLayoutEffect(() => {
    if (!nativeHighlights || !contentRef.current || !chapterHits.length) return;
    return highlightTxtHits(contentRef.current, chapterHits.filter((hit) => hit !== activeSearchHit));
  }, [activeSearchHit, chapterHits, chapterSpans, isPaginated, nativeHighlights]);

  const emitLocation = useCallback(() => {
    if (!currentChapter) return;
    const totalChapters = Math.max(1, parsed.chapters.length);
    let withinChapter = 0;
    if (isPaginated) {
      withinChapter = pageCount > 1 ? pageIndex / pageCount : 0;
    } else if (scrollContainerRef.current) {
      const el = scrollContainerRef.current;
      const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
      withinChapter = Math.min(1, Math.max(0, el.scrollTop / maxScroll));
    }
    const progressPercent = Math.min(
      100,
      Math.max(0, Math.round(((chapterIndex + withinChapter) / totalChapters) * 1000) / 10),
    );
    const locationObj: TxtAnchor = {
      format: "txt",
      chapterIndex,
      ...(isPaginated ? { pageIndex } : { scrollRatio: Math.round(withinChapter * 1000) / 1000 }),
    };

    onLocationChange({
      progressPercent,
      currentLocation: JSON.stringify(locationObj),
      totalUnits: totalChapters,
      locationLabel: currentChapter.title,
      chapterIndex,
      snippet: currentChapter.paragraphs[0]?.slice(0, 140) ?? "",
    });
  }, [chapterIndex, currentChapter, isPaginated, onLocationChange, pageCount, pageIndex, parsed.chapters.length]);

  useEffect(() => {
    emitLocation();
  }, [chapterIndex, pageIndex, pageCount, emitLocation]);

  const goToChapter = useCallback(
    (nextIndex: number, targetPage: "first" | "last" = "first") => {
      const clamped = Math.min(parsed.chapters.length - 1, Math.max(0, nextIndex));
      setSelectionDraft(null);
      setEditingAnnotation(null);
      setCitationTarget(null);
      if (isPaginated) {
        pendingPageModeRef.current = targetPage;
      } else {
        pendingScrollRatioRef.current = 0;
      }
      setChapterIndex(clamped);
    },
    [isPaginated, parsed.chapters.length],
  );

  const goPrevPage = useCallback(() => {
    setSelectionDraft(null);
    setEditingAnnotation(null);
    if (pageIndex > 0) {
      setPageIndex((prev) => Math.max(0, prev - 1));
    } else if (chapterIndex > 0) {
      goToChapter(chapterIndex - 1, "last");
    }
  }, [chapterIndex, goToChapter, pageIndex]);

  const goNextPage = useCallback(() => {
    setSelectionDraft(null);
    setEditingAnnotation(null);
    if (pageIndex + 1 < pageCount) {
      setPageIndex((prev) => Math.min(pageCount - 1, prev + 1));
    } else if (chapterIndex + 1 < parsed.chapters.length) {
      goToChapter(chapterIndex + 1, "first");
    }
  }, [chapterIndex, goToChapter, pageCount, pageIndex, parsed.chapters.length]);

  useEffect(() => {
    if (!isPaginated) return;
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
        goPrevPage();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNextPage();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [goNextPage, goPrevPage, isPaginated]);

  // Throttled wheel page turning in paginated/spread modes.
  useEffect(() => {
    if (!isPaginated) return;
    const host = paginatedHostRef.current;
    if (!host) return;
    const handleWheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (Math.abs(delta) < WHEEL_TURN_DELTA_THRESHOLD) return;
      event.preventDefault();
      const now = Date.now();
      if (now - lastWheelTurnRef.current < WHEEL_TURN_THROTTLE_MS) return;
      lastWheelTurnRef.current = now;
      if (delta > 0) goNextPage();
      else goPrevPage();
    };
    host.addEventListener("wheel", handleWheel, { passive: false });
    return () => host.removeEventListener("wheel", handleWheel);
  }, [goNextPage, goPrevPage, isPaginated]);

  const handleMouseUp = () => {
    const contentEl = contentRef.current;
    if (!contentEl || !currentChapter) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!contentEl.contains(range.commonAncestorContainer)) return;

    const quote = sel.toString().replace(/\s+/g, " ").trim();
    if (!quote) return;

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const startParaEl =
      (range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement
      )?.closest<HTMLElement>("[data-para-start]") ?? null;
    const endParaEl =
      (range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as HTMLElement)
        : range.endContainer.parentElement
      )?.closest<HTMLElement>("[data-para-start]") ?? null;

    let startOffset: number | undefined;
    let endOffset: number | undefined;
    if (startParaEl && endParaEl) {
      const startBase = Number(startParaEl.dataset.paraStart);
      const endBase = Number(endParaEl.dataset.paraStart);
      if (Number.isFinite(startBase) && Number.isFinite(endBase)) {
        startOffset = startBase + computeOffsetInParagraph(startParaEl, range.startContainer, range.startOffset);
        endOffset = endBase + computeOffsetInParagraph(endParaEl, range.endContainer, range.endOffset);
      }
    }

    const anchor: TxtAnchor = {
      format: "txt",
      chapterIndex,
      quote,
      ...(typeof startOffset === "number" && typeof endOffset === "number" && endOffset > startOffset
        ? { startOffset, endOffset }
        : {}),
    };

    setEditingAnnotation(null);
    setSelectionDraft({
      quote,
      anchor: JSON.stringify(anchor),
      locationLabel: currentChapter.title,
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    });
  };

  const renderParagraphContent = (para: ParagraphRange): ReactNode => {
    const overlapping = chapterSpans.filter((s) => s.end > para.start && s.start < para.end);
    if (overlapping.length === 0) return para.text;

    const boundaries = new Set<number>([para.start, para.end]);
    for (const s of overlapping) {
      boundaries.add(Math.max(para.start, s.start));
      boundaries.add(Math.min(para.end, s.end));
    }
    const sorted = [...boundaries].sort((a, b) => a - b);

    const pieces: ReactNode[] = [];
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const segStart = sorted[i];
      const segEnd = sorted[i + 1];
      if (segStart >= segEnd) continue;
      const sliceText = para.text.slice(segStart - para.start, segEnd - para.start);
      const activeAtSeg = overlapping.filter((s) => s.start <= segStart && s.end >= segEnd);

      if (activeAtSeg.length === 0) {
        pieces.push(sliceText);
        continue;
      }

      const annSpan = activeAtSeg.find((s) => s.type === "annotation" && s.annotation);
      const searchSpan = activeAtSeg.find((s) => s.type === "search");
      const citeSpan = activeAtSeg.find((s) => s.type === "citation");
      const hasFlash = activeAtSeg.some((s) => s.type === "flash");

      const style: React.CSSProperties = {
        color: "inherit",
        ...(annSpan?.annotation
          ? getBookAnnotationMarkStyle(annSpan.annotation.kind, annSpan.annotation.color)
          : {}),
      };
      // A cited passage keeps its own underline, whether or not it is also highlighted.
      const citationStyle = getBookCitationUnderlineStyle();
      if (citeSpan) {
        Object.assign(style, annSpan ? { borderBottom: citationStyle.borderBottom } : citationStyle);
      }
      if (searchSpan) {
        style.backgroundColor = searchSpan.isActiveSearch
          ? "rgba(234, 152, 46, 0.55)"
          : "rgba(234, 196, 98, 0.32)";
        if (searchSpan.isActiveSearch) {
          style.outline = "1.5px solid rgba(202, 120, 22, 0.85)";
        }
      }
      if (hasFlash && !annSpan) {
        style.backgroundColor = BOOK_ANNOTATION_SWATCHES.amber.flashGlow;
      }

      const ann = annSpan?.annotation;
      const citationSeed = citeSpan?.citationKey
        ? citationGroupsRef.current.get(citeSpan.citationKey)
        : undefined;
      pieces.push(
        <mark
          key={`${para.index}-${segStart}`}
          data-txt-flash={hasFlash ? "true" : undefined}
          data-txt-search-active={searchSpan?.isActiveSearch ? "true" : undefined}
          data-txt-citation={citeSpan ? citeSpan.citationKey : undefined}
          onClick={
            citationSeed
              ? (event) => {
                  const sel = window.getSelection();
                  if (sel && !sel.isCollapsed) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  setSelectionDraft(null);
                  setEditingAnnotation(null);
                  setCitationTarget({
                    ...citationSeed,
                    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
                  });
                }
              : ann
                ? (event) => {
                    const sel = window.getSelection();
                    if (sel && !sel.isCollapsed) return;
                    const rect = event.currentTarget.getBoundingClientRect();
                    setSelectionDraft(null);
                    setEditingAnnotation({
                      annotation: ann,
                      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
                    });
                  }
                : undefined
          }
          style={style}
          className={cn(
            "rounded-xs",
            (ann || citationSeed) && "cursor-pointer",
            hasFlash && "edgeever-txt-flash",
          )}
        >
          {sliceText}
        </mark>,
      );
    }
    return pieces;
  };

  const clearSelectionMenu = useCallback(() => {
    setSelectionDraft(null);
    setEditingAnnotation(null);
  }, []);

  if (!currentChapter) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-slate-400">
        {t("bookshelf.emptyToc")}
      </div>
    );
  }

  const bodyStyle: React.CSSProperties = {
    fontSize: `${preferences.fontSize}px`,
    lineHeight: preferences.lineHeight,
  };

  const hasPrevChapter = chapterIndex > 0;
  const hasNextChapter = chapterIndex + 1 < parsed.chapters.length;

  const chapterBody = (
    <>
      <h1 className="mb-6 text-[1.35em] font-semibold leading-snug text-slate-900">
        {currentChapter.title}
      </h1>
      {paragraphRanges.map((para) => (
        <p
          key={para.index}
          data-para-start={para.start}
          className="mb-[0.85em] indent-[2em] text-justify"
        >
          {renderParagraphContent(para)}
        </p>
      ))}
    </>
  );

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col bg-[var(--workspace-editor)] text-slate-800">
      <style>{`
        ::highlight(edgeever-txt-match) { background-color: rgba(234, 196, 98, 0.32); }
        .edgeever-txt-flash {
          animation: edgeever-txt-flash-pulse 1.8s ease-out;
          box-shadow: 0 0 0 4px rgba(232, 185, 92, 0.48);
        }
        @keyframes edgeever-txt-flash-pulse {
          0% { box-shadow: 0 0 0 6px rgba(232, 185, 92, 0.78); }
          45% { box-shadow: 0 0 0 4px rgba(232, 185, 92, 0.45); }
          100% { box-shadow: 0 0 0 0 rgba(232, 185, 92, 0); }
        }
      `}</style>

      {isPaginated ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            ref={paginatedHostRef}
            className="relative min-h-0 flex-1 overflow-hidden px-6 py-6"
          >
            {isSpread ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-6 left-1/2 w-px -translate-x-1/2 bg-[var(--workspace-divider)] opacity-70"
              />
            ) : null}
            <div
              className="mx-auto h-full overflow-hidden"
              style={{
                width: isSpread ? `${columnWidth * 2 + COLUMN_GAP}px` : `${columnWidth}px`,
              }}
            >
              <div
                ref={contentRef}
                onMouseUp={handleMouseUp}
                className="transition-transform duration-200 ease-out"
                style={{
                  ...bodyStyle,
                  height: `${Math.max(240, viewportSize.height - 48)}px`,
                  columnWidth: `${columnWidth}px`,
                  columnGap: `${COLUMN_GAP}px`,
                  columnFill: "auto",
                  transform: `translateX(-${pageIndex * pageStride}px)`,
                }}
              >
                {chapterBody}
              </div>
            </div>
          </div>

          <div className="flex h-10 shrink-0 items-center justify-between border-t border-[var(--workspace-divider)] px-4 text-xs text-slate-500">
            <button
              type="button"
              onClick={goPrevPage}
              disabled={pageIndex === 0 && !hasPrevChapter}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900 disabled:opacity-35"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>{t("bookshelf.prevPage")}</span>
            </button>
            <div className="flex min-w-0 items-center gap-2">
              <span className="max-w-[20rem] truncate">{currentChapter.title}</span>
              <span className="shrink-0 tabular-nums opacity-75">
                {pageIndex + 1} / {pageCount}
              </span>
            </div>
            <button
              type="button"
              onClick={goNextPage}
              disabled={pageIndex + 1 >= pageCount && !hasNextChapter}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900 disabled:opacity-35"
            >
              <span>{t("bookshelf.nextPage")}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onScroll={emitLocation}
          className="min-h-0 flex-1 overflow-y-auto px-6 py-8 sm:px-10"
        >
          <article
            className="mx-auto w-full"
            style={{ maxWidth: `${preferences.contentWidth}px` }}
          >
            <div ref={contentRef} onMouseUp={handleMouseUp} style={bodyStyle}>
              {chapterBody}
            </div>

            <footer className="mt-12 flex items-center justify-between border-t border-[var(--workspace-divider)] pt-6 text-xs text-slate-500">
              <button
                type="button"
                disabled={!hasPrevChapter}
                onClick={() => goToChapter(chapterIndex - 1, "first")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--workspace-divider)] px-3 py-1.5 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900 disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>{t("bookshelf.prevChapter")}</span>
              </button>
              <span className="tabular-nums opacity-70">
                {chapterIndex + 1} / {parsed.chapters.length}
              </span>
              <button
                type="button"
                disabled={!hasNextChapter}
                onClick={() => goToChapter(chapterIndex + 1, "first")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--workspace-divider)] px-3 py-1.5 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900 disabled:opacity-35"
              >
                <span>{t("bookshelf.nextChapter")}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </footer>
          </article>
        </div>
      )}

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
