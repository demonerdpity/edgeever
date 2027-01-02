import {
  memo,
  useCallback,
  useEffect,
  useRef,
  type ComponentProps,
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { getWorkspaceSession } from "@/lib/api";
import { useTranslation } from "react-i18next";
import {
  markdownToDoc,
  posterFallbackMarkdown,
  serializePosterDocument,
  type BookUnciteRequest,
  type MemoDetail,
  type Notebook,
  type ResolvedNoteProse,
} from "@edgeever/shared";
import { EditorPaneErrorBoundary } from "@/components/EditorPaneErrorBoundary";
import type { PluginNavigationRequest } from "@/hooks/useWorkspacePluginHost";
import type {
  DesktopFocusWidth,
  MemoDeleteConfirmation,
  MemoDocumentActionRequest,
  MemoFilterMode,
  MemoSortMode,
  MemoView,
  ShortcutSettings,
} from "@/lib/app-helpers";
import { prefersChineseContent } from "@/lib/bilingual-content-locale";
import {
  closeEditorTab,
  openOrActivateEditorTab,
  removeEditorTabsByIds,
  setActiveEditorTabMemoId,
  updateEditorTabMeta,
  useEditorTabs,
  type EditorTab,
} from "@/lib/editor-tabs-store";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { putLocalMemo } from "@/lib/local-mirror";
import type { EdgeEverPluginHost } from "@/lib/plugins/plugin-host";
import type { EdgeEverRepository } from "@/lib/repository";
import {
  applySavedMemoToWorkspaceCache,
  invalidateSavedMemoWorkspaceQueries,
} from "@/lib/workspace-memo-cache";
import { DrawioEditorPane, EditorPane, MindMapEditorPane } from "@/lib/workspace-panes";
import type { WorkspaceRefreshMode } from "@/lib/workspace-refresh";

const DiagramEditorPane = lazyWithRetry(() => import("@/components/DiagramEditorPane"));
const TableEditorPane = lazyWithRetry(() => import("@/components/TableEditorPane"));
const PosterEditorPane = lazyWithRetry(() => import("@/components/PosterEditorPane"));

type SlotScopedTokens = {
  searchFocusToken: number;
  replaceFocusToken: number;
  aiAssistantOpenToken: number;
  saveAndSyncToken: number;
  readingProtectionToggleToken: number;
  editorModeToggleToken: number;
  outlineToggleToken: number;
  titleFocusToken: number;
  bodyFocusToken: number;
};

const ZERO_SLOT_TOKENS: SlotScopedTokens = {
  searchFocusToken: 0,
  replaceFocusToken: 0,
  aiAssistantOpenToken: 0,
  saveAndSyncToken: 0,
  readingProtectionToggleToken: 0,
  editorModeToggleToken: 0,
  outlineToggleToken: 0,
  titleFocusToken: 0,
  bodyFocusToken: 0,
};

/**
 * Memoizes the inner EditorPane so flipping the active kept-alive tab never
 * reconciles EditorPane, EditorToolbar, Radix tooltips, or i18n strings.
 */
const StableKeptAliveEditorPane = memo(
  ({ paneProps }: { paneProps: ComponentProps<typeof EditorPane> }) => (
    <EditorPane {...paneProps} isActiveTab />
  ),
  (prev, next) => {
    const a = prev.paneProps;
    const b = next.paneProps;
    return (
      a.memo === b.memo
      && a.isLoading === b.isLoading
      && a.notebooks === b.notebooks
      && a.desktopFocusMode === b.desktopFocusMode
      && a.desktopFocusWidth === b.desktopFocusWidth
      && a.noteProse === b.noteProse
      && a.readOnly === b.readOnly
      && a.isTrashView === b.isTrashView
      && a.contentSearchQuery === b.contentSearchQuery
      && a.shortcutSettings === b.shortcutSettings
      && a.selectionActionBar === b.selectionActionBar
      && a.rowTableLink === b.rowTableLink
      && a.pluginNavigationRequest === b.pluginNavigationRequest
      && a.documentActionRequest === b.documentActionRequest
      && a.searchFocusToken === b.searchFocusToken
      && a.replaceFocusToken === b.replaceFocusToken
      && a.aiAssistantOpenToken === b.aiAssistantOpenToken
      && a.saveAndSyncToken === b.saveAndSyncToken
      && a.readingProtectionToggleToken === b.readingProtectionToggleToken
      && a.editorModeToggleToken === b.editorModeToggleToken
      && a.outlineToggleToken === b.outlineToggleToken
      && a.titleFocusToken === b.titleFocusToken
      && a.bodyFocusToken === b.bodyFocusToken
      && a.onOpenBookLink === b.onOpenBookLink
      && a.onRequestUnciteBookLink === b.onRequestUnciteBookLink
      && a.outlineDefaultCollapsed === b.outlineDefaultCollapsed
    );
  },
);

const ACTIVE_TAB_SLOT_STYLE: CSSProperties = { opacity: 1, zIndex: 10 };
const INACTIVE_TAB_SLOT_STYLE: CSSProperties = { opacity: 0, zIndex: -10 };

const KeptAliveEditorSlot = ({
  isActive,
  paneProps,
}: {
  isActive: boolean;
  paneProps: ComponentProps<typeof EditorPane>;
}) => (
  <div
    data-editor-tab-slot={paneProps.memo?.id}
    data-editor-tab-active={isActive ? "true" : "false"}
    className="absolute inset-0 h-full w-full min-h-0 min-w-0 bg-[var(--workspace-editor)]"
    style={isActive ? ACTIVE_TAB_SLOT_STYLE : INACTIVE_TAB_SLOT_STYLE}
  >
    <StableKeptAliveEditorPane paneProps={paneProps} />
  </div>
);
const WhiteboardEditorPane = lazyWithRetry(() => import("@/components/WhiteboardEditorPane"));
const InfographicEditorPane = lazyWithRetry(() => import("@/components/InfographicEditorPane"));

export type WorkspaceEditorSurfaceProps = {
  selectedMemo: MemoDetail | null;
  selectedMemoId: string | null;
  selectedDiagram: boolean;
  selectedPosterNote: boolean;
  selectedWhiteboardNote: boolean;
  selectedDrawioNote: boolean;
  selectedMindMapNote: boolean;
  selectedInfographicNote: boolean;
  selectedTableNote: boolean;
  selectedTableView: { memoId: string; viewId: string } | null;
  setSelectedTableView: Dispatch<SetStateAction<{ memoId: string; viewId: string } | null>>;
  notebooks: Notebook[];
  repository: EdgeEverRepository;
  queryClient: QueryClient;
  localDataScope: string;
  pluginHost: EdgeEverPluginHost;
  pluginNavigationRequest: PluginNavigationRequest | null;
  memoView: MemoView;
  demoMode: boolean;
  companionAvailable: boolean;
  desktopFocusModeActive: boolean;
  desktopFocusWidth: DesktopFocusWidth;
  setDesktopFocusWidth: (width: DesktopFocusWidth) => void;
  toggleDesktopFocusMode: () => void;
  noteProse: ResolvedNoteProse;
  createdMemoEditId: string | null;
  isMemoLoading: boolean;
  search: string;
  selectedNotebookId: string | null;
  memoFilterMode: MemoFilterMode;
  memoSortMode: MemoSortMode;
  selectedNotebookScopeIds: string[] | null;
  selectedTag: string | null;
  noteSearchFocusToken: number;
  noteReplaceFocusToken: number;
  noteAiAssistantOpenToken: number;
  noteSaveAndSyncToken: number;
  noteReadingProtectionToggleToken: number;
  noteEditorModeToggleToken: number;
  noteOutlineToggleToken: number;
  noteTitleFocusToken: number;
  noteBodyFocusToken: number;
  shortcutSettings: ShortcutSettings;
  memoDocumentActionRequest: MemoDocumentActionRequest | null;
  setMemoDocumentActionRequest: Dispatch<SetStateAction<MemoDocumentActionRequest | null>>;
  imageCompressionEnabled: boolean;
  memoSelectionActionBar: ReactNode;
  linkedRowTable: { title: string; onOpen: () => void } | null;
  noteWindowsAvailable: boolean;
  onErrorBoundaryBackToList: () => void;
  onBackToListSimple: () => void;
  onBackToListClearingSelection: () => void;
  onBackToListFromRichEditor: () => void;
  onDeleteMemo: (memoId: string) => void;
  setMemoDeleteConfirmation: Dispatch<SetStateAction<MemoDeleteConfirmation | null>>;
  onRestoreMemo: (memoId: string) => Promise<void>;
  onSaveAsTemplate: (memo: MemoDetail, name: string) => Promise<void>;
  onOpenExecutionCenter: () => void;
  onOpenAiPrompts: () => void;
  onOpenPluginNote: (memoId: string, notebookId: string, options?: { search?: string; heading?: string | null }) => void;
  /** Switches to a quick note already open in the tab strip without leaving the quick view. */
  onOpenQuickNoteTab: (memoId: string) => void;
  /** Opens the "turn into a note" dialog for a quick note. */
  onPromoteQuickNote: (memoId: string) => void;
  /** Floats a quick note as a sticky reference card. */
  onFloatQuickNote: (memoId: string) => void;
  onOpenLinkedMemo: (memoId: string, options?: { heading?: string | null }) => void | Promise<void>;
  onOpenBookLink?: (bookId: string, loc: string | null) => void;
  onRequestUnciteBookLink?: (payload: BookUnciteRequest) => void;
  outlineDefaultCollapsed?: boolean;
  activeWorkspaceTabId?: string | null;
  onSelectWorkspaceTab?: (tab: EditorTab) => void;
  onCloseWorkspaceTab?: (tab: EditorTab) => void;
  onMarkUserUrlNavigation: () => void;
  onSaveTableSnapshot: (memo: MemoDetail, syncPages?: boolean) => Promise<void>;
  onOpenRowPage: (tableId: string, recordId: string) => Promise<void>;
  onCreatePosterMemo: (payload: {
    notebookId: string;
    title: string;
    contentJson: ReturnType<typeof markdownToDoc>;
    contentMarkdown: string;
    tags: string[];
  }) => Promise<unknown>;
  onSyncMemosManually: () => Promise<void>;
  onRunQueuedSync: () => Promise<void>;
  onRefreshWorkspaceFromServer: (mode: WorkspaceRefreshMode) => Promise<{ skipped?: boolean } | unknown>;
  onMobileDefaultEditConsumed: () => void;
  onDuplicateMemo: (memo: { id: string; title: string | null }) => void;
  onOpenMemoInNewWindow: (memoId: string) => void;
  onRegisterPendingEditorSave: (save: (() => Promise<boolean>) | null) => void;
  onEditorMemoNotebookChanged: (memo: { id: string; notebookId: string }) => void;
};

export const WorkspaceEditorSurface = ({
  selectedMemo,
  selectedMemoId,
  selectedDiagram,
  selectedPosterNote,
  selectedWhiteboardNote,
  selectedDrawioNote,
  selectedMindMapNote,
  selectedInfographicNote,
  selectedTableNote,
  selectedTableView,
  setSelectedTableView,
  notebooks,
  repository,
  queryClient,
  localDataScope,
  pluginHost,
  pluginNavigationRequest,
  memoView,
  demoMode,
  companionAvailable,
  desktopFocusModeActive,
  desktopFocusWidth,
  setDesktopFocusWidth,
  toggleDesktopFocusMode,
  noteProse,
  createdMemoEditId,
  isMemoLoading,
  search,
  selectedNotebookId,
  memoFilterMode,
  memoSortMode,
  selectedNotebookScopeIds,
  selectedTag,
  noteSearchFocusToken,
  noteReplaceFocusToken,
  noteAiAssistantOpenToken,
  noteSaveAndSyncToken,
  noteReadingProtectionToggleToken,
  noteEditorModeToggleToken,
  noteOutlineToggleToken,
  noteTitleFocusToken,
  noteBodyFocusToken,
  shortcutSettings,
  memoDocumentActionRequest,
  setMemoDocumentActionRequest,
  imageCompressionEnabled,
  memoSelectionActionBar,
  linkedRowTable,
  noteWindowsAvailable,
  onErrorBoundaryBackToList,
  onBackToListSimple,
  onBackToListClearingSelection,
  onBackToListFromRichEditor,
  onDeleteMemo,
  setMemoDeleteConfirmation,
  onRestoreMemo,
  onSaveAsTemplate,
  onOpenExecutionCenter,
  onOpenAiPrompts,
  onOpenPluginNote,
  onOpenQuickNoteTab,
  onPromoteQuickNote,
  onFloatQuickNote,
  onOpenLinkedMemo,
  onOpenBookLink,
  onRequestUnciteBookLink,
  outlineDefaultCollapsed,
  activeWorkspaceTabId,
  onSelectWorkspaceTab,
  onCloseWorkspaceTab,
  onMarkUserUrlNavigation,
  onSaveTableSnapshot,
  onOpenRowPage,
  onCreatePosterMemo,
  onSyncMemosManually,
  onRunQueuedSync,
  onRefreshWorkspaceFromServer,
  onMobileDefaultEditConsumed,
  onDuplicateMemo,
  onOpenMemoInNewWindow,
  onRegisterPendingEditorSave,
  onEditorMemoNotebookChanged,
}: WorkspaceEditorSurfaceProps) => {
  const { t, i18n } = useTranslation();
  const authSessionQuery = useQuery<{ readOnly?: boolean }>({
    queryKey: ["auth", "session"],
    queryFn: getWorkspaceSession,
    enabled: false,
  });
  const instanceReadOnly = (authSessionQuery.data ?? queryClient.getQueryData<{ readOnly?: boolean }>(["auth", "session"]))?.readOnly === true;
  const isReadOnlyStructuredNote = Boolean(
    selectedMemo && (memoView === "trash" || memoView === "shared" || selectedMemo.isDeleted || instanceReadOnly),
  );

  // Quick notes share the tab strip with notebook notes; structured editors and trash stay out.
  const tabbedView = memoView === "notebook" || memoView === "quick";
  const openRichEditorMemo = selectedMemo
    && tabbedView
    && !selectedMemo.isDeleted
    && !selectedDiagram
    && !selectedPosterNote
    && !selectedWhiteboardNote
    && !selectedDrawioNote
    && !selectedMindMapNote
    && !selectedInfographicNote
    && !selectedTableNote
    ? selectedMemo
    : null;
  const openRichEditorMemoId = openRichEditorMemo?.id ?? null;
  const openRichEditorMemoTitle = openRichEditorMemo?.title ?? "";
  const openRichEditorMemoNotebookId = openRichEditorMemo?.notebookId ?? null;

  // Kept-alive tab slots each need their own note snapshot, because every slot
  // owns a live editor instance that must not be re-hydrated on tab switch.
  const editorTabs = useEditorTabs();
  const noteTabs = editorTabs.filter((tab) => (tab.kind ?? "note") === "note");
  const cachedTabMemosRef = useRef(new Map<string, MemoDetail>());
  if (openRichEditorMemo) {
    const previous = cachedTabMemosRef.current.get(openRichEditorMemo.id);
    // Keep object identity when a background refetch returns an unchanged note
    // so kept-alive slots skip React reconciliation completely on tab switch.
    if (
      !previous
      || previous.updatedAt !== openRichEditorMemo.updatedAt
      || previous.title !== openRichEditorMemo.title
      || previous.notebookId !== openRichEditorMemo.notebookId
      || Boolean(previous.isQuickNote) !== Boolean(openRichEditorMemo.isQuickNote)
      || previous.contentMarkdown !== openRichEditorMemo.contentMarkdown
      || previous.tags.length !== openRichEditorMemo.tags.length
      || previous.tags.some((tag, index) => tag !== openRichEditorMemo.tags[index])
    ) {
      cachedTabMemosRef.current.set(openRichEditorMemo.id, openRichEditorMemo);
    }
  }

  // Closing a tab, or the LRU cap evicting it, drops the slot and frees its memory.
  useEffect(() => {
    const liveMemoIds = new Set(noteTabs.map((tab) => tab.memoId));
    if (openRichEditorMemoId) liveMemoIds.add(openRichEditorMemoId);
    for (const memoId of cachedTabMemosRef.current.keys()) {
      if (!liveMemoIds.has(memoId)) cachedTabMemosRef.current.delete(memoId);
    }
  }, [editorTabs, openRichEditorMemoId]);

  // Strip order is stable and keyed by memo id, so switching tabs never reorders
  // (or remounts) a slot's DOM. The list must not depend on the note detail that
  // is loading, otherwise every switch would tear the other slots down.
  const tabSlots = tabbedView
    ? [
        ...noteTabs
          .map((tab) => cachedTabMemosRef.current.get(tab.memoId))
          .filter((memo): memo is MemoDetail => Boolean(memo)),
        ...(openRichEditorMemo && !noteTabs.some((tab) => tab.memoId === openRichEditorMemo.id)
          ? [openRichEditorMemo]
          : []),
      ]
    : [];
  // Switching to an already cached tab flips visibility in the same frame, even
  // while TanStack Query is still refetching the note in the background.
  const activeTabMemoId = tabbedView
    && selectedMemoId
    && cachedTabMemosRef.current.has(selectedMemoId)
    ? selectedMemoId
    : openRichEditorMemoId;

  // Route global shortcut tokens only to the currently active tab slot so
  // hidden tabs never re-render or spuriously open search/actions later.
  const prevGlobalTokensRef = useRef<SlotScopedTokens>({
    searchFocusToken: noteSearchFocusToken,
    replaceFocusToken: noteReplaceFocusToken,
    aiAssistantOpenToken: noteAiAssistantOpenToken,
    saveAndSyncToken: noteSaveAndSyncToken,
    readingProtectionToggleToken: noteReadingProtectionToggleToken,
    editorModeToggleToken: noteEditorModeToggleToken,
    outlineToggleToken: noteOutlineToggleToken,
    titleFocusToken: noteTitleFocusToken,
    bodyFocusToken: noteBodyFocusToken,
  });
  const slotTokensMapRef = useRef(new Map<string, SlotScopedTokens>());
  const currentGlobalTokens: SlotScopedTokens = {
    searchFocusToken: noteSearchFocusToken,
    replaceFocusToken: noteReplaceFocusToken,
    aiAssistantOpenToken: noteAiAssistantOpenToken,
    saveAndSyncToken: noteSaveAndSyncToken,
    readingProtectionToggleToken: noteReadingProtectionToggleToken,
    editorModeToggleToken: noteEditorModeToggleToken,
    outlineToggleToken: noteOutlineToggleToken,
    titleFocusToken: noteTitleFocusToken,
    bodyFocusToken: noteBodyFocusToken,
  };
  if (activeTabMemoId) {
    const prevGlobal = prevGlobalTokensRef.current;
    const prevSlot = slotTokensMapRef.current.get(activeTabMemoId) ?? ZERO_SLOT_TOKENS;
    let nextSlot = prevSlot;
    for (const key of Object.keys(ZERO_SLOT_TOKENS) as Array<keyof SlotScopedTokens>) {
      if (currentGlobalTokens[key] !== prevGlobal[key]) {
        if (nextSlot === prevSlot) nextSlot = { ...prevSlot };
        nextSlot[key] = prevSlot[key] + 1;
      }
    }
    if (nextSlot !== prevSlot) {
      slotTokensMapRef.current.set(activeTabMemoId, nextSlot);
    }
  }
  prevGlobalTokensRef.current = currentGlobalTokens;

  useEffect(() => {
    if (tabbedView) {
      setActiveEditorTabMemoId(activeTabMemoId);
    } else if (memoView !== "bookshelf") {
      setActiveEditorTabMemoId(null);
    }
    return () => {
      // No-op per switch; leaving the tabbed views clears above.
    };
  }, [tabbedView, activeTabMemoId, memoView]);

  const openRichEditorMemoIsQuickNote = Boolean(openRichEditorMemo?.isQuickNote);

  // Every opened note joins the tab strip; switching tabs reuses this same editor.
  useEffect(() => {
    if (!openRichEditorMemoId) return;
    openOrActivateEditorTab({
      memoId: openRichEditorMemoId,
      title: openRichEditorMemoTitle,
      notebookId: openRichEditorMemoNotebookId,
      isQuickNote: openRichEditorMemoIsQuickNote,
    });
    // Only opening a different note bumps its access time; edits are synced below.
  }, [openRichEditorMemoId]);

  useEffect(() => {
    if (!openRichEditorMemoId) return;
    updateEditorTabMeta(openRichEditorMemoId, {
      title: openRichEditorMemoTitle,
      notebookId: openRichEditorMemoNotebookId,
      isQuickNote: openRichEditorMemoIsQuickNote,
    });
  }, [openRichEditorMemoId, openRichEditorMemoIsQuickNote, openRichEditorMemoTitle, openRichEditorMemoNotebookId]);

  const activateTabMemoSynchronously = (memoId: string) => {
    const cached = cachedTabMemosRef.current.get(memoId);
    if (cached) {
      const tabMeta = noteTabs.find((tab) => tab.memoId === memoId);
      const effectiveIsQuickNote = tabMeta?.isQuickNote !== undefined
        ? Boolean(tabMeta.isQuickNote)
        : Boolean(cached.isQuickNote);
      const effectiveNotebookId = tabMeta?.notebookId ?? cached.notebookId;
      if (effectiveIsQuickNote !== Boolean(cached.isQuickNote) || effectiveNotebookId !== cached.notebookId) {
        cachedTabMemosRef.current.set(memoId, {
          ...cached,
          isQuickNote: effectiveIsQuickNote,
          notebookId: effectiveNotebookId ?? cached.notebookId,
        });
      }
      openOrActivateEditorTab({
        memoId: cached.id,
        title: tabMeta?.title ?? cached.title ?? "",
        notebookId: effectiveNotebookId,
        isQuickNote: effectiveIsQuickNote,
      });
      // A quick note must stay in the quick-notes view; a note opens in its notebook.
      if (effectiveIsQuickNote) onOpenQuickNoteTab(cached.id);
      else onOpenPluginNote(cached.id, effectiveNotebookId ?? "");
      return;
    }
    void onOpenLinkedMemo(memoId);
  };

  const handleSelectTabMemo = (memoId: string) => {
    if (memoId === activeTabMemoId) return;
    activateTabMemoSynchronously(memoId);
  };

  const handleCloseTabMemo = (memoId: string) => {
    const nextMemoId = closeEditorTab(memoId, activeTabMemoId);
    if (nextMemoId) activateTabMemoSynchronously(nextMemoId);
  };

  const tabHandlersRef = useRef({
    handleSelectTabMemo,
    handleCloseTabMemo,
    onSelectWorkspaceTab,
    onCloseWorkspaceTab,
  });
  tabHandlersRef.current = {
    handleSelectTabMemo,
    handleCloseTabMemo,
    onSelectWorkspaceTab,
    onCloseWorkspaceTab,
  };

  const stableSelectWorkspaceTab = useCallback((tab: EditorTab) => {
    if ((tab.kind ?? "note") === "note") {
      tabHandlersRef.current.handleSelectTabMemo(tab.memoId);
      return;
    }
    tabHandlersRef.current.onSelectWorkspaceTab?.(tab);
  }, []);

  const stableCloseWorkspaceTab = useCallback((tab: EditorTab) => {
    if (tabHandlersRef.current.onCloseWorkspaceTab) {
      tabHandlersRef.current.onCloseWorkspaceTab(tab);
      return;
    }
    tabHandlersRef.current.handleCloseTabMemo(tab.memoId);
  }, []);

  const beforeCompanionApply = async () => {
    const { assertCompanionChangesSynced } = await import("@/lib/companion-actions");
    await assertCompanionChangesSynced(localDataScope);
  };

  const onCompanionNotesChanged = async () => {
    const result = await onRefreshWorkspaceFromServer("manual");
    if (result && typeof result === "object" && "skipped" in result && result.skipped) {
      throw new Error("Workspace refresh was skipped.");
    }
  };

  const syncSavedMemo = async (
    memo: MemoDetail,
    options?: {
      optimisticNotebookCounts?: boolean;
      beforeInvalidate?: () => Promise<void>;
      extraInvalidations?: Array<Promise<unknown>>;
      /** The note as it was before the save; a kept-alive tab saves its own snapshot. */
      previousMemo?: MemoDetail | null;
    },
  ) => {
    await putLocalMemo(localDataScope, memo);
    const movedNotebook = applySavedMemoToWorkspaceCache({
      queryClient,
      memo,
      previousMemo: options?.previousMemo ?? selectedMemo,
      optimisticNotebookCounts: options?.optimisticNotebookCounts,
      memoView,
      onNotebookMoved: onEditorMemoNotebookChanged,
    });
    await options?.beforeInvalidate?.();
    await invalidateSavedMemoWorkspaceQueries(queryClient, {
      movedNotebook,
      extraInvalidations: options?.extraInvalidations,
    });
  };

  const handleStructuredMemoSaved = (memo: MemoDetail) => syncSavedMemo(memo);

  const handleRichEditorMemoSaved = async (savedMemo: MemoDetail) => {
    const previousMemo = cachedTabMemosRef.current.get(savedMemo.id) ?? null;
    // Refresh the kept-alive snapshot so the slot never re-hydrates from stale content.
    if (previousMemo) cachedTabMemosRef.current.set(savedMemo.id, savedMemo);
    await syncSavedMemo(savedMemo, {
      // Desktop sync may have already counted this move while its PATCH was in flight.
      optimisticNotebookCounts: !window.edgeeverDesktop?.isAvailable,
      previousMemo,
      beforeInvalidate: async () => {
        if (savedMemo.rowPage && savedMemo.title !== (previousMemo?.title ?? selectedMemo?.title)) {
          await onRunQueuedSync();
        }
      },
      extraInvalidations: search.trim()
        ? [
            queryClient.invalidateQueries({
              queryKey: [
                "memos",
                memoView,
                selectedNotebookId,
                search,
                memoFilterMode,
                memoSortMode,
                selectedNotebookScopeIds,
                selectedTag,
              ],
              exact: true,
              refetchType: "active",
            }),
          ]
        : [],
    });
  };

  const handleDocumentActionConsumed = (requestId: number) => {
    setMemoDocumentActionRequest((current) => current?.id === requestId ? null : current);
  };

  // Props every kept-alive slot and the standalone pane share; only the note,
  // the per-tab tokens and the save registration differ per slot.
  const sharedEditorPaneProps = {
    rowTableLink: linkedRowTable,
    onCreatePoster: async (source: MemoDetail, text: string) => {
      const { buildPosterDesign } = await import("@/lib/poster-design/templates");
      const poster = {
        ...await buildPosterDesign({
          id: "folio",
          title: (source.title ?? t("poster.defaultHeading")).slice(0, 160),
          subtitle: text.slice(0, 240),
          width: 1080,
          height: 1440,
          zh: prefersChineseContent(i18n.language),
        }),
        sourceMemoId: source.id,
      };
      await onCreatePosterMemo({
        notebookId: source.notebookId,
        title: `${source.title || t("poster.name")} · ${t("poster.name")}`,
        contentJson: markdownToDoc(posterFallbackMarkdown(poster)),
        contentMarkdown: serializePosterDocument(poster),
        tags: source.tags,
      });
    },
    demoMode,
    onOpenExecutionCenter,
    repository,
    localDataScope,
    pluginHost,
    pluginNavigationRequest,
    onOpenAiPrompts,
    companionAvailable,
    beforeCompanionApply,
    onCompanionNotesChanged,
    onOpenCompanionNote: onOpenPluginNote,
    desktopFocusMode: desktopFocusModeActive,
    onToggleDesktopFocusMode: toggleDesktopFocusMode,
    desktopFocusWidth,
    onChangeDesktopFocusWidth: setDesktopFocusWidth,
    noteProse,
    mobileDefaultEditMemoId: createdMemoEditId,
    isTrashView: memoView === "trash",
    readOnly: memoView === "shared" || instanceReadOnly,
    notebooks,
    contentSearchQuery: search,
    shortcutSettings,
    onSyncRequested: onSyncMemosManually,
    onOpenMemo: onOpenLinkedMemo,
    onOpenBookLink,
    onRequestUnciteBookLink,
    outlineDefaultCollapsed,
    imageCompressionEnabled,
    selectionActionBar: memoSelectionActionBar,
    onBackToList: onBackToListFromRichEditor,
    onSaved: handleRichEditorMemoSaved,
    onDeleted: async (memoId: string) => {
      removeEditorTabsByIds([memoId]);
      onDeleteMemo(memoId);
    },
    onPermanentDeleted: async (memoId: string) => {
      removeEditorTabsByIds([memoId]);
      setMemoDeleteConfirmation({ kind: "single", memoIds: [memoId], permanent: true });
    },
    onRestored: onRestoreMemo,
    onMobileDefaultEditConsumed,
    onSaveAsTemplate,
    onDuplicateMemo,
    onOpenInNewWindow: noteWindowsAvailable && memoView === "notebook" ? onOpenMemoInNewWindow : undefined,
    // Only the notebook and quick views have a tab strip; trash/shared panes stay bar-free.
    onSelectTabMemo: tabbedView ? handleSelectTabMemo : undefined,
    onCloseTabMemo: tabbedView ? handleCloseTabMemo : undefined,
    activeWorkspaceTabId: tabbedView ? (activeWorkspaceTabId ?? activeTabMemoId) : undefined,
    onSelectWorkspaceTab: tabbedView ? stableSelectWorkspaceTab : undefined,
    onCloseWorkspaceTab: tabbedView ? stableCloseWorkspaceTab : undefined,
    onPromoteQuickNote,
    onFloatQuickNote,
  };

  // The pane used outside the tab strip: trash/shared views, structured notes'
  // neighbours and the empty/loading state.
  const standaloneEditorPaneProps = {
    ...sharedEditorPaneProps,
    memo: selectedMemo,
    isLoading: isMemoLoading,
    sharedOwnerLabel:
      memoView === "shared" && selectedMemo && "owner" in selectedMemo
        ? ((selectedMemo as { owner: { username: string; displayName: string | null } }).owner.displayName ||
          (selectedMemo as { owner: { username: string; displayName: string | null } }).owner.username)
        : null,
    sharedNotebookName:
      memoView === "shared" && selectedMemo && "notebookName" in selectedMemo
        ? (selectedMemo as { notebookName?: string | null }).notebookName ?? null
        : null,
    searchFocusToken: noteSearchFocusToken,
    replaceFocusToken: noteReplaceFocusToken,
    aiAssistantOpenToken: noteAiAssistantOpenToken,
    saveAndSyncToken: noteSaveAndSyncToken,
    readingProtectionToggleToken: noteReadingProtectionToggleToken,
    editorModeToggleToken: noteEditorModeToggleToken,
    outlineToggleToken: noteOutlineToggleToken,
    titleFocusToken: noteTitleFocusToken,
    bodyFocusToken: noteBodyFocusToken,
    documentActionRequest: memoDocumentActionRequest,
    onDocumentActionConsumed: handleDocumentActionConsumed,
    onRegisterPendingSave: onRegisterPendingEditorSave,
  };

  return (
    <EditorPaneErrorBoundary
      resetKey={tabbedView ? "editor-tabs" : (selectedMemo?.id ?? selectedMemoId)}
      onBackToList={onErrorBoundaryBackToList}
    >
      {selectedMemo && selectedDiagram ? (
        <DiagramEditorPane
          memo={selectedMemo}
          notebooks={notebooks}
          repository={repository}
          readOnly={isReadOnlyStructuredNote}
          desktopFocusMode={desktopFocusModeActive}
          onBackToList={onBackToListSimple}
          onDeleted={async (memoId) => {
            onDeleteMemo(memoId);
          }}
          onPermanentDeleted={async (memoId) => {
            setMemoDeleteConfirmation({ kind: "single", memoIds: [memoId], permanent: true });
          }}
          onRestored={onRestoreMemo}
          onSaved={handleStructuredMemoSaved}
          onSaveAsTemplate={onSaveAsTemplate}
          onToggleDesktopFocusMode={toggleDesktopFocusMode}
          onOpenExecutionCenter={onOpenExecutionCenter}
          aiAssistantOpenToken={noteAiAssistantOpenToken}
          shortcutSettings={shortcutSettings}
          companionAvailable={companionAvailable}
          beforeCompanionApply={beforeCompanionApply}
          onCompanionNotesChanged={onCompanionNotesChanged}
          onOpenCompanionNote={onOpenPluginNote}
        />
      ) : selectedMemo && selectedPosterNote ? (
        <PosterEditorPane
          memo={selectedMemo}
          notebooks={notebooks}
          repository={repository}
          readOnly={isReadOnlyStructuredNote}
          desktopFocusMode={desktopFocusModeActive}
          onRegisterPendingSave={onRegisterPendingEditorSave}
          onBackToList={onBackToListClearingSelection}
          onOpenExecutionCenter={onOpenExecutionCenter}
          onToggleDesktopFocusMode={toggleDesktopFocusMode}
          aiAssistantOpenToken={noteAiAssistantOpenToken}
          shortcutSettings={shortcutSettings}
          companionAvailable={companionAvailable}
          beforeCompanionApply={beforeCompanionApply}
          onCompanionNotesChanged={onCompanionNotesChanged}
          onOpenCompanionNote={onOpenPluginNote}
          onSaved={handleStructuredMemoSaved}
        />
      ) : selectedMemo && selectedWhiteboardNote ? (
        <WhiteboardEditorPane
          memo={selectedMemo}
          notebooks={notebooks}
          repository={repository}
          readOnly={isReadOnlyStructuredNote}
          desktopFocusMode={desktopFocusModeActive}
          onRegisterPendingSave={onRegisterPendingEditorSave}
          onBackToList={onBackToListClearingSelection}
          onOpenExecutionCenter={onOpenExecutionCenter}
          onToggleDesktopFocusMode={toggleDesktopFocusMode}
          onSaved={handleStructuredMemoSaved}
        />
      ) : selectedMemo && selectedDrawioNote ? (
        <DrawioEditorPane
          memo={selectedMemo}
          notebooks={notebooks}
          repository={repository}
          readOnly={isReadOnlyStructuredNote}
          desktopFocusMode={desktopFocusModeActive}
          onRegisterPendingSave={onRegisterPendingEditorSave}
          onBackToList={onBackToListClearingSelection}
          onOpenExecutionCenter={onOpenExecutionCenter}
          onToggleDesktopFocusMode={toggleDesktopFocusMode}
          onSaved={handleStructuredMemoSaved}
        />
      ) : selectedMemo && selectedMindMapNote ? (
        <MindMapEditorPane
          memo={selectedMemo}
          notebooks={notebooks}
          repository={repository}
          readOnly={isReadOnlyStructuredNote}
          desktopFocusMode={desktopFocusModeActive}
          onRegisterPendingSave={onRegisterPendingEditorSave}
          onBackToList={onBackToListClearingSelection}
          onOpenExecutionCenter={onOpenExecutionCenter}
          onToggleDesktopFocusMode={toggleDesktopFocusMode}
          onSaved={handleStructuredMemoSaved}
        />
      ) : selectedMemo && selectedInfographicNote ? (
        <InfographicEditorPane
          memo={selectedMemo}
          notebooks={notebooks}
          repository={repository}
          readOnly={isReadOnlyStructuredNote}
          desktopFocusMode={desktopFocusModeActive}
          onBackToList={onBackToListSimple}
          onOpenExecutionCenter={onOpenExecutionCenter}
          onToggleDesktopFocusMode={toggleDesktopFocusMode}
          aiAssistantOpenToken={noteAiAssistantOpenToken}
          shortcutSettings={shortcutSettings}
          companionAvailable={companionAvailable}
          beforeCompanionApply={beforeCompanionApply}
          onCompanionNotesChanged={onCompanionNotesChanged}
          onOpenCompanionNote={onOpenPluginNote}
          onSaved={handleStructuredMemoSaved}
        />
      ) : selectedMemo && selectedTableNote ? (
        <TableEditorPane
          searchFocusToken={noteSearchFocusToken}
          key={selectedMemo.id}
          memo={selectedMemo}
          notebooks={notebooks}
          repository={repository}
          readOnly={isReadOnlyStructuredNote}
          requestedViewId={selectedTableView?.memoId === selectedMemo.id ? selectedTableView.viewId : null}
          onSelectViewId={(viewId, options) => {
            if (options?.userInitiated) {
              onMarkUserUrlNavigation();
            }
            setSelectedTableView(viewId ? { memoId: selectedMemo.id, viewId } : null);
          }}
          aiAssistantOpenToken={noteAiAssistantOpenToken}
          shortcutSettings={shortcutSettings}
          companionAvailable={companionAvailable}
          beforeCompanionApply={beforeCompanionApply}
          onCompanionNotesChanged={onCompanionNotesChanged}
          onOpenCompanionNote={onOpenPluginNote}
          onBackToList={onBackToListSimple}
          onSaved={onSaveTableSnapshot}
          onOpenPage={onOpenRowPage}
        />
      ) : tabSlots.length > 0 ? (
        <div className="relative h-full w-full min-h-0 min-w-0">
          {tabSlots.map((slotMemo) => {
            const isActive = slotMemo.id === activeTabMemoId;
            const slotTokens = slotTokensMapRef.current.get(slotMemo.id) ?? ZERO_SLOT_TOKENS;
            const slotDocAction = memoDocumentActionRequest?.memoId === slotMemo.id
              ? memoDocumentActionRequest
              : null;
            const slotPluginNav = pluginNavigationRequest?.noteId === slotMemo.id
              ? pluginNavigationRequest
              : null;
            return (
              <KeptAliveEditorSlot
                key={slotMemo.id}
                isActive={isActive}
                paneProps={{
                  ...sharedEditorPaneProps,
                  activeWorkspaceTabId: slotMemo.id,
                  pluginNavigationRequest: slotPluginNav,
                  memo: slotMemo,
                  isLoading: isActive && isMemoLoading && !cachedTabMemosRef.current.has(slotMemo.id),
                  searchFocusToken: slotTokens.searchFocusToken,
                  replaceFocusToken: slotTokens.replaceFocusToken,
                  aiAssistantOpenToken: slotTokens.aiAssistantOpenToken,
                  saveAndSyncToken: slotTokens.saveAndSyncToken,
                  readingProtectionToggleToken: slotTokens.readingProtectionToggleToken,
                  editorModeToggleToken: slotTokens.editorModeToggleToken,
                  outlineToggleToken: slotTokens.outlineToggleToken,
                  titleFocusToken: slotTokens.titleFocusToken,
                  bodyFocusToken: slotTokens.bodyFocusToken,
                  documentActionRequest: slotDocAction,
                  onDocumentActionConsumed: handleDocumentActionConsumed,
                  onRegisterPendingSave: isActive ? onRegisterPendingEditorSave : undefined,
                }}
              />
            );
          })}
          {/* No tab owns the editor yet (loading, or nothing selected): keep the
              live slots mounted and show the same state as before. */}
          {activeTabMemoId ? null : <EditorPane key="__standalone__" {...standaloneEditorPaneProps} />}
        </div>
      ) : (
        <EditorPane key="__standalone__" {...standaloneEditorPaneProps} />
      )}
    </EditorPaneErrorBoundary>
  );
};
