import type { BookAnnotation, BookAnnotationColor, BookRecord } from "@edgeever/shared";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileText,
  Loader2,
  Minus,
  PanelLeft,
  Plus,
  Search,
  Type,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { api, getDesktopSessionToken } from "@/lib/api";
import {
  getCachedBookDetail,
  getCachedBookFile,
  getMemoryCachedBookBytes,
  putCachedBookDetail,
  putCachedBookFile,
} from "@/lib/books/book-file-cache";
import { updateBookTabTitle } from "@/lib/editor-tabs-store";
import {
  useBookReaderPreferences,
  writeBookReaderPreferences,
  type BookReaderLayoutMode,
} from "@/lib/books/book-reader-preferences";
import { prefersChineseContent } from "@/lib/bilingual-content-locale";
import { cn } from "@/lib/utils";
import type { BookMarkKind } from "./BookSelectionMenu";
import { BookSidebarPane, type BookSidebarTab, type BookTocNode } from "./BookSidebarPane";
import type { ReaderLocationReport } from "./EpubReaderView";

// Each engine is a separate chunk: opening an EPUB or TXT must not pull in pdf.js.
const EpubReaderView = lazy(() =>
  import("./EpubReaderView").then((module) => ({ default: module.EpubReaderView })),
);
const PdfBookReaderView = lazy(() =>
  import("./PdfBookReaderView").then((module) => ({ default: module.PdfBookReaderView })),
);
const TxtReaderView = lazy(() =>
  import("./TxtReaderView").then((module) => ({ default: module.TxtReaderView })),
);

export interface BookReaderPaneProps {
  bookId: string;
  books?: BookRecord[];
  inSplitMode?: boolean;
  jumpTarget?: { loc: string; nonce: number } | null;
  onJumpConsumed?: (nonce: number) => void;
  onCiteToNote: (payload: {
    book: BookRecord;
    quote: string;
    locationLabel: string;
    loc: string;
  }) => void;
  onToggleSplitMode: () => void;
  onOpenBacklinkMemo?: (memoId: string) => void;
  onOpenBacklinkInSplit?: (memoId: string) => void;
  onSelectBook?: (book: BookRecord) => void;
  onBackToShelf?: () => void;
  /** Host element of the third desktop column; the sidebar renders into it via a portal. */
  sidebarPortalTargetId?: string | null;
  externalSidebarCollapsed?: boolean;
  onToggleExternalSidebar?: () => void;
  onRequestUncite?: (payload: {
    bookId: string;
    memoId: string;
    memoTitle?: string;
    loc: string | null;
    quote: string;
  }) => void;
}

const PROGRESS_SAVE_DEBOUNCE_MS = 1200;
const MIN_PDF_ZOOM = 0.5;
const MAX_PDF_ZOOM = 2.5;
const PDF_ZOOM_STEP = 0.25;

