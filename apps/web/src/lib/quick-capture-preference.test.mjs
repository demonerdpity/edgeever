import { afterEach, describe, expect, test } from "bun:test";
import {
  QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_CHANGED_EVENT,
  QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_STORAGE_KEY,
  readQuickCaptureDoubleTabInEditorPreference,
  resolveStoredQuickCaptureDoubleTabInEditorPreference,
  writeQuickCaptureDoubleTabInEditorPreference,
} from "./quick-capture-preference.ts";

const originalWindow = globalThis.window;

afterEach(() => {
  if (originalWindow !== undefined) globalThis.window = originalWindow;
});

const installWindow = () => {
  const values = new Map();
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
  };
  return { events, values };
};

describe("quick capture Double Tab preference", () => {
  test("allows Double Tab in the editor unless it was explicitly turned off", () => {
    expect(resolveStoredQuickCaptureDoubleTabInEditorPreference(null)).toBe(true);
    expect(resolveStoredQuickCaptureDoubleTabInEditorPreference("true")).toBe(true);
    expect(resolveStoredQuickCaptureDoubleTabInEditorPreference("false")).toBe(false);
  });

  test("persists the choice and notifies the current document", () => {
    const { events, values } = installWindow();
    expect(readQuickCaptureDoubleTabInEditorPreference()).toBe(true);

    writeQuickCaptureDoubleTabInEditorPreference(false);
    expect(values.get(QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_STORAGE_KEY)).toBe("false");
    expect(readQuickCaptureDoubleTabInEditorPreference()).toBe(false);
    expect(events.at(-1)?.type).toBe(QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_CHANGED_EVENT);
    expect(events.at(-1)?.detail).toBe(false);

    writeQuickCaptureDoubleTabInEditorPreference(true);
    expect(values.get(QUICK_CAPTURE_DOUBLE_TAB_IN_EDITOR_STORAGE_KEY)).toBe("true");
    expect(readQuickCaptureDoubleTabInEditorPreference()).toBe(true);
  });

  test("keeps the choice in memory when local storage is blocked", () => {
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
    };

    expect(readQuickCaptureDoubleTabInEditorPreference()).toBe(true);
    expect(() => writeQuickCaptureDoubleTabInEditorPreference(false)).not.toThrow();
    expect(readQuickCaptureDoubleTabInEditorPreference()).toBe(false);
    expect(events.at(-1)?.detail).toBe(false);

    // Hand the in-memory fallback back so later tests start from a clean store.
    writeQuickCaptureDoubleTabInEditorPreference(true);
  });
});
