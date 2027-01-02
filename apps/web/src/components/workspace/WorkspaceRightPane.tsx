import { Suspense, type Dispatch, type SetStateAction } from "react";
import type { QueryClient } from "@tanstack/react-query";
import * as m from "motion/react-m";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  AuthUser,
  BookRecord,
  BookUnciteRequest,
  CloudInstanceInfo,
  MemoSummary,
  ResolvedNoteProse,
  StartupNotebookPreference,
} from "@edgeever/shared";
import { EditorOpenTabsBar } from "@/components/editor/EditorOpenTabsBar";
import { EditorRecoveryPane } from "@/components/EditorPaneErrorBoundary";
import { MemoSelectionActionBar } from "@/components/memo-list/MemoSelectionActionBar";
import { NoteInSeparateWindowPane } from "@/components/NoteInSeparateWindowPane";
import { api } from "@/lib/api";
import {
  createBookTabId,
  type EditorTab,
} from "@/lib/editor-tabs-store";
import { localDb } from "@/lib/local-db";
import { putLocalMemo } from "@/lib/local-mirror";
import type { useNoteProse } from "@/hooks/useNoteProse";
import type { useWorkspaceMutations } from "@/hooks/useWorkspaceMutations";
import type { useWorkspaceNavigation } from "@/hooks/useWorkspaceNavigation";
import type { useWorkspaceNoteWindows } from "@/hooks/useWorkspaceNoteWindows";
import type { useWorkspacePluginHost } from "@/hooks/useWorkspacePluginHost";
import type { useWorkspacePreferences } from "@/hooks/useWorkspacePreferences";
import type { useWorkspaceQueries } from "@/hooks/useWorkspaceQueries";
import type { useWorkspaceQueuedSync } from "@/hooks/useWorkspaceQueuedSync";
import type { WorkspaceRightView } from "@/hooks/useWorkspaceRouteSync";
import type { useWorkspaceRuntimeEffects } from "@/hooks/useWorkspaceRuntimeEffects";
import type { useWorkspaceSelection } from "@/hooks/useWorkspaceSelection";
import type { useWorkspaceSelectionActions } from "@/hooks/useWorkspaceSelectionActions";
import type { useWorkspaceShortcutsAndBack } from "@/hooks/useWorkspaceShortcutsAndBack";
import type {
  MemoDeleteConfirmation,
  MemoDocumentActionRequest,
  MemoFilterMode,
  MemoSortMode,
  MemoView,
  NotebookMoveOption,
  Pane,
} from "@/lib/app-helpers";
import { QuickNotesBoard } from "@/components/quick-notes/QuickNotesBoard";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { paneEnterMotion } from "@/lib/motion";
import type { usePinnedTags } from "@/lib/pinned-tags";
import type { EdgeEverRepository } from "@/lib/repository";
import { cn } from "@/lib/utils";
import { WorkspaceEditorSurface } from "./WorkspaceEditorSurface";

const AssetsPane = lazyWithRetry(() => import("@/components/AssetsPane").then((module) => ({ default: module.AssetsPane })));
const PluginWorkspacePane = lazyWithRetry(() =>
  import("@/components/plugins/PluginWorkspacePane").then((module) => ({ default: module.PluginWorkspacePane })),
);
const SettingsPane = lazyWithRetry(() => import("@/components/SettingsPane").then((module) => ({ default: module.SettingsPane })));
const PluginMarketplacePane = lazyWithRetry(() => import("@/components/PluginMarketplacePane").then((module) => ({ default: module.PluginMarketplacePane })));
const EvernoteImportGuidePane = lazyWithRetry(() =>
  import("@/components/EvernoteImportGuidePane").then((module) => ({ default: module.EvernoteImportGuidePane })),
);
const TagsPane = lazyWithRetry(() => import("@/components/TagsPane").then((module) => ({ default: module.TagsPane })));
const TemplatesPane = lazyWithRetry(() => import("@/components/TemplatesPane").then((module) => ({ default: module.TemplatesPane })));
const AiPromptsPane = lazyWithRetry(() => import("@/components/AiPromptsPane").then((module) => ({ default: module.AiPromptsPane })));
const ExecutionCenterPane = lazyWithRetry(() =>
  import("@/components/execution/ExecutionCenterPane").then((module) => ({ default: module.ExecutionCenterPane })),
);
const BookshelfHomeView = lazyWithRetry(() =>
  import("@/components/bookshelf/BookshelfHomeView").then((module) => ({ default: module.BookshelfHomeView })),
);
const BookReaderPane = lazyWithRetry(() =>
  import("@/components/bookshelf/BookReaderPane").then((module) => ({ default: module.BookReaderPane })),
);
const BookNoteSplitWorkspace = lazyWithRetry(() =>
  import("@/components/bookshelf/BookNoteSplitWorkspace").then((module) => ({ default: module.BookNoteSplitWorkspace })),
);

