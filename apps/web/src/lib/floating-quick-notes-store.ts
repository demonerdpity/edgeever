import { useSyncExternalStore } from "react";

/**
 * Quick notes pinned to the workspace as small floating cards. The layer stays
 * mounted for the whole session, so switching notes, notebooks or views never
 * loses a card; only an explicit close or a permanent delete removes it.
 */
export type FloatingQuickNoteWindow = {
  memoId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  collapsed: boolean;
  zIndex: number;
};

export const FLOATING_QUICK_NOTES_STORAGE_KEY = "edgeever.floating-quick-notes";
export const FLOATING_QUICK_NOTE_DEFAULT_SIZE = { width: 320, height: 280 };

// Born over the notebook sidebar so the card never covers the note being read.
const DEFAULT_POSITION = { x: 56, y: 88 };
const CASCADE_STEP_PX = 24;
const EDGE_GAP_PX = 8;
const MIN_WIDTH_PX = 240;
const MIN_HEIGHT_PX = 140;
const MAX_WIDTH_PX = 640;

type ViewportSize = { width: number; height: number };
type WindowSize = { width: number; height: number };

let floatingWindows: FloatingQuickNoteWindow[] = [];
let topZIndex = 0;
let hydrated = false;
const listeners = new Set<() => void>();

const getSessionStorage = (): Storage | null => {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
};

const getViewportSize = (): ViewportSize => {
  if (typeof window === "undefined") return { width: 1440, height: 900 };
  return {
    width: window.innerWidth || 1440,
    height: window.innerHeight || 900,
  };
};

/** Keeps a card fully inside the viewport; a card wider than the viewport hugs the left edge. */
export const clampFloatingQuickNotePosition = (
  position: { x: number; y: number },
  size: WindowSize,
  viewport: ViewportSize = getViewportSize(),
): { x: number; y: number } => ({
  x: Math.max(EDGE_GAP_PX, Math.min(position.x, viewport.width - size.width - EDGE_GAP_PX)),
  y: Math.max(EDGE_GAP_PX, Math.min(position.y, viewport.height - size.height - EDGE_GAP_PX)),
});

export const clampFloatingQuickNoteSize = (
  size: WindowSize,
  viewport: ViewportSize = getViewportSize(),
): WindowSize => ({
  width: Math.max(
    MIN_WIDTH_PX,
    Math.min(size.width, Math.min(MAX_WIDTH_PX, viewport.width - EDGE_GAP_PX * 4)),
  ),
  height: Math.max(
    MIN_HEIGHT_PX,
    Math.min(size.height, Math.min(viewport.height * 0.7, viewport.height - 80)),
  ),
});

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const parseStoredWindow = (value: unknown): FloatingQuickNoteWindow | null => {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.memoId !== "string" || !record.memoId) return null;
  const size = clampFloatingQuickNoteSize({
    width: isFiniteNumber(record.width) ? record.width : FLOATING_QUICK_NOTE_DEFAULT_SIZE.width,
    height: isFiniteNumber(record.height) ? record.height : FLOATING_QUICK_NOTE_DEFAULT_SIZE.height,
  });
  const position = clampFloatingQuickNotePosition(
    {
      x: isFiniteNumber(record.x) ? record.x : DEFAULT_POSITION.x,
      y: isFiniteNumber(record.y) ? record.y : DEFAULT_POSITION.y,
    },
    size,
  );
  return {
    memoId: record.memoId,
    ...position,
    ...size,
    collapsed: record.collapsed === true,
    zIndex: isFiniteNumber(record.zIndex) ? record.zIndex : ++topZIndex,
  };
};

const hydration = () => {
  if (hydrated) return;
  hydrated = true;
  const storage = getSessionStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(FLOATING_QUICK_NOTES_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    const restored: FloatingQuickNoteWindow[] = [];
    for (const entry of parsed) {
      const parsedWindow = parseStoredWindow(entry);
      if (parsedWindow && !restored.some((item) => item.memoId === parsedWindow.memoId)) {
        restored.push(parsedWindow);
      }
    }
    floatingWindows = restored.sort((a, b) => a.zIndex - b.zIndex);
    topZIndex = restored.reduce((highest, item) => Math.max(highest, item.zIndex), topZIndex);
  } catch {
    floatingWindows = [];
  }
};

