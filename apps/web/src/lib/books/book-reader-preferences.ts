import { useSyncExternalStore } from "react";

export type BookReaderLayoutMode = "scroll" | "paginated" | "spread";

export interface BookReaderPreferences {
  layoutMode: BookReaderLayoutMode;
  fontSize: number;
  lineHeight: number;
  contentWidth: number;
  pdfFitWidth: boolean;
  pdfAutoCrop: boolean;
}

export const BOOK_READER_PREFERENCES_STORAGE_KEY = "edgeever.books.readerPreferences";

export const BOOK_READER_PREFERENCES_CHANGED_EVENT = "edgeever:book-reader-preferences-changed";

export const DEFAULT_BOOK_READER_PREFERENCES: Readonly<BookReaderPreferences> = Object.freeze({
  layoutMode: "scroll",
  fontSize: 17,
  lineHeight: 1.85,
  contentWidth: 740,
  pdfFitWidth: true,
  pdfAutoCrop: false,
});

const VALID_LAYOUT_MODES = new Set<BookReaderLayoutMode>(["scroll", "paginated", "spread"]);

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const normalizeNumber = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  decimals = 0,
): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const clamped = clamp(value, min, max);
  if (decimals <= 0) return Math.round(clamped);
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
};

export const normalizeBookReaderPreferences = (input: unknown): BookReaderPreferences => {
  const source =
    input !== null && typeof input === "object"
      ? (input as Partial<Record<keyof BookReaderPreferences, unknown>>)
      : {};

  const layoutMode =
    typeof source.layoutMode === "string" &&
    VALID_LAYOUT_MODES.has(source.layoutMode as BookReaderLayoutMode)
      ? (source.layoutMode as BookReaderLayoutMode)
      : DEFAULT_BOOK_READER_PREFERENCES.layoutMode;

  return Object.freeze({
    layoutMode,
    fontSize: normalizeNumber(source.fontSize, DEFAULT_BOOK_READER_PREFERENCES.fontSize, 14, 26, 0),
    lineHeight: normalizeNumber(
      source.lineHeight,
      DEFAULT_BOOK_READER_PREFERENCES.lineHeight,
      1.5,
      2.2,
      2,
    ),
    contentWidth: normalizeNumber(
      source.contentWidth,
      DEFAULT_BOOK_READER_PREFERENCES.contentWidth,
      560,
      960,
      0,
    ),
    pdfFitWidth:
      typeof source.pdfFitWidth === "boolean"
        ? source.pdfFitWidth
        : DEFAULT_BOOK_READER_PREFERENCES.pdfFitWidth,
    pdfAutoCrop:
      typeof source.pdfAutoCrop === "boolean"
        ? source.pdfAutoCrop
        : DEFAULT_BOOK_READER_PREFERENCES.pdfAutoCrop,
  });
};

// Keeps the latest choice when localStorage rejects writes (e.g. private mode).
let unsavedPreferences: BookReaderPreferences | null = null;
// Caches the parsed snapshot so useSyncExternalStore receives a stable reference.
let cachedRawValue: string | null | undefined;
let cachedSnapshot: BookReaderPreferences = DEFAULT_BOOK_READER_PREFERENCES;

export const readBookReaderPreferences = (): BookReaderPreferences => {
  if (unsavedPreferences !== null) return unsavedPreferences;
  if (typeof window === "undefined") return DEFAULT_BOOK_READER_PREFERENCES;

  try {
    const raw = window.localStorage?.getItem(BOOK_READER_PREFERENCES_STORAGE_KEY) ?? null;
    if (raw === cachedRawValue) return cachedSnapshot;
    cachedRawValue = raw;
    if (!raw) {
      cachedSnapshot = DEFAULT_BOOK_READER_PREFERENCES;
      return cachedSnapshot;
    }
    const parsed: unknown = JSON.parse(raw);
    cachedSnapshot = normalizeBookReaderPreferences(parsed);
    return cachedSnapshot;
  } catch {
    return DEFAULT_BOOK_READER_PREFERENCES;
  }
};

export const writeBookReaderPreferences = (
  patch: Partial<BookReaderPreferences>,
): BookReaderPreferences => {
  const next = normalizeBookReaderPreferences({
    ...readBookReaderPreferences(),
    ...patch,
  });

  if (typeof window === "undefined") return next;

  const serialized = JSON.stringify(next);
  try {
    window.localStorage?.setItem(BOOK_READER_PREFERENCES_STORAGE_KEY, serialized);
    unsavedPreferences = null;
    cachedRawValue = serialized;
    cachedSnapshot = next;
  } catch {
    unsavedPreferences = next;
  }

  window.dispatchEvent(
    new CustomEvent(BOOK_READER_PREFERENCES_CHANGED_EVENT, { detail: next }),
  );
  return next;
};

const subscribe = (onChange: () => void) => {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === BOOK_READER_PREFERENCES_STORAGE_KEY) {
      cachedRawValue = undefined;
      onChange();
    }
  };
  window.addEventListener(BOOK_READER_PREFERENCES_CHANGED_EVENT, onChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(BOOK_READER_PREFERENCES_CHANGED_EVENT, onChange);
    window.removeEventListener("storage", handleStorage);
  };
};

export const useBookReaderPreferences = (): BookReaderPreferences =>
  useSyncExternalStore(
    subscribe,
    readBookReaderPreferences,
    () => DEFAULT_BOOK_READER_PREFERENCES,
  );