export const PaneLoadingFallback = ({ label = "Loading" }: { label?: string }) => (
  <div className="flex h-full min-h-0 items-center justify-center bg-card text-sm font-medium text-slate-400" role="status">
    {label}
  </div>
);

type WorkspaceRightPaneProps = {
  runtime: ReturnType<typeof useWorkspaceRuntimeEffects>;
  prefs: ReturnType<typeof useWorkspacePreferences>;
  tagPins: ReturnType<typeof usePinnedTags>;
  queries: ReturnType<typeof useWorkspaceQueries>;
  mutations: ReturnType<typeof useWorkspaceMutations>;
  nav: ReturnType<typeof useWorkspaceNavigation>;
  selection: ReturnType<typeof useWorkspaceSelection>;
  selectionActions: ReturnType<typeof useWorkspaceSelectionActions>;
  queuedSync: ReturnType<typeof useWorkspaceQueuedSync>;
  noteWindows: ReturnType<typeof useWorkspaceNoteWindows>;
  plugin: ReturnType<typeof useWorkspacePluginHost>;
  shortcuts: ReturnType<typeof useWorkspaceShortcutsAndBack>;
  visibleActivePane: Pane;
  showMobileSettingsNav: boolean;
  shouldRenderRightPane: boolean;
  rightView: WorkspaceRightView;
  setRightView: Dispatch<SetStateAction<WorkspaceRightView>>;
  setActivePane: Dispatch<SetStateAction<Pane>>;
  rendererRecoveryMode: boolean;
  setRendererRecoveryMode: Dispatch<SetStateAction<boolean>>;
  memoSelectionModeActive: boolean;
  selectionMoveNotebookOptions: NotebookMoveOption[];
  wechatImportOverlayActive: boolean;
  repository: EdgeEverRepository;
  queryClient: QueryClient;
  localDataScope: string;
  authRequired: boolean;
  demoMode: boolean;
  allowExternalObjectStorage?: boolean;
  cloud?: CloudInstanceInfo | null;
  user: AuthUser | null;
  isLoggingOut: boolean;
  onLogout: () => void;
  startupNotebookPreference: StartupNotebookPreference;
  onStartupNotebookPreferenceChange: (preference: StartupNotebookPreference) => void;
  startupNotebookSaveFailed: boolean;
  noteProse: ResolvedNoteProse;
  onNoteProseChange: ReturnType<typeof useNoteProse>["updateNoteProse"];
  memoView: MemoView;
  selectedTag: string | null;
  selectedTableView: { memoId: string; viewId: string } | null;
  setSelectedTableView: Dispatch<SetStateAction<{ memoId: string; viewId: string } | null>>;
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  memoFilterMode: MemoFilterMode;
  setMemoFilterMode: Dispatch<SetStateAction<MemoFilterMode>>;
  memoSortMode: MemoSortMode;
  desktopFocusModeActive: boolean;
  createdMemoEditId: string | null;
  noteSearchFocusToken: number;
  noteReplaceFocusToken: number;
  noteAiAssistantOpenToken: number;
  noteSaveAndSyncToken: number;
  noteReadingProtectionToggleToken: number;
  noteEditorModeToggleToken: number;
  noteOutlineToggleToken: number;
  noteTitleFocusToken: number;
  noteBodyFocusToken: number;
  memoDocumentActionRequest: MemoDocumentActionRequest | null;
  setMemoDocumentActionRequest: Dispatch<SetStateAction<MemoDocumentActionRequest | null>>;
  setMemoDeleteConfirmation: Dispatch<SetStateAction<MemoDeleteConfirmation | null>>;
  markUserUrlNavigation: () => void;
  clearPendingCreatedMemo: () => void;
  onMobileDefaultEditConsumed: () => void;
  onRegisterPendingEditorSave: (save: (() => Promise<boolean>) | null) => void;
  onEditorMemoNotebookChanged: (memo: { id: string; notebookId: string }) => void;
  /** Board and card actions owned by the workspace shell (create, float, promote, delete…). */
  quickNotes: {
    onOpenQuickCapture: () => void;
    onOpenFull: (memo: MemoSummary) => void;
    onFloat: (memoId: string) => void;
    onPromote: (memo: MemoSummary) => void;
    /** Promote by id, for the editor header and floating cards. */
    onPromoteId: (memoId: string) => void;
    onTogglePin: (memo: MemoSummary) => void;
    onCopy: (memo: MemoSummary) => void;
    onDelete: (memo: MemoSummary) => void;
    onOpenQuickNoteTab: (memoId: string) => void;
  };
  bookshelf: {
    books: BookRecord[];
    selectedBookId: string | null;
    splitActive: boolean;
    splitBookId: string | null;
    splitMemoId: string | null;
    splitRatio: number;
    splitJumpTarget: { loc: string; nonce: number } | null;
    onConsumeSplitJump: (nonce: number) => void;
    onOpenBook: (book: BookRecord) => void;
    onOpenBookInSplit: (book: BookRecord) => void;
    onEnterSplitForBook: (bookId: string) => void;
    onBackToShelf: () => void;
    onSelectSplitBook: (book: BookRecord) => void;
    onSelectSplitMemo: (memoId: string | null) => void;
    onCreateNoteForBook: (bookTitle?: string) => Promise<void>;
    onSplitRatioChange: (ratio: number) => void;
    onExitSplit: () => void;
    onCiteToNote: (payload: {
      book: BookRecord;
      quote: string;
      locationLabel: string;
      loc: string;
    }) => void;
    onOpenBookLink: (bookId: string, loc: string | null) => void;
    onRequestUncite?: (payload: BookUnciteRequest) => void;
    onOpenNoteFromBook: (memoId: string) => void;
    onOpenNoteInSplitFromBook: (bookId: string, memoId: string) => void;
    activeWorkspaceTabId: string | null;
    onSelectWorkspaceTab: (tab: EditorTab) => void;
    onCloseWorkspaceTab: (tab: EditorTab) => void;
  };
};

