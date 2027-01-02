import { useSyncExternalStore } from "react";

export const QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_STORAGE_KEY = "edgeever.quickCapture.doubleTabInEditor";

export const QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_CHANGED_EVENT = "edgeever:quick-capture-double-tab-in-editor-changed";

// Double Tab in the note body opens Quick Capture unless the user turns it off.
// Code blocks, lists and tables always keep their own Tab handling.
export const resolveStoredQuickCaptureDoubleTabInEditorPreference = (stored: string | null): boolean =>
  stored !== "false";

// Holds the choice while localStorage rejects writes, so the toggle still works
// for the rest of this page session.
let unsavedPreference: boolean | null = null;

export const readQuickCaptureDoubleTabInEditorPreference = (): boolean => {
  if (typeof window === "undefined") return true;
  if (unsavedPreference !== null) return unsavedPreference;
  try {
    return resolveStoredQuickCaptureDoubleTabInEditorPreference(
      window.localStorage?.getItem(QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_STORAGE_KEY) ?? null,
    );
  } catch {
    return true;
  }
};

export const writeQuickCaptureDoubleTabInEditorPreference = (enabled: boolean) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage?.setItem(QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_STORAGE_KEY, enabled ? "true" : "false");
    unsavedPreference = null;
  } catch {
    // Private mode / blocked storage — keep the choice in memory for this session.
    unsavedPreference = enabled;
  }
  window.dispatchEvent(
    new CustomEvent(QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_CHANGED_EVENT, { detail: enabled }),
  );
};

const subscribe = (onChange: () => void) => {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_STORAGE_KEY) onChange();
  };
  window.addEventListener(QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_CHANGED_EVENT, onChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_CHANGED_EVENT, onChange);
    window.removeEventListener("storage", handleStorage);
  };
};

export const useQuickCaptureDoubleTabInEditorPreference = () =>
  useSyncExternalStore(subscribe, readQuickCaptureDoubleTabInEditorPreference, () => true);
