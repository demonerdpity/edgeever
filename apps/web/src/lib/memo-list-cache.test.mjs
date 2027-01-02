import { describe, expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { updateMemoSummaryInLists } from "./memo-list-cache.ts";

const makeMemo = (overrides = {}) => ({
  id: "memo-1",
  notebookId: "nb-inbox",
  title: "Note",
  excerpt: "",
  tags: [],
  isPinned: false,
  isQuickNote: false,
  isArchived: false,
  isDeleted: false,
  revision: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  deletedAt: null,
  ...overrides,
});

const emptyList = () => ({
  pages: [{ memos: [], totalCount: 0, nextCursor: null }],
  pageParams: [null],
});

describe("memo-list-cache quick note & notebook isolation", () => {
  test("isolates quick notes and ordinary notebook notes in both directions", () => {
    const queryClient = new QueryClient();
    const quickKey = ["memos", "quick", "nb-other", "", "all", "updated-desc", [], null, "quick", [], false];
    const allNotesKey = ["memos", "notebook", null, "", "all", "updated-desc", [], null, "all-notes", [], false];
    const inboxKey = ["memos", "notebook", "nb-inbox", "", "all", "updated-desc", [], null, "notebook", [], false];

    queryClient.setQueryData(quickKey, emptyList());
    queryClient.setQueryData(allNotesKey, emptyList());
    queryClient.setQueryData(inboxKey, emptyList());

    const quickMemo = makeMemo({ id: "quick-1", notebookId: "nb-inbox", isQuickNote: true, title: "Quick" });
    const regularMemo = makeMemo({ id: "note-1", notebookId: "nb-inbox", isQuickNote: false, title: "Regular" });

    updateMemoSummaryInLists(queryClient, quickMemo);
    updateMemoSummaryInLists(queryClient, regularMemo);

    expect(queryClient.getQueryData(quickKey).pages[0].memos.map((item) => item.id)).toEqual(["quick-1"]);
    expect(queryClient.getQueryData(quickKey).pages[0].totalCount).toBe(1);

    expect(queryClient.getQueryData(allNotesKey).pages[0].memos.map((item) => item.id)).toEqual(["note-1"]);
    expect(queryClient.getQueryData(allNotesKey).pages[0].totalCount).toBe(1);

    expect(queryClient.getQueryData(inboxKey).pages[0].memos.map((item) => item.id)).toEqual(["note-1"]);
    expect(queryClient.getQueryData(inboxKey).pages[0].totalCount).toBe(1);
  });

  test("immediately removes a promoted quick note from quick cache and adds it to target notebook cache", () => {
    const queryClient = new QueryClient();
    const quickMemo = makeMemo({ id: "quick-1", notebookId: "nb-inbox", isQuickNote: true, title: "Idea" });
    const quickKey = ["memos", "quick", null, "", "all", "updated-desc", [], null, "quick", [], false];
    const targetNotebookKey = ["memos", "notebook", "nb-work", "", "all", "updated-desc", [], null, "notebook", [], false];
    const allNotesKey = ["memos", "notebook", null, "", "all", "updated-desc", [], null, "all-notes", [], false];

    queryClient.setQueryData(quickKey, {
      pages: [{ memos: [quickMemo], totalCount: 1, nextCursor: null }],
      pageParams: [null],
    });
    queryClient.setQueryData(targetNotebookKey, emptyList());
    queryClient.setQueryData(allNotesKey, emptyList());

    updateMemoSummaryInLists(queryClient, {
      ...quickMemo,
      notebookId: "nb-work",
      isQuickNote: false,
      title: "Formal Spec",
      updatedAt: "2026-01-02T00:00:00.000Z",
    });

    expect(queryClient.getQueryData(quickKey).pages[0].memos).toEqual([]);
    expect(queryClient.getQueryData(quickKey).pages[0].totalCount).toBe(0);

    expect(queryClient.getQueryData(targetNotebookKey).pages[0].memos.map((item) => item.id)).toEqual(["quick-1"]);
    expect(queryClient.getQueryData(targetNotebookKey).pages[0].totalCount).toBe(1);

    expect(queryClient.getQueryData(allNotesKey).pages[0].memos.map((item) => item.id)).toEqual(["quick-1"]);
    expect(queryClient.getQueryData(allNotesKey).pages[0].totalCount).toBe(1);
  });

  test("moves deleted quick notes out of quick cache and into trash cache", () => {
    const queryClient = new QueryClient();
    const quickMemo = makeMemo({ id: "quick-2", notebookId: "nb-inbox", isQuickNote: true });
    const quickKey = ["memos", "quick", null, "", "all", "updated-desc", [], null, "quick", [], false];
    const trashKey = ["memos", "trash", null, "", "all", "updated-desc", [], null, "trash", [], false];

    queryClient.setQueryData(quickKey, {
      pages: [{ memos: [quickMemo], totalCount: 1, nextCursor: null }],
      pageParams: [null],
    });
    queryClient.setQueryData(trashKey, emptyList());

    updateMemoSummaryInLists(queryClient, {
      ...quickMemo,
      isDeleted: true,
      deletedAt: "2026-01-02T00:00:00.000Z",
    });

    expect(queryClient.getQueryData(quickKey).pages[0].memos).toEqual([]);
    expect(queryClient.getQueryData(trashKey).pages[0].memos.map((item) => item.id)).toEqual(["quick-2"]);
  });
});