export const BookReaderPane = ({
  bookId,
  books,
  inSplitMode = false,
  jumpTarget = null,
  onJumpConsumed,
  onCiteToNote,
  onToggleSplitMode,
  onOpenBacklinkMemo,
  onOpenBacklinkInSplit,
  onSelectBook,
  onBackToShelf,
  sidebarPortalTargetId = null,
  externalSidebarCollapsed = false,
  onToggleExternalSidebar,
  onRequestUncite,
}: BookReaderPaneProps) => {
  const { t, i18n } = useTranslation();
  const preferZh = prefersChineseContent(i18n.resolvedLanguage ?? i18n.language);
  const preferences = useBookReaderPreferences();

  // The shelf list refreshes on its own; keep the latest copy without reloading the open book.
  const booksRef = useRef(books);
  useEffect(() => {
    booksRef.current = books;
  }, [books]);

  // The host column can commit after this pane, so look again on the next task.
  const [sidebarPortalTarget, setSidebarPortalTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const resolve = () => (sidebarPortalTargetId ? document.getElementById(sidebarPortalTargetId) : null);
    setSidebarPortalTarget(resolve());
    const timer = window.setTimeout(() => setSidebarPortalTarget(resolve()), 120);
    return () => window.clearTimeout(timer);
  }, [sidebarPortalTargetId]);

  const [book, setBook] = useState<BookRecord | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [annotations, setAnnotations] = useState<BookAnnotation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(!inSplitMode);
  const [requestedSidebarTab, setRequestedSidebarTab] = useState<{ tab: BookSidebarTab; nonce: number } | null>(null);
  const [toc, setToc] = useState<BookTocNode[]>([]);

  const backlinksQuery = useQuery({
    queryKey: ["book-backlinks", bookId],
    queryFn: () => api.listBookBacklinks(bookId),
    enabled: Boolean(bookId),
    staleTime: 15_000,
  });
  const backlinks = backlinksQuery.data?.memos ?? [];
  const [pdfZoom, setPdfZoom] = useState(1);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCount, setSearchCount] = useState(0);
  const [searchActiveIndex, setSearchActiveIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [localJump, setLocalJump] = useState<{ loc: string; nonce: number } | null>(null);
  const [locationState, setLocationState] = useState<ReaderLocationReport | null>(null);

  const pendingProgressRef = useRef<{
    bookId: string;
    progressPercent: number;
    currentLocation: string;
    totalUnits: number;
  } | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const lastSavedLocationRef = useRef<string | null>(null);
  const initialLocationRef = useRef<string | null>(null);

  const flushProgressSave = useCallback(() => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    const pending = pendingProgressRef.current;
    if (!pending) return;
    pendingProgressRef.current = null;
    if (pending.currentLocation === lastSavedLocationRef.current) return;
    lastSavedLocationRef.current = pending.currentLocation;

    void api
      .updateBook(pending.bookId, {
        progressPercent: pending.progressPercent,
        currentLocation: pending.currentLocation,
        totalUnits: pending.totalUnits,
        lastReadAt: new Date().toISOString(),
      })
      .catch(() => {
        // Ignore transient network errors when auto-saving progress.
      });
  }, []);

  // Load book metadata, annotations, and binary: memory, then IndexedDB, then network.
  // Nothing waits on `api.getBook`, so a known book paints before the round trip.
  useEffect(() => {
    let cancelled = false;
    let renderedHash: string | null = null;
    setLoading(true);
    setLoadError(null);
    setBytes(null);
    setToc([]);
    setLocationState(null);
    setSearchQuery("");
    setSearchCount(0);
    setSearchActiveIndex(0);
    setLocalJump(null);

    const applyBook = (nextBook: BookRecord) => {
      setBook(nextBook);
      updateBookTabTitle(nextBook.id, nextBook.title);
      initialLocationRef.current = nextBook.currentLocation;
      lastSavedLocationRef.current = nextBook.currentLocation;
    };

    const fetchBinary = async (fileHash: string) => {
      const token = getDesktopSessionToken();
      const response = await fetch(api.getBookFileUrl(bookId), {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const buffer = await response.arrayBuffer();
      if (cancelled) return;
      setBytes(new Uint8Array(buffer));
      setLoading(false);
      void putCachedBookFile({ bookId, fileHash, bytes: buffer });
    };

    void (async () => {
      const detailPromise = api.getBook(bookId).catch(() => null);
      try {
        let localBook = booksRef.current?.find((item) => item.id === bookId) ?? null;
        // Deep link: the persisted detail can paint the header before the network answers.
        if (!localBook) {
          const cachedDetail = await getCachedBookDetail(bookId);
          if (cancelled) return;
          if (cachedDetail) setAnnotations(cachedDetail.annotations);
          localBook = cachedDetail?.book ?? null;
        }
        if (localBook) applyBook(localBook);

        if (localBook) {
          const memoryBytes = getMemoryCachedBookBytes(bookId, localBook.fileHash);
          const cachedBytes = memoryBytes?.buffer ?? (await getCachedBookFile(bookId, localBook.fileHash));
          if (cancelled) return;
          if (cachedBytes) {
            setBytes(new Uint8Array(cachedBytes));
            setLoading(false);
            renderedHash = localBook.fileHash;
          }
        }

        const detail = await detailPromise;
        if (cancelled) return;
        if (!detail) {
          if (renderedHash) return;
          setLoadError(t("bookshelf.loadFailed"));
          setLoading(false);
          return;
        }
        applyBook(detail.book);
        setAnnotations(detail.annotations);
        void putCachedBookDetail(bookId, { book: detail.book, annotations: detail.annotations });

        // Only hit the network when nothing local matched, or the file changed remotely.
        if (renderedHash !== detail.book.fileHash) {
          await fetchBinary(detail.book.fileHash);
        }
      } catch {
        if (cancelled || renderedHash) return;
        setLoadError(t("bookshelf.loadFailed"));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      flushProgressSave();
    };
  }, [bookId, flushProgressSave, t]);

  // Ctrl+F / Cmd+F opens in-book search bar unless focus is in the right-side note editor.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        if (
          inSplitMode &&
          event.target instanceof Element &&
          event.target.closest(".ProseMirror, .edgeever-markdown-source-editor, [data-split-note-pane]")
        ) {
          return;
        }
        event.preventDefault();
        setSearchOpen(true);
        window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [inSplitMode]);

  const handleLocationChange = useCallback(
    (report: ReaderLocationReport) => {
      setLocationState(report);
      if (!book) return;
      if (report.currentLocation === lastSavedLocationRef.current) return;

      pendingProgressRef.current = {
        bookId: book.id,
        progressPercent: report.progressPercent,
        currentLocation: report.currentLocation,
        totalUnits: report.totalUnits,
      };
      if (progressTimerRef.current !== null) {
        window.clearTimeout(progressTimerRef.current);
      }
      progressTimerRef.current = window.setTimeout(
        flushProgressSave,
        PROGRESS_SAVE_DEBOUNCE_MS,
      );
    },
    [book, flushProgressSave],
  );

  // Clear any previous local sidebar jump whenever a new external note-to-book jump arrives.
  useEffect(() => {
    if (jumpTarget) setLocalJump(null);
  }, [jumpTarget]);

  const effectiveJumpTarget = localJump ?? jumpTarget;

  const handleJumpConsumed = useCallback(
    (nonce: number) => {
      if (localJump && localJump.nonce === nonce) {
        setLocalJump(null);
      }
      if (jumpTarget && jumpTarget.nonce === nonce) {
        onJumpConsumed?.(nonce);
      }
    },
    [jumpTarget, localJump, onJumpConsumed],
  );

  const triggerLocalJump = useCallback((loc: string) => {
    setLocalJump({ loc, nonce: Date.now() + Math.random() });
  }, []);

  // Bookmark for current chapter or page.
  const currentBookmark = useMemo(() => {
    if (!locationState) return null;
    return (
      annotations.find((ann) => {
        if (ann.kind !== "bookmark") return false;
        try {
          const parsed = JSON.parse(ann.anchor) as {
            chapterIndex?: number;
            page?: number;
          };
          if (
            typeof locationState.pageNumber === "number" &&
            parsed.page === locationState.pageNumber
          ) {
            return true;
          }
          if (
            typeof locationState.chapterIndex === "number" &&
            parsed.chapterIndex === locationState.chapterIndex
          ) {
            return true;
          }
        } catch {
          return ann.anchor === locationState.currentLocation;
        }
        return false;
      }) ?? null
    );
  }, [annotations, locationState]);

  const handleToggleBookmark = async () => {
    if (!book || !locationState) return;
    if (currentBookmark) {
      await api.deleteBookAnnotation(book.id, currentBookmark.id);
      setAnnotations((prev) => prev.filter((item) => item.id !== currentBookmark.id));
      return;
    }
    const { annotation } = await api.createBookAnnotation(book.id, {
      kind: "bookmark",
      color: "amber",
      quote: locationState.snippet,
      note: "",
      anchor: locationState.currentLocation,
      locationLabel: locationState.locationLabel,
    });
    setAnnotations((prev) => [annotation, ...prev]);
  };

  const handleCreateAnnotation = useCallback(
    async (payload: {
      kind: BookMarkKind;
      color: BookAnnotationColor;
      quote: string;
      note: string;
      anchor: string;
      locationLabel: string;
    }) => {
      if (!book) return;
      const { annotation } = await api.createBookAnnotation(book.id, payload);
      setAnnotations((prev) => [annotation, ...prev]);
    },
    [book],
  );

  const handleUpdateAnnotation = useCallback(
    async (
      annotation: BookAnnotation,
      patch: { kind?: BookMarkKind; color?: BookAnnotationColor; note?: string },
    ) => {
      if (!book) return;
      // Backend PATCH updates color/note/quote/locationLabel; changing kind recreates cleanly.
      if (patch.kind && patch.kind !== annotation.kind) {
        const { annotation: created } = await api.createBookAnnotation(book.id, {
          kind: patch.kind,
          color: patch.color ?? annotation.color,
          quote: annotation.quote,
          note: patch.note !== undefined ? patch.note : annotation.note,
          anchor: annotation.anchor,
          locationLabel: annotation.locationLabel,
        });
        await api.deleteBookAnnotation(book.id, annotation.id);
        setAnnotations((prev) =>
          prev.map((item) => (item.id === annotation.id ? created : item)),
        );
        return;
      }

      const { annotation: updated } = await api.updateBookAnnotation(
        book.id,
        annotation.id,
        {
          ...(patch.color ? { color: patch.color } : {}),
          ...(patch.note !== undefined ? { note: patch.note } : {}),
        },
      );
      setAnnotations((prev) =>
        prev.map((item) => (item.id === annotation.id ? updated : item)),
      );
    },
    [book],
  );

  const handleDeleteAnnotation = useCallback(
    async (annotationId: string) => {
      if (!book) return;
      await api.deleteBookAnnotation(book.id, annotationId);
      setAnnotations((prev) => prev.filter((item) => item.id !== annotationId));
    },
    [book],
  );

  const handleCite = useCallback(
    (payload: { quote: string; anchor: string; locationLabel: string }) => {
      if (!book) return;
      onCiteToNote({
        book,
        quote: payload.quote,
        locationLabel: payload.locationLabel,
        loc: payload.anchor,
      });
    },
    [book, onCiteToNote],
  );

  const handleCiteAnnotation = useCallback(
    (annotation: BookAnnotation) => {
      if (!book) return;
      onCiteToNote({
        book,
        quote: annotation.quote,
        locationLabel: annotation.locationLabel,
        loc: annotation.anchor,
      });
    },
    [book, onCiteToNote],
  );

  const handleMoveSearch = (delta: -1 | 1) => {
    if (searchCount === 0) return;
    setSearchActiveIndex((prev) => (prev + delta + searchCount) % searchCount);
  };

  const progressDisplay = Math.round(
    locationState?.progressPercent ?? book?.progressPercent ?? 0,
  );

  const layoutOptions: Array<{ mode: BookReaderLayoutMode; label: string }> = [
    { mode: "scroll", label: t("bookshelf.layoutScroll") },
    { mode: "paginated", label: t("bookshelf.layoutPaginated") },
    { mode: "spread", label: t("bookshelf.layoutSpread") },
  ];

  const isPdf = book?.format === "pdf";

  const readerFallback = (
    <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin" />
      <span>{t("bookshelf.loadingBook")}</span>
    </div>
  );

  const usesExternalSidebar = Boolean(onToggleExternalSidebar);
  const effectiveSidebarOpen = usesExternalSidebar ? !externalSidebarCollapsed : sidebarOpen;
  const toggleSidebar = () => {
    if (onToggleExternalSidebar) {
      onToggleExternalSidebar();
      return;
    }
    setSidebarOpen((prev) => !prev);
  };
  const closeSidebar = () => {
    if (onToggleExternalSidebar) {
      if (!externalSidebarCollapsed) onToggleExternalSidebar();
      return;
    }
    setSidebarOpen(false);
  };

  const sidebarPane =
    effectiveSidebarOpen && book ? (
      <BookSidebarPane
        book={book}
        books={books}
        toc={toc}
        currentChapterIndex={locationState?.chapterIndex}
        currentPage={locationState?.pageNumber}
        annotations={annotations}
        backlinks={backlinks}
        requestedTab={requestedSidebarTab}
        className={sidebarPortalTarget ? "w-full border-r-0 bg-transparent" : undefined}
        onNavigateToc={(node) => triggerLocalJump(node.location)}
        onJumpAnnotation={(ann) => triggerLocalJump(ann.anchor)}
        onJumpLocation={(loc) => triggerLocalJump(loc)}
        onCiteAnnotation={handleCiteAnnotation}
        onUpdateAnnotationNote={(ann, note) => handleUpdateAnnotation(ann, { note })}
        onDeleteAnnotation={handleDeleteAnnotation}
        onOpenBacklinkMemo={onOpenBacklinkMemo}
        onOpenBacklinkInSplit={onOpenBacklinkInSplit}
        onRequestUncite={onRequestUncite}
        onSelectBook={onSelectBook}
        onBackToShelf={onBackToShelf}
        onClose={closeSidebar}
      />
    ) : null;

  return (
    <section className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--workspace-editor)]">
      {/* Unified Reader Header — matches EditorPaneHeader single-row h-11 baseline */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--workspace-divider)] bg-[var(--workspace-editor)] px-2.5 sm:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {onBackToShelf ? (
            <button
              type="button"
              onClick={onBackToShelf}
              title={t("bookshelf.back")}
              aria-label={t("bookshelf.back")}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={toggleSidebar}
            title={t("bookshelf.toc")}
            aria-label={t("bookshelf.toc")}
            aria-pressed={effectiveSidebarOpen}
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900",
              effectiveSidebarOpen && "bg-[var(--workspace-selection)] text-slate-900",
            )}
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <h2 className="min-w-0 truncate text-sm font-medium text-slate-800">
            {book?.title ?? t("bookshelf.loadingBook")}
          </h2>

          {book ? (
            <span className="shrink-0 rounded-md bg-[var(--workspace-memo-list)] px-1.5 py-0.5 text-[11px] tabular-nums text-slate-500">
              {progressDisplay}%
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={!book || !locationState}
            onClick={() => void handleToggleBookmark()}
            title={currentBookmark ? t("bookshelf.removeBookmark") : t("bookshelf.addBookmark")}
            aria-label={currentBookmark ? t("bookshelf.removeBookmark") : t("bookshelf.addBookmark")}
            aria-pressed={Boolean(currentBookmark)}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900 disabled:opacity-40",
              currentBookmark && "text-amber-600 dark:text-amber-400",
            )}
          >
            <Bookmark
              className="h-4 w-4"
              fill={currentBookmark ? "currentColor" : "none"}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchOpen((prev) => {
                const next = !prev;
                if (next) {
                  window.requestAnimationFrame(() => searchInputRef.current?.focus());
                } else {
                  setSearchQuery("");
                }
                return next;
              });
            }}
            title={t("bookshelf.searchInBook")}
            aria-label={t("bookshelf.searchInBook")}
            aria-pressed={searchOpen}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900",
              searchOpen && "bg-[var(--workspace-selection)] text-slate-900",
            )}
          >
            <Search className="h-4 w-4" />
          </button>

          {/* Typography & Layout Settings Popover */}
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                title={t("bookshelf.typography")}
                aria-label={t("bookshelf.typography")}
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900"
              >
                <Type className="h-4 w-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="w-72 border-[var(--workspace-divider)] bg-[var(--workspace-editor)] p-3 text-xs text-slate-700"
            >
              <div className="space-y-3">
                <div>
                  <p className="mb-1.5 text-[11px] font-medium text-slate-500">
                    {t("bookshelf.typography")}
                  </p>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--workspace-memo-list)] p-1">
                    {layoutOptions.map((opt) => (
                      <button
                        key={opt.mode}
                        type="button"
                        onClick={() => writeBookReaderPreferences({ layoutMode: opt.mode })}
                        className={cn(
                          "rounded-md px-2 py-1 text-[11px] transition",
                          preferences.layoutMode === opt.mode
                            ? "bg-[var(--workspace-editor)] font-medium text-slate-900 shadow-xs"
                            : "text-slate-500 hover:text-slate-900",
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {isPdf ? (
                  <div className="space-y-2.5 border-t border-[var(--workspace-divider)] pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span>{t("bookshelf.fitWidth")}</span>
                      <Switch
                        size="sm"
                        checked={preferences.pdfFitWidth}
                        onCheckedChange={(checked) =>
                          writeBookReaderPreferences({ pdfFitWidth: checked })
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span>{t("bookshelf.autoCrop")}</span>
                      <Switch
                        size="sm"
                        checked={preferences.pdfAutoCrop}
                        onCheckedChange={(checked) =>
                          writeBookReaderPreferences({ pdfAutoCrop: checked })
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-slate-500">
                        {Math.round(pdfZoom * 100)}%
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            writeBookReaderPreferences({ pdfFitWidth: false });
                            setPdfZoom((prev) =>
                              Math.max(MIN_PDF_ZOOM, Math.round((prev - PDF_ZOOM_STEP) * 100) / 100),
                            );
                          }}
                          aria-label={t("pdfViewer.zoomOut")}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--workspace-divider)] hover:bg-[var(--workspace-hover)]"
                        >
                          <ZoomOut className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            writeBookReaderPreferences({ pdfFitWidth: false });
                            setPdfZoom((prev) =>
                              Math.min(MAX_PDF_ZOOM, Math.round((prev + PDF_ZOOM_STEP) * 100) / 100),
                            );
                          }}
                          aria-label={t("pdfViewer.zoomIn")}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--workspace-divider)] hover:bg-[var(--workspace-hover)]"
                        >
                          <ZoomIn className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5 border-t border-[var(--workspace-divider)] pt-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span>{t("bookshelf.fontSize")}</span>
                        <span className="tabular-nums text-slate-400">{preferences.fontSize}px</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            writeBookReaderPreferences({ fontSize: preferences.fontSize - 1 })
                          }
                          className="flex h-6 w-6 items-center justify-center rounded border border-[var(--workspace-divider)] hover:bg-[var(--workspace-hover)]"
                          aria-label={t("bookshelf.fontSize")}
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <input
                          type="range"
                          min={14}
                          max={26}
                          step={1}
                          value={preferences.fontSize}
                          onChange={(event) =>
                            writeBookReaderPreferences({ fontSize: Number(event.target.value) })
                          }
                          className="h-1.5 flex-1 accent-slate-700"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            writeBookReaderPreferences({ fontSize: preferences.fontSize + 1 })
                          }
                          className="flex h-6 w-6 items-center justify-center rounded border border-[var(--workspace-divider)] hover:bg-[var(--workspace-hover)]"
                          aria-label={t("bookshelf.fontSize")}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span>{t("bookshelf.lineHeight")}</span>
                        <span className="tabular-nums text-slate-400">
                          {preferences.lineHeight.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1.5}
                        max={2.2}
                        step={0.05}
                        value={preferences.lineHeight}
                        onChange={(event) =>
                          writeBookReaderPreferences({ lineHeight: Number(event.target.value) })
                        }
                        className="h-1.5 w-full accent-slate-700"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span>{t("bookshelf.contentWidth")}</span>
                        <span className="tabular-nums text-slate-400">
                          {preferences.contentWidth}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={560}
                        max={960}
                        step={20}
                        value={preferences.contentWidth}
                        onChange={(event) =>
                          writeBookReaderPreferences({ contentWidth: Number(event.target.value) })
                        }
                        className="h-1.5 w-full accent-slate-700"
                      />
                    </div>
                  </div>
                )}
              </div>
            </PopoverContent>
          </Popover>

          {backlinks.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                if (onToggleExternalSidebar && externalSidebarCollapsed) {
                  onToggleExternalSidebar();
                } else {
                  setSidebarOpen(true);
                }
                setRequestedSidebarTab({ tab: "notes", nonce: Date.now() });
              }}
              title={preferZh ? "查看引用本书的关联笔记" : "View linked notes citing this book"}
              aria-label={preferZh ? "查看引用本书的关联笔记" : "View linked notes citing this book"}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-slate-600 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900"
            >
              <FileText className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">{preferZh ? "关联笔记" : "Notes"}</span>
              <span className="rounded-full bg-[var(--workspace-selection)] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-slate-800">
                {backlinks.length}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={onToggleSplitMode}
            title={inSplitMode ? t("bookshelf.exitSplit") : t("bookshelf.splitWithNote")}
            aria-label={inSplitMode ? t("bookshelf.exitSplit") : t("bookshelf.splitWithNote")}
            aria-pressed={inSplitMode}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs transition",
              inSplitMode
                ? "bg-amber-500/15 font-medium text-amber-900 hover:bg-amber-500/25 dark:bg-amber-400/20 dark:text-amber-200"
                : "text-slate-600 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
            )}
          >
            <Columns2 className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">
              {inSplitMode ? t("bookshelf.exitSplit") : t("bookshelf.splitWithNote")}
            </span>
          </button>
        </div>
      </header>

      {/* Floating In-Book Search Bar (Ctrl+F) */}
      {searchOpen ? (
        <div className="absolute right-3 top-13 z-30 flex w-[min(calc(100%-1.5rem),22rem)] items-center gap-1 rounded-xl border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] px-2.5 py-1.5 shadow-lg">
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value);
              setSearchActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setSearchOpen(false);
                setSearchQuery("");
              } else if (event.key === "Enter") {
                event.preventDefault();
                handleMoveSearch(event.shiftKey ? -1 : 1);
              }
            }}
            placeholder={t("bookshelf.searchInBook")}
            className="h-6 min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
          />
          {searchQuery.trim() ? (
            <span className="shrink-0 text-[11px] tabular-nums text-slate-400">
              {searchCount > 0
                ? `${(searchActiveIndex % searchCount) + 1} / ${searchCount}`
                : t("bookshelf.noMatches")}
            </span>
          ) : null}
          <button
            type="button"
            disabled={searchCount === 0}
            onClick={() => handleMoveSearch(-1)}
            aria-label={t("bookshelf.prevPage")}
            className="flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-[var(--workspace-hover)] disabled:opacity-35"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={searchCount === 0}
            onClick={() => handleMoveSearch(1)}
            aria-label={t("bookshelf.nextPage")}
            className="flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-[var(--workspace-hover)] disabled:opacity-35"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery("");
            }}
            aria-label={t("common.close")}
            className="flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-[var(--workspace-hover)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Main Reader Body: Optional Left Sidebar + Format Reader */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {usesExternalSidebar || sidebarPortalTarget ? null : sidebarPane}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {loading ? (
            readerFallback
          ) : loadError || !book || !bytes ? (
            <div className="flex h-full items-center justify-center p-8 text-sm text-rose-600 dark:text-rose-400">
              {loadError ?? t("bookshelf.loadFailed")}
            </div>
          ) : (
            <Suspense fallback={readerFallback}>
              {book.format === "epub" ? (
                <EpubReaderView
                  key={book.id}
                  bytes={bytes}
                  book={book}
                  preferences={preferences}
                  annotations={annotations}
                  initialLocation={initialLocationRef.current}
                  jumpTarget={effectiveJumpTarget}
                  onJumpConsumed={handleJumpConsumed}
                  searchQuery={searchQuery}
                  searchActiveIndex={searchActiveIndex}
                  onSearchResultCount={setSearchCount}
                  onTocReady={setToc}
                  onLocationChange={handleLocationChange}
                  onCiteToNote={handleCite}
                  onCreateAnnotation={handleCreateAnnotation}
                  onUpdateAnnotation={handleUpdateAnnotation}
                  onDeleteAnnotation={handleDeleteAnnotation}
                  backlinks={backlinks}
                  onOpenBacklinkInSplit={onOpenBacklinkInSplit}
                  onRequestUncite={onRequestUncite}
                />
              ) : book.format === "pdf" ? (
                <PdfBookReaderView
                  key={book.id}
                  bytes={bytes}
                  book={book}
                  preferences={preferences}
                  pdfZoom={pdfZoom}
                  annotations={annotations}
                  initialLocation={initialLocationRef.current}
                  jumpTarget={effectiveJumpTarget}
                  onJumpConsumed={handleJumpConsumed}
                  searchQuery={searchQuery}
                  searchActiveIndex={searchActiveIndex}
                  onSearchResultCount={setSearchCount}
                  onTocReady={setToc}
                  onLocationChange={handleLocationChange}
                  onCiteToNote={handleCite}
                  onCreateAnnotation={handleCreateAnnotation}
                  onUpdateAnnotation={handleUpdateAnnotation}
                  onDeleteAnnotation={handleDeleteAnnotation}
                  backlinks={backlinks}
                  onOpenBacklinkInSplit={onOpenBacklinkInSplit}
                  onRequestUncite={onRequestUncite}
                />
              ) : (
                <TxtReaderView
                  key={book.id}
                  bytes={bytes}
                  book={book}
                  preferences={preferences}
                  annotations={annotations}
                  initialLocation={initialLocationRef.current}
                  jumpTarget={effectiveJumpTarget}
                  onJumpConsumed={handleJumpConsumed}
                  searchQuery={searchQuery}
                  searchActiveIndex={searchActiveIndex}
                  onSearchResultCount={setSearchCount}
                  onTocReady={setToc}
                  onLocationChange={handleLocationChange}
                  onCiteToNote={handleCite}
                  onCreateAnnotation={handleCreateAnnotation}
                  onUpdateAnnotation={handleUpdateAnnotation}
                  onDeleteAnnotation={handleDeleteAnnotation}
                  backlinks={backlinks}
                  onOpenBacklinkInSplit={onOpenBacklinkInSplit}
                  onRequestUncite={onRequestUncite}
                />
              )}
            </Suspense>
          )}
        </div>
      </div>

      {sidebarPortalTarget && sidebarPane ? createPortal(sidebarPane, sidebarPortalTarget) : null}
    </section>
  );
};
