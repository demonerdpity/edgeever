import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  BOOK_SPLIT_DEFAULT_RATIO,
  BOOK_SPLIT_MAX_RATIO,
  BOOK_SPLIT_MIN_RATIO,
  closeBookSplit,
  consumeBookSplitJump,
  getBookSplitState,
  openBookSplit,
  resetBookSplitStoreForTests,
  setBookSplitBookId,
  setBookSplitMemoId,
  setBookSplitRatio,
} from "./book-split-store.ts";

beforeEach(() => {
  resetBookSplitStoreForTests();
});

afterEach(() => {
  resetBookSplitStoreForTests();
});

describe("book split store", () => {
  test("starts inactive with default ratio 0.5", () => {
    expect(getBookSplitState()).toEqual({
      active: false,
      bookId: null,
      memoId: null,
      ratio: BOOK_SPLIT_DEFAULT_RATIO,
      pendingJump: null,
    });
  });

  test("opens split, preserves existing memoId when omitted, and creates monotonic jump nonces", () => {
    openBookSplit("book-1", { memoId: "memo-1", loc: "epubcfi(/6/2)" });
    const first = getBookSplitState();
    expect(first).toMatchObject({
      active: true,
      bookId: "book-1",
      memoId: "memo-1",
      pendingJump: { bookId: "book-1", loc: "epubcfi(/6/2)", nonce: 1 },
    });

    // Many-to-many weak binding: switching books without passing memoId keeps memo-1.
    openBookSplit("book-2", { loc: "page=12" });
    const second = getBookSplitState();
    expect(second).toMatchObject({
      active: true,
      bookId: "book-2",
      memoId: "memo-1",
      pendingJump: { bookId: "book-2", loc: "page=12", nonce: 2 },
    });

    // Explicit null clears memoId; omitted loc clears stale pendingJump.
    openBookSplit("book-2", { memoId: null });
    expect(getBookSplitState()).toMatchObject({
      active: true,
      bookId: "book-2",
      memoId: null,
      pendingJump: null,
    });
  });

  test("switches book or memo independently and consumes jumps by matching nonce only", () => {
    openBookSplit("book-1", { memoId: "memo-1" });

    setBookSplitMemoId("memo-2");
    expect(getBookSplitState().memoId).toBe("memo-2");

    setBookSplitBookId("book-3", "chapter-4");
    const jumped = getBookSplitState();
    expect(jumped.bookId).toBe("book-3");
    expect(jumped.memoId).toBe("memo-2");
    expect(jumped.pendingJump).toEqual({ bookId: "book-3", loc: "chapter-4", nonce: 1 });

    // Stale nonce must not clear a newer jump.
    consumeBookSplitJump(999);
    expect(getBookSplitState().pendingJump?.nonce).toBe(1);

    consumeBookSplitJump(1);
    expect(getBookSplitState().pendingJump).toBeNull();
  });

  test("clamps ratio to [0.3, 0.7] and retains it across close", () => {
    setBookSplitRatio(0.1);
    expect(getBookSplitState().ratio).toBe(BOOK_SPLIT_MIN_RATIO);

    setBookSplitRatio(0.95);
    expect(getBookSplitState().ratio).toBe(BOOK_SPLIT_MAX_RATIO);

    setBookSplitRatio(0.42);
    expect(getBookSplitState().ratio).toBe(0.42);

    setBookSplitRatio(Number.NaN);
    expect(getBookSplitState().ratio).toBe(0.42);

    openBookSplit("book-1", { memoId: "memo-1", loc: "p1" });
    closeBookSplit();
    expect(getBookSplitState()).toEqual({
      active: false,
      bookId: null,
      memoId: null,
      ratio: 0.42,
      pendingJump: null,
    });
  });
});
