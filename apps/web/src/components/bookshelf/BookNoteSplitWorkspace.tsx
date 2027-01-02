import {
  Suspense,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { BookOpen, Check, ChevronDown, FileText, Loader2, Plus, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  BookRecord,
  BookUnciteRequest,
  MemoDetail,
  MemoSummary,
  Notebook,
  ResolvedNoteProse,
} from "@edgeever/shared";
import { EditorPaneErrorBoundary } from "@/components/EditorPaneErrorBoundary";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DesktopFocusWidth, ShortcutSettings } from "@/lib/app-helpers";
import { BOOK_SPLIT_DEFAULT_RATIO } from "@/lib/book-split-store";
import { putLocalMemo } from "@/lib/local-mirror";
import type { EdgeEverPluginHost } from "@/lib/plugins/plugin-host";
import type { EdgeEverRepository } from "@/lib/repository";
import { cn } from "@/lib/utils";
import {
  applySavedMemoToWorkspaceCache,
  invalidateSavedMemoWorkspaceQueries,
  memoDetailQueryKey,
} from "@/lib/workspace-memo-cache";
import { EditorPane } from "@/lib/workspace-panes";
import { BookReaderPane } from "./BookReaderPane";

const SPLIT_NOTE_PICKER_LIMIT = 200;

export type BookNoteSplitWorkspaceProps = {
  bookId: string;
  books: BookRecord[];
  memoId: string | null;
  ratio: number;
  jumpTarget: { loc: string; nonce: number } | null;
  onJumpConsumed: (nonce: number) => void;
  onSelectBook: (book: BookRecord) => void;
  onSelectMemo: (memoId: string) => void;
  onCreateNoteForBook: (bookTitle?: string) => Promise<void>;
  onRatioChange: (ratio: number) => void;
  onExitSplit: () => void;
  onCiteToNote: (payload: {
    book: BookRecord;
    quote: string;
    locationLabel: string;
    loc: string;
  }) => void;
  onOpenBookLink: (bookId: string, loc: string | null) => void;
  onRequestUncite?: (payload: BookUnciteRequest) => void;
  onOpenNoteStandalone?: (memoId: string) => void;
  repository: EdgeEverRepository;
  queryClient: QueryClient;
  localDataScope: string;
  notebooks: Notebook[];
  availableMemos: MemoSummary[];
  noteProse: ResolvedNoteProse;
  shortcutSettings: ShortcutSettings;
  desktopFocusWidth: DesktopFocusWidth;
  setDesktopFocusWidth: (width: DesktopFocusWidth) => void;
  imageCompressionEnabled: boolean;
  pluginHost: EdgeEverPluginHost;
  demoMode: boolean;
  companionAvailable: boolean;
  readOnly?: boolean;
  onDeleteMemo: (memoId: string) => void;
  onPermanentDeleteMemo: (memoId: string) => void;
  onRestoreMemo: (memoId: string) => Promise<void>;
  onSaveAsTemplate: (memo: MemoDetail, name: string) => Promise<void>;
  onDuplicateMemo: (memo: { id: string; title: string | null }) => void;
  onOpenExecutionCenter: () => void;
  onOpenAiPrompts: () => void;
  onOpenCompanionNote: (memoId: string, notebookId: string, options?: { search?: string; heading?: string | null }) => void;
  onSyncRequested: () => Promise<void>;
  onRunQueuedSync: () => Promise<void>;
  onRefreshWorkspaceFromServer: () => Promise<unknown>;
  onRegisterPendingSave: (save: (() => Promise<boolean>) | null) => void;
  onEditorMemoNotebookChanged: (memo: { id: string; notebookId: string }) => void;
};

