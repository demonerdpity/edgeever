import type {
  BookAnnotation,
  BookAnnotationColor,
  BookBacklinkMemo,
  BookRecord,
} from "@edgeever/shared";
import { ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  BOOK_ANNOTATION_SWATCHES,
  getBookCitationUnderlineStyle,
  type BookUnciteRequest,
} from "@/lib/books/book-annotation-styles";
import type { BookReaderPreferences } from "@/lib/books/book-reader-preferences";
import {
  parseEpubBytes,
  type EpubChapter,
  type EpubTocItem,
  type ParsedEpub,
} from "@/lib/books/epub-parser";
import { BookCitationPopover, type BookCitationTarget } from "./BookCitationPopover";
import {
  BookSelectionMenu,
  getBookAnnotationMarkStyle,
  type BookMarkKind,
  type BookSelectionDraft,
  type BookSelectionRect,
} from "./BookSelectionMenu";
import type { BookTocNode } from "./BookSidebarPane";

export interface EpubAnchor {
  format: "epub";
  chapterIndex: number;
  quote?: string;
  textPrefix?: string;
  textSuffix?: string;
  startOffset?: number;
  endOffset?: number;
  scrollRatio?: number;
  pageIndex?: number;
  fragment?: string;
}

export interface ReaderLocationReport {
  progressPercent: number;
  currentLocation: string;
  totalUnits: number;
  locationLabel: string;
  chapterIndex?: number;
  pageNumber?: number;
  snippet: string;
}

export interface EpubReaderViewProps {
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

interface TextSegment {
  node: Text;
  start: number;
  end: number;
}

interface SearchHit {
  chapterIndex: number;
  matchInChapter: number;
  start: number;
  end: number;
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

const parseEpubAnchor = (raw: string | null | undefined): EpubAnchor | null => {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "chapterIndex" in parsed) {
      const obj = parsed as Partial<EpubAnchor>;
      if (typeof obj.chapterIndex === "number" && Number.isFinite(obj.chapterIndex)) {
        return {
          format: "epub",
          chapterIndex: Math.max(0, Math.floor(obj.chapterIndex)),
          quote: typeof obj.quote === "string" ? obj.quote : undefined,
          textPrefix: typeof obj.textPrefix === "string" ? obj.textPrefix : undefined,
          textSuffix: typeof obj.textSuffix === "string" ? obj.textSuffix : undefined,
          startOffset: typeof obj.startOffset === "number" ? obj.startOffset : undefined,
          endOffset: typeof obj.endOffset === "number" ? obj.endOffset : undefined,
          scrollRatio: typeof obj.scrollRatio === "number" ? obj.scrollRatio : undefined,
          pageIndex: typeof obj.pageIndex === "number" ? obj.pageIndex : undefined,
          fragment: typeof obj.fragment === "string" ? obj.fragment : undefined,
        };
      }
    }
  } catch {
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric >= 0) {
      return { format: "epub", chapterIndex: Math.floor(numeric) };
    }
  }
  return null;
};

const toTocNodes = (items: EpubTocItem[]): BookTocNode[] =>
  items.map((item) => ({
    id: item.id,
    label: item.label,
    chapterIndex: item.chapterIndex >= 0 ? item.chapterIndex : 0,
    fragment: item.fragment,
    location: JSON.stringify({
      format: "epub",
      chapterIndex: item.chapterIndex >= 0 ? item.chapterIndex : 0,
      ...(item.fragment ? { fragment: item.fragment } : {}),
    } satisfies EpubAnchor),
    children: item.children.length > 0 ? toTocNodes(item.children) : undefined,
  }));

const collectTextSegments = (root: HTMLElement): { fullText: string; segments: TextSegment[] } => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segments: TextSegment[] = [];
  let fullText = "";
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const value = textNode.nodeValue ?? "";
    if (value.length > 0) {
      const start = fullText.length;
      fullText += value;
      segments.push({ node: textNode, start, end: fullText.length });
    }
    current = walker.nextNode();
  }
  return { fullText, segments };
};

const computeNodeOffset = (
  segments: TextSegment[],
  targetNode: Node,
  targetOffset: number,
): number | null => {
  if (targetNode.nodeType === Node.TEXT_NODE) {
    for (const seg of segments) {
      if (seg.node === targetNode) {
        return seg.start + Math.min(targetOffset, seg.end - seg.start);
      }
    }
    return null;
  }
  // Element node: find first text node at or after child index.
  const child = targetNode.childNodes[targetOffset] ?? targetNode.childNodes[targetNode.childNodes.length - 1];
  if (!child) return null;
  for (const seg of segments) {
    if (child === seg.node || child.contains(seg.node)) {
      return seg.start;
    }
  }
  return null;
};

