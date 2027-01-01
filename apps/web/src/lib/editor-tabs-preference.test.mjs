import { afterEach, describe, expect, test } from "bun:test";
import {
  DEFAULT_EDITOR_MAX_OPEN_TABS,
  EDITOR_MAX_OPEN_TABS_CHANGED_EVENT,
  EDITOR_MAX_OPEN_TABS_OPTIONS,
  EDITOR_MAX_OPEN_TABS_STORAGE_KEY,
  readEditorMaxOpenTabsPreference,
  resolveStoredEditorMaxOpenTabs,
  writeEditorMaxOpenTabsPreference,
} from "./editor-tabs-preference.ts";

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

describe("editor max open tabs preference", () => {
  test("defaults to ten and rejects values outside the offered options", () => {
    expect(DEFAULT_EDITOR_MAX_OPEN_TABS).toBe(10);
    expect(EDITOR_MAX_OPEN_TABS_OPTIONS).toEqual([3, 5, 8, 10, 15, 20, 30, 0]);
    expect(resolveStoredEditorMaxOpenTabs(null)).toBe(10);
    expect(resolveStoredEditorMaxOpenTabs("")).toBe(10);
    expect(resolveStoredEditorMaxOpenTabs("7")).toBe(10);
    expect(resolveStoredEditorMaxOpenTabs("abc")).toBe(10);
    expect(resolveStoredEditorMaxOpenTabs("-1")).toBe(10);
    expect(resolveStoredEditorMaxOpenTabs("3")).toBe(3);
    expect(resolveStoredEditorMaxOpenTabs("0")).toBe(0);
  });

  test("reads the stored limit", () => {
    const { values } = installWindow();
    expect(readEditorMaxOpenTabsPreference()).toBe(10);

    values.set(EDITOR_MAX_OPEN_TABS_STORAGE_KEY, "20");
    expect(readEditorMaxOpenTabsPreference()).toBe(20);

    values.set(EDITOR_MAX_OPEN_TABS_STORAGE_KEY, "0");
    expect(readEditorMaxOpenTabsPreference()).toBe(0);
  });

  test("persists changes and broadcasts the resolved limit", () => {
    const { events, values } = installWindow();

    writeEditorMaxOpenTabsPreference(5);
    expect(values.get(EDITOR_MAX_OPEN_TABS_STORAGE_KEY)).toBe("5");
    expect(readEditorMaxOpenTabsPreference()).toBe(5);
    expect(events.at(-1)?.type).toBe(EDITOR_MAX_OPEN_TABS_CHANGED_EVENT);
    expect(events.at(-1)?.detail).toBe(5);

    writeEditorMaxOpenTabsPreference(0);
    expect(values.get(EDITOR_MAX_OPEN_TABS_STORAGE_KEY)).toBe("0");
    expect(events.at(-1)?.detail).toBe(0);

    // Unsupported values fall back to the default instead of persisting garbage.
    writeEditorMaxOpenTabsPreference(99);
    expect(values.get(EDITOR_MAX_OPEN_TABS_STORAGE_KEY)).toBe("10");
    expect(events.at(-1)?.detail).toBe(10);
  });

  test("keeps the limit for this session when local storage is unavailable", () => {
    const events = [];
    globalThis.window = {
      localStorage: {
        getItem: () => { throw new Error("blocked"); },
        setItem: () => { throw new Error("blocked"); },
      },
      dispatchEvent: (event) => {
        events.push(event);
        return true;
      },
    };

    expect(readEditorMaxOpenTabsPreference()).toBe(10);
    expect(() => writeEditorMaxOpenTabsPreference(3)).not.toThrow();
    expect(events.at(-1)?.type).toBe(EDITOR_MAX_OPEN_TABS_CHANGED_EVENT);
    expect(events.at(-1)?.detail).toBe(3);
    expect(readEditorMaxOpenTabsPreference()).toBe(3);
  });
});
