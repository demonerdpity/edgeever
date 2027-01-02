import { afterEach, describe, expect, test } from "bun:test";
import {
  BOOK_READER_PREFERENCES_CHANGED_EVENT,
  BOOK_READER_PREFERENCES_STORAGE_KEY,
  DEFAULT_BOOK_READER_PREFERENCES,
  normalizeBookReaderPreferences,
  readBookReaderPreferences,
  writeBookReaderPreferences,
} from "./book-reader-preferences.ts";

const originalWindow = globalThis.window;

afterEach(() => {
  if (originalWindow !== undefined) globalThis.window = originalWindow;
  else delete globalThis.window;
});

const installWindow = (initialValues = {}) => {
  const values = new Map(Object.entries(initialValues));
  const events = [];
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
    },
    dispatchEvent: (event) => {
      events.push(event);
      return true;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return { values, events };
};

describe("book-reader-preferences", () => {
  test("normalizes defaults and clamps out-of-range values", () => {
    expect(normalizeBookReaderPreferences(null)).toEqual(DEFAULT_BOOK_READER_PREFERENCES);
    expect(
      normalizeBookReaderPreferences({
        layoutMode: "invalid-mode",
        fontSize: 40,
        lineHeight: 0.9,
        contentWidth: 1500,
        pdfFitWidth: "yes",
        pdfAutoCrop: true,
      }),
    ).toEqual({
      layoutMode: "scroll",
      fontSize: 26,
      lineHeight: 1.5,
      contentWidth: 960,
      pdfFitWidth: true,
      pdfAutoCrop: true,
    });

    expect(
      normalizeBookReaderPreferences({
        layoutMode: "spread",
        fontSize: 10,
        lineHeight: 3.1,
        contentWidth: 320,
        pdfFitWidth: false,
        pdfAutoCrop: false,
      }),
    ).toEqual({
      layoutMode: "spread",
      fontSize: 14,
      lineHeight: 2.2,
      contentWidth: 560,
      pdfFitWidth: false,
      pdfAutoCrop: false,
    });
  });

  test("persists partial updates, notifies listeners, and keeps snapshot reference stable", () => {
    const { values, events } = installWindow();

    const firstRead = readBookReaderPreferences();
    expect(firstRead).toEqual(DEFAULT_BOOK_READER_PREFERENCES);
    expect(readBookReaderPreferences()).toBe(firstRead);

    const updated = writeBookReaderPreferences({
      layoutMode: "paginated",
      fontSize: 20,
      pdfAutoCrop: true,
    });

    expect(updated).toEqual({
      layoutMode: "paginated",
      fontSize: 20,
      lineHeight: 1.85,
      contentWidth: 740,
      pdfFitWidth: true,
      pdfAutoCrop: true,
    });

    expect(JSON.parse(values.get(BOOK_READER_PREFERENCES_STORAGE_KEY))).toEqual(updated);
    expect(events.at(-1)?.type).toBe(BOOK_READER_PREFERENCES_CHANGED_EVENT);
    expect(events.at(-1)?.detail).toEqual(updated);

    const afterWrite = readBookReaderPreferences();
    expect(afterWrite).toEqual(updated);
    expect(readBookReaderPreferences()).toBe(afterWrite);
  });

  test("falls back safely when localStorage contains malformed JSON or throws", () => {
    installWindow({ [BOOK_READER_PREFERENCES_STORAGE_KEY]: "{broken-json" });
    expect(readBookReaderPreferences()).toEqual(DEFAULT_BOOK_READER_PREFERENCES);

    const events = [];
    globalThis.window = {
      localStorage: {
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {
          throw new Error("blocked");
        },
      },
      dispatchEvent: (event) => {
        events.push(event);
        return true;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const next = writeBookReaderPreferences({ fontSize: 22, layoutMode: "spread" });
    expect(next.fontSize).toBe(22);
    expect(next.layoutMode).toBe("spread");
    expect(readBookReaderPreferences()).toBe(next);
    expect(events.at(-1)?.detail).toEqual(next);

    // Reset unsavedPreferences back to default via a working window for test isolation.
    installWindow();
    writeBookReaderPreferences(DEFAULT_BOOK_READER_PREFERENCES);
  });
});
