import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { useInfiniteQuery, useQuery, type QueryClient } from "@tanstack/react-query";
import type { i18n as I18nInstance, TFunction } from "i18next";
import {
  excludedNotebookIds,
  getNotebookScopeIds,
  getRecentNotebookUpdate,
  getStartupNotebookTarget,
  hasDrawioDocumentMarker,
  hasMindMapDocumentMarker,
  hasPosterDocumentMarker,
  hasTableDocumentMarker,
  hasWhiteboardDocumentMarker,
  parseDiagramDocument,
  parseInfographicDocument,
  resolveMemoListScope,
  resolveStartupNotebook,
  type AuthUser,
  type MemoDetail,
  type MemoSummary,
  type Notebook,
} from "@edgeever/shared";

type StartupNotebookTarget = NonNullable<ReturnType<typeof getStartupNotebookTarget>>;
import { api, ApiRequestError } from "@/lib/api";
import {
  getCreateMemoNotebookId,
  type AppNoticeDialogState,
  type MemoFilterMode,
  type MemoSortMode,
  type MemoView,
  type Pane,
} from "@/lib/app-helpers";
import { prefersChineseContent } from "@/lib/bilingual-content-locale";
import { useShowDescendantNotesPreference } from "@/lib/descendant-notes-preference";
import { putLocalMemo } from "@/lib/local-mirror";
import { shouldAcceptRemoteMemoDetail } from "@/lib/memo-detail-freshness";
import { refreshMemoSummaryInLists, sortTitleMemoSummaries, updateMemoSummaryInLists } from "@/lib/memo-list-cache";
import type { MobileEditorReturnPreview } from "@/lib/mobile-editor";
import { classifyNoteLinkLookupError } from "@/lib/note-link-validation";
import { clearRendererRecoveryRequired } from "@/lib/renderer-recovery";
import type { EdgeEverRepository } from "@/lib/repository";
import { rememberWorkspaceNotebook, resolveDemoStartupNotebookId } from "@/lib/startup-notebook-preference";
import {
  cacheMemoDetail,
  evictIdleMemoDetails,
  memoDetailQueryKey,
  memoToSummary,
} from "@/lib/workspace-memo-cache";
import { isDesktopViewport } from "@/lib/workspace-shell";
import { useMemoSelectionReconciliation } from "./useMemoSelectionReconciliation";
import type { WorkspaceRightView } from "./useWorkspaceRouteSync";

const NOTEBOOK_TREE_MEMO_LIMIT = 2000;
// Quick notes are short and few; one page keeps the board's count card-accurate.
const QUICK_NOTES_BOARD_LIMIT = 200;

const findInboxNotebookId = (notebooks: Notebook[]) =>
  notebooks.find((notebook) => notebook.id === "nb_inbox" || notebook.slug === "inbox" || notebook.name === "等待分类")?.id ?? null;

type UseWorkspaceQueriesParams = {
  authRequired: boolean;
  demoMode: boolean;
  user: AuthUser | null;
  isLoggingOut: boolean;
  isOnline: boolean;
  isDesktop: boolean;
  repository: EdgeEverRepository;
  queryClient: QueryClient;
  localDataScope: string;
  preferenceScope: string;
  rightView: WorkspaceRightView;
  memoView: MemoView;
  selectedNotebookId: string | null;
  selectedSharedNotebookId: string | null;
  selectedMemoId: string | null;
  selectedTag: string | null;
  search: string;
  memoFilterMode: MemoFilterMode;
  memoSortMode: MemoSortMode;
  startupNotebookTarget: StartupNotebookTarget | null;
  rendererRecoveryMode: boolean;
  createdMemoEditId: string | null;
  mobileEditorReturnPreview: MobileEditorReturnPreview | null;
  creatingMemoSelectionRef: MutableRefObject<boolean>;
  pendingCreatedMemoIdRef: MutableRefObject<string | null>;
  pendingQuickSwitcherMemoIdRef: MutableRefObject<string | null>;
  demoNotebookAutoSelectionHandledRef: MutableRefObject<boolean>;
  clearMemoSelection: () => void;
  setStartupNotebookTarget: Dispatch<SetStateAction<StartupNotebookTarget | null>>;
  setSelectedNotebookId: Dispatch<SetStateAction<string | null>>;
  setSelectedSharedNotebookId: Dispatch<SetStateAction<string | null>>;
  setSelectedMemoId: Dispatch<SetStateAction<string | null>>;
  setSelectedTag: Dispatch<SetStateAction<string | null>>;
  setSelectedTableView: Dispatch<SetStateAction<{ memoId: string; viewId: string } | null>>;
  setMemoView: Dispatch<SetStateAction<MemoView>>;
  setActivePane: Dispatch<SetStateAction<Pane>>;
  setRendererRecoveryMode: Dispatch<SetStateAction<boolean>>;
  setAppNoticeDialog: Dispatch<SetStateAction<AppNoticeDialogState | null>>;
  runQueuedSync: () => Promise<unknown>;
  i18n: I18nInstance;
  t: TFunction;
};

