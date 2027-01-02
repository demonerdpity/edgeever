import type { BookAnnotation, BookBacklinkMemo, BookRecord } from "@edgeever/shared";
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  ExternalLink,
  FileText,
  Highlighter,
  Library,
  ListTree,
  Pencil,
  Quote,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { BookUnciteRequest } from "@/lib/books/book-annotation-styles";
import { prefersChineseContent } from "@/lib/bilingual-content-locale";
import { cn } from "@/lib/utils";
import { BOOK_ANNOTATION_SWATCHES } from "./BookSelectionMenu";

export interface BookTocNode {
  id: string;
  label: string;
  location: string;
  chapterIndex?: number;
  pageNumber?: number;
  fragment?: string;
  children?: BookTocNode[];
}

export type BookSidebarTab = "toc" | "highlights" | "bookmarks" | "notes" | "books";

export interface BookSidebarPaneProps {
  book: BookRecord;
  books?: BookRecord[];
  toc: BookTocNode[];
  currentChapterIndex?: number;
  currentPage?: number;
  annotations: BookAnnotation[];
  backlinks?: BookBacklinkMemo[];
  requestedTab?: { tab: BookSidebarTab; nonce: number } | null;
  onNavigateToc: (node: BookTocNode) => void;
  onJumpAnnotation: (annotation: BookAnnotation) => void;
  onJumpLocation?: (loc: string) => void;
  onCiteAnnotation: (annotation: BookAnnotation) => void;
  onUpdateAnnotationNote: (annotation: BookAnnotation, note: string) => void | Promise<void>;
  onDeleteAnnotation: (annotationId: string) => void | Promise<void>;
  onOpenBacklinkMemo?: (memoId: string) => void;
  onOpenBacklinkInSplit?: (memoId: string) => void;
  /** Drops one citation from the linked note after the split-view confirmation. */
  onRequestUncite?: (payload: BookUnciteRequest) => void;
  onSelectBook?: (book: BookRecord) => void;
  onBackToShelf?: () => void;
  onClose?: () => void;
  className?: string;
}

