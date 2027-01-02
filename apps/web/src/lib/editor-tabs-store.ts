import { useSyncExternalStore } from "react";
import {
  EDITOR_MAX_OPEN_TABS_CHANGED_EVENT,
  readEditorMaxOpenTabsPreference,
} from "./editor-tabs-preference";

export type EditorTabKind = "note" | "bookshelf" | "book";

export const BOOKSHELF_HOME_TAB_ID = "bookshelf:home";
const BOOK_TAB_ID_PREFIX = "book:";

export const createBookTabId = (bookId: string): string => `${BOOK_TAB_ID_PREFIX}${bookId}`;

export type EditorTab = {
  memoId: string;
  tabId?: string;
  kind?: EditorTabKind;
  bookId?: string;
  title: string;
  notebookId: string | null;
  /** Quick notes keep a distinct tab mark and never join the notebook note list. */
  isQuickNote?: boolean;
  lastAccessedAt: number;
};

export type EditorTabViewState = {
  scrollTop: number;
  openAnnotationIds: string[];
};

export type EditorTabsSnapshot = {
  tabs: EditorTab[];
  viewStates: Record<string, EditorTabViewState>;
};

let tabs: EditorTab[] = [];
let viewStates: Record<string, EditorTabViewState> = {};
let activeTabId: string | null = null;
// Monotonic so two accesses in the same millisecond still have a strict order.
let accessClock = 0;
const listeners = new Set<() => void>();
let preferenceListenerWindow: Window | null = null;

const getTabId = (tab: EditorTab): string => tab.tabId ?? tab.memoId;
const getTabKind = (tab: EditorTab): EditorTabKind => tab.kind ?? "note";

const isWorkspaceNonNoteTabId = (tabId: string): boolean =>
  tabId === BOOKSHELF_HOME_TAB_ID || tabId.startsWith(BOOK_TAB_ID_PREFIX);

const nextAccessedAt = () => {
  accessClock = Math.max(Date.now(), accessClock + 1);
  return accessClock;
};

const notify = () => {
  for (const listener of listeners) listener();
};

const mostRecentTabId = (candidates: EditorTab[]) => {
  const latest = candidates.reduce<EditorTab | null>(
    (current, tab) => (!current || tab.lastAccessedAt > current.lastAccessedAt ? tab : current),
    null,
  );
  return latest ? getTabId(latest) : null;
};

const dropViewState = (tabId: string) => {
  if (!(tabId in viewStates)) return;
  const next = { ...viewStates };
  delete next[tabId];
  viewStates = next;
};

/** Drops the least recently accessed tabs, never the tab that stays on screen. */
const trimTabsToLimit = (maxTabs: number, keepTabId: string | null) => {
  if (!(maxTabs > 0)) return false;
  let nextTabs = tabs;
  let changed = false;
  while (nextTabs.length > maxTabs) {
    let oldestIndex = -1;
    for (let index = 0; index < nextTabs.length; index += 1) {
      const tab = nextTabs[index];
      if (getTabId(tab) === keepTabId) continue;
      if (oldestIndex === -1 || tab.lastAccessedAt < nextTabs[oldestIndex].lastAccessedAt) oldestIndex = index;
    }
    if (oldestIndex === -1) break;
    const removed = nextTabs[oldestIndex];
    nextTabs = nextTabs.filter((_, index) => index !== oldestIndex);
    dropViewState(getTabId(removed));
    changed = true;
  }
  tabs = nextTabs;
  return changed;
};

const handleMaxOpenTabsChanged = (event: Event) => {
  const detail = (event as CustomEvent<number>).detail;
  const maxTabs = typeof detail === "number" ? detail : readEditorMaxOpenTabsPreference();
  enforceEditorTabsLimit(maxTabs);
};

const ensurePreferenceListener = () => {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  if (preferenceListenerWindow === window) return;
  preferenceListenerWindow?.removeEventListener?.(EDITOR_MAX_OPEN_TABS_CHANGED_EVENT, handleMaxOpenTabsChanged);
  preferenceListenerWindow = window;
  window.addEventListener(EDITOR_MAX_OPEN_TABS_CHANGED_EVENT, handleMaxOpenTabsChanged);
};

