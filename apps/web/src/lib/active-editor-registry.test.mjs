import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  hasActiveEditorHandle,
  insertMarkdownIntoActiveEditor,
  registerEditorHandle,
  resetActiveEditorRegistryForTests,
} from "./active-editor-registry.ts";
import {
  openOrActivateBookTab,
  openOrActivateEditorTab,
  resetEditorTabsStoreForTests,
  setActiveEditorTabMemoId,
} from "./editor-tabs-store.ts";

const createHandle = (memoId, result = true) => {
  const inserted = [];
  let focused = 0;
  return {
    inserted,
    get focused() {
      return focused;
    },
    handle: {
      memoId,
      insertMarkdownAtCursor: (markdown) => {
        inserted.push(markdown);
        return result;
      },
      focus: () => {
        focused += 1;
      },
    },
  };
};

beforeEach(() => {
  resetActiveEditorRegistryForTests();
  resetEditorTabsStoreForTests();
});

afterEach(() => {
  resetActiveEditorRegistryForTests();
  resetEditorTabsStoreForTests();
});

describe("active editor registry", () => {
  test("prefers preferredMemoId over the active editor tab", () => {
    const first = createHandle("memo-1");
    const second = createHandle("memo-2");
    registerEditorHandle(first.handle);
    registerEditorHandle(second.handle);
    openOrActivateEditorTab({ memoId: "memo-1", title: "One", notebookId: null }, 10);

    expect(hasActiveEditorHandle("memo-2")).toBe(true);
    expect(insertMarkdownIntoActiveEditor("> quote", "memo-2")).toBe(true);
    expect(first.inserted).toEqual([]);
    expect(second.inserted).toEqual(["> quote"]);
  });

  test("falls back to the active note tab when preferredMemoId is omitted", () => {
    const first = createHandle("memo-1");
    const second = createHandle("memo-2");
    registerEditorHandle(first.handle);
    registerEditorHandle(second.handle);
    setActiveEditorTabMemoId("memo-2");

    expect(hasActiveEditorHandle()).toBe(true);
    expect(insertMarkdownIntoActiveEditor("hello")).toBe(true);
    expect(first.inserted).toEqual([]);
    expect(second.inserted).toEqual(["hello"]);
  });

  test("falls back to the sole registered handle when no note tab is active", () => {
    const only = createHandle("memo-1");
    registerEditorHandle(only.handle);

    expect(hasActiveEditorHandle()).toBe(true);
    expect(insertMarkdownIntoActiveEditor("standalone")).toBe(true);
    expect(only.inserted).toEqual(["standalone"]);

    // With a book tab active, getActiveEditorTabMemoId() is null so sole handle still resolves
    // unless a second note handle makes it ambiguous.
    openOrActivateBookTab({ bookId: "b1", title: "Book 1" }, 10);
    expect(insertMarkdownIntoActiveEditor("from-book")).toBe(true);
    expect(only.inserted).toEqual(["standalone", "from-book"]);

    const second = createHandle("memo-2");
    registerEditorHandle(second.handle);
    expect(hasActiveEditorHandle()).toBe(false);
    expect(insertMarkdownIntoActiveEditor("ambiguous")).toBe(false);
  });

  test("returns false when preferredMemoId is not registered instead of writing to another note", () => {
    const first = createHandle("memo-1");
    registerEditorHandle(first.handle);
    setActiveEditorTabMemoId("memo-1");

    expect(hasActiveEditorHandle("memo-missing")).toBe(false);
    expect(insertMarkdownIntoActiveEditor("quote", "memo-missing")).toBe(false);
    expect(first.inserted).toEqual([]);
  });

  test("cleanup only unregisters the exact handle instance to prevent race overrides", () => {
    const stale = createHandle("memo-1");
    const current = createHandle("memo-1");

    const unregisterStale = registerEditorHandle(stale.handle);
    const unregisterCurrent = registerEditorHandle(current.handle);

    // Stale cleanup must not remove the newer handle for the same memoId.
    unregisterStale();
    expect(hasActiveEditorHandle("memo-1")).toBe(true);
    expect(insertMarkdownIntoActiveEditor("fresh", "memo-1")).toBe(true);
    expect(stale.inserted).toEqual([]);
    expect(current.inserted).toEqual(["fresh"]);

    unregisterCurrent();
    expect(hasActiveEditorHandle("memo-1")).toBe(false);
  });

  test("rejects empty markdown and propagates handle failure", () => {
    const failing = createHandle("memo-1", false);
    registerEditorHandle(failing.handle);

    expect(insertMarkdownIntoActiveEditor("", "memo-1")).toBe(false);
    expect(failing.inserted).toEqual([]);

    expect(insertMarkdownIntoActiveEditor("text", "memo-1")).toBe(false);
    expect(failing.inserted).toEqual(["text"]);
  });
});
