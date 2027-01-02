import { useDeferredValue, useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Check,
  Columns2,
  Globe,
  LayoutGrid,
  List,
  Loader2,
  MoreHorizontal,
  Pencil,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { BOOK_READING_STATUSES, type BookReadingStatus, type BookRecord } from "@edgeever/shared";
import { AppConfirmDialog } from "@/components/dialogs/ConfirmDialogs";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, getDesktopSessionToken } from "@/lib/api";
import {
  prefetchBookBinary,
  putCachedBookListSnapshot,
  readCachedBookListSnapshot,
} from "@/lib/books/book-file-cache";
import { removeBookTab } from "@/lib/editor-tabs-store";
import { cn } from "@/lib/utils";
import { AuthenticatedImage } from "./AuthenticatedImage";
import { BookMetadataDialog } from "./BookMetadataDialog";
import { BookSourcesDialog } from "./BookSourcesDialog";

export type BookshelfHomeViewProps = {
  onOpenBook: (book: BookRecord) => void;
  onOpenBookInSplit?: (book: BookRecord) => void;
};

type ViewMode = "grid" | "list";
type StatusFilter = "all" | BookReadingStatus;

const VIEW_MODE_STORAGE_KEY = "edgeever.bookshelf.view-mode";
const HOVER_PREFETCH_DELAY_MS = 150;
const ALL_COLLECTIONS_VALUE = "__all__";
const ACCEPTED_BOOK_EXT_PATTERN = /\.(?:epub|pdf|txt)$/i;

const STATUS_I18N_KEY: Record<BookReadingStatus, string> = {
  reading: "bookshelf.statusReading",
  want: "bookshelf.statusWant",
  finished: "bookshelf.statusFinished",
};

// Low-saturation warm archival book cloth palettes for generated covers.
const FALLBACK_COVER_PALETTES = [
  {
    surface: "bg-[#efe5d4] dark:bg-[#3a3228]",
    spine: "bg-[#d4c2a3] dark:bg-[#524535]",
    title: "text-[#3f3122] dark:text-[#f0e5d5]",
    author: "text-[#6f5b44] dark:text-[#c7b7a0]",
    badge: "bg-[#3f3122]/10 text-[#4e3d2b] dark:bg-[#f0e5d5]/12 dark:text-[#e6d7c1]",
  },
  {
    surface: "bg-[#e7dfd7] dark:bg-[#372f2c]",
    spine: "bg-[#c6b1a3] dark:bg-[#50413c]",
    title: "text-[#422f28] dark:text-[#efe3dc]",
    author: "text-[#755a50] dark:text-[#c6b1a8]",
    badge: "bg-[#422f28]/10 text-[#523b32] dark:bg-[#efe3dc]/12 dark:text-[#e2cfc6]",
  },
  {
    surface: "bg-[#e2e7df] dark:bg-[#2a342c]",
    spine: "bg-[#b8c6b2] dark:bg-[#3f4f42]",
    title: "text-[#293a2d] dark:text-[#dfeadf]",
    author: "text-[#536857] dark:text-[#afc0b2]",
    badge: "bg-[#293a2d]/10 text-[#354b3a] dark:bg-[#dfeadf]/12 dark:text-[#cde0cf]",
  },
  {
    surface: "bg-[#e1e5ea] dark:bg-[#2b313a]",
    spine: "bg-[#b7c2d0] dark:bg-[#414b59]",
    title: "text-[#273344] dark:text-[#dde5ef]",
    author: "text-[#556478] dark:text-[#adb9c9]",
    badge: "bg-[#273344]/10 text-[#344357] dark:bg-[#dde5ef]/12 dark:text-[#cbd6e4]",
  },
  {
    surface: "bg-[#ebe2e3] dark:bg-[#382d31]",
    spine: "bg-[#cfb8bc] dark:bg-[#524046]",
    title: "text-[#442c32] dark:text-[#f0e1e4]",
    author: "text-[#785760] dark:text-[#c9b0b6]",
    badge: "bg-[#442c32]/10 text-[#563840] dark:bg-[#f0e1e4]/12 dark:text-[#e4cdd2]",
  },
  {
    surface: "bg-[#ece7d8] dark:bg-[#363327]",
    spine: "bg-[#cfc49f] dark:bg-[#4e4936]",
    title: "text-[#3d3720] dark:text-[#eee8d5]",
    author: "text-[#6e6645] dark:text-[#c5be9f]",
    badge: "bg-[#3d3720]/10 text-[#4d4528] dark:bg-[#eee8d5]/12 dark:text-[#e2dac1]",
  },
] as const;

