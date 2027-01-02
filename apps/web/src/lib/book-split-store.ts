import { useSyncExternalStore } from "react";

export const BOOK_SPLIT_DEFAULT_RATIO = 0.5;
export const BOOK_SPLIT_MIN_RATIO = 0.3;
export const BOOK_SPLIT_MAX_RATIO = 0.7;

export type BookSplitJump = {
  bookId: string;
  loc: string | null;
  nonce: number;
};

export type BookSplitState = {
  active: boolean;
  bookId: string | null;
  memoId: string | null;
  ratio: number;
  pendingJump: BookSplitJump | null;
};

const createInitialState = (): BookSplitState => ({
  active: false,
  bookId: null,
  memoId: null,
  ratio: BOOK_SPLIT_DEFAULT_RATIO,
  pendingJump: null,
});

let state: BookSplitState = createInitialState();
let jumpNonce = 0;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

const clampRatio = (ratio: number): number =>
  Math.min(BOOK_SPLIT_MAX_RATIO, Math.max(BOOK_SPLIT_MIN_RATIO, ratio));

const createPendingJump = (bookId: string, loc?: string | null): BookSplitJump | null => {
  if (typeof loc !== "string" || loc.length === 0) return null;
  jumpNonce += 1;
  return { bookId, loc, nonce: jumpNonce };
};

export const openBookSplit = (
  bookId: string,
  options?: { memoId?: string | null; loc?: string | null },
) => {
  const nextMemoId = options?.memoId !== undefined ? options.memoId : state.memoId;
  const nextJump = createPendingJump(bookId, options?.loc);
  state = {
    ...state,
    active: true,
    bookId,
    memoId: nextMemoId,
    pendingJump: nextJump,
  };
  notify();
};

export const closeBookSplit = () => {
  if (!state.active && state.bookId === null && state.memoId === null && state.pendingJump === null) {
    return;
  }
  state = {
    ...state,
    active: false,
    bookId: null,
    memoId: null,
    pendingJump: null,
  };
  notify();
};

export const setBookSplitRatio = (ratio: number) => {
  if (!Number.isFinite(ratio)) return;
  const clamped = clampRatio(ratio);
  if (clamped === state.ratio) return;
  state = { ...state, ratio: clamped };
  notify();
};

export const setBookSplitMemoId = (memoId: string | null) => {
  if (state.memoId === memoId) return;
  state = { ...state, memoId };
  notify();
};

export const setBookSplitBookId = (bookId: string, loc?: string | null) => {
  const nextJump = createPendingJump(bookId, loc);
  if (state.bookId === bookId && nextJump === null && state.pendingJump === null) {
    return;
  }
  state = {
    ...state,
    bookId,
    pendingJump: nextJump,
  };
  notify();
};

export const consumeBookSplitJump = (nonce: number) => {
  if (!state.pendingJump || state.pendingJump.nonce !== nonce) return;
  state = { ...state, pendingJump: null };
  notify();
};

export const getBookSplitState = (): BookSplitState => state;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useBookSplitState = (): BookSplitState =>
  useSyncExternalStore(subscribe, getBookSplitState, getBookSplitState);

export const resetBookSplitStoreForTests = () => {
  state = createInitialState();
  jumpNonce = 0;
  listeners.clear();
};