export const openOrActivateEditorTab = (
  memo: { memoId: string; title: string; notebookId: string | null; isQuickNote?: boolean },
  maxTabs?: number,
) => {
  ensurePreferenceListener();
  const accessedAt = nextAccessedAt();
  // Existing tabs keep their position so the strip does not reshuffle on switch.
  if (tabs.some((tab) => getTabId(tab) === memo.memoId)) {
    tabs = tabs.map((tab) => (
      getTabId(tab) === memo.memoId
        ? {
            ...tab,
            kind: "note",
            tabId: memo.memoId,
            title: memo.title,
            notebookId: memo.notebookId,
            isQuickNote: memo.isQuickNote ?? tab.isQuickNote,
            lastAccessedAt: accessedAt,
          }
        : tab
    ));
  } else {
    tabs = [...tabs, { ...memo, kind: "note", tabId: memo.memoId, lastAccessedAt: accessedAt }];
  }
  activeTabId = memo.memoId;
  trimTabsToLimit(maxTabs ?? readEditorMaxOpenTabsPreference(), memo.memoId);
  notify();
};

/** VS Code style: activate the existing bookshelf home tab if already open, otherwise append it. */
export const openOrActivateBookshelfTab = (title: string, maxTabs?: number) => {
  ensurePreferenceListener();
  const accessedAt = nextAccessedAt();
  if (tabs.some((tab) => getTabId(tab) === BOOKSHELF_HOME_TAB_ID)) {
    tabs = tabs.map((tab) => (
      getTabId(tab) === BOOKSHELF_HOME_TAB_ID
        ? { ...tab, title, lastAccessedAt: accessedAt }
        : tab
    ));
  } else {
    tabs = [
      ...tabs,
      {
        memoId: BOOKSHELF_HOME_TAB_ID,
        tabId: BOOKSHELF_HOME_TAB_ID,
        kind: "bookshelf",
        title,
        notebookId: null,
        lastAccessedAt: accessedAt,
      },
    ];
  }
  activeTabId = BOOKSHELF_HOME_TAB_ID;
  trimTabsToLimit(maxTabs ?? readEditorMaxOpenTabsPreference(), BOOKSHELF_HOME_TAB_ID);
  notify();
};

export const openOrActivateBookTab = (
  book: { bookId: string; title: string },
  maxTabs?: number,
) => {
  ensurePreferenceListener();
  const tabId = createBookTabId(book.bookId);
  const accessedAt = nextAccessedAt();
  if (tabs.some((tab) => getTabId(tab) === tabId)) {
    tabs = tabs.map((tab) => (
      getTabId(tab) === tabId
        ? { ...tab, bookId: book.bookId, title: book.title, lastAccessedAt: accessedAt }
        : tab
    ));
  } else {
    tabs = [
      ...tabs,
      {
        memoId: tabId,
        tabId,
        kind: "book",
        bookId: book.bookId,
        title: book.title,
        notebookId: null,
        lastAccessedAt: accessedAt,
      },
    ];
  }
  activeTabId = tabId;
  trimTabsToLimit(maxTabs ?? readEditorMaxOpenTabsPreference(), tabId);
  notify();
};

export const updateBookTabTitle = (bookId: string, title: string) => {
  const tabId = createBookTabId(bookId);
  const existing = tabs.find((tab) => getTabId(tab) === tabId);
  if (!existing || existing.title === title) return;
  tabs = tabs.map((tab) => (getTabId(tab) === tabId ? { ...tab, title } : tab));
  notify();
};

export const removeBookTab = (bookId: string) => {
  removeEditorTabsByIds([createBookTabId(bookId)]);
};

/**
 * Removes a tab and its saved view state. Returns the most recently used
 * remaining tab id when the closed tab was active, otherwise null.
 */
export const closeEditorTab = (
  memoId: string,
  activeMemoIdArg: string | null = activeTabId,
): string | null => {
  if (!tabs.some((tab) => getTabId(tab) === memoId)) return null;
  tabs = tabs.filter((tab) => getTabId(tab) !== memoId);
  dropViewState(memoId);
  const nextActiveId = mostRecentTabId(tabs);
  if (activeTabId === memoId) activeTabId = nextActiveId;
  notify();
  return memoId === activeMemoIdArg ? nextActiveId : null;
};

export const updateEditorTabMeta = (
  memoId: string,
  meta: { title?: string; notebookId?: string | null; isQuickNote?: boolean },
) => {
  const existing = tabs.find((tab) => getTabId(tab) === memoId);
  if (!existing) return;
  const title = meta.title ?? existing.title;
  const notebookId = meta.notebookId !== undefined ? meta.notebookId : existing.notebookId;
  const isQuickNote = meta.isQuickNote !== undefined ? meta.isQuickNote : existing.isQuickNote;
  if (
    title === existing.title
    && notebookId === existing.notebookId
    && isQuickNote === existing.isQuickNote
  ) return;
  tabs = tabs.map((tab) => (getTabId(tab) === memoId ? { ...tab, title, notebookId, isQuickNote } : tab));
  notify();
};

