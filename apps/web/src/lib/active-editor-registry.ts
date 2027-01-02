import { getActiveEditorTabMemoId } from "./editor-tabs-store";

export type ActiveEditorHandle = {
  memoId: string;
  insertMarkdownAtCursor: (markdown: string) => boolean;
  focus: () => void;
};

const editorHandles = new Map<string, ActiveEditorHandle>();

const resolveActiveEditorHandle = (preferredMemoId?: string | null): ActiveEditorHandle | null => {
  if (preferredMemoId) {
    return editorHandles.get(preferredMemoId) ?? null;
  }

  const activeMemoId = getActiveEditorTabMemoId();
  if (activeMemoId) {
    return editorHandles.get(activeMemoId) ?? null;
  }

  if (editorHandles.size === 1) {
    return editorHandles.values().next().value ?? null;
  }

  return null;
};

/**
 * Registers a mounted editable note pane by memoId. The returned cleanup only
 * deletes the entry if the same handle instance is still registered, avoiding
 * race conditions during remounts or memo swaps.
 */
export const registerEditorHandle = (handle: ActiveEditorHandle): (() => void) => {
  editorHandles.set(handle.memoId, handle);
  return () => {
    if (editorHandles.get(handle.memoId) === handle) {
      editorHandles.delete(handle.memoId);
    }
  };
};

export const hasActiveEditorHandle = (preferredMemoId?: string | null): boolean =>
  resolveActiveEditorHandle(preferredMemoId) !== null;

export const insertMarkdownIntoActiveEditor = (
  markdown: string,
  preferredMemoId?: string | null,
): boolean => {
  if (!markdown) return false;
  const handle = resolveActiveEditorHandle(preferredMemoId);
  if (!handle) return false;
  return handle.insertMarkdownAtCursor(markdown);
};

export const resetActiveEditorRegistryForTests = () => {
  editorHandles.clear();
};