const TocTreeRow = ({
  node,
  depth,
  currentChapterIndex,
  currentPage,
  collapsedIds,
  onToggleCollapse,
  onNavigate,
}: {
  node: BookTocNode;
  depth: number;
  currentChapterIndex?: number;
  currentPage?: number;
  collapsedIds: Set<string>;
  onToggleCollapse: (id: string) => void;
  onNavigate: (node: BookTocNode) => void;
}) => {
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const collapsed = collapsedIds.has(node.id);
  const isActive =
    (typeof node.chapterIndex === "number" &&
      typeof currentChapterIndex === "number" &&
      node.chapterIndex === currentChapterIndex &&
      !node.fragment) ||
    (typeof node.pageNumber === "number" &&
      typeof currentPage === "number" &&
      node.pageNumber === currentPage);

  return (
    <li>
      <div
        className={cn(
          "group flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition",
          isActive
            ? "bg-[var(--workspace-selection)] font-medium text-slate-900"
            : "text-slate-600 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
        )}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => onToggleCollapse(node.id)}
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-slate-400 hover:text-slate-700"
            aria-label={node.label}
          >
            {collapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        ) : (
          <span className="w-4 shrink-0" aria-hidden="true" />
        )}
        <button
          type="button"
          onClick={() => onNavigate(node)}
          title={node.label}
          className="min-w-0 flex-1 truncate text-left leading-snug"
        >
          {node.label}
        </button>
        {typeof node.pageNumber === "number" ? (
          <span className="shrink-0 text-[11px] tabular-nums text-slate-400">
            {node.pageNumber}
          </span>
        ) : null}
      </div>
      {hasChildren && !collapsed ? (
        <ul className="mt-0.5 space-y-0.5">
          {node.children!.map((child) => (
            <TocTreeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              currentChapterIndex={currentChapterIndex}
              currentPage={currentPage}
              collapsedIds={collapsedIds}
              onToggleCollapse={onToggleCollapse}
              onNavigate={onNavigate}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
};

export const BookSidebarPane = ({
  book,
  books,
  toc,
  currentChapterIndex,
  currentPage,
  annotations,
  backlinks = [],
  requestedTab = null,
  onNavigateToc,
  onJumpAnnotation,
  onJumpLocation,
  onCiteAnnotation,
  onUpdateAnnotationNote,
  onDeleteAnnotation,
  onOpenBacklinkMemo,
  onOpenBacklinkInSplit,
  onRequestUncite,
  onSelectBook,
  onBackToShelf,
  onClose,
  className,
}: BookSidebarPaneProps) => {
  const { t, i18n } = useTranslation();
  const preferZh = prefersChineseContent(i18n.resolvedLanguage ?? i18n.language);
  const hasBookList = Boolean(books && books.length > 0 && onSelectBook);
  const [activeTab, setActiveTab] = useState<BookSidebarTab>("toc");

  useEffect(() => {
    if (requestedTab?.tab) {
      setActiveTab(requestedTab.tab);
    }
  }, [requestedTab]);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  const highlights = useMemo(
    () => annotations.filter((item) => item.kind !== "bookmark"),
    [annotations],
  );
  const bookmarks = useMemo(
    () => annotations.filter((item) => item.kind === "bookmark"),
    [annotations],
  );

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const startEditingNote = (annotation: BookAnnotation) => {
    setEditingNoteId(annotation.id);
    setNoteDraft(annotation.note ?? "");
  };

  const saveEditingNote = async (annotation: BookAnnotation) => {
    setSavingNote(true);
    try {
      await onUpdateAnnotationNote(annotation, noteDraft.trim());
      setEditingNoteId(null);
    } finally {
      setSavingNote(false);
    }
  };

  const tabs: Array<{
    id: BookSidebarTab;
    label: string;
    icon: typeof ListTree;
    count?: number;
  }> = [
    { id: "toc", label: t("bookshelf.toc"), icon: ListTree },
    { id: "highlights", label: t("bookshelf.highlights"), icon: Highlighter, count: highlights.length },
    { id: "bookmarks", label: t("bookshelf.bookmarks"), icon: Bookmark, count: bookmarks.length },
    { id: "notes", label: preferZh ? "关联笔记" : "Linked notes", icon: FileText, count: backlinks.length },
  ];
  if (hasBookList) {
    tabs.push({ id: "books", label: t("bookshelf.allBooks"), icon: Library, count: books?.length });
  }

  return (
    <aside
      aria-label={t("bookshelf.toc")}
      className={cn(
        "flex h-full w-64 shrink-0 flex-col border-r border-[var(--workspace-divider)] bg-[var(--workspace-memo-list)] text-slate-700",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-1 border-b border-[var(--workspace-divider)] px-2 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                title={tab.label}
                aria-label={tab.label}
                aria-pressed={active}
                className={cn(
                  "flex h-7 flex-1 items-center justify-center gap-1 rounded-md px-1.5 text-xs transition",
                  active
                    ? "bg-[var(--workspace-selection)] font-medium text-slate-900"
                    : "text-slate-500 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {typeof tab.count === "number" && tab.count > 0 ? (
                  <span className="text-[10px] tabular-nums opacity-75">{tab.count}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            title={t("common.close")}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-[var(--workspace-hover)] hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-2 border-b border-[var(--workspace-divider)] px-3 py-1.5">
        <span className="truncate text-[11px] font-medium uppercase tracking-wide text-slate-500">
          {tabs.find((tab) => tab.id === activeTab)?.label}
        </span>
        {activeTab === "books" && onBackToShelf ? (
          <button
            type="button"
            onClick={onBackToShelf}
            className="inline-flex items-center gap-1 text-[11px] text-slate-500 transition hover:text-slate-900"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>{t("bookshelf.back")}</span>
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {activeTab === "toc" ? (
          toc.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-slate-400">
              {t("bookshelf.emptyToc")}
            </p>
          ) : (
            <ul className="space-y-0.5">
              {toc.map((node) => (
                <TocTreeRow
                  key={node.id}
                  node={node}
                  depth={0}
                  currentChapterIndex={currentChapterIndex}
                  currentPage={currentPage}
                  collapsedIds={collapsedIds}
                  onToggleCollapse={toggleCollapse}
                  onNavigate={onNavigateToc}
                />
              ))}
            </ul>
          )
        ) : null}

        {activeTab === "highlights" ? (
          highlights.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-slate-400">
              {t("bookshelf.emptyHighlights")}
            </p>
          ) : (
            <ul className="space-y-2">
              {highlights.map((ann) => {
                const swatch = BOOK_ANNOTATION_SWATCHES[ann.color] ?? BOOK_ANNOTATION_SWATCHES.amber;
                const isEditing = editingNoteId === ann.id;
                return (
                  <li
                    key={ann.id}
                    className="group rounded-lg border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] p-2.5 transition hover:border-slate-300"
                    style={{ borderLeftWidth: "3px", borderLeftColor: swatch.cardBorder }}
                  >
                    <button
                      type="button"
                      onClick={() => onJumpAnnotation(ann)}
                      title={t("bookshelf.jumpToPassage")}
                      className="block w-full text-left"
                    >
                      <p className="line-clamp-4 text-xs leading-relaxed text-slate-800">
                        {ann.quote}
                      </p>
                    </button>

                    {isEditing ? (
                      <div className="mt-2 space-y-1.5">
                        <textarea
                          rows={2}
                          value={noteDraft}
                          onChange={(event) => setNoteDraft(event.target.value)}
                          placeholder={t("bookshelf.thoughtPlaceholder")}
                          className="w-full resize-none rounded-md border border-[var(--workspace-divider)] bg-transparent px-2 py-1 text-xs text-slate-800 outline-none focus:border-slate-400"
                        />
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setEditingNoteId(null)}
                            className="rounded px-2 py-0.5 text-[11px] text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-800"
                          >
                            {t("common.cancel")}
                          </button>
                          <button
                            type="button"
                            disabled={savingNote}
                            onClick={() => void saveEditingNote(ann)}
                            className="inline-flex items-center gap-1 rounded bg-[var(--brand-green)] px-2 py-0.5 text-[11px] font-medium text-white transition hover:opacity-90 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" />
                            <span>{t("common.save")}</span>
                          </button>
                        </div>
                      </div>
                    ) : ann.note ? (
                      <p className="mt-1.5 rounded-md bg-[var(--workspace-memo-list)] px-2 py-1 text-[11px] leading-relaxed text-slate-600">
                        {ann.note}
                      </p>
                    ) : null}

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="truncate text-[10px] text-slate-400">
                        {ann.locationLabel}
                      </span>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => onCiteAnnotation(ann)}
                          title={t("bookshelf.citeToNote")}
                          aria-label={t("bookshelf.citeToNote")}
                          className="flex h-6 w-6 items-center justify-center rounded text-slate-400 transition hover:bg-[var(--workspace-hover)] hover:text-amber-700 dark:hover:text-amber-300"
                        >
                          <Quote className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditingNote(ann)}
                          title={t("common.edit")}
                          aria-label={t("common.edit")}
                          className="flex h-6 w-6 items-center justify-center rounded text-slate-400 transition hover:bg-[var(--workspace-hover)] hover:text-slate-800"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteAnnotation(ann.id)}
                          title={t("bookshelf.removeAnnotation")}
                          aria-label={t("bookshelf.removeAnnotation")}
                          className="flex h-6 w-6 items-center justify-center rounded text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )
        ) : null}

        {activeTab === "bookmarks" ? (
          bookmarks.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-slate-400">
              {t("bookshelf.emptyBookmarks")}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {bookmarks.map((bm) => (
                <li
                  key={bm.id}
                  className="group flex items-start gap-2 rounded-lg border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] px-2.5 py-2 transition hover:border-slate-300"
                >
                  <Bookmark className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <button
                    type="button"
                    onClick={() => onJumpAnnotation(bm)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-xs font-medium text-slate-800">
                      {bm.locationLabel || t("bookshelf.bookmarks")}
                    </p>
                    {bm.quote ? (
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500">
                        {bm.quote}
                      </p>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteAnnotation(bm.id)}
                    title={t("bookshelf.removeBookmark")}
                    aria-label={t("bookshelf.removeBookmark")}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-70 transition hover:bg-rose-50 hover:text-rose-600 hover:opacity-100 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : null}

        {activeTab === "notes" ? (
          backlinks.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs leading-relaxed text-slate-400">
              {preferZh
                ? "暂无关联笔记。在书内划词点击「引用到笔记」后，引用本书的笔记会显示在这里，支持双向跳转。"
                : "No linked notes yet. Cite a passage to a note and linked notes will appear here for bidirectional jumping."}
            </p>
          ) : (
            <ul className="space-y-2">
              {backlinks.map((item) => (
                <li
                  key={item.memoId}
                  className="rounded-lg border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] p-2.5 transition hover:border-slate-300"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenBacklinkInSplit) onOpenBacklinkInSplit(item.memoId);
                        else onOpenBacklinkMemo?.(item.memoId);
                      }}
                      title={item.title}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-xs font-medium text-slate-800 hover:underline">
                        {item.title}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {onOpenBacklinkInSplit ? (
                        <button
                          type="button"
                          onClick={() => onOpenBacklinkInSplit(item.memoId)}
                          title={preferZh ? "在右侧分屏打开笔记" : "Open note in split view"}
                          aria-label={preferZh ? "在右侧分屏打开笔记" : "Open note in split view"}
                          className="flex h-6 w-6 items-center justify-center rounded text-slate-400 transition hover:bg-[var(--workspace-hover)] hover:text-slate-800"
                        >
                          <Columns2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                      {onOpenBacklinkMemo ? (
                        <button
                          type="button"
                          onClick={() => onOpenBacklinkMemo(item.memoId)}
                          title={preferZh ? "直接跳转到此笔记" : "Jump to note"}
                          aria-label={preferZh ? "直接跳转到此笔记" : "Jump to note"}
                          className="flex h-6 w-6 items-center justify-center rounded text-slate-400 transition hover:bg-[var(--workspace-hover)] hover:text-slate-800"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {item.citations.length > 0 ? (
                    <div className="mt-2 space-y-1.5">
                      {item.citations.map((citation, index) => (
                        <div
                          key={`${item.memoId}-${index}`}
                          className="flex items-start gap-1 rounded-md bg-[var(--workspace-memo-list)] transition hover:bg-[var(--workspace-hover)]"
                        >
                          <button
                            type="button"
                            disabled={!citation.loc || !onJumpLocation}
                            onClick={() => {
                              if (citation.loc && onJumpLocation) onJumpLocation(citation.loc);
                            }}
                            title={citation.loc
                              ? (preferZh ? "跳转到书内对应位置" : "Jump to passage in book")
                              : citation.label}
                            className="min-w-0 flex-1 px-2 py-1.5 text-left"
                          >
                            {citation.quote ? (
                              <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-700">
                                {citation.quote}
                              </p>
                            ) : null}
                            <p className="mt-0.5 truncate text-[10px] text-slate-400">
                              {citation.label}
                            </p>
                          </button>
                          {onRequestUncite ? (
                            <button
                              type="button"
                              onClick={() => onRequestUncite({
                                bookId: book.id,
                                memoId: item.memoId,
                                memoTitle: item.title,
                                loc: citation.loc,
                                quote: citation.quote,
                              })}
                              title={preferZh ? "取消引用" : "Remove citation"}
                              aria-label={preferZh ? "取消引用" : "Remove citation"}
                              className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-70 transition hover:bg-rose-50 hover:text-rose-600 hover:opacity-100 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                            >
                              <Unlink className="h-3 w-3" />
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : item.excerpt ? (
                    <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                      {item.excerpt}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )
        ) : null}

        {activeTab === "books" && books && onSelectBook ? (
          <ul className="space-y-1">
            {books.map((item) => {
              const active = item.id === book.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelectBook(item)}
                    className={cn(
                      "flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition",
                      active
                        ? "bg-[var(--workspace-selection)] text-slate-900"
                        : "text-slate-600 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                    )}
                  >
                    <BookOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-70" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{item.title}</p>
                      <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-slate-400">
                        <span className="truncate">{item.author || item.format.toUpperCase()}</span>
                        <span className="shrink-0 tabular-nums">{Math.round(item.progressPercent)}%</span>
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </aside>
  );
};