export const WorkspaceRightPane = ({
  runtime,
  prefs,
  tagPins,
  queries,
  mutations,
  nav,
  selection,
  selectionActions,
  queuedSync,
  noteWindows,
  plugin,
  shortcuts,
  visibleActivePane,
  showMobileSettingsNav,
  shouldRenderRightPane,
  rightView,
  setRightView,
  setActivePane,
  rendererRecoveryMode,
  setRendererRecoveryMode,
  memoSelectionModeActive,
  selectionMoveNotebookOptions,
  wechatImportOverlayActive,
  repository,
  queryClient,
  localDataScope,
  authRequired,
  demoMode,
  allowExternalObjectStorage = true,
  cloud = null,
  user,
  isLoggingOut,
  onLogout,
  startupNotebookPreference,
  onStartupNotebookPreferenceChange,
  startupNotebookSaveFailed,
  noteProse,
  onNoteProseChange,
  memoView,
  selectedTag,
  selectedTableView,
  setSelectedTableView,
  search,
  setSearch,
  memoFilterMode,
  setMemoFilterMode,
  memoSortMode,
  desktopFocusModeActive,
  createdMemoEditId,
  noteSearchFocusToken,
  noteReplaceFocusToken,
  noteAiAssistantOpenToken,
  noteSaveAndSyncToken,
  noteReadingProtectionToggleToken,
  noteEditorModeToggleToken,
  noteOutlineToggleToken,
  noteTitleFocusToken,
  noteBodyFocusToken,
  memoDocumentActionRequest,
  setMemoDocumentActionRequest,
  setMemoDeleteConfirmation,
  markUserUrlNavigation,
  clearPendingCreatedMemo,
  onMobileDefaultEditConsumed,
  onRegisterPendingEditorSave,
  onEditorMemoNotebookChanged,
  quickNotes,
  bookshelf,
}: WorkspaceRightPaneProps) => {
  const { t } = useTranslation();

  const memoSelectionActionBar = memoSelectionModeActive ? (
    <MemoSelectionActionBar
      canMove={selectionActions.canMoveSelectedMemos}
      deleteTitle={selectionActions.selectionDeleteTitle}
      exportTitle={selectionActions.selectionExportTitle}
      isDeleting={mutations.deleteMemosMutation.isPending || mutations.deleteMemoMutation.isPending}
      isExporting={selectionActions.isExportingSelectedMemos}
      isMerging={mutations.mergeMutation.isPending}
      isMoving={mutations.moveMemosMutation.isPending}
      isPinning={mutations.pinMemosMutation.isPending}
      isTrashView={memoView === "trash"}
      mergeTitle={selectionActions.selectionMergeTitle}
      moveNotebookOptions={selectionMoveNotebookOptions}
      moveTargetNotebookId={selection.selectionMoveTargetNotebookId}
      moveTitle={selectionActions.selectionMoveTitle}
      onClearSelection={selection.clearMemoSelection}
      onDelete={selectionActions.handleDeleteSelectedMemos}
      onExport={selectionActions.handleExportSelectedMemos}
      onMerge={selectionActions.handleMerge}
      onMove={() => selectionActions.handleMoveSelectedMemos(selection.selectionMoveTargetNotebookId)}
      onMoveTargetChange={selection.setSelectionMoveTargetNotebookId}
      onPin={() => selectionActions.handlePinSelectedMemos(selectionActions.selectedPinTarget)}
      pinLabel={selectionActions.selectionPinLabel}
      pinTarget={selectionActions.selectedPinTarget}
      pinTitle={selectionActions.selectionPinTitle}
      selectedCount={selection.selectedMemoIds.size}
    />
  ) : null;

  const openRowPage = async (tableId: string, recordId: string) => {
    await queuedSync.runQueuedSync();
    if (window.edgeeverDesktop?.isAvailable) {
      const { openDesktopRowPage } = await import("@/lib/desktop-repository");
      const { memo, cached } = await openDesktopRowPage(tableId, recordId);
      if (!cached) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["memos"] }),
          queryClient.invalidateQueries({ queryKey: ["notebooks"] }),
        ]);
      }
      if (selection.selectedMemoIdRef.current === tableId) await nav.handleOpenLinkedMemo(memo.id);
      return;
    }
    const mapping = await localDb.idMappings.get([localDataScope, tableId]);
    const id = mapping?.remoteId ?? tableId;
    const pendingChange = (memoId: string) => localDb.syncQueue.where("memoId").equals(memoId)
      .filter((item) => !item.scope || item.scope === localDataScope).first();
    const pending = await pendingChange(id);
    if (pending) throw new Error(t("structuredTable.unsaved"));
    const { memo } = await api.openTablePage(id, recordId);
    if (selection.selectedMemoIdRef.current !== tableId && selection.selectedMemoIdRef.current !== id) return;
    const draft = await pendingChange(memo.id);
    if (draft) {
      await nav.handleOpenLinkedMemo(memo.id);
      return;
    }
    await putLocalMemo(localDataScope, memo);
    mutations.revealCreatedMemo(memo);
  };

  const rightPaneLoadingLabel =
    rightView === "settings"
      ? t("workspace.loading.settings")
      : rightView === "plugins"
        ? t("plugins.marketplace.loading")
      : rightView === "assets"
        ? t("workspace.loading.assets")
        : rightView === "tags"
          ? t("workspace.loading.tags")
        : rightView === "templates"
          ? t("templates.title")
        : rightView === "ai-prompts"
          ? t("aiPrompts.title")
        : rightView === "execution-center"
          ? t("executionHistory.centerTitle")
        : rightView === "plugin-panel"
          ? plugin.activeWorkspacePluginPanel?.panel.title ?? t("plugins.panel")
        : rightView === "evernote-migration"
          ? t("workspace.loading.migration")
          : t("workspace.loading.editor");

  const splitAvailableMemos = queries.notebookTreeMemosQuery.data?.pages[0]?.memos ?? queries.memos;
  const instanceReadOnly = queryClient.getQueryData<{ readOnly?: boolean }>(["auth", "session"])?.readOnly === true;

  return (
    <section
      className={cn(
        "edgeever-workspace-editor relative min-h-0 min-w-0 lg:block",
        visibleActivePane === "editor" ? "block" : "hidden",
        (showMobileSettingsNav
          || (memoView === "quick" && !selection.selectedMemoId)
          || (memoView === "bookshelf" && !bookshelf.selectedBookId && !bookshelf.splitActive))
          && "pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-0",
      )}
    >
      {shouldRenderRightPane && (
        <Suspense fallback={<PaneLoadingFallback label={rightPaneLoadingLabel} />}>
          <m.div key={rightView} className="h-full min-h-0 min-w-0" {...paneEnterMotion}>
            {rightView === "settings" ? (
              <SettingsPane
                sidebarSettings={{
                  value: prefs.sidebar,
                  onChange: prefs.updateSidebar,
                  plugins: plugin.sidebarItems,
                  showShared: queries.showSharedWithMeEntry,
                }}
                onOpenExecutionCenter={nav.handleOpenExecutionCenter}
                onClose={nav.handleCloseSettings}
                onOpenTemplates={nav.handleOpenTemplates}
                onOpenAiPrompts={nav.handleOpenAiPrompts}
                onOpenMemo={nav.handleOpenPluginNote}
                onOpenNotebook={(notebookId) => {
                  setSearch("");
                  setMemoFilterMode("all");
                  nav.handleSelectNotebook(notebookId);
                }}
                startupNotebook={{
                  preference: startupNotebookPreference,
                  notebooks: queries.notebooksQuery.data?.notebooks,
                  onChange: onStartupNotebookPreferenceChange,
                  saveFailed: startupNotebookSaveFailed,
                }}
                imageCompressionEnabled={prefs.imageCompressionEnabled}
                onImageCompressionChange={prefs.setImageCompressionEnabled}
                shortcutSettings={prefs.shortcutSettings}
                onShortcutSettingsChange={prefs.setShortcutSettings}
                noteProse={noteProse}
                onNoteProseChange={onNoteProseChange}
                onLogout={onLogout}
                isLoggingOut={isLoggingOut}
                authRequired={authRequired}
                demoMode={demoMode}
                allowExternalObjectStorage={allowExternalObjectStorage}
                cloud={cloud}
                isOwner={authRequired && user?.role === "owner"}
                user={user}
                noteImport={runtime.noteImport}
                defaultImportNotebookId={queries.defaultMemoNotebookId}
                refreshWorkspaceAfterImport={async () => {
                  await runtime.refreshWorkspaceFromServer("manual");
                }}
              />
            ) : rightView === "plugins" ? (
              <PluginMarketplacePane
                host={plugin.pluginHost}
                onClose={nav.handleClosePluginMarketplace}
                onOpenExecutionCenter={nav.handleOpenExecutionCenter}
              />
            ) : rightView === "assets" ? (
              <AssetsPane
                onClose={nav.handleCloseAssets}
                repository={repository}
                onOpenExecutionCenter={nav.handleOpenExecutionCenter}
              />
            ) : rightView === "tags" ? (
              <TagsPane
                onClose={nav.handleCloseAssets}
                onSelectTag={nav.handleSelectTag}
                pinnedTags={tagPins.pinnedTags}
                onTogglePinnedTag={tagPins.onTogglePinnedTag}
                repository={repository}
                onOpenExecutionCenter={nav.handleOpenExecutionCenter}
              />
            ) : rightView === "templates" ? (
              <TemplatesPane
                canCreateMemo={queries.canCreateMemo}
                isCreating={mutations.createMemoMutation.isPending || mutations.createTemplateMutation.isPending}
                onClose={nav.handleCloseTemplates}
                onCreateSavedTemplate={async (payload) => {
                  await mutations.createTemplateMutation.mutateAsync(payload);
                }}
                savedTemplates={queries.savedTemplates}
                onUseSavedTemplate={mutations.handleUseSavedTemplate}
                onDeleteSavedTemplate={(template) => mutations.deleteTemplateMutation.mutate(template.id)}
                onUpdateSavedTemplate={async (templateId, payload) => {
                  await mutations.updateTemplateMutation.mutateAsync({ templateId, payload });
                }}
                onOpenExecutionCenter={nav.handleOpenExecutionCenter}
              />
            ) : rightView === "ai-prompts" ? (
              <AiPromptsPane
                key={localDataScope}
                onClose={nav.handleCloseAiPrompts}
                onOpenExecutionCenter={nav.handleOpenExecutionCenter}
              />
            ) : rightView === "execution-center" ? (
              <ExecutionCenterPane
                currentDeviceId={plugin.scheduledTaskDeviceId}
                onClose={nav.handleCloseExecutionCenter}
              />
            ) : rightView === "plugin-panel" && plugin.activeWorkspacePluginPanel ? (
              <PluginWorkspacePane
                key={`${plugin.activeWorkspacePluginPanel.panel.pluginId}:${plugin.activeWorkspacePluginPanel.panel.id}`}
                host={plugin.pluginHost}
                panel={plugin.activeWorkspacePluginPanel.panel}
                options={plugin.activeWorkspacePluginPanel.options}
                onClose={() => {
                  plugin.setActiveWorkspacePluginPanel(null);
                  nav.handleCloseAssets();
                }}
              />
            ) : rightView === "evernote-migration" ? (
              <EvernoteImportGuidePane
                onClose={() => setRightView("settings")}
                onOpenExecutionCenter={nav.handleOpenExecutionCenter}
              />
            ) : rendererRecoveryMode ? (
              <EditorRecoveryPane />
            ) : bookshelf.splitActive && bookshelf.splitBookId ? (
              <BookNoteSplitWorkspace
                bookId={bookshelf.splitBookId}
                books={bookshelf.books}
                memoId={bookshelf.splitMemoId}
                ratio={bookshelf.splitRatio}
                jumpTarget={bookshelf.splitJumpTarget}
                onJumpConsumed={bookshelf.onConsumeSplitJump}
                onSelectBook={bookshelf.onSelectSplitBook}
                onSelectMemo={bookshelf.onSelectSplitMemo}
                onCreateNoteForBook={bookshelf.onCreateNoteForBook}
                onRatioChange={bookshelf.onSplitRatioChange}
                onExitSplit={bookshelf.onExitSplit}
                onCiteToNote={bookshelf.onCiteToNote}
                onOpenBookLink={bookshelf.onOpenBookLink}
                onRequestUncite={bookshelf.onRequestUncite}
                onOpenNoteStandalone={bookshelf.onOpenNoteFromBook}
                repository={repository}
                queryClient={queryClient}
                localDataScope={localDataScope}
                notebooks={queries.notebooks}
                availableMemos={splitAvailableMemos}
                noteProse={noteProse}
                shortcutSettings={prefs.shortcutSettings}
                desktopFocusWidth={prefs.desktopFocusWidth}
                setDesktopFocusWidth={prefs.setDesktopFocusWidth}
                imageCompressionEnabled={prefs.imageCompressionEnabled}
                pluginHost={plugin.pluginHost}
                demoMode={demoMode}
                companionAvailable={authRequired && Boolean(user) && !demoMode}
                readOnly={instanceReadOnly}
                onDeleteMemo={(memoId) => {
                  mutations.deleteMemoMutation.mutate({ memoId, permanent: false });
                  if (bookshelf.splitMemoId === memoId) bookshelf.onSelectSplitMemo(null);
                }}
                onPermanentDeleteMemo={(memoId) => {
                  setMemoDeleteConfirmation({ kind: "single", memoIds: [memoId], permanent: true });
                }}
                onRestoreMemo={async (memoId) => {
                  await mutations.restoreMemoMutation.mutateAsync(memoId);
                }}
                onSaveAsTemplate={mutations.handleSaveAsTemplate}
                onDuplicateMemo={selectionActions.handleDuplicateMemo}
                onOpenExecutionCenter={nav.handleOpenExecutionCenter}
                onOpenAiPrompts={nav.handleOpenAiPrompts}
                onOpenCompanionNote={nav.handleOpenPluginNote}
                onSyncRequested={runtime.syncMemosManually}
                onRunQueuedSync={queuedSync.runQueuedSync}
                onRefreshWorkspaceFromServer={() => runtime.refreshWorkspaceFromServer("manual")}
                onRegisterPendingSave={onRegisterPendingEditorSave}
                onEditorMemoNotebookChanged={onEditorMemoNotebookChanged}
              />
            ) : memoView === "bookshelf" ? (
              <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-editor)]">
                {runtime.isDesktop ? (
                  <EditorOpenTabsBar
                    activeMemoId={null}
                    activeTabId={bookshelf.selectedBookId ? createBookTabId(bookshelf.selectedBookId) : null}
                    onSelectWorkspaceTab={bookshelf.onSelectWorkspaceTab}
                    onCloseWorkspaceTab={bookshelf.onCloseWorkspaceTab}
                    showModeControls={false}
                    borderPosition="bottom"
                  />
                ) : null}
                <div className="min-h-0 flex-1 overflow-hidden">
                  {bookshelf.selectedBookId ? (
                    <BookReaderPane
                      bookId={bookshelf.selectedBookId}
                      books={bookshelf.books}
                      inSplitMode={false}
                      // The reader's catalogue/highlights live in the middle column.
                      sidebarPortalTargetId={
                        runtime.isDesktop && !prefs.notebookSidebarCollapsed ? "edgeever-book-sidebar-slot" : null
                      }
                      externalSidebarCollapsed={runtime.isDesktop ? prefs.notebookSidebarCollapsed : undefined}
                      onToggleExternalSidebar={
                        runtime.isDesktop
                          ? () => prefs.setNotebookSidebarCollapsed(!prefs.notebookSidebarCollapsed)
                          : undefined
                      }
                      onCiteToNote={bookshelf.onCiteToNote}
                      onToggleSplitMode={() => bookshelf.onEnterSplitForBook(bookshelf.selectedBookId!)}
                      onOpenBacklinkMemo={bookshelf.onOpenNoteFromBook}
                      onOpenBacklinkInSplit={(memoId) => bookshelf.onOpenNoteInSplitFromBook(bookshelf.selectedBookId!, memoId)}
                      onRequestUncite={bookshelf.onRequestUncite}
                      onSelectBook={bookshelf.onOpenBook}
                      onBackToShelf={bookshelf.onBackToShelf}
                    />
                  ) : (
                    <BookshelfHomeView
                      onOpenBook={bookshelf.onOpenBook}
                      onOpenBookInSplit={bookshelf.onOpenBookInSplit}
                    />
                  )}
                </div>
              </div>
            ) : memoView === "quick" && !selection.selectedMemoId ? (
              <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-editor)]">
                {runtime.isDesktop ? (
                  <EditorOpenTabsBar
                    activeMemoId={null}
                    activeTabId={null}
                    onSelectWorkspaceTab={bookshelf.onSelectWorkspaceTab}
                    onCloseWorkspaceTab={bookshelf.onCloseWorkspaceTab}
                    showModeControls={false}
                    borderPosition="bottom"
                  />
                ) : null}
                <div className="min-h-0 flex-1 overflow-hidden">
                  <QuickNotesBoard
                    memos={queries.memos}
                    totalCount={queries.totalMemoCount}
                    isLoading={queries.memosQuery.isLoading}
                    onOpenFull={quickNotes.onOpenFull}
                    onFloat={quickNotes.onFloat}
                    onPromote={quickNotes.onPromote}
                    onTogglePin={quickNotes.onTogglePin}
                    onCopy={quickNotes.onCopy}
                    onDelete={quickNotes.onDelete}
                    onOpenQuickCapture={quickNotes.onOpenQuickCapture}
                  />
                </div>
              </div>
            ) : memoSelectionModeActive ? (
              <div className="flex h-full min-w-0 flex-col bg-transparent">
                {memoSelectionActionBar}
              </div>
            ) : queries.selectedMemo && noteWindows.selectedMemoDetached ? (
              <NoteInSeparateWindowPane
                title={queries.selectedMemo.title}
                onShowWindow={() => noteWindows.focusDetachedMemo(queries.selectedMemo!.id)}
              />
            ) : (
              <WorkspaceEditorSurface
                selectedMemo={queries.selectedMemo}
                selectedMemoId={selection.selectedMemoId}
                selectedDiagram={Boolean(queries.selectedDiagram)}
                selectedPosterNote={queries.selectedPosterNote}
                selectedWhiteboardNote={queries.selectedWhiteboardNote}
                selectedDrawioNote={queries.selectedDrawioNote}
                selectedMindMapNote={queries.selectedMindMapNote}
                selectedInfographicNote={queries.selectedInfographicNote}
                selectedTableNote={queries.selectedTableNote}
                selectedTableView={selectedTableView}
                setSelectedTableView={setSelectedTableView}
                notebooks={queries.notebooks}
                repository={repository}
                queryClient={queryClient}
                localDataScope={localDataScope}
                pluginHost={plugin.pluginHost}
                pluginNavigationRequest={plugin.pluginNavigationRequest}
                memoView={memoView}
                demoMode={demoMode}
                companionAvailable={authRequired && Boolean(user) && !demoMode}
                desktopFocusModeActive={desktopFocusModeActive}
                desktopFocusWidth={prefs.desktopFocusWidth}
                setDesktopFocusWidth={prefs.setDesktopFocusWidth}
                toggleDesktopFocusMode={shortcuts.toggleDesktopFocusMode}
                noteProse={noteProse}
                createdMemoEditId={createdMemoEditId}
                isMemoLoading={queries.memoQuery.isLoading}
                search={search}
                selectedNotebookId={selection.selectedNotebookId}
                memoFilterMode={memoFilterMode}
                memoSortMode={memoSortMode}
                selectedNotebookScopeIds={queries.selectedNotebookScopeIds}
                selectedTag={selectedTag}
                noteSearchFocusToken={noteSearchFocusToken}
                noteReplaceFocusToken={noteReplaceFocusToken}
                noteAiAssistantOpenToken={noteAiAssistantOpenToken}
                noteSaveAndSyncToken={noteSaveAndSyncToken}
                noteReadingProtectionToggleToken={noteReadingProtectionToggleToken}
                noteEditorModeToggleToken={noteEditorModeToggleToken}
                noteOutlineToggleToken={noteOutlineToggleToken}
                noteTitleFocusToken={noteTitleFocusToken}
                noteBodyFocusToken={noteBodyFocusToken}
                shortcutSettings={prefs.shortcutSettings}
                memoDocumentActionRequest={memoDocumentActionRequest}
                setMemoDocumentActionRequest={setMemoDocumentActionRequest}
                imageCompressionEnabled={prefs.imageCompressionEnabled}
                memoSelectionActionBar={memoSelectionActionBar}
                linkedRowTable={nav.linkedRowTable}
                noteWindowsAvailable={noteWindows.noteWindowsAvailable}
                onErrorBoundaryBackToList={() => {
                  setRendererRecoveryMode(true);
                  selection.setSelectedMemoId(null);
                  setActivePane("memos");
                }}
                onBackToListSimple={() => {
                  markUserUrlNavigation();
                  clearPendingCreatedMemo();
                  setActivePane("memos");
                }}
                onBackToListClearingSelection={() => {
                  markUserUrlNavigation();
                  clearPendingCreatedMemo();
                  selection.setSelectedMemoId(null);
                  setActivePane("memos");
                }}
                onBackToListFromRichEditor={() => {
                  if (memoView === "quick") {
                    nav.handleOpenQuickNotes();
                    return;
                  }
                  markUserUrlNavigation();
                  runtime.applyMobileEditorReturnPreview(queries.selectedMemo?.id ?? selection.selectedMemoId);
                  clearPendingCreatedMemo();
                  setActivePane("memos");
                }}
                onDeleteMemo={(memoId) => {
                  mutations.deleteMemoMutation.mutate({ memoId, permanent: false });
                }}
                setMemoDeleteConfirmation={setMemoDeleteConfirmation}
                onRestoreMemo={async (memoId) => {
                  await mutations.restoreMemoMutation.mutateAsync(memoId);
                }}
                onSaveAsTemplate={mutations.handleSaveAsTemplate}
                onOpenExecutionCenter={nav.handleOpenExecutionCenter}
                onOpenAiPrompts={nav.handleOpenAiPrompts}
                onOpenPluginNote={nav.handleOpenPluginNote}
                onOpenQuickNoteTab={quickNotes.onOpenQuickNoteTab}
                onPromoteQuickNote={quickNotes.onPromoteId}
                onFloatQuickNote={quickNotes.onFloat}
                onOpenLinkedMemo={nav.handleOpenLinkedMemo}
                onOpenBookLink={bookshelf.onOpenBookLink}
                onRequestUnciteBookLink={bookshelf.onRequestUncite}
                activeWorkspaceTabId={bookshelf.activeWorkspaceTabId}
                onSelectWorkspaceTab={bookshelf.onSelectWorkspaceTab}
                onCloseWorkspaceTab={bookshelf.onCloseWorkspaceTab}
                onMarkUserUrlNavigation={markUserUrlNavigation}
                onSaveTableSnapshot={queries.saveTableSnapshot}
                onOpenRowPage={openRowPage}
                onCreatePosterMemo={(payload) => mutations.createMemoMutation.mutateAsync(payload)}
                onSyncMemosManually={runtime.syncMemosManually}
                onRunQueuedSync={queuedSync.runQueuedSync}
                onRefreshWorkspaceFromServer={runtime.refreshWorkspaceFromServer}
                onMobileDefaultEditConsumed={onMobileDefaultEditConsumed}
                onDuplicateMemo={selectionActions.handleDuplicateMemo}
                onOpenMemoInNewWindow={noteWindows.handleOpenMemoInNewWindow}
                onRegisterPendingEditorSave={onRegisterPendingEditorSave}
                onEditorMemoNotebookChanged={onEditorMemoNotebookChanged}
              />
            )}
          </m.div>
        </Suspense>
      )}
      {wechatImportOverlayActive && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm"
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-testid="wechat-import-overlay"
        >
          <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-border bg-card/95 px-6 py-5 text-center shadow-[0_18px_48px_rgba(15,23,42,0.12)]">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-foreground">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-foreground">
                {t("memoList.importWeChatInProgress")}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("memoList.importWeChatInProgressHint")}
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