const notify = () => {
  for (const listener of listeners) listener();
};

const commit = () => {
  const storage = getSessionStorage();
  if (storage) {
    try {
      storage.setItem(FLOATING_QUICK_NOTES_STORAGE_KEY, JSON.stringify(floatingWindows));
    } catch {
      // A full or blocked storage must never break the floating layer.
    }
  }
  notify();
};

const nextZIndex = () => {
  topZIndex += 1;
  return topZIndex;
};

export const getFloatingQuickNotes = (): FloatingQuickNoteWindow[] => {
  hydration();
  return floatingWindows;
};

/** Floats a quick note; an already floating card is raised to the front and expanded. */
export const floatQuickNote = (memoId: string) => {
  hydration();
  if (floatingWindows.some((item) => item.memoId === memoId)) {
    floatingWindows = floatingWindows.map((item) => (
      item.memoId === memoId ? { ...item, collapsed: false, zIndex: nextZIndex() } : item
    ));
    commit();
    return;
  }
  const size = clampFloatingQuickNoteSize(FLOATING_QUICK_NOTE_DEFAULT_SIZE);
  const offset = floatingWindows.length * CASCADE_STEP_PX;
  const position = clampFloatingQuickNotePosition(
    { x: DEFAULT_POSITION.x + offset, y: DEFAULT_POSITION.y + offset },
    size,
  );
  floatingWindows = [...floatingWindows, { memoId, ...position, ...size, collapsed: false, zIndex: nextZIndex() }];
  commit();
};

export const unfloatQuickNote = (memoId: string) => {
  hydration();
  const remaining = floatingWindows.filter((item) => item.memoId !== memoId);
  if (remaining.length === floatingWindows.length) return;
  floatingWindows = remaining;
  commit();
};

export const unfloatAllQuickNotes = () => {
  hydration();
  if (floatingWindows.length === 0) return;
  floatingWindows = [];
  commit();
};

export const toggleCollapseFloatingQuickNote = (memoId: string) => {
  hydration();
  if (!floatingWindows.some((item) => item.memoId === memoId)) return;
  floatingWindows = floatingWindows.map((item) => (
    item.memoId === memoId ? { ...item, collapsed: !item.collapsed, zIndex: nextZIndex() } : item
  ));
  commit();
};

export const bringFloatingQuickNoteToFront = (memoId: string) => {
  hydration();
  const target = floatingWindows.find((item) => item.memoId === memoId);
  if (!target || target.zIndex === topZIndex) return;
  floatingWindows = floatingWindows.map((item) => (
    item.memoId === memoId ? { ...item, zIndex: nextZIndex() } : item
  ));
  commit();
};

export const moveFloatingQuickNote = (memoId: string, x: number, y: number) => {
  hydration();
  const target = floatingWindows.find((item) => item.memoId === memoId);
  if (!target) return;
  const position = clampFloatingQuickNotePosition({ x, y }, target);
  if (position.x === target.x && position.y === target.y) return;
  floatingWindows = floatingWindows.map((item) => (
    item.memoId === memoId ? { ...item, ...position } : item
  ));
  commit();
};

export const resizeFloatingQuickNote = (memoId: string, width: number, height: number) => {
  hydration();
  const target = floatingWindows.find((item) => item.memoId === memoId);
  if (!target) return;
  const size = clampFloatingQuickNoteSize({ width, height });
  const position = clampFloatingQuickNotePosition(target, size);
  if (size.width === target.width && size.height === target.height && position.x === target.x && position.y === target.y) {
    return;
  }
  floatingWindows = floatingWindows.map((item) => (
    item.memoId === memoId ? { ...item, ...size, ...position } : item
  ));
  commit();
};

export const isQuickNoteFloating = (memoId: string): boolean => {
  hydration();
  return floatingWindows.some((item) => item.memoId === memoId);
};

export const resetFloatingQuickNotesForTests = () => {
  floatingWindows = [];
  topZIndex = 0;
  hydrated = false;
  listeners.clear();
};

const subscribe = (listener: () => void) => {
  hydration();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useFloatingQuickNotes = () =>
  useSyncExternalStore(subscribe, getFloatingQuickNotes, getFloatingQuickNotes);