export function useWorkspaceQueries({
  authRequired,
  demoMode,
  user,
  isLoggingOut,
  isOnline,
  isDesktop,
  repository,
  queryClient,
  localDataScope,
  preferenceScope,
  rightView,
  memoView,
  selectedNotebookId,
  selectedSharedNotebookId,
  selectedMemoId,
  selectedTag,
  search,
  memoFilterMode,
  memoSortMode,
  startupNotebookTarget,
  rendererRecoveryMode,
  createdMemoEditId,
  mobileEditorReturnPreview,
  creatingMemoSelectionRef,
  pendingCreatedMemoIdRef,
  pendingQuickSwitcherMemoIdRef,
  demoNotebookAutoSelectionHandledRef,
  clearMemoSelection,
  setStartupNotebookTarget,
  setSelectedNotebookId,
  setSelectedSharedNotebookId,
  setSelectedMemoId,
  setSelectedTag,
  setSelectedTableView,
  setMemoView,
  setActivePane,
  setRendererRecoveryMode,
  setAppNoticeDialog,
  runQueuedSync,
  i18n,
  t,
}: UseWorkspaceQueriesParams) {
  const notebooksQueryOptions = {
    queryKey: ["notebooks"],
    queryFn: () => repository.listNotebooks(startupNotebookTarget),
    networkMode: "offlineFirst" as const,
  };
  const notebooksQuery = useQuery(notebooksQueryOptions);

  const templatesQuery = useQuery({
    queryKey: ["templates"],
    queryFn: () => repository.listTemplates(),
    enabled: rightView === "templates",
  });

  const savedTemplates = templatesQuery.data?.templates ?? [];
  const notebooks = notebooksQuery.data?.notebooks ?? [];

  useEffect(() => {
    if (!startupNotebookTarget) return;
    if (selectedNotebookId || selectedMemoId || pendingQuickSwitcherMemoIdRef.current || selectedTag || memoView !== "notebook") {
      setStartupNotebookTarget(null);
      return;
    }
    const target = resolveStartupNotebook(
      startupNotebookTarget,
      notebooksQuery.isSuccess && !notebooksQuery.isFetching ? notebooks : undefined,
    );
    if (target === undefined && !notebooksQuery.isError) return;
    setSelectedNotebookId(target ?? null);
    setStartupNotebookTarget(null);
  }, [
    memoView,
    notebooks,
    notebooksQuery.isError,
    notebooksQuery.isFetching,
    notebooksQuery.isSuccess,
    pendingQuickSwitcherMemoIdRef,
    selectedMemoId,
    selectedNotebookId,
    selectedTag,
    setSelectedNotebookId,
    setStartupNotebookTarget,
    startupNotebookTarget,
  ]);

  useEffect(() => {
    const recent = getRecentNotebookUpdate(memoView, selectedTag, notebooks.find(({ id }) => id === selectedNotebookId));
    if (recent !== undefined) rememberWorkspaceNotebook(preferenceScope, recent);
  }, [memoView, notebooks, preferenceScope, selectedNotebookId, selectedTag]);

  useEffect(() => {
    const preferredNotebookId = resolveDemoStartupNotebookId({
      demoMode,
      prefersChinese: prefersChineseContent(i18n.resolvedLanguage),
      notebooks,
    });
    if (!preferredNotebookId) {
      return;
    }

    if (!demoNotebookAutoSelectionHandledRef.current && selectedNotebookId === null && selectedTag === null) {
      demoNotebookAutoSelectionHandledRef.current = true;
      setSelectedNotebookId(preferredNotebookId);
    }
  }, [demoMode, demoNotebookAutoSelectionHandledRef, i18n.resolvedLanguage, notebooks, selectedNotebookId, selectedTag, setSelectedNotebookId]);

  const defaultMemoNotebookId = findInboxNotebookId(notebooks);
  const createMemoNotebookId = getCreateMemoNotebookId(selectedNotebookId, notebooks, defaultMemoNotebookId);
  const canCreateMemo = Boolean(createMemoNotebookId && memoView === "notebook");

  const showDescendantNotes = useShowDescendantNotesPreference();
  const previousShowDescendantNotesRef = useRef(showDescendantNotes);
  const selectedNotebookScopeIds = useMemo(
    () => (selectedNotebookId && !selectedTag ? getNotebookScopeIds(notebooks, selectedNotebookId, showDescendantNotes) : []),
    [notebooks, selectedNotebookId, selectedTag, showDescendantNotes],
  );
  const sharedWithMeAvailable = authRequired && Boolean(user);
  const sharedWithMeSummaryQuery = useQuery({
    queryKey: ["shared-with-me-summary", user?.id],
    queryFn: async () => {
      try {
        return await api.getSharedWithMeSummary();
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 404) {
          return { hasShared: false };
        }
        throw error;
      }
    },
    enabled: sharedWithMeAvailable && isOnline && !isLoggingOut,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const showSharedWithMeEntry =
    sharedWithMeAvailable && (Boolean(sharedWithMeSummaryQuery.data?.hasShared) || memoView === "shared");
  const sharedNotebooksQuery = useQuery({
    queryKey: ["shared-with-me-notebooks", user?.id],
    queryFn: () => api.listSharedWithMeNotebooks(),
    enabled: sharedWithMeAvailable && memoView === "shared" && isOnline,
    retry: false,
  });
  const sharedNotebooks = sharedNotebooksQuery.data?.notebooks ?? [];

  const listScope = resolveMemoListScope({
    scope: memoView === "notebook" ? "all-notes" : undefined,
    notebookId: selectedNotebookId, q: search, tag: selectedTag,
  });
  const rowPreferenceKey = `edgeever.hideRowPages.${preferenceScope}`;
  const storedRowPreference = useMemo(() => {
    try { return localStorage.getItem(rowPreferenceKey) === "1"; } catch { return false; }
  }, [rowPreferenceKey]);
  const [rowPreference, setRowPreference] = useState({ key: rowPreferenceKey, hidden: storedRowPreference });
  const canHideRows = memoView === "notebook" && !search.trim() && !selectedTag;
  const hideRowPages = canHideRows && (rowPreference.key === rowPreferenceKey
    ? rowPreference.hidden : storedRowPreference);
  const hiddenNotebookIds = useMemo(() => excludedNotebookIds("all-notes", notebooks), [notebooks]);
  const hiddenNotebookKey = JSON.stringify(hiddenNotebookIds);
  useEffect(() => {
    if (!notebooksQuery.isSuccess) return;
    queryClient.removeQueries({
      queryKey: ["memos"], type: "inactive",
      predicate: ({ queryKey }) => queryKey[8] === "all-notes" && JSON.stringify(queryKey[9]) !== hiddenNotebookKey,
    });
  }, [hiddenNotebookKey, notebooksQuery.isSuccess, queryClient]);

  const memosQuery = useInfiniteQuery({
    // Repository reads can resolve from IndexedDB without a network request;
    // shared-with-me stays strictly online and never touches the local sync mirror.
    networkMode: memoView === "shared" ? "online" : "offlineFirst",
    queryKey: [
      "memos",
      memoView,
      memoView === "shared" ? selectedSharedNotebookId : selectedNotebookId,
      search,
      memoFilterMode,
      memoSortMode,
      selectedNotebookScopeIds,
      selectedTag,
      listScope,
      listScope ? hiddenNotebookIds : undefined,
      hideRowPages,
    ],
    enabled: !startupNotebookTarget && memoView !== "bookshelf" && (memoView !== "shared" || (sharedWithMeAvailable && isOnline)),
    queryFn: async ({ pageParam }) => {
      if (memoView === "shared") {
        const result = await api.listSharedWithMeMemos({
          notebookId: selectedSharedNotebookId,
          q: search,
          cursor: pageParam,
        });
        return {
          memos: result.memos,
          totalCount: result.memos.length,
          nextCursor: result.nextCursor,
        };
      }
      return repository.listMemos({
        scope: listScope,
        hideRowPages,
        includeTotal: !pageParam,
        cursor: pageParam,
        notebookId: memoView === "notebook" && !selectedTag ? selectedNotebookId : null,
        notebookIds: memoView === "notebook" && !selectedTag ? selectedNotebookScopeIds : undefined,
        // The quick-notes board filters in place, so the workspace search box must not narrow it.
        q: memoView === "quick" ? undefined : search,
        tag: memoView === "notebook" ? selectedTag ?? undefined : undefined,
        // The quick-notes board lists every quick note regardless of notebook,
        // newest first, and never includes trashed notes.
        kind: memoView === "quick" ? "quick" : undefined,
        trash: memoView === "trash",
        filter: memoView === "quick" ? "all" : memoFilterMode,
        sort: memoView === "quick" ? "created-desc" : memoSortMode,
        limit: memoView === "quick" ? QUICK_NOTES_BOARD_LIMIT : undefined,
        offset: pageParam ? Number(pageParam) : 0,
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const memos = useMemo(() => {
    const memoMap = new Map<string, MemoSummary>();

    for (const page of memosQuery.data?.pages ?? []) {
      for (const memo of page.memos) {
        const shouldUseReturnPreview =
          mobileEditorReturnPreview?.memoId === memo.id && memo.revision <= mobileEditorReturnPreview.baseRevision;

        memoMap.set(
          memo.id,
          shouldUseReturnPreview
            ? {
                ...memo,
                title: mobileEditorReturnPreview.title,
                excerpt: mobileEditorReturnPreview.excerpt,
                tags: mobileEditorReturnPreview.tags,
                updatedAt: mobileEditorReturnPreview.updatedAt,
              }
            : memo,
        );
      }
    }

    const loadedMemos = Array.from(memoMap.values());
    return memoView === "notebook" && window.edgeeverDesktop?.isAvailable && (memoSortMode === "title-asc" || memoSortMode === "title-desc")
      ? sortTitleMemoSummaries(loadedMemos, memoSortMode, true)
      : loadedMemos;
  }, [memosQuery.data?.pages, mobileEditorReturnPreview, memoSortMode, memoView]);

  // Desktop keeps the note list inside the left tree. One bulk read of the
  // active notes is grouped by notebook in memory, so the tree never issues a
  // request per folder. The data keeps the infinite-list shape so the shared
  // memo cache helpers keep it in sync on create/update/pin/delete.
  const notebookTreeMemosQuery = useQuery({
    queryKey: ["memos", "notebook-tree"],
    queryFn: async () => {
      const result = await repository.listMemos({
        notebookId: null,
        trash: false,
        filter: "all",
        sort: "updated-desc",
        offset: 0,
        limit: NOTEBOOK_TREE_MEMO_LIMIT,
        includeTotal: false,
      });
      return {
        pages: [{ memos: result.memos, totalCount: result.memos.length, nextCursor: null }],
        pageParams: [null],
      };
    },
    enabled: isDesktop,
    networkMode: "offlineFirst",
  });

  const notebookTreeMemosByNotebook = useMemo(() => {
    const grouped = new Map<string, MemoSummary[]>();
    for (const memo of notebookTreeMemosQuery.data?.pages[0]?.memos ?? []) {
      const list = grouped.get(memo.notebookId);
      if (list) {
        list.push(memo);
      } else {
        grouped.set(memo.notebookId, [memo]);
      }
    }
    for (const list of grouped.values()) {
      const pinned = list.filter((memo) => memo.isPinned);
      if (pinned.length === 0 || pinned.length === list.length) continue;
      const unpinned = list.filter((memo) => !memo.isPinned);
      list.splice(0, list.length, ...pinned, ...unpinned);
    }
    return grouped;
  }, [notebookTreeMemosQuery.data]);

  const totalMemoCount = memosQuery.data?.pages[0]?.totalCount ?? memos.length;
  const handleLoadMoreMemos = useCallback(() => {
    if (!memosQuery.hasNextPage || memosQuery.isFetchingNextPage) {
      return;
    }

    void memosQuery.fetchNextPage();
  }, [memosQuery]);

  const selectedMemoIndex = selectedMemoId ? memos.findIndex((memo) => memo.id === selectedMemoId) : -1;
  const previousMemoId = selectedMemoIndex > 0 ? memos[selectedMemoIndex - 1]?.id : null;
  const nextMemoId =
    selectedMemoIndex >= 0 && selectedMemoIndex < memos.length - 1 ? memos[selectedMemoIndex + 1]?.id : null;
  // The quick-notes board owns the right pane until a card is opened, so it
  // neither auto-selects nor preloads the newest quick note.
  const detailMemoId = rendererRecoveryMode || memoView === "bookshelf"
    ? null
    : selectedMemoId ?? (memoView === "quick" ? null : memos[0]?.id ?? null);

  const clearPendingMemoSelection = useMemoSelectionReconciliation({
    memos,
    isLoadingMemos: memosQuery.isLoading,
    selectedMemoId,
    setSelectedMemoId,
    rendererRecoveryMode,
    creatingMemoSelectionRef,
    pendingCreatedMemoIdRef,
    pendingOpenedMemoIdRef: pendingQuickSwitcherMemoIdRef,
    createdMemoEditId,
    autoSelectFirst: memoView !== "quick" && memoView !== "bookshelf",
  });

  useEffect(() => {
    // A changed scope must not retain hidden notes in single or bulk selection.
    clearMemoSelection();
    if (previousShowDescendantNotesRef.current !== showDescendantNotes) {
      previousShowDescendantNotesRef.current = showDescendantNotes;
      clearPendingMemoSelection();
    }
  }, [showDescendantNotes, clearMemoSelection, clearPendingMemoSelection]);

  useEffect(() => {
    if (!rendererRecoveryMode) return;
    clearRendererRecoveryRequired();
    if (!selectedMemoId) return;
    setRendererRecoveryMode(false);
  }, [rendererRecoveryMode, selectedMemoId, setRendererRecoveryMode]);

  const memoQuery = useQuery({
    networkMode: memoView === "shared" ? "online" : "offlineFirst",
    queryKey: detailMemoId ? memoDetailQueryKey(detailMemoId, memoView) : ["memo", detailMemoId, memoView],
    queryFn: () =>
      memoView === "shared"
        ? api.getSharedWithMeMemo(detailMemoId as string)
        : repository.getMemo(detailMemoId as string, memoView === "trash"),
    enabled: Boolean(detailMemoId) && (memoView !== "shared" || (sharedWithMeAvailable && isOnline)),
  });

  const handledUnavailableMemoKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (memoQuery.isSuccess) {
      handledUnavailableMemoKeyRef.current = null;
    }
  }, [memoQuery.isSuccess, selectedMemoId, memoView]);

  useEffect(() => {
    const resolvedId = memoQuery.data?.memo.id;
    if (!resolvedId || !selectedMemoId || resolvedId === selectedMemoId) return;
    if (pendingQuickSwitcherMemoIdRef.current === selectedMemoId) {
      pendingQuickSwitcherMemoIdRef.current = resolvedId;
    }
    setSelectedTableView((current) =>
      current && current.memoId === selectedMemoId ? { ...current, memoId: resolvedId } : current,
    );
    setSelectedMemoId(resolvedId);
  }, [memoQuery.data?.memo.id, pendingQuickSwitcherMemoIdRef, selectedMemoId, setSelectedMemoId, setSelectedTableView]);

  useEffect(() => {
    if (!memoQuery.isError || !detailMemoId || detailMemoId !== selectedMemoId) return;
    if (classifyNoteLinkLookupError(memoQuery.error).status !== "invalid") return;
    const failureKey = `${memoView}:${detailMemoId}`;
    if (handledUnavailableMemoKeyRef.current === failureKey) return;
    handledUnavailableMemoKeyRef.current = failureKey;

    let cancelled = false;
    const recoverUnavailableMemo = async () => {
      if (memoView === "notebook") {
        try {
          const { memo } = await repository.getMemo(detailMemoId, true);
          if (cancelled) return;
          if (memo.isDeleted) {
            cacheMemoDetail(queryClient, memo, "trash");
            pendingQuickSwitcherMemoIdRef.current = memo.id;
            setMemoView("trash");
            setSelectedNotebookId(null);
            setSelectedSharedNotebookId(null);
            setSelectedTag(null);
            setSelectedTableView(null);
            setSelectedMemoId(memo.id);
            return;
          }
        } catch {
          if (cancelled) return;
        }
      }
      pendingQuickSwitcherMemoIdRef.current = null;
      setSelectedTableView(null);
      setSelectedMemoId(null);
      if (!isDesktopViewport()) setActivePane("memos");
      setAppNoticeDialog({
        title: t("memoList.openMemo"),
        description: t("workspaceDialogs.openMemoFailed"),
      });
    };

    void recoverUnavailableMemo();
    return () => {
      cancelled = true;
    };
  }, [
    detailMemoId,
    memoQuery.error,
    memoQuery.isError,
    memoView,
    pendingQuickSwitcherMemoIdRef,
    queryClient,
    repository,
    selectedMemoId,
    setActivePane,
    setAppNoticeDialog,
    setMemoView,
    setSelectedMemoId,
    setSelectedNotebookId,
    setSelectedSharedNotebookId,
    setSelectedTableView,
    setSelectedTag,
    t,
  ]);

  const prefetchMemoDetail = useCallback((memoId: string) => {
    if (memoView === "shared" && (!sharedWithMeAvailable || !isOnline)) return;
    void queryClient.prefetchQuery({
      networkMode: memoView === "shared" ? "online" : "offlineFirst",
      queryKey: memoDetailQueryKey(memoId, memoView),
      queryFn: () =>
        memoView === "shared"
          ? api.getSharedWithMeMemo(memoId)
          : repository.getMemo(memoId, memoView === "trash"),
    });
  }, [isOnline, memoView, queryClient, repository, sharedWithMeAvailable]);

  useEffect(() => {
    evictIdleMemoDetails(queryClient, detailMemoId);
  }, [detailMemoId, queryClient]);

  useEffect(() => {
    const handleMemoDetailRefreshed = (event: Event) => {
      const memo = (event as CustomEvent<MemoDetail>).detail;
      if (!memo?.id) return;

      // Repository already filters stale remotes; still refuse to regress the
      // in-memory query cache if a newer local snapshot is already present.
      let accepted = false;
      for (const view of ["notebook", "trash"] as const) {
        const key = memoDetailQueryKey(memo.id, view);
        const current = queryClient.getQueryData<{ memo: MemoDetail }>(key)?.memo;
        if (current && !shouldAcceptRemoteMemoDetail(current, memo)) {
          continue;
        }
        queryClient.setQueryData(key, { memo });
        accepted = true;
      }
      if (accepted) {
        refreshMemoSummaryInLists(queryClient, memoToSummary(memo));
      }
    };

    window.addEventListener("edgeever:memo-detail-refreshed", handleMemoDetailRefreshed);
    return () => window.removeEventListener("edgeever:memo-detail-refreshed", handleMemoDetailRefreshed);
  }, [queryClient]);

  const selectedNotebook = notebooks.find((notebook) => notebook.id === selectedNotebookId) ?? null;
  const cachedSelectedMemo = detailMemoId
    ? queryClient.getQueryData<{ memo: MemoDetail }>(memoDetailQueryKey(detailMemoId, memoView))?.memo ?? null
    : null;
  const selectedMemo = memoQuery.data?.memo ?? cachedSelectedMemo;
  const selectedMemoSummary = selectedMemoId ? memos.find((memo) => memo.id === selectedMemoId) : undefined;
  const selectedMemoNotebookId = selectedMemo?.notebookId ?? selectedMemoSummary?.notebookId ?? null;

  useEffect(() => {
    if (!listScope || !selectedMemo || !hiddenNotebookIds.includes(selectedMemo.notebookId)) return;
    clearPendingMemoSelection();
    clearMemoSelection();
    setSelectedMemoId(null);
  }, [listScope, selectedMemo, hiddenNotebookIds, clearPendingMemoSelection, clearMemoSelection, setSelectedMemoId]);

  const rowPage = memoView === "notebook" ? selectedMemo?.rowPage : undefined;
  const parentTable = useQuery({
    queryKey: rowPage ? memoDetailQueryKey(rowPage.tableId, "notebook") : ["no-parent-table"],
    queryFn: () => repository.getMemo(rowPage!.tableId),
    enabled: !!rowPage,
    networkMode: "offlineFirst",
    retry: false,
  });

  const saveTableSnapshot = async (memo: MemoDetail, syncPages?: boolean) => {
    await putLocalMemo(localDataScope, memo);
    cacheMemoDetail(queryClient, memo, "notebook");
    updateMemoSummaryInLists(queryClient, memoToSummary(memo));
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["memos"], refetchType: "inactive" }),
      queryClient.invalidateQueries({ queryKey: ["notebooks"], refetchType: "inactive" }),
    ]);
    if (syncPages) await runQueuedSync();
  };

  const selectedDiagram = parseDiagramDocument(selectedMemo?.contentMarkdown);
  const selectedTableNote = hasTableDocumentMarker(selectedMemo?.contentMarkdown);
  const selectedPosterNote = hasPosterDocumentMarker(selectedMemo?.contentMarkdown);
  const selectedWhiteboardNote = hasWhiteboardDocumentMarker(selectedMemo?.contentMarkdown);
  const selectedDrawioNote = hasDrawioDocumentMarker(selectedMemo?.contentMarkdown);
  const selectedMindMapNote = hasMindMapDocumentMarker(selectedMemo?.contentMarkdown);
  const selectedInfographicNote = Boolean(parseInfographicDocument(selectedMemo?.contentMarkdown));

  return {
    notebooksQueryOptions,
    notebooksQuery,
    savedTemplates,
    notebooks,
    defaultMemoNotebookId,
    createMemoNotebookId,
    canCreateMemo,
    selectedNotebookScopeIds,
    showSharedWithMeEntry,
    sharedNotebooks,
    listScope,
    rowPreferenceKey,
    setRowPreference,
    canHideRows,
    hideRowPages,
    memosQuery,
    memos,
    notebookTreeMemosQuery,
    notebookTreeMemosByNotebook,
    selectedMemoNotebookId,
    totalMemoCount,
    handleLoadMoreMemos,
    previousMemoId,
    nextMemoId,
    clearPendingMemoSelection,
    memoQuery,
    prefetchMemoDetail,
    selectedNotebook,
    selectedMemo,
    rowPage,
    parentTableMemo: parentTable.data?.memo,
    saveTableSnapshot,
    selectedDiagram,
    selectedTableNote,
    selectedPosterNote,
    selectedWhiteboardNote,
    selectedDrawioNote,
    selectedMindMapNote,
    selectedInfographicNote,
  };
}