export const removeEditorTabsByIds = (memoIds: string[]) => {
  if (memoIds.length === 0) return;
  const removed = new Set(memoIds);
  const remaining = tabs.filter((tab) => !removed.has(getTabId(tab)));
  if (remaining.length === tabs.length) return;
  tabs = remaining;
  for (const memoId of removed) dropViewState(memoId);
  if (activeTabId && removed.has(activeTabId)) activeTabId = mostRecentTabId(tabs);
  notify();
};

export const enforceEditorTabsLimit = (maxTabs: number, activeMemoIdArg?: string | null) => {
  ensurePreferenceListener();
  const keepTabId = activeMemoIdArg !== undefined ? activeMemoIdArg : activeTabId;
  if (trimTabsToLimit(maxTabs, keepTabId)) notify();
};

// View state only lives as long as its tab, so closing or evicting a tab frees it.
export const saveEditorTabViewState = (memoId: string, partial: Partial<EditorTabViewState>) => {
  if (!tabs.some((tab) => getTabId(tab) === memoId)) return;
  const current = viewStates[memoId] ?? { scrollTop: 0, openAnnotationIds: [] };
  viewStates = { ...viewStates, [memoId]: { ...current, ...partial } };
};

export const getEditorTabViewState = (memoId: string): EditorTabViewState | undefined => {
  const state = viewStates[memoId];
  if (!state) return undefined;
  return { scrollTop: state.scrollTop, openAnnotationIds: [...state.openAnnotationIds] };
};

export const getEditorTabs = (): EditorTab[] => tabs;

export const getActiveWorkspaceTabId = (): string | null => activeTabId;

export const setActiveWorkspaceTabId = (tabId: string | null) => {
  if (activeTabId === tabId) return;
  activeTabId = tabId;
  notify();
};

/** Returns the active tab's memoId only when the active workspace tab is a note. */
export const getActiveEditorTabMemoId = (): string | null => {
  if (!activeTabId) return null;
  const activeTab = tabs.find((tab) => getTabId(tab) === activeTabId);
  if (activeTab) {
    return getTabKind(activeTab) === "note" ? activeTab.memoId : null;
  }
  return isWorkspaceNonNoteTabId(activeTabId) ? null : activeTabId;
};

/** Syncs active tab ownership for kept-alive slots without forcing full pane re-renders. */
export const setActiveEditorTabMemoId = (memoId: string | null) => {
  setActiveWorkspaceTabId(memoId);
};

/**
 * True when this memo owns the visible tab (or when no tabbed strip is active,
 * such as trash/shared/standalone views).
 */
export const isEditorTabActive = (memoId: string | null | undefined): boolean =>
  activeTabId === null || !memoId || activeTabId === memoId;

export const getEditorTabsSnapshot = (): EditorTabsSnapshot => ({
  tabs: tabs.map((tab) => ({ ...tab })),
  viewStates: Object.fromEntries(
    Object.entries(viewStates).map(([memoId, state]) => [
      memoId,
      { scrollTop: state.scrollTop, openAnnotationIds: [...state.openAnnotationIds] },
    ]),
  ),
});

export const resetEditorTabsStoreForTests = () => {
  if (preferenceListenerWindow) {
    preferenceListenerWindow.removeEventListener?.(EDITOR_MAX_OPEN_TABS_CHANGED_EVENT, handleMaxOpenTabsChanged);
    preferenceListenerWindow = null;
  }
  tabs = [];
  viewStates = {};
  activeTabId = null;
  accessClock = 0;
  listeners.clear();
};

const subscribe = (listener: () => void) => {
  ensurePreferenceListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getHasOpenEditorTabs = () => tabs.length > 0;
const getHasMultipleEditorTabs = () => tabs.length > 1;

export const useEditorTabs = () => useSyncExternalStore(subscribe, getEditorTabs, getEditorTabs);
export const useActiveWorkspaceTabId = () =>
  useSyncExternalStore(subscribe, getActiveWorkspaceTabId, getActiveWorkspaceTabId);
export const useHasOpenEditorTabs = () =>
  useSyncExternalStore(subscribe, getHasOpenEditorTabs, getHasOpenEditorTabs);
export const useHasMultipleEditorTabs = () =>
  useSyncExternalStore(subscribe, getHasMultipleEditorTabs, getHasMultipleEditorTabs);
export const useIsEditorTabActive = (memoId: string | null | undefined) =>
  useSyncExternalStore(
    subscribe,
    () => isEditorTabActive(memoId),
    () => isEditorTabActive(memoId),
  );
