import { useSyncExternalStore } from "react";

export const EDITOR_MAX_OPEN_TABS_STORAGE_KEY = "edgeever.editor.maxOpenTabs";

export const EDITOR_MAX_OPEN_TABS_CHANGED_EVENT = "edgeever:editor-max-open-tabs-changed";

// 0 means "no limit". The default keeps ten most recently used notes open.
export const EDITOR_MAX_OPEN_TABS_OPTIONS = [3, 5, 8, 10, 15, 20, 30, 0] as const;

export const DEFAULT_EDITOR_MAX_OPEN_TABS = 10;

export const resolveStoredEditorMaxOpenTabs = (stored: string | null): number => {
  if (stored === null || stored.trim() === "") return DEFAULT_EDITOR_MAX_OPEN_TABS;
  const parsed = Number(stored);
  return (EDITOR_MAX_OPEN_TABS_OPTIONS as readonly number[]).includes(parsed)
    ? parsed
    : DEFAULT_EDITOR_MAX_OPEN_TABS;
};

// Holds the choice while localStorage rejects writes, so the setting still works
// for the rest of this page session.
let unsavedPreference: number | null = null;

export const readEditorMaxOpenTabsPreference = (): number => {
  if (unsavedPreference !== null) return unsavedPreference;
  if (typeof window === "undefined") return DEFAULT_EDITOR_MAX_OPEN_TABS;
  try {
    return resolveStoredEditorMaxOpenTabs(
      window.localStorage?.getItem(EDITOR_MAX_OPEN_TABS_STORAGE_KEY) ?? null,
    );
  } catch {
    return DEFAULT_EDITOR_MAX_OPEN_TABS;
  }
};

export const writeEditorMaxOpenTabsPreference = (limit: number) => {
  const next = resolveStoredEditorMaxOpenTabs(String(limit));
  if (typeof window === "undefined") return;
  try {
    window.localStorage?.setItem(EDITOR_MAX_OPEN_TABS_STORAGE_KEY, String(next));
    unsavedPreference = null;
  } catch {
    // Private mode / blocked storage — keep the choice in memory for this session.
    unsavedPreference = next;
  }
  window.dispatchEvent(
    new CustomEvent(EDITOR_MAX_OPEN_TABS_CHANGED_EVENT, { detail: next }),
  );
};

const subscribe = (onChange: () => void) => {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === EDITOR_MAX_OPEN_TABS_STORAGE_KEY) onChange();
  };
  window.addEventListener(EDITOR_MAX_OPEN_TABS_CHANGED_EVENT, onChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(EDITOR_MAX_OPEN_TABS_CHANGED_EVENT, onChange);
    window.removeEventListener("storage", handleStorage);
  };
};

export const useEditorMaxOpenTabsPreference = () =>
  useSyncExternalStore(subscribe, readEditorMaxOpenTabsPreference, () => DEFAULT_EDITOR_MAX_OPEN_TABS);