const findQuoteRange = (
  fullText: string,
  anchor: EpubAnchor,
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
    const slice = fullText.slice(anchor.startOffset, anchor.endOffset);
    if (!quote || slice.replace(/\s+/g, " ").trim() === quote.replace(/\s+/g, " ").trim()) {
      return { start: anchor.startOffset, end: anchor.endOffset };
    }
  }
  if (!quote) return null;

  // Prefer context match using prefix/suffix if available.
  let idx = fullText.indexOf(quote);
  if (idx !== -1 && anchor.textPrefix) {
    const candidates: number[] = [];
    let cursor = 0;
    while (cursor < fullText.length) {
      const found = fullText.indexOf(quote, cursor);
      if (found === -1) break;
      candidates.push(found);
      cursor = found + 1;
    }
    const matched = candidates.find((pos) =>
      fullText.slice(Math.max(0, pos - anchor.textPrefix!.length - 8), pos).includes(anchor.textPrefix!),
    );
    if (matched !== undefined) idx = matched;
  }
  if (idx !== -1) {
    return { start: idx, end: idx + quote.length };
  }

  // Whitespace-tolerant match across newlines/tags.
  const escaped = quote
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  try {
    const regex = new RegExp(escaped, "i");
    const match = regex.exec(fullText);
    if (match && match.index !== undefined) {
      return { start: match.index, end: match.index + match[0].length };
    }
  } catch {
    // Ignore malformed regex from extreme quotes.
  }
  return null;
};

const wrapRangeInDom = (
  root: HTMLElement,
  start: number,
  end: number,
  createMark: () => HTMLElement,
): HTMLElement | null => {
  const { segments } = collectTextSegments(root);
  let firstCreated: HTMLElement | null = null;
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i];
    const overlapStart = Math.max(seg.start, start);
    const overlapEnd = Math.min(seg.end, end);
    if (overlapStart >= overlapEnd) continue;

    const localStart = overlapStart - seg.start;
    const localEnd = overlapEnd - seg.start;
    let targetNode = seg.node;
    if (localEnd < targetNode.length) {
      targetNode.splitText(localEnd);
    }
    if (localStart > 0) {
      targetNode = targetNode.splitText(localStart);
    }
    const mark = createMark();
    targetNode.parentNode?.insertBefore(mark, targetNode);
    mark.appendChild(targetNode);
    firstCreated = mark;
  }
  return firstCreated;
};

const applyCssProperties = (el: HTMLElement, styles: React.CSSProperties) => {
  for (const [key, value] of Object.entries(styles)) {
    if (value === undefined || value === null) continue;
    (el.style as unknown as Record<string, string>)[key] = String(value);
  }
};

