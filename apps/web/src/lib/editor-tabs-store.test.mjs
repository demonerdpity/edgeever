import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  closeEditorTab,
  enforceEditorTabsLimit,
  getEditorTabViewState,
  getEditorTabsSnapshot,
  openOrActivateEditorTab,
  removeEditorTabsByIds,
  resetEditorTabsStoreForTests,
  saveEditorTabViewState,
  updateEditorTabMeta,
} from "./editor-tabs-store.ts";
import {
  EDITOR_MAX_OPEN_TABS_STORAGE_KEY,
  writeEditorMaxOpenTabsPreference,
} from "./editor-tabs-preference.ts";

const originalWindow = globalThis.window;

const installWindow = () => {
  const values = new Map();
  const listeners = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
    },
    addEventListener: (type, listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener: (type, listener) => {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent: (event) => {
      for (const listener of listeners.get(event.type) ?? []) listener(event);
      return true;
    },
  };
  return { listeners, values };
};

const openTab = (memoId, maxTabs) => openOrActivateEditorTab(
  { memoId, title: memoId.toUpperCase(), notebookId: "notebook-1" },
  maxTabs,
);

const tabIds = () => getEditorTabsSnapshot().tabs.map((tab) => tab.memoId);

beforeEach(() => {
  installWindow();
  resetEditorTabsStoreForTests();
  // Clear any in-memory fallback left by another test file sharing this module.
  writeEditorMaxOpenTabsPreference(10);
});

afterEach(() => {
  resetEditorTabsStoreForTests();
  if (originalWindow !== undefined) globalThis.window = originalWindow;
  else delete globalThis.window;
});

