import { useSyncExternalStore } from "react";
import {
  EDITOR_MAX_OPEN_TABS_CHANGED_EVENT,
  readEditorMaxOpenTabsPreference,
} from "./editor-tabs-preference";

export type EditorTab = {
  memoId: string;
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
let activeMemoId: string | null = null;
// Monotonic so two accesses in the same millisecond still have a strict order.
let accessClock = 0;
const listeners = new Set<() => void>();
let preferenceListenerWindow: Window | null = null;

const nextAccessedAt = () => {
  accessClock = Math.max(Date.now(), accessClock + 1);
  return accessClock;
};

const notify = () => {
  for (const listener of listeners) listener();
};

const mostRecentTabId = (candidates: EditorTab[]) =>
  candidates.reduce<EditorTab | null>(
    (latest, tab) => (!latest || tab.lastAccessedAt > latest.lastAccessedAt ? tab : latest),
    null,
  )?.memoId ?? null;

const dropViewState = (memoId: string) => {
  if (!(memoId in viewStates)) return;
  const next = { ...viewStates };
  delete next[memoId];
  viewStates = next;
};

/** Drops the least recently accessed tabs, never the memo that stays on screen. */
const trimTabsToLimit = (maxTabs: number, keepMemoId: string | null) => {
  if (!(maxTabs > 0)) return false;
  let nextTabs = tabs;
  let changed = false;
  while (nextTabs.length > maxTabs) {
    let oldestIndex = -1;
    for (let index = 0; index < nextTabs.length; index += 1) {
      const tab = nextTabs[index];
      if (tab.memoId === keepMemoId) continue;
      if (oldestIndex === -1 || tab.lastAccessedAt < nextTabs[oldestIndex].lastAccessedAt) oldestIndex = index;
    }
    if (oldestIndex === -1) break;
    const removed = nextTabs[oldestIndex];
    nextTabs = nextTabs.filter((_, index) => index !== oldestIndex);
    dropViewState(removed.memoId);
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
  if (tabs.some((tab) => tab.memoId === memo.memoId)) {
    tabs = tabs.map((tab) => (
      tab.memoId === memo.memoId
        ? {
            ...tab,
            title: memo.title,
            notebookId: memo.notebookId,
            isQuickNote: memo.isQuickNote ?? tab.isQuickNote,
            lastAccessedAt: accessedAt,
          }
        : tab
    ));
  } else {
    tabs = [...tabs, { ...memo, lastAccessedAt: accessedAt }];
  }
  activeMemoId = memo.memoId;
  trimTabsToLimit(maxTabs ?? readEditorMaxOpenTabsPreference(), memo.memoId);
  notify();
};

/**
 * Removes a tab and its saved view state. Returns the most recently used
 * remaining memo when the closed tab was active, otherwise null.
 */
export const closeEditorTab = (
  memoId: string,
  activeMemoIdArg: string | null = activeMemoId,
): string | null => {
  if (!tabs.some((tab) => tab.memoId === memoId)) return null;
  tabs = tabs.filter((tab) => tab.memoId !== memoId);
  dropViewState(memoId);
  const nextActiveId = mostRecentTabId(tabs);
  if (activeMemoId === memoId) activeMemoId = nextActiveId;
  notify();
  return memoId === activeMemoIdArg ? nextActiveId : null;
};

export const updateEditorTabMeta = (
  memoId: string,
  meta: { title?: string; notebookId?: string | null; isQuickNote?: boolean },
) => {
  const existing = tabs.find((tab) => tab.memoId === memoId);
  if (!existing) return;
  const title = meta.title ?? existing.title;
  const notebookId = meta.notebookId !== undefined ? meta.notebookId : existing.notebookId;
  const isQuickNote = meta.isQuickNote !== undefined ? meta.isQuickNote : existing.isQuickNote;
  if (
    title === existing.title
    && notebookId === existing.notebookId
    && isQuickNote === existing.isQuickNote
  ) return;
  tabs = tabs.map((tab) => (tab.memoId === memoId ? { ...tab, title, notebookId, isQuickNote } : tab));
  notify();
};

export const removeEditorTabsByIds = (memoIds: string[]) => {
  if (memoIds.length === 0) return;
  const removed = new Set(memoIds);
  const remaining = tabs.filter((tab) => !removed.has(tab.memoId));
  if (remaining.length === tabs.length) return;
  tabs = remaining;
  for (const memoId of removed) dropViewState(memoId);
  if (activeMemoId && removed.has(activeMemoId)) activeMemoId = mostRecentTabId(tabs);
  notify();
};

export const enforceEditorTabsLimit = (maxTabs: number, activeMemoIdArg?: string | null) => {
  ensurePreferenceListener();
  const keepMemoId = activeMemoIdArg !== undefined ? activeMemoIdArg : activeMemoId;
  if (trimTabsToLimit(maxTabs, keepMemoId)) notify();
};

// View state only lives as long as its tab, so closing or evicting a tab frees it.
export const saveEditorTabViewState = (memoId: string, partial: Partial<EditorTabViewState>) => {
  if (!tabs.some((tab) => tab.memoId === memoId)) return;
  const current = viewStates[memoId] ?? { scrollTop: 0, openAnnotationIds: [] };
  viewStates = { ...viewStates, [memoId]: { ...current, ...partial } };
};

export const getEditorTabViewState = (memoId: string): EditorTabViewState | undefined => {
  const state = viewStates[memoId];
  if (!state) return undefined;
  return { scrollTop: state.scrollTop, openAnnotationIds: [...state.openAnnotationIds] };
};

export const getEditorTabs = (): EditorTab[] => tabs;

export const getActiveEditorTabMemoId = (): string | null => activeMemoId;

/** Syncs active tab ownership for kept-alive slots without forcing full pane re-renders. */
export const setActiveEditorTabMemoId = (memoId: string | null) => {
  if (activeMemoId === memoId) return;
  activeMemoId = memoId;
  notify();
};

/**
 * True when this memo owns the visible tab (or when no tabbed strip is active,
 * such as trash/shared/standalone views).
 */
export const isEditorTabActive = (memoId: string | null | undefined): boolean =>
  activeMemoId === null || !memoId || activeMemoId === memoId;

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
  activeMemoId = null;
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