export const BookNoteSplitWorkspace = ({
  bookId,
  books,
  memoId,
  ratio,
  jumpTarget,
  onJumpConsumed,
  onSelectBook,
  onSelectMemo,
  onCreateNoteForBook,
  onRatioChange,
  onExitSplit,
  onCiteToNote,
  onOpenBookLink,
  onRequestUncite,
  onOpenNoteStandalone,
  repository,
  queryClient,
  localDataScope,
  notebooks,
  availableMemos,
  noteProse,
  shortcutSettings,
  desktopFocusWidth,
  setDesktopFocusWidth,
  imageCompressionEnabled,
  pluginHost,
  demoMode,
  companionAvailable,
  readOnly = false,
  onDeleteMemo,
  onPermanentDeleteMemo,
  onRestoreMemo,
  onSaveAsTemplate,
  onDuplicateMemo,
  onOpenExecutionCenter,
  onOpenAiPrompts,
  onOpenCompanionNote,
  onSyncRequested,
  onRunQueuedSync,
  onRefreshWorkspaceFromServer,
  onRegisterPendingSave,
  onEditorMemoNotebookChanged,
}: BookNoteSplitWorkspaceProps) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [creatingNote, setCreatingNote] = useState(false);
  const [mobilePane, setMobilePane] = useState<"book" | "note">("book");

  const currentBook = useMemo(
    () => books.find((item) => item.id === bookId) ?? null,
    [books, bookId],
  );

  // Fallback memo list when desktop tree memos aren't loaded (e.g. mobile viewports).
  const fallbackMemosQuery = useQuery({
    queryKey: ["memos", "book-split-picker"],
    queryFn: async () => {
      const result = await repository.listMemos({
        notebookId: null,
        trash: false,
        filter: "all",
        sort: "updated-desc",
        offset: 0,
        limit: SPLIT_NOTE_PICKER_LIMIT,
        includeTotal: false,
      });
      return result.memos;
    },
    enabled: availableMemos.length === 0,
    networkMode: "offlineFirst",
  });

  const allSelectableMemos = availableMemos.length > 0
    ? availableMemos
    : (fallbackMemosQuery.data ?? []);

  const filteredMemos = useMemo(() => {
    const query = pickerQuery.trim().toLowerCase();
    if (!query) return allSelectableMemos;
    return allSelectableMemos.filter((memo) => {
      const title = (memo.title || "").toLowerCase();
      const excerpt = (memo.excerpt || "").toLowerCase();
      return title.includes(query) || excerpt.includes(query);
    });
  }, [allSelectableMemos, pickerQuery]);

  const splitMemoQuery = useQuery({
    queryKey: memoId ? memoDetailQueryKey(memoId, "notebook") : ["memo", null, "book-split"],
    queryFn: () => repository.getMemo(memoId as string, false),
    enabled: Boolean(memoId),
    networkMode: "offlineFirst",
  });

  const cachedSplitMemo = memoId
    ? queryClient.getQueryData<{ memo: MemoDetail }>(memoDetailQueryKey(memoId, "notebook"))?.memo ?? null
    : null;
  const splitMemo = splitMemoQuery.data?.memo ?? cachedSplitMemo;

  const activeMemoTitle =
    splitMemo?.title?.trim()
    || allSelectableMemos.find((item) => item.id === memoId)?.title?.trim()
    || (memoId ? t("common.untitledMemo") : t("bookshelf.switchNote"));

  const updateRatioFromClientX = (clientX: number) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;
    onRatioChange((clientX - rect.left) / rect.width);
  };

  const handleGutterPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    draggingRef.current = true;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    updateRatioFromClientX(event.clientX);
  };

  const handleGutterPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateRatioFromClientX(event.clientX);
  };

  const handleGutterPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleCreateNoteClick = async () => {
    if (creatingNote) return;
    setCreatingNote(true);
    try {
      await onCreateNoteForBook(currentBook?.title);
      setPickerOpen(false);
      setMobilePane("note");
    } finally {
      setCreatingNote(false);
    }
  };

  const handleSplitMemoSaved = async (savedMemo: MemoDetail) => {
    const previousMemo = splitMemo?.id === savedMemo.id ? splitMemo : null;
    await putLocalMemo(localDataScope, savedMemo);
    const movedNotebook = applySavedMemoToWorkspaceCache({
      queryClient,
      memo: savedMemo,
      previousMemo,
      optimisticNotebookCounts: !window.edgeeverDesktop?.isAvailable,
      memoView: "notebook",
      onNotebookMoved: onEditorMemoNotebookChanged,
    });
    if (savedMemo.rowPage && savedMemo.title !== previousMemo?.title) {
      await onRunQueuedSync();
    }
    await invalidateSavedMemoWorkspaceQueries(queryClient, { movedNotebook });
  };

  const beforeCompanionApply = async () => {
    const { assertCompanionChangesSynced } = await import("@/lib/companion-actions");
    await assertCompanionChangesSynced(localDataScope);
  };

  const onCompanionNotesChanged = async () => {
    const result = await onRefreshWorkspaceFromServer();
    if (result && typeof result === "object" && "skipped" in result && result.skipped) {
      throw new Error("Workspace refresh was skipped.");
    }
  };

  return (
    <div
      ref={containerRef}
      data-book-split-workspace="true"
      className={cn(
        "flex h-full min-h-0 w-full flex-col gap-2 bg-[var(--workspace-canvas)] p-2 lg:flex-row",
        dragging && "select-none",
      )}
    >
      {/* Mobile pane switch (< lg) */}
      <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] px-2 py-1.5 lg:hidden">
        <div className="flex items-center gap-1 rounded-lg bg-[var(--workspace-sidebar)] p-0.5">
          <button
            type="button"
            onClick={() => setMobilePane("book")}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
              mobilePane === "book"
                ? "bg-card text-slate-900 shadow-xs"
                : "text-slate-500 hover:text-slate-900",
            )}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("bookshelf.navLabel")}</span>
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("note")}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
              mobilePane === "note"
                ? "bg-card text-slate-900 shadow-xs"
                : "text-slate-500 hover:text-slate-900",
            )}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("quickNotes.notesNavLabel")}</span>
          </button>
        </div>
        <button
          type="button"
          onClick={onExitSplit}
          title={t("bookshelf.exitSplit")}
          aria-label={t("bookshelf.exitSplit")}
          className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Left Book Column */}
      <div
        style={{ "--book-split-left-width": `${ratio * 100}%` } as CSSProperties}
        className={cn(
          "h-full min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] lg:flex lg:w-[var(--book-split-left-width)] lg:flex-none lg:shrink-0",
          mobilePane === "book" ? "flex" : "hidden",
        )}
      >
        <BookReaderPane
          bookId={bookId}
          books={books}
          inSplitMode={true}
          jumpTarget={jumpTarget}
          onJumpConsumed={onJumpConsumed}
          onCiteToNote={(payload) => {
            onCiteToNote(payload);
            setMobilePane("note");
          }}
          onToggleSplitMode={onExitSplit}
          onOpenBacklinkMemo={onOpenNoteStandalone}
          onOpenBacklinkInSplit={(targetMemoId) => {
            onSelectMemo(targetMemoId);
            setMobilePane("note");
          }}
          onRequestUncite={onRequestUncite}
          onSelectBook={onSelectBook}
        />
      </div>

      {/* Middle Draggable Resize Gutter */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("bookshelf.splitWithNote")}
        aria-valuemin={30}
        aria-valuemax={70}
        aria-valuenow={Math.round(ratio * 100)}
        tabIndex={0}
        onPointerDown={handleGutterPointerDown}
        onPointerMove={handleGutterPointerMove}
        onPointerUp={handleGutterPointerEnd}
        onPointerCancel={handleGutterPointerEnd}
        onDoubleClick={() => onRatioChange(BOOK_SPLIT_DEFAULT_RATIO)}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            event.stopPropagation();
            onRatioChange(ratio - 0.05);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            event.stopPropagation();
            onRatioChange(ratio + 0.05);
          }
        }}
        className="group hidden w-2 shrink-0 cursor-col-resize select-none touch-none items-center justify-center focus-visible:outline-none lg:flex"
      >
        <div
          className={cn(
            "h-12 w-1 rounded-full transition-colors",
            dragging
              ? "bg-slate-500"
              : "bg-[var(--workspace-divider)] group-hover:bg-slate-400",
          )}
        />
      </div>

      {/* Right Note Column */}
      <div
        data-split-note-pane="true"
        className={cn(
          "h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] lg:flex",
          mobilePane === "note" ? "flex" : "hidden",
        )}
      >
        {/* Top bar strictly matching BookReaderPane h-11 baseline */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--workspace-divider)] bg-[var(--workspace-editor)] px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <Popover
              open={pickerOpen}
              onOpenChange={(open) => {
                setPickerOpen(open);
                if (!open) setPickerQuery("");
              }}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={t("bookshelf.switchNote")}
                  className="flex h-7 max-w-[16rem] items-center gap-1.5 rounded-md border border-[var(--workspace-divider)] bg-card px-2 text-xs font-medium text-slate-700 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="min-w-0 truncate">{activeMemoTitle}</span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="w-72 border-[var(--workspace-divider)] bg-[var(--workspace-editor)] p-2 shadow-lg"
              >
                <div className="mb-2 flex items-center gap-1.5 rounded-md border border-[var(--workspace-divider)] bg-card px-2 py-1">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <input
                    type="search"
                    value={pickerQuery}
                    onChange={(event) => setPickerQuery(event.target.value)}
                    placeholder={t("quickSwitcher.placeholderTitle")}
                    aria-label={t("quickSwitcher.placeholderTitle")}
                    className="h-6 min-w-0 flex-1 bg-transparent text-xs text-slate-900 outline-none placeholder:text-slate-400"
                  />
                </div>
                <div className="max-h-64 space-y-0.5 overflow-y-auto">
                  {filteredMemos.length === 0 ? (
                    <p className="px-2 py-4 text-center text-xs text-slate-400">
                      {t("quickSwitcher.empty")}
                    </p>
                  ) : (
                    filteredMemos.map((item) => {
                      const selected = item.id === memoId;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onSelectMemo(item.id);
                            setPickerOpen(false);
                          }}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                            selected
                              ? "bg-[var(--workspace-sidebar-selection)] font-medium text-slate-900"
                              : "text-slate-600 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                          )}
                        >
                          <Check
                            className={cn("h-3.5 w-3.5 shrink-0", selected ? "opacity-100" : "opacity-0")}
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {item.title?.trim() || t("common.untitledMemo")}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </PopoverContent>
            </Popover>

            <button
              type="button"
              disabled={creatingNote}
              onClick={() => void handleCreateNoteClick()}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-600 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900 disabled:opacity-50"
            >
              {creatingNote ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{t("bookshelf.newNoteForBook")}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onExitSplit}
            title={t("bookshelf.exitSplit")}
            aria-label={t("bookshelf.exitSplit")}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-[var(--workspace-hover)] hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        {/* Right Editor Surface */}
        <div className="min-h-0 flex-1 overflow-hidden">
          {!memoId ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <FileText className="h-7 w-7 text-slate-300" aria-hidden="true" />
              <p className="text-xs text-slate-500">{t("bookshelf.switchNote")}</p>
              <button
                type="button"
                disabled={creatingNote}
                onClick={() => void handleCreateNoteClick()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--workspace-divider)] bg-card px-3 text-xs font-medium text-slate-700 transition hover:bg-[var(--workspace-hover)]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("bookshelf.newNoteForBook")}</span>
              </button>
            </div>
          ) : (
            <EditorPaneErrorBoundary resetKey={memoId} onBackToList={onExitSplit}>
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    {t("common.loading")}
                  </div>
                }
              >
                <EditorPane
                  key={memoId}
                  memo={splitMemo}
                  isLoading={splitMemoQuery.isLoading}
                  repository={repository}
                  localDataScope={localDataScope}
                  notebooks={notebooks}
                  noteProse={noteProse}
                  shortcutSettings={shortcutSettings}
                  desktopFocusMode={false}
                  onToggleDesktopFocusMode={() => undefined}
                  desktopFocusWidth={desktopFocusWidth}
                  onChangeDesktopFocusWidth={setDesktopFocusWidth}
                  mobileDefaultEditMemoId={null}
                  isTrashView={false}
                  readOnly={readOnly}
                  imageCompressionEnabled={imageCompressionEnabled}
                  pluginHost={pluginHost}
                  demoMode={demoMode}
                  companionAvailable={companionAvailable}
                  beforeCompanionApply={beforeCompanionApply}
                  onCompanionNotesChanged={onCompanionNotesChanged}
                  onOpenCompanionNote={onOpenCompanionNote}
                  onOpenExecutionCenter={onOpenExecutionCenter}
                  onOpenAiPrompts={onOpenAiPrompts}
                  onOpenMemo={(targetMemoId) => onSelectMemo(targetMemoId)}
                  onOpenBookLink={onOpenBookLink}
                  onRequestUnciteBookLink={onRequestUncite}
                  onBackToList={onExitSplit}
                  onSaved={handleSplitMemoSaved}
                  onDeleted={async (deletedId) => {
                    onDeleteMemo(deletedId);
                  }}
                  onPermanentDeleted={async (deletedId) => {
                    onPermanentDeleteMemo(deletedId);
                  }}
                  onRestored={onRestoreMemo}
                  onMobileDefaultEditConsumed={() => undefined}
                  onSaveAsTemplate={onSaveAsTemplate}
                  onDuplicateMemo={onDuplicateMemo}
                  onSyncRequested={onSyncRequested}
                  onRegisterPendingSave={onRegisterPendingSave}
                  searchFocusToken={0}
                  replaceFocusToken={0}
                  aiAssistantOpenToken={0}
                  saveAndSyncToken={0}
                  readingProtectionToggleToken={0}
                  editorModeToggleToken={0}
                  outlineToggleToken={0}
                  outlineDefaultCollapsed={true}
                  embeddedInSplit={true}
                />
              </Suspense>
            </EditorPaneErrorBoundary>
          )}
        </div>
      </div>
    </div>
  );
};