describe("editor tabs store", () => {
  test("opens tabs in order and re-activates existing tabs without reshuffling", () => {
    openTab("a", 10);
    openTab("b", 10);
    openTab("c", 10);
    openOrActivateEditorTab({ memoId: "a", title: "A renamed", notebookId: "notebook-2" }, 10);

    const snapshot = getEditorTabsSnapshot();
    expect(snapshot.tabs.map((tab) => tab.memoId)).toEqual(["a", "b", "c"]);
    expect(snapshot.tabs[0]).toMatchObject({ title: "A renamed", notebookId: "notebook-2" });
    expect(snapshot.tabs[0].lastAccessedAt).toBeGreaterThan(snapshot.tabs[2].lastAccessedAt);
  });

  test("evicts the least recently accessed tab over the limit and drops its view state", () => {
    openTab("a", 10);
    openTab("b", 10);
    openTab("c", 10);
    saveEditorTabViewState("a", { scrollTop: 120 });
    saveEditorTabViewState("b", { scrollTop: 240 });
    saveEditorTabViewState("c", { scrollTop: 360 });
    // Touch "a" so "b" becomes the oldest one.
    openTab("a", 10);

    openTab("d", 3);

    const snapshot = getEditorTabsSnapshot();
    expect(snapshot.tabs.map((tab) => tab.memoId)).toEqual(["a", "c", "d"]);
    expect(Object.keys(snapshot.viewStates).sort()).toEqual(["a", "c"]);
    expect(getEditorTabViewState("b")).toBeUndefined();
    expect(getEditorTabViewState("a")).toEqual({ scrollTop: 120, openAnnotationIds: [] });
  });

  test("uses the stored preference by default and treats zero as unlimited", () => {
    for (const id of ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10", "t11"]) openTab(id);

    expect(tabIds()).toHaveLength(10);
    expect(tabIds()[0]).toBe("t2");
    expect(tabIds().at(-1)).toBe("t11");

    installWindow();
    resetEditorTabsStoreForTests();
    globalThis.window.localStorage.setItem(EDITOR_MAX_OPEN_TABS_STORAGE_KEY, "0");
    for (const id of ["u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8", "u9", "u10", "u11", "u12"]) openTab(id);
    expect(tabIds()).toHaveLength(12);
  });

  test("never evicts the active memo when trimming", () => {
    openTab("a", 10);
    openTab("b", 10);
    openTab("c", 10);

    enforceEditorTabsLimit(1, "a");

    expect(tabIds()).toEqual(["a"]);
  });

  test("closes tabs with their view state and returns the next most recent active tab", () => {
    openTab("a", 10);
    openTab("b", 10);
    openTab("c", 10);
    saveEditorTabViewState("b", { scrollTop: 50 });
    saveEditorTabViewState("c", { scrollTop: 80 });

    expect(closeEditorTab("b", "c")).toBeNull();
    expect(tabIds()).toEqual(["a", "c"]);
    expect(getEditorTabViewState("b")).toBeUndefined();
    expect(getEditorTabViewState("c")?.scrollTop).toBe(80);

    expect(closeEditorTab("c", "c")).toBe("a");
    expect(tabIds()).toEqual(["a"]);

    expect(closeEditorTab("a", "a")).toBeNull();
    expect(tabIds()).toEqual([]);
    expect(closeEditorTab("a", "a")).toBeNull();
  });

  test("syncs tab title and notebook without bumping access order", () => {
    openTab("a", 10);
    openTab("b", 10);
    const before = getEditorTabsSnapshot().tabs;

    updateEditorTabMeta("a", { title: "Renamed", notebookId: "notebook-9" });

    const after = getEditorTabsSnapshot().tabs;
    expect(after.map((tab) => tab.memoId)).toEqual(["a", "b"]);
    expect(after[0]).toMatchObject({ title: "Renamed", notebookId: "notebook-9", lastAccessedAt: before[0].lastAccessedAt });
    expect(after[1]).toEqual(before[1]);

    updateEditorTabMeta("missing", { title: "Ignored" });
    expect(tabIds()).toEqual(["a", "b"]);
  });

  test("marks quick-note tabs and clears the mark once promoted", () => {
    openOrActivateEditorTab({ memoId: "q1", title: "Idea", notebookId: "nb_inbox", isQuickNote: true }, 10);
    openTab("n1", 10);

    expect(getEditorTabsSnapshot().tabs[0]).toMatchObject({ memoId: "q1", isQuickNote: true });
    expect(getEditorTabsSnapshot().tabs[1].isQuickNote).toBeUndefined();

    updateEditorTabMeta("q1", { title: "Promoted", isQuickNote: false });

    expect(getEditorTabsSnapshot().tabs[0]).toMatchObject({
      memoId: "q1",
      title: "Promoted",
      isQuickNote: false,
    });
  });

  test("removes tabs and view states for deleted memos", () => {
    openTab("a", 10);
    openTab("b", 10);
    openTab("c", 10);
    saveEditorTabViewState("a", { scrollTop: 10 });
    saveEditorTabViewState("b", { scrollTop: 20 });
    saveEditorTabViewState("c", { scrollTop: 30 });

    removeEditorTabsByIds(["a", "c", "unknown"]);

    const snapshot = getEditorTabsSnapshot();
    expect(snapshot.tabs.map((tab) => tab.memoId)).toEqual(["b"]);
    expect(Object.keys(snapshot.viewStates)).toEqual(["b"]);
  });

  test("saves partial view state only for open tabs", () => {
    openTab("a", 10);
    saveEditorTabViewState("a", { scrollTop: 320 });
    saveEditorTabViewState("a", { openAnnotationIds: ["annotation-1"] });

    expect(getEditorTabViewState("a")).toEqual({ scrollTop: 320, openAnnotationIds: ["annotation-1"] });

    saveEditorTabViewState("closed-memo", { scrollTop: 999 });
    expect(getEditorTabViewState("closed-memo")).toBeUndefined();
    expect(Object.keys(getEditorTabsSnapshot().viewStates)).toEqual(["a"]);
  });

  test("trims open tabs as soon as the preference is lowered", () => {
    openTab("a", 10);
    openTab("b", 10);
    openTab("c", 10);
    openTab("d", 10);

    writeEditorMaxOpenTabsPreference(3);

    expect(tabIds()).toEqual(["b", "c", "d"]);
    openTab("e");
    expect(tabIds()).toEqual(["c", "d", "e"]);
  });
});