const hashBookTitle = (title: string): number => {
  let hash = 2166136261;
  for (let i = 0; i < title.length; i += 1) {
    hash ^= title.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
};

const readStoredViewMode = (): ViewMode => {
  try {
    const stored = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return stored === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
};

const formatLastRead = (value: string | null, locale: string): string => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
  }).format(date);
};

const clampProgress = (value: number): number =>
  Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 0)));

const isSupportedBookFile = (file: File): boolean => ACCEPTED_BOOK_EXT_PATTERN.test(file.name);

const BookCoverThumb = ({
  book,
  compact = false,
}: {
  book: BookRecord;
  compact?: boolean;
}) => {
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    setImageError(false);
  }, [book.id, book.coverUrl, book.updatedAt]);

  const palette = FALLBACK_COVER_PALETTES[hashBookTitle(book.title || book.id) % FALLBACK_COVER_PALETTES.length];
  const coverSrc =
    book.coverUrl && !imageError
      ? `${api.getBookCoverUrl(book.id)}?v=${encodeURIComponent(book.updatedAt)}`
      : null;

  return (
    <div
      className={cn(
        "relative overflow-hidden border border-[var(--workspace-divider)] shadow-sm",
        compact ? "h-14 w-10 shrink-0 rounded-md" : "aspect-[2/3] w-full rounded-lg",
        !coverSrc && palette.surface,
      )}
    >
      {coverSrc ? (
        <AuthenticatedImage
          src={coverSrc}
          alt={book.title}
          loading="lazy"
          onError={() => setImageError(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="relative flex h-full w-full flex-col justify-between">
          <span
            aria-hidden="true"
            className={cn("pointer-events-none absolute inset-y-0 left-0", compact ? "w-1.5" : "w-2.5", palette.spine)}
          />
          <div className={cn("flex h-full flex-col justify-between", compact ? "pl-2.5 pr-1 py-1" : "pl-5 pr-3.5 py-3.5")}>
            <div className="space-y-1">
              <p
                className={cn(
                  "font-serif font-semibold leading-snug break-words",
                  compact ? "line-clamp-2 text-[9px]" : "line-clamp-3 text-sm",
                  palette.title,
                )}
              >
                {book.title}
              </p>
              {!compact && book.author ? (
                <p className={cn("line-clamp-2 text-[11px] leading-snug", palette.author)}>
                  {book.author}
                </p>
              ) : null}
            </div>
            {!compact ? (
              <div className="flex items-center justify-between gap-2 pt-2">
                <span className={cn("rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide", palette.badge)}>
                  {book.format}
                </span>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {coverSrc && !compact ? (
        <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/55 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-white backdrop-blur-[2px]">
          {book.format}
        </span>
      ) : null}
    </div>
  );
};

export const BookshelfHomeView = ({
  onOpenBook,
  onOpenBookInSplit,
}: BookshelfHomeViewProps) => {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const hoverPrefetchTimerRef = useRef<number | null>(null);

  const [status, setStatus] = useState<StatusFilter>("all");
  const [collection, setCollection] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const deferredSearch = useDeferredValue(searchInput.trim());
  const [viewMode, setViewMode] = useState<ViewMode>(readStoredViewMode);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);

  const [editingBook, setEditingBook] = useState<BookRecord | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [deletingBook, setDeletingBook] = useState<BookRecord | null>(null);
  const [deletingPending, setDeletingPending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [highlightedBookId, setHighlightedBookId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "info" | "success" | "error"; text: string } | null>(null);

  const [listSnapshot] = useState(readCachedBookListSnapshot);
  const isDefaultView = status === "all" && !collection && !deferredSearch;

  const queryParams = {
    status: status === "all" ? null : status,
    collection: collection || null,
    q: deferredSearch || null,
  };

  const booksQuery = useQuery({
    queryKey: ["books", queryParams],
    queryFn: () => api.listBooks(queryParams),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    initialData: isDefaultView && listSnapshot ? listSnapshot : undefined,
    initialDataUpdatedAt: isDefaultView ? listSnapshot?.savedAt : undefined,
  });

  const books = booksQuery.data?.books ?? [];
  const collections = booksQuery.data?.collections ?? [];

  // `dataUpdatedAt` doubles as the snapshot timestamp, so a fresh one skips the next refresh.
  useEffect(() => {
    if (isDefaultView && booksQuery.data) putCachedBookListSnapshot(booksQuery.data, booksQuery.dataUpdatedAt);
  }, [booksQuery.data, booksQuery.dataUpdatedAt, isDefaultView]);

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, [viewMode]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!highlightedBookId) return;
    const scrollTimer = window.setTimeout(() => {
      const escapedId = typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(highlightedBookId)
        : highlightedBookId.replace(/["\\]/g, "\\$&");
      const target = document.querySelector<HTMLElement>(`[data-book-id="${escapedId}"]`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
    const clearTimer = window.setTimeout(() => setHighlightedBookId(null), 3200);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [highlightedBookId, books.length]);

  // Hovering or focusing a book warms its backlinks and binary, so opening it needs no wait.
  const scheduleBookPrefetch = (book: BookRecord) => {
    if (hoverPrefetchTimerRef.current !== null) window.clearTimeout(hoverPrefetchTimerRef.current);
    hoverPrefetchTimerRef.current = window.setTimeout(() => {
      hoverPrefetchTimerRef.current = null;
      void queryClient.prefetchQuery({ queryKey: ["book-backlinks", book.id], queryFn: () => api.listBookBacklinks(book.id), staleTime: 30_000 });
      void prefetchBookBinary(book, api.getBookFileUrl(book.id), getDesktopSessionToken());
    }, HOVER_PREFETCH_DELAY_MS);
  };

  const handleUploadFiles = async (files: File[]) => {
    const supported = files.filter(isSupportedBookFile);
    if (supported.length === 0) return;

    setUploadingCount((count) => count + supported.length);
    let deduplicatedBook: BookRecord | null = null;
    let importedCount = 0;
    let lastError: string | null = null;

    try {
      for (const file of supported) {
        try {
          let title: string | undefined;
          let author: string | undefined;
          let cover: Blob | null | undefined;

          if (/\.epub$/i.test(file.name)) {
            const epubParser = await import("@/lib/books/epub-parser").catch(() => null);
            if (epubParser?.extractEpubMetadata) {
              try {
                const bytes = new Uint8Array(await file.arrayBuffer());
                const meta = await epubParser.extractEpubMetadata(bytes);
                if (meta.title.trim()) title = meta.title.trim();
                if (meta.author.trim()) author = meta.author.trim();
                if (meta.coverBlob) cover = meta.coverBlob;
              } catch {
                // Fall back to raw file upload if client-side EPUB metadata extraction fails.
              }
            }
          }

          const result = await api.uploadBook(file, {
            filename: file.name,
            title,
            author,
            cover,
          });
          if (result.deduplicated) {
            deduplicatedBook = result.book;
          } else {
            importedCount += 1;
          }
        } catch (error) {
          lastError = error instanceof Error && error.message.trim()
            ? error.message
            : t("bookshelf.loadFailed");
        }
      }

      await queryClient.invalidateQueries({ queryKey: ["books"] });

      if (deduplicatedBook && importedCount === 0) {
        if (status !== "all" && deduplicatedBook.status !== status) setStatus("all");
        if (collection && deduplicatedBook.collectionName !== collection) setCollection("");
        if (searchInput.trim()) setSearchInput("");
        setHighlightedBookId(deduplicatedBook.id);
        setNotice({ tone: "info", text: t("bookshelf.importDuplicate") });
      } else if (importedCount > 0) {
        setNotice({ tone: "success", text: t("bookshelf.importSuccess") });
      } else if (lastError) {
        setNotice({ tone: "error", text: lastError });
      }
    } finally {
      setUploadingCount((count) => Math.max(0, count - supported.length));
    }
  };

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (selected.length > 0) {
      void handleUploadFiles(selected);
    }
  };

  const handleDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const dropped = Array.from(event.dataTransfer.files ?? []);
    if (dropped.length > 0) {
      void handleUploadFiles(dropped);
    }
  };

  const handleStatusChange = async (book: BookRecord, nextStatus: BookReadingStatus) => {
    if (book.status === nextStatus) return;
    try {
      await api.updateBook(book.id, { status: nextStatus });
      await queryClient.invalidateQueries({ queryKey: ["books"] });
    } catch (error) {
      setNotice({
        tone: "error",
        text: error instanceof Error && error.message.trim() ? error.message : t("bookshelf.loadFailed"),
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingBook || deletingPending) return;
    setDeletingPending(true);
    setDeleteError(null);
    try {
      await api.deleteBook(deletingBook.id);
      removeBookTab(deletingBook.id);
      await queryClient.invalidateQueries({ queryKey: ["books"] });
      setDeletingBook(null);
    } catch (error) {
      setDeleteError(
        error instanceof Error && error.message.trim() ? error.message : t("bookshelf.loadFailed"),
      );
    } finally {
      setDeletingPending(false);
    }
  };

  const hasActiveFilter = status !== "all" || Boolean(collection) || Boolean(deferredSearch);
  const locale = i18n.resolvedLanguage ?? i18n.language;

  const renderContextMenuItems = (book: BookRecord) => (
    <>
      <ContextMenuItem className="gap-2" onSelect={() => onOpenBook(book)}>
        <BookOpen className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        {t("bookshelf.openSection")}
      </ContextMenuItem>
      {onOpenBookInSplit ? (
        <ContextMenuItem className="gap-2" onSelect={() => onOpenBookInSplit(book)}>
          <Columns2 className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          {t("bookshelf.splitWithNote")}
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem className="gap-2" onSelect={() => setEditingBook(book)}>
        <Pencil className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        {t("bookshelf.editMetadata")}
      </ContextMenuItem>
      <ContextMenuSub>
        <ContextMenuSubTrigger className="gap-2">
          <Check className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          {t("bookshelf.statusLabel")}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="w-36">
          {BOOK_READING_STATUSES.map((option) => (
            <ContextMenuItem
              key={option}
              className="gap-2"
              onSelect={() => void handleStatusChange(book, option)}
            >
              <Check
                className={cn("h-3.5 w-3.5 shrink-0", book.status === option ? "opacity-100" : "opacity-0")}
                aria-hidden="true"
              />
              {t(STATUS_I18N_KEY[option])}
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      <ContextMenuItem
        className="gap-2 text-rose-600 focus:text-rose-700"
        onSelect={() => {
          setDeleteError(null);
          setDeletingBook(book);
        }}
      >
        <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {t("bookshelf.deleteBook")}
      </ContextMenuItem>
    </>
  );

  const renderDropdownMenu = (book: BookRecord) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={(event) => event.stopPropagation()}
          aria-label={t("bookshelf.editMetadata")}
          className="flex h-7 w-7 items-center justify-center rounded-md bg-card/90 text-slate-600 shadow-xs backdrop-blur-xs transition-colors hover:bg-card hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48" onClick={(event) => event.stopPropagation()}>
        <DropdownMenuItem className="gap-2" onSelect={() => onOpenBook(book)}>
          <BookOpen className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          {t("bookshelf.openSection")}
        </DropdownMenuItem>
        {onOpenBookInSplit ? (
          <DropdownMenuItem className="gap-2" onSelect={() => onOpenBookInSplit(book)}>
            <Columns2 className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            {t("bookshelf.splitWithNote")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem className="gap-2" onSelect={() => setEditingBook(book)}>
          <Pencil className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          {t("bookshelf.editMetadata")}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="gap-2">
            <Check className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            {t("bookshelf.statusLabel")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-36">
            {BOOK_READING_STATUSES.map((option) => (
              <DropdownMenuItem
                key={option}
                className="gap-2"
                onSelect={() => void handleStatusChange(book, option)}
              >
                <Check
                  className={cn("h-3.5 w-3.5 shrink-0", book.status === option ? "opacity-100" : "opacity-0")}
                  aria-hidden="true"
                />
                {t(STATUS_I18N_KEY[option])}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="gap-2 text-rose-600 focus:text-rose-700"
          onSelect={() => {
            setDeleteError(null);
            setDeletingBook(book);
          }}
        >
          <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {t("bookshelf.deleteBook")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div
      className="relative flex h-full min-h-0 flex-col bg-[var(--workspace-editor)]"
      data-bookshelf-home="true"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".epub,.pdf,.txt,application/epub+zip,application/pdf,text/plain"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Top header */}
      <header className="shrink-0 space-y-2.5 border-b border-[var(--workspace-divider)] px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <BookOpen className="h-4 w-4 shrink-0 text-[var(--brand-green)]" aria-hidden="true" />
            <h1 className="truncate text-sm font-semibold text-slate-900">{t("bookshelf.title")}</h1>
            <span className="shrink-0 text-xs tabular-nums text-slate-400">
              {t("bookshelf.bookCount", { count: books.length })}
            </span>
            {uploadingCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--workspace-sidebar-selection)] px-2 py-0.5 text-[11px] text-slate-600">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                {t("common.processing")}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 border-[var(--workspace-divider)] bg-card"
              onClick={() => setSourcesOpen(true)}
            >
              <Globe className="h-3.5 w-3.5 text-[var(--brand-green)]" aria-hidden="true" />
              {t("bookshelf.sourcesTitle")}
            </Button>
            <button
              type="button"
              disabled={uploadingCount > 0}
              onClick={() => fileInputRef.current?.click()}
              className="edgeever-create-memo-icon flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold shadow-[0_4px_10px_rgb(var(--edgeever-theme-create-memo-button-rgb,var(--brand-green-rgb))/0.22)] transition-transform duration-150 hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 disabled:opacity-60"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              {t("bookshelf.importBook")}
            </button>
          </div>
        </div>

        {/* Filter & search bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-[var(--workspace-sidebar)] p-0.5">
            {(["all", ...BOOK_READING_STATUSES] as const).map((option) => {
              const active = status === option;
              const labelKey = option === "all" ? "bookshelf.allBooks" : STATUS_I18N_KEY[option];
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setStatus(option)}
                  className={cn(
                    "h-7 rounded-md px-2.5 text-xs font-medium transition-colors",
                    active
                      ? "bg-card text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-900",
                  )}
                >
                  {t(labelKey)}
                </button>
              );
            })}
          </div>

          {collections.length > 0 ? (
            <Select
              value={collection || ALL_COLLECTIONS_VALUE}
              onValueChange={(value) => setCollection(value === ALL_COLLECTIONS_VALUE ? "" : value)}
            >
              <SelectTrigger
                aria-label={t("bookshelf.collectionLabel")}
                className="h-8 w-36 border-[var(--workspace-divider)] bg-card text-xs"
              >
                <SelectValue placeholder={t("bookshelf.allCollections")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_COLLECTIONS_VALUE} className="text-xs">
                  {t("bookshelf.allCollections")}
                </SelectItem>
                {collections.map((item) => (
                  <SelectItem key={item} value={item} className="text-xs">
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}

          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 sm:flex-initial">
            <label className="relative flex min-w-0 flex-1 items-center sm:w-56 sm:flex-initial">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder={t("bookshelf.searchPlaceholder")}
                aria-label={t("bookshelf.searchPlaceholder")}
                className="h-8 w-full rounded-lg border border-[var(--workspace-divider)] bg-card pl-8 pr-2.5 text-xs text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-[var(--brand-green-border)]"
              />
            </label>

            <div className="flex shrink-0 items-center rounded-lg border border-[var(--workspace-divider)] bg-card p-0.5">
              <button
                type="button"
                aria-label={t("bookshelf.viewGrid")}
                title={t("bookshelf.viewGrid")}
                onClick={() => setViewMode("grid")}
                className={cn(
                  "flex h-6 w-7 items-center justify-center rounded-md transition-colors",
                  viewMode === "grid"
                    ? "bg-[var(--workspace-sidebar-selection)] text-slate-900"
                    : "text-slate-400 hover:text-slate-700",
                )}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={t("bookshelf.viewList")}
                title={t("bookshelf.viewList")}
                onClick={() => setViewMode("list")}
                className={cn(
                  "flex h-6 w-7 items-center justify-center rounded-md transition-colors",
                  viewMode === "list"
                    ? "bg-[var(--workspace-sidebar-selection)] text-slate-900"
                    : "text-slate-400 hover:text-slate-700",
                )}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Inline gentle status banner */}
      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={cn(
            "shrink-0 border-b border-[var(--workspace-divider)] px-5 py-2 text-xs",
            notice.tone === "error"
              ? "bg-rose-50 text-rose-700"
              : notice.tone === "success"
                ? "bg-emerald-50 text-emerald-700"
                : "bg-amber-50 text-amber-800",
          )}
        >
          {notice.text}
        </div>
      ) : null}

      {/* Shelf body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {booksQuery.isLoading && books.length === 0 ? (
          <p className="px-1 py-6 text-xs text-slate-400">{t("common.loading")}</p>
        ) : books.length === 0 ? (
          hasActiveFilter ? (
            <p className="px-1 py-10 text-center text-xs text-slate-400">{t("bookshelf.noMatches")}</p>
          ) : (
            <div className="mx-auto mt-10 max-w-md rounded-2xl border border-dashed border-[var(--workspace-divider)] bg-card/70 px-6 py-12 text-center">
              <BookOpen className="mx-auto h-7 w-7 text-[var(--brand-green)]" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-slate-900">{t("bookshelf.emptyTitle")}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{t("bookshelf.emptyHint")}</p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="solid"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("bookshelf.importBook")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="border-[var(--workspace-divider)]"
                  onClick={() => setSourcesOpen(true)}
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("bookshelf.sourcesTitle")}
                </Button>
              </div>
            </div>
          )
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {books.map((book) => {
              const progress = clampProgress(book.progressPercent);
              const highlighted = highlightedBookId === book.id;
              return (
                <ContextMenu key={book.id}>
                  <ContextMenuTrigger asChild>
                    <article
                      role="button"
                      tabIndex={0}
                      data-book-id={book.id}
                      onClick={() => onOpenBook(book)}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        onOpenBook(book);
                      }}
                      onMouseEnter={() => scheduleBookPrefetch(book)}
                      onFocus={() => scheduleBookPrefetch(book)}
                      className={cn(
                        "group flex cursor-pointer flex-col rounded-xl p-1.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green-border)]",
                        highlighted && "bg-amber-50/70 ring-2 ring-amber-400/70",
                      )}
                    >
                      <div className="relative transition-transform duration-150 group-hover:-translate-y-0.5">
                        <BookCoverThumb book={book} />
                        <div className="edgeever-reveal-on-touch absolute left-2 top-2 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                          {renderDropdownMenu(book)}
                          {onOpenBookInSplit ? (
                            <button
                              type="button"
                              title={t("bookshelf.splitWithNote")}
                              aria-label={t("bookshelf.splitWithNote")}
                              onClick={(event) => {
                                event.stopPropagation();
                                onOpenBookInSplit(book);
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-md bg-card/90 text-slate-600 shadow-xs backdrop-blur-xs transition-colors hover:bg-card hover:text-slate-900"
                            >
                              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-2.5 flex min-w-0 flex-1 flex-col">
                        <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-slate-900">
                          {book.title}
                        </h3>
                        {book.author ? (
                          <p className="mt-0.5 truncate text-[11px] text-slate-500">{book.author}</p>
                        ) : null}
                        <div className="mt-auto flex items-center gap-2 pt-2">
                          <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--workspace-divider)]">
                            <div
                              className="h-full rounded-full bg-[var(--brand-green)] transition-[width]"
                              style={{ width: `${progress}%` }}
                            />
                          </div>
                          <span className="shrink-0 text-[10px] font-medium tabular-nums text-slate-400">
                            {progress}%
                          </span>
                        </div>
                      </div>
                    </article>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="w-52">
                    {renderContextMenuItems(book)}
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2">
            {books.map((book) => {
              const progress = clampProgress(book.progressPercent);
              const highlighted = highlightedBookId === book.id;
              const lastRead = formatLastRead(book.lastReadAt, locale);
              return (
                <ContextMenu key={book.id}>
                  <ContextMenuTrigger asChild>
                    <article
                      role="button"
                      tabIndex={0}
                      data-book-id={book.id}
                      onClick={() => onOpenBook(book)}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        onOpenBook(book);
                      }}
                      onMouseEnter={() => scheduleBookPrefetch(book)}
                      onFocus={() => scheduleBookPrefetch(book)}
                      className={cn(
                        "group flex cursor-pointer items-center gap-3.5 rounded-xl border border-[var(--workspace-divider)] bg-card px-3.5 py-2.5 text-left transition-colors hover:border-[var(--brand-green-border)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green-border)]",
                        highlighted && "border-amber-400 bg-amber-50/70",
                      )}
                    >
                      <BookCoverThumb book={book} compact />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h3 className="truncate text-xs font-semibold text-slate-900">{book.title}</h3>
                          <span className="shrink-0 rounded bg-[var(--workspace-sidebar-selection)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-500">
                            {book.format}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500">
                          {book.author ? <span className="truncate">{book.author}</span> : null}
                          {book.collectionName ? (
                            <span className="rounded-full bg-[var(--workspace-sidebar)] px-2 py-0.5 text-[10px] text-slate-600">
                              {book.collectionName}
                            </span>
                          ) : null}
                          <span className="text-[10px] text-slate-400">{t(STATUS_I18N_KEY[book.status])}</span>
                          {lastRead ? (
                            <span className="text-[10px] tabular-nums text-slate-400">
                              {t("bookshelf.lastRead")} {lastRead}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="hidden w-28 shrink-0 items-center gap-2 sm:flex">
                        <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--workspace-divider)]">
                          <div
                            className="h-full rounded-full bg-[var(--brand-green)]"
                            style={{ width: `${progress}%` }}
                          />
                        </div>
                        <span className="w-8 text-right text-[11px] tabular-nums text-slate-500">
                          {progress}%
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {onOpenBookInSplit ? (
                          <button
                            type="button"
                            title={t("bookshelf.splitWithNote")}
                            aria-label={t("bookshelf.splitWithNote")}
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpenBookInSplit(book);
                            }}
                            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-[var(--workspace-hover)] hover:text-slate-900"
                          >
                            <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        ) : null}
                        {renderDropdownMenu(book)}
                      </div>
                    </article>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="w-52">
                    {renderContextMenuItems(book)}
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
          </div>
        )}
      </div>

      {/* Soft warm-paper drag-and-drop overlay */}
      {isDragging ? (
        <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[var(--brand-green-border)] bg-[var(--workspace-editor)]/92 backdrop-blur-xs">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--workspace-sidebar-selection)] text-[var(--brand-green)]">
            <Upload className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-semibold text-slate-900">{t("bookshelf.importDropHint")}</p>
        </div>
      ) : null}

      <BookMetadataDialog
        book={editingBook}
        collections={collections}
        onClose={() => setEditingBook(null)}
      />

      <BookSourcesDialog
        open={sourcesOpen}
        onOpenChange={setSourcesOpen}
        onOpenBook={onOpenBook}
      />

      {deletingBook ? (
        <AppConfirmDialog
          title={t("bookshelf.deleteBook")}
          description={t("bookshelf.deleteConfirm")}
          confirmLabel={t("common.delete")}
          tone="danger"
          isWorking={deletingPending}
          error={deleteError}
          onCancel={() => {
            if (!deletingPending) {
              setDeletingBook(null);
              setDeleteError(null);
            }
          }}
          onConfirm={() => void handleConfirmDelete()}
        />
      ) : null}
    </div>
  );
};