export const EpubReaderView = ({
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
}: EpubReaderViewProps) => {
  const { t } = useTranslation();
  const [parsed, setParsed] = useState<ParsedEpub | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [selectionDraft, setSelectionDraft] = useState<BookSelectionDraft | null>(null);
  const [editingAnnotation, setEditingAnnotation] = useState<{
    annotation: BookAnnotation;
    rect: BookSelectionRect;
  } | null>(null);
  const [footnotePopover, setFootnotePopover] = useState<{
    text: string;
    rect: BookSelectionRect;
  } | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const [flashRequest, setFlashRequest] = useState<{
    anchor: EpubAnchor;
    nonce: number;
  } | null>(null);
  const [citationTarget, setCitationTarget] = useState<BookCitationTarget | null>(null);
  const citationGroupsRef = useRef<Map<string, CitationGroupSeed>>(new Map());

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const paginatedHostRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollRatioRef = useRef<number | null>(null);
  const pendingPageModeRef = useRef<"first" | "last" | number | null>(null);
  const pendingFragmentRef = useRef<string | null>(null);
  const restoredBookRef = useRef<string | null>(null);
  const lastConsumedJumpRef = useRef<number | null>(null);
  const lastWheelTurnRef = useRef(0);

  const isPaginated = preferences.layoutMode !== "scroll";
  const isSpread = preferences.layoutMode === "spread" && viewportSize.width >= 760;
  const columnsPerView = isSpread ? 2 : 1;

  // Parse EPUB binary.
  useEffect(() => {
    let cancelled = false;
    let loaded: ParsedEpub | null = null;
    setParseError(null);
    setParsed(null);

    void parseEpubBytes(bytes)
      .then((result) => {
        if (cancelled) {
          result.revokeUrls();
          return;
        }
        loaded = result;
        setParsed(result);
        onTocReady(toTocNodes(result.toc));
      })
      .catch(() => {
        if (!cancelled) {
          setParseError(t("bookshelf.loadFailed"));
        }
      });

    return () => {
      cancelled = true;
      loaded?.revokeUrls();
    };
  }, [bytes, onTocReady, t]);

  // Restore initial reading location once book is parsed.
  useEffect(() => {
    if (!parsed || parsed.chapters.length === 0) return;
    if (restoredBookRef.current === book.id) return;
    restoredBookRef.current = book.id;

    const anchor = parseEpubAnchor(initialLocation);
    if (anchor) {
      const clamped = Math.min(parsed.chapters.length - 1, Math.max(0, anchor.chapterIndex));
      setChapterIndex(clamped);
      if (typeof anchor.scrollRatio === "number") {
        pendingScrollRatioRef.current = anchor.scrollRatio;
      }
      if (typeof anchor.pageIndex === "number") {
        pendingPageModeRef.current = Math.max(0, anchor.pageIndex);
      }
      if (anchor.fragment) {
        pendingFragmentRef.current = anchor.fragment;
      }
    } else {
      setChapterIndex(0);
      setPageIndex(0);
    }
  }, [book.id, initialLocation, parsed]);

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
  }, [isPaginated, parsed]);

  const currentChapter: EpubChapter | null = parsed?.chapters[chapterIndex] ?? null;

  const allFootnotes = useMemo(() => {
    const map: Record<string, string> = {};
    if (!parsed) return map;
    for (const ch of parsed.chapters) {
      Object.assign(map, ch.footnotes);
    }
    return map;
  }, [parsed]);

  const chapterAnnotations = useMemo(() => {
    return annotations.filter((ann) => {
      if (ann.kind === "bookmark") return false;
      const parsedAnchor = parseEpubAnchor(ann.anchor);
      return parsedAnchor?.chapterIndex === chapterIndex;
    });
  }, [annotations, chapterIndex]);

  const chapterCitations = useMemo(() => {
    const items: Array<{
      memoId: string;
      memoTitle: string;
      anchor: EpubAnchor;
      loc: string | null;
      quote: string;
    }> = [];
    for (const memo of backlinks) {
      for (const citation of memo.citations) {
        const anchor = parseEpubAnchor(citation.loc);
        if (!anchor || anchor.chapterIndex !== chapterIndex) continue;
        items.push({
          memoId: memo.memoId,
          memoTitle: memo.title,
          anchor,
          loc: citation.loc,
          quote: citation.quote,
        });
      }
    }
    return items;
  }, [backlinks, chapterIndex]);

  // Compute full-book search matches.
  const searchHits = useMemo<SearchHit[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !parsed) return [];
    const hits: SearchHit[] = [];
    for (const ch of parsed.chapters) {
      const lower = ch.text.toLowerCase();
      let cursor = 0;
      let matchInChapter = 0;
      while (cursor < lower.length) {
        const idx = lower.indexOf(q, cursor);
        if (idx === -1) break;
        hits.push({
          chapterIndex: ch.index,
          matchInChapter,
          start: idx,
          end: idx + q.length,
        });
        matchInChapter += 1;
        cursor = idx + Math.max(1, q.length);
      }
    }
    return hits;
  }, [parsed, searchQuery]);

  useEffect(() => {
    onSearchResultCount?.(searchHits.length);
  }, [onSearchResultCount, searchHits.length]);

  const activeSearchHit =
    searchHits.length > 0
      ? searchHits[((searchActiveIndex % searchHits.length) + searchHits.length) % searchHits.length]
      : null;

  // Navigate to active search hit chapter.
  useEffect(() => {
    if (!activeSearchHit) return;
    if (activeSearchHit.chapterIndex !== chapterIndex) {
      setChapterIndex(activeSearchHit.chapterIndex);
    }
  }, [activeSearchHit, chapterIndex]);

  // Handle external/sidebar jumpTarget.
  useEffect(() => {
    if (!jumpTarget || !parsed || parsed.chapters.length === 0) return;
    if (lastConsumedJumpRef.current === jumpTarget.nonce) return;
    lastConsumedJumpRef.current = jumpTarget.nonce;

    const anchor = parseEpubAnchor(jumpTarget.loc);
    if (anchor) {
      pendingScrollRatioRef.current = null;
      pendingPageModeRef.current = null;
      pendingFragmentRef.current = null;
      const clamped = Math.min(parsed.chapters.length - 1, Math.max(0, anchor.chapterIndex));
      setChapterIndex(clamped);
      if (anchor.fragment) {
        pendingFragmentRef.current = anchor.fragment;
      }
      if (anchor.quote || typeof anchor.startOffset === "number") {
        setFlashRequest({ anchor, nonce: jumpTarget.nonce });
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
  }, [jumpTarget, onJumpConsumed, parsed]);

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
        const offsetFromContentStart = elRect.left - contentRect.left;
        const targetPage = Math.max(0, Math.floor(offsetFromContentStart / pageStride));
        setPageIndex(targetPage);
      } else {
        element.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    },
    [isPaginated, pageStride],
  );

  // Recalculate page count after chapter content or layout metrics change.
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

  // Render sanitized chapter HTML + apply annotation marks, search marks, and flash jumps.
  useLayoutEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl || !currentChapter) return;

    contentEl.innerHTML = currentChapter.html;

    const { fullText } = collectTextSegments(contentEl);

    // 1. Apply search highlights first (non-intrusive amber tint) or after annotations.
    const q = searchQuery.trim().toLowerCase();
    let activeSearchEl: HTMLElement | null = null;
    if (q) {
      const lower = fullText.toLowerCase();
      let cursor = 0;
      let localIdx = 0;
      const ranges: Array<{ start: number; end: number; idx: number }> = [];
      while (cursor < lower.length) {
        const found = lower.indexOf(q, cursor);
        if (found === -1) break;
        ranges.push({ start: found, end: found + q.length, idx: localIdx });
        localIdx += 1;
        cursor = found + Math.max(1, q.length);
      }
      for (let i = ranges.length - 1; i >= 0; i -= 1) {
        const r = ranges[i];
        const isCurrent =
          activeSearchHit?.chapterIndex === currentChapter.index &&
          activeSearchHit.matchInChapter === r.idx;
        const created = wrapRangeInDom(contentEl, r.start, r.end, () => {
          const mark = document.createElement("mark");
          mark.dataset.bookSearchMatch = String(r.idx);
          mark.style.backgroundColor = isCurrent
            ? "rgba(234, 152, 46, 0.55)"
            : "rgba(234, 196, 98, 0.30)";
          mark.style.color = "inherit";
          mark.style.borderRadius = "2px";
          if (isCurrent) {
            mark.style.outline = "1.5px solid rgba(202, 120, 22, 0.85)";
          }
          return mark;
        });
        if (isCurrent && created) {
          activeSearchEl = created;
        }
      }
    }

    // 2. Apply user highlight / underline / wavy annotations.
    let flashEl: HTMLElement | null = null;
    const { fullText: textAfterSearch } = collectTextSegments(contentEl);
    for (const ann of chapterAnnotations) {
      const parsedAnchor = parseEpubAnchor(ann.anchor);
      if (!parsedAnchor) continue;
      const range = findQuoteRange(textAfterSearch, parsedAnchor, ann.quote);
      if (!range) continue;

      const styles = getBookAnnotationMarkStyle(ann.kind, ann.color);
      const created = wrapRangeInDom(contentEl, range.start, range.end, () => {
        const mark = document.createElement("mark");
        mark.dataset.bookAnnotationId = ann.id;
        mark.style.color = "inherit";
        mark.style.cursor = "pointer";
        applyCssProperties(mark, styles);
        return mark;
      });

      if (
        flashRequest &&
        flashRequest.anchor.chapterIndex === currentChapter.index &&
        ((flashRequest.anchor.quote && flashRequest.anchor.quote === ann.quote) ||
          (typeof flashRequest.anchor.startOffset === "number" &&
            flashRequest.anchor.startOffset === parsedAnchor.startOffset))
      ) {
        flashEl = created;
      }
    }

    // 3. Underline passages a note cites, whether or not they carry an annotation.
    citationGroupsRef.current = new Map();
    if (chapterCitations.length > 0) {
      const { fullText: textAfterAnnotations } = collectTextSegments(contentEl);
      const groups = citationGroupsRef.current;
      for (const citation of chapterCitations) {
        const range = findQuoteRange(textAfterAnnotations, citation.anchor, citation.quote);
        if (!range) continue;
        const key = String(range.start);
        const existing = groups.get(key);
        if (existing) {
          if (!existing.notes.some((note) => note.memoId === citation.memoId)) {
            existing.notes.push({ memoId: citation.memoId, memoTitle: citation.memoTitle });
          }
          continue;
        }
        groups.set(key, {
          loc: citation.loc,
          quote: citation.quote.trim() || textAfterAnnotations.slice(range.start, range.end),
          notes: [{ memoId: citation.memoId, memoTitle: citation.memoTitle }],
        });
        wrapRangeInDom(contentEl, range.start, range.end, () => {
          const mark = document.createElement("mark");
          mark.dataset.bookCitationKey = key;
          mark.style.color = "inherit";
          mark.style.cursor = "pointer";
          applyCssProperties(mark, getBookCitationUnderlineStyle());
          return mark;
        });
      }
    }

    // 4. If flashRequest wasn't matched to an existing annotation (e.g. note citation link), locate directly.
    if (
      !flashEl &&
      flashRequest &&
      flashRequest.anchor.chapterIndex === currentChapter.index &&
      (flashRequest.anchor.quote || typeof flashRequest.anchor.startOffset === "number")
    ) {
      const { fullText: currentText } = collectTextSegments(contentEl);
      const range = findQuoteRange(currentText, flashRequest.anchor, flashRequest.anchor.quote ?? "");
      if (range) {
        flashEl = wrapRangeInDom(contentEl, range.start, range.end, () => {
          const mark = document.createElement("mark");
          mark.style.color = "inherit";
          mark.style.borderRadius = "3px";
          mark.style.backgroundColor = BOOK_ANNOTATION_SWATCHES.amber.flashGlow;
          return mark;
        });
      }
    }

    recomputePagination();

    // Recompute pagination once chapter images finish loading.
    const images = Array.from(contentEl.querySelectorAll("img"));
    const handleImageLoad = () => {
      recomputePagination();
    };
    for (const img of images) {
      if (!img.complete) {
        img.addEventListener("load", handleImageLoad);
        img.addEventListener("error", handleImageLoad);
      }
    }

    // Handle pending fragment or scroll ratio or flash target.
    const frame = window.requestAnimationFrame(() => {
      recomputePagination();

      if (flashEl) {
        flashEl.classList.add("edgeever-book-flash");
        revealElementInView(flashEl);
        window.setTimeout(() => {
          flashEl?.classList.remove("edgeever-book-flash");
        }, FLASH_DURATION_MS);
        setFlashRequest(null);
        return;
      }

      if (activeSearchEl) {
        revealElementInView(activeSearchEl);
        return;
      }

      if (pendingFragmentRef.current) {
        const frag = pendingFragmentRef.current;
        pendingFragmentRef.current = null;
        const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(frag)
          : frag.replace(/"/g, '\\"');
        const target = contentEl.querySelector<HTMLElement>(`[id="${escaped}"]`);
        if (target) {
          revealElementInView(target);
          return;
        }
      }

      if (!isPaginated && pendingScrollRatioRef.current !== null && scrollContainerRef.current) {
        const ratio = pendingScrollRatioRef.current;
        pendingScrollRatioRef.current = null;
        const container = scrollContainerRef.current;
        const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
        container.scrollTop = Math.round(maxScroll * Math.min(1, Math.max(0, ratio)));
      }
    });

    return () => {
      window.cancelAnimationFrame(frame);
      for (const img of images) {
        img.removeEventListener("load", handleImageLoad);
        img.removeEventListener("error", handleImageLoad);
      }
    };
  }, [
    activeSearchHit,
    chapterAnnotations,
    chapterCitations,
    currentChapter,
    flashRequest,
    isPaginated,
    preferences.contentWidth,
    preferences.fontSize,
    preferences.layoutMode,
    preferences.lineHeight,
    recomputePagination,
    revealElementInView,
    searchQuery,
    viewportSize.height,
    viewportSize.width,
  ]);

  // Report location and reading progress to parent.
  const emitLocation = useCallback(
    (scrollRatioOverride?: number) => {
      if (!parsed || !currentChapter) return;
      const totalChapters = Math.max(1, parsed.chapters.length);
      let withinChapter = 0;
      if (isPaginated) {
        withinChapter = pageCount > 1 ? pageIndex / pageCount : 0;
      } else if (typeof scrollRatioOverride === "number") {
        withinChapter = scrollRatioOverride;
      } else if (scrollContainerRef.current) {
        const el = scrollContainerRef.current;
        const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
        withinChapter = Math.min(1, Math.max(0, el.scrollTop / maxScroll));
      }

      const progressPercent = Math.min(
        100,
        Math.max(0, Math.round(((chapterIndex + withinChapter) / totalChapters) * 1000) / 10),
      );
      const locationObj: EpubAnchor = {
        format: "epub",
        chapterIndex,
        ...(isPaginated ? { pageIndex } : { scrollRatio: Math.round(withinChapter * 1000) / 1000 }),
      };

      onLocationChange({
        progressPercent,
        currentLocation: JSON.stringify(locationObj),
        totalUnits: totalChapters,
        locationLabel: currentChapter.title,
        chapterIndex,
        snippet: currentChapter.text.slice(0, 140),
      });
    },
    [chapterIndex, currentChapter, isPaginated, onLocationChange, pageCount, pageIndex, parsed],
  );

  useEffect(() => {
    emitLocation();
  }, [chapterIndex, pageIndex, pageCount, emitLocation]);

  const goToChapter = useCallback(
    (nextIndex: number, targetPage: "first" | "last" = "first") => {
      if (!parsed) return;
      const clamped = Math.min(parsed.chapters.length - 1, Math.max(0, nextIndex));
      setSelectionDraft(null);
      setEditingAnnotation(null);
      setFootnotePopover(null);
      setCitationTarget(null);
      if (isPaginated) {
        pendingPageModeRef.current = targetPage;
      } else {
        pendingScrollRatioRef.current = 0;
      }
      setChapterIndex(clamped);
    },
    [isPaginated, parsed],
  );

  const goPrevPage = useCallback(() => {
    if (!parsed) return;
    setSelectionDraft(null);
    setEditingAnnotation(null);
    setFootnotePopover(null);
    if (pageIndex > 0) {
      setPageIndex((prev) => Math.max(0, prev - 1));
    } else if (chapterIndex > 0) {
      goToChapter(chapterIndex - 1, "last");
    }
  }, [chapterIndex, goToChapter, pageIndex, parsed]);

  const goNextPage = useCallback(() => {
    if (!parsed) return;
    setSelectionDraft(null);
    setEditingAnnotation(null);
    setFootnotePopover(null);
    if (pageIndex + 1 < pageCount) {
      setPageIndex((prev) => Math.min(pageCount - 1, prev + 1));
    } else if (chapterIndex + 1 < parsed.chapters.length) {
      goToChapter(chapterIndex + 1, "first");
    }
  }, [chapterIndex, goToChapter, pageCount, pageIndex, parsed]);

  // Keyboard navigation in paginated/spread modes + Esc for lightbox/footnote.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (lightboxImage) {
          setLightboxImage(null);
          return;
        }
        if (footnotePopover) {
          setFootnotePopover(null);
          return;
        }
      }
      if (!isPaginated) return;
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
  }, [footnotePopover, goNextPage, goPrevPage, isPaginated, lightboxImage]);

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
  }, [goNextPage, goPrevPage, isPaginated, parsed]);

  const handleContentClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // 1. Image Lightbox.
    if (target.tagName === "IMG") {
      const img = target as HTMLImageElement;
      if (img.src) {
        setLightboxImage({ src: img.src, alt: img.alt || "" });
      }
      return;
    }

    // 2. Footnote or internal EPUB link.
    const anchorEl = target.closest("a");
    if (anchorEl) {
      const footnoteRef = anchorEl.getAttribute("data-footnote-ref")?.trim();
      const rawHref = anchorEl.getAttribute("href")?.trim() ?? "";
      const hashFragment = rawHref.startsWith("#") ? rawHref.slice(1) : "";
      const footnoteKey = footnoteRef || hashFragment;
      const footnoteText =
        (footnoteKey && currentChapter?.footnotes[footnoteKey]) ||
        (footnoteKey && allFootnotes[footnoteKey]) ||
        "";

      if (footnoteText) {
        event.preventDefault();
        const rect = anchorEl.getBoundingClientRect();
        setFootnotePopover({
          text: footnoteText,
          rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
        });
        return;
      }

      const epubHref = anchorEl.getAttribute("data-epub-href")?.trim();
      if (epubHref && parsed) {
        event.preventDefault();
        const [pathPart, fragmentPart] = epubHref.split("#");
        const targetIdx = parsed.chapters.findIndex(
          (ch) => ch.href.toLowerCase() === pathPart.toLowerCase(),
        );
        if (targetIdx >= 0) {
          if (fragmentPart) pendingFragmentRef.current = fragmentPart;
          if (targetIdx === chapterIndex && fragmentPart && contentRef.current) {
            const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
              ? CSS.escape(fragmentPart)
              : fragmentPart.replace(/"/g, '\\"');
            revealElementInView(contentRef.current.querySelector<HTMLElement>(`[id="${escaped}"]`));
          } else {
            goToChapter(targetIdx, "first");
          }
        }
        return;
      }
    }

    // 3. Click an already-cited passage to reach the notes that quote it.
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      const citationEl = target.closest<HTMLElement>("mark[data-book-citation-key]");
      const citationKey = citationEl?.dataset.bookCitationKey;
      const citationSeed = citationKey ? citationGroupsRef.current.get(citationKey) : undefined;
      if (citationEl && citationSeed) {
        const rect = citationEl.getBoundingClientRect();
        setSelectionDraft(null);
        setEditingAnnotation(null);
        setFootnotePopover(null);
        setCitationTarget({
          ...citationSeed,
          rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
        });
        return;
      }
    }

    // 4. Click existing highlight mark to edit/delete/cite.
    if (!sel || sel.isCollapsed) {
      const markEl = target.closest<HTMLElement>("mark[data-book-annotation-id]");
      const annId = markEl?.dataset.bookAnnotationId;
      if (annId && markEl) {
        const ann = annotations.find((item) => item.id === annId);
        if (ann) {
          const rect = markEl.getBoundingClientRect();
          setSelectionDraft(null);
          setEditingAnnotation({
            annotation: ann,
            rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
          });
          return;
        }
      }
    }

    setFootnotePopover(null);
  };

  const handleContentMouseUp = () => {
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

    const { fullText, segments } = collectTextSegments(contentEl);
    const startOffset = computeNodeOffset(segments, range.startContainer, range.startOffset);
    const endOffset = computeNodeOffset(segments, range.endContainer, range.endOffset);

    const anchorPayload: EpubAnchor = {
      format: "epub",
      chapterIndex,
      quote,
      ...(typeof startOffset === "number" && typeof endOffset === "number" && endOffset > startOffset
        ? {
            startOffset,
            endOffset,
            textPrefix: fullText.slice(Math.max(0, startOffset - 24), startOffset),
            textSuffix: fullText.slice(endOffset, Math.min(fullText.length, endOffset + 24)),
          }
        : {}),
    };

    setEditingAnnotation(null);
    setSelectionDraft({
      quote,
      anchor: JSON.stringify(anchorPayload),
      locationLabel: currentChapter.title,
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    });
  };

  const clearSelectionMenu = useCallback(() => {
    setSelectionDraft(null);
    setEditingAnnotation(null);
  }, []);

  if (parseError) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-rose-600 dark:text-rose-400">
        {parseError}
      </div>
    );
  }

  if (!parsed || !currentChapter) {
    return (
      <div className="flex h-full items-center justify-center gap-2 p-8 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>{t("bookshelf.loadingBook")}</span>
      </div>
    );
  }

  const chapterStyle: React.CSSProperties = {
    fontSize: `${preferences.fontSize}px`,
    lineHeight: preferences.lineHeight,
  };
  const paginatedColumnHeight = Math.max(240, viewportSize.height - 48);

  const hasPrevChapter = chapterIndex > 0;
  const hasNextChapter = chapterIndex + 1 < parsed.chapters.length;

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col bg-[var(--workspace-editor)] text-slate-800">
      <style>{`
        .edgeever-epub-content {
          color: inherit;
          word-break: break-word;
          overflow-wrap: anywhere;
        }
        .edgeever-epub-content h1,
        .edgeever-epub-content h2,
        .edgeever-epub-content h3,
        .edgeever-epub-content h4 {
          font-weight: 600;
          line-height: 1.35;
          margin-top: 1.4em;
          margin-bottom: 0.6em;
          break-after: avoid;
        }
        .edgeever-epub-content h1 { font-size: 1.55em; }
        .edgeever-epub-content h2 { font-size: 1.3em; }
        .edgeever-epub-content h3 { font-size: 1.12em; }
        .edgeever-epub-content p {
          margin: 0 0 0.9em;
          text-align: justify;
        }
        .edgeever-epub-content blockquote {
          margin: 1em 0;
          padding: 0.25em 0 0.25em 1em;
          border-left: 3px solid var(--workspace-divider);
          opacity: 0.88;
        }
        .edgeever-epub-content img {
          max-width: 100%;
          max-height: 70vh;
          height: auto;
          margin: 1em auto;
          display: block;
          border-radius: 6px;
          cursor: zoom-in;
          break-inside: avoid;
        }
        .edgeever-epub-content--paginated img {
          max-height: calc(var(--epub-column-height, 70vh) - 2rem);
          object-fit: contain;
        }
        .edgeever-epub-content figure {
          margin: 1.1em 0;
          text-align: center;
          break-inside: avoid;
        }
        .edgeever-epub-content figcaption {
          font-size: 0.85em;
          opacity: 0.72;
          margin-top: 0.4em;
        }
        .edgeever-epub-content a {
          color: inherit;
          text-decoration: underline;
          text-decoration-color: color-mix(in srgb, currentColor 38%, transparent);
          text-underline-offset: 3px;
        }
        .edgeever-epub-content a[data-footnote-ref] {
          font-size: 0.78em;
          vertical-align: super;
          padding: 0 2px;
          text-decoration: none;
          border-radius: 4px;
          background: color-mix(in srgb, currentColor 10%, transparent);
        }
        .edgeever-epub-content pre,
        .edgeever-epub-content code {
          font-family: var(--font-mono);
          font-size: 0.88em;
        }
        .edgeever-epub-content pre {
          padding: 0.8em 1em;
          border-radius: 8px;
          overflow-x: auto;
          border: 1px solid var(--workspace-divider);
          background: color-mix(in srgb, currentColor 4%, transparent);
        }
        .edgeever-epub-content table {
          width: 100%;
          border-collapse: collapse;
          margin: 1em 0;
          font-size: 0.9em;
        }
        .edgeever-epub-content th,
        .edgeever-epub-content td {
          border: 1px solid var(--workspace-divider);
          padding: 0.4em 0.6em;
        }
        .edgeever-epub-content hr {
          border: 0;
          border-top: 1px solid var(--workspace-divider);
          margin: 1.6em 0;
        }
        .edgeever-book-flash {
          animation: edgeever-book-flash-pulse 1.8s ease-out;
          box-shadow: 0 0 0 4px rgba(232, 185, 92, 0.45);
          border-radius: 3px;
        }
        @keyframes edgeever-book-flash-pulse {
          0% { box-shadow: 0 0 0 6px rgba(232, 185, 92, 0.75); }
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
                onClick={handleContentClick}
                onMouseUp={handleContentMouseUp}
                className="edgeever-epub-content edgeever-epub-content--paginated transition-transform duration-200 ease-out"
                style={{
                  ...chapterStyle,
                  ["--epub-column-height" as string]: `${paginatedColumnHeight}px`,
                  height: `${paginatedColumnHeight}px`,
                  columnWidth: `${columnWidth}px`,
                  columnGap: `${COLUMN_GAP}px`,
                  columnFill: "auto",
                  transform: `translateX(-${pageIndex * pageStride}px)`,
                }}
              />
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
          onScroll={() => emitLocation()}
          className="min-h-0 flex-1 overflow-y-auto px-6 py-8 sm:px-10"
        >
          <article
            className="mx-auto w-full"
            style={{ maxWidth: `${preferences.contentWidth}px` }}
          >
            <div
              ref={contentRef}
              onClick={handleContentClick}
              onMouseUp={handleContentMouseUp}
              className="edgeever-epub-content"
              style={chapterStyle}
            />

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

      {footnotePopover && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-label={t("bookshelf.footnote")}
              style={{
                left: Math.min(
                  Math.max(12, footnotePopover.rect.left - 120),
                  Math.max(12, window.innerWidth - 332),
                ),
                top: Math.min(
                  footnotePopover.rect.bottom + 8,
                  Math.max(12, window.innerHeight - 180),
                ),
              }}
              className="fixed z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] p-3 text-xs leading-relaxed text-slate-700 shadow-lg"
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="font-medium text-slate-500">
                  {t("bookshelf.footnote")}
                </span>
                <button
                  type="button"
                  onClick={() => setFootnotePopover(null)}
                  aria-label={t("common.close")}
                  className="flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-[var(--workspace-hover)] hover:text-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="max-h-48 overflow-y-auto whitespace-pre-wrap">{footnotePopover.text}</p>
            </div>,
            document.body,
          )
        : null}

      {lightboxImage && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("editor.imageViewer")}
              onClick={() => setLightboxImage(null)}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xs"
            >
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label={t("common.close")}
                className="fixed right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white transition hover:bg-black/70"
              >
                <X className="h-5 w-5" />
              </button>
              <img
                src={lightboxImage.src}
                alt={lightboxImage.alt}
                onClick={(event) => event.stopPropagation()}
                className="max-h-[90vh] max-w-[90vw] rounded-lg object-contain shadow-2xl"
              />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
};
