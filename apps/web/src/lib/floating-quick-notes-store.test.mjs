import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  FLOATING_QUICK_NOTES_STORAGE_KEY,
  FLOATING_QUICK_NOTE_COLLAPSED_HEIGHT_PX,
  bringFloatingQuickNoteToFront,
  floatQuickNote,
  getFloatingQuickNotes,
  moveFloatingQuickNote,
  resetFloatingQuickNotesForTests,
  resizeFloatingQuickNote,
  toggleCollapseFloatingQuickNote,
  unfloatQuickNote,
} from "./floating-quick-notes-store.ts";

const originalWindow = globalThis.window;
let sessionValues;
let resizeListeners;

const installWindow = ({ width = 1440, height = 900 } = {}) => {
  sessionValues = new Map();
  resizeListeners = new Set();
  globalThis.window = {
    innerWidth: width,
    innerHeight: height,
    addEventListener: (type, listener) => {
      if (type === "resize") resizeListeners.add(listener);
    },
    removeEventListener: (type, listener) => {
      if (type === "resize") resizeListeners.delete(listener);
    },
    sessionStorage: {
      getItem: (key) => sessionValues.get(key) ?? null,
      setItem: (key, value) => sessionValues.set(key, String(value)),
    },
  };
};

const stored = () => JSON.parse(sessionValues.get(FLOATING_QUICK_NOTES_STORAGE_KEY) ?? "[]");
const windowFor = (memoId) => getFloatingQuickNotes().find((item) => item.memoId === memoId);

beforeEach(() => {
  installWindow();
  resetFloatingQuickNotesForTests();
});

afterEach(() => {
  resetFloatingQuickNotesForTests();
  if (originalWindow !== undefined) globalThis.window = originalWindow;
  else delete globalThis.window;
});

describe("floating quick notes store", () => {
  test("floats a card over the sidebar and persists it", () => {
    floatQuickNote("q1");

    expect(windowFor("q1")).toEqual({
      memoId: "q1",
      x: 56,
      y: 88,
      width: 320,
      height: 280,
      collapsed: false,
      zIndex: 1,
    });
    expect(stored()).toHaveLength(1);
    expect(stored()[0].memoId).toBe("q1");
  });

  test("re-floating the same card raises it and expands a collapsed card", () => {
    floatQuickNote("q1");
    floatQuickNote("q2");
    toggleCollapseFloatingQuickNote("q1");
    expect(windowFor("q1").collapsed).toBe(true);

    floatQuickNote("q1");

    expect(getFloatingQuickNotes()).toHaveLength(2);
    expect(windowFor("q1").collapsed).toBe(false);
    expect(windowFor("q1").zIndex).toBeGreaterThan(windowFor("q2").zIndex);
  });

  test("cascades extra cards by a fixed step", () => {
    floatQuickNote("q1");
    floatQuickNote("q2");
    floatQuickNote("q3");

    expect([windowFor("q1").x, windowFor("q1").y]).toEqual([56, 88]);
    expect([windowFor("q2").x, windowFor("q2").y]).toEqual([80, 112]);
    expect([windowFor("q3").x, windowFor("q3").y]).toEqual([104, 136]);
  });

  test("keeps a dragged card inside the viewport", () => {
    floatQuickNote("q1");

    moveFloatingQuickNote("q1", 5000, 5000);
    expect([windowFor("q1").x, windowFor("q1").y]).toEqual([1440 - 320 - 8, 900 - 280 - 8]);

    moveFloatingQuickNote("q1", -400, -400);
    expect([windowFor("q1").x, windowFor("q1").y]).toEqual([8, 8]);
  });

  test("clamps resized cards and keeps them on screen", () => {
    floatQuickNote("q1");

    resizeFloatingQuickNote("q1", 5000, 5000);
    expect([windowFor("q1").width, windowFor("q1").height]).toEqual([640, 630]);

    resizeFloatingQuickNote("q1", 10, 10);
    expect([windowFor("q1").width, windowFor("q1").height]).toEqual([240, 140]);
  });

  test("brings a card to the front and closes it on request", () => {
    floatQuickNote("q1");
    floatQuickNote("q2");

    bringFloatingQuickNoteToFront("q1");
    expect(windowFor("q1").zIndex).toBeGreaterThan(windowFor("q2").zIndex);

    unfloatQuickNote("q1");
    expect(getFloatingQuickNotes()).toHaveLength(1);
    expect(windowFor("q1")).toBeUndefined();
    expect(stored()).toHaveLength(1);
  });

  test("restores floating cards from sessionStorage", () => {
    floatQuickNote("q1");
    floatQuickNote("q2");
    moveFloatingQuickNote("q2", 400, 300);
    const persisted = stored();

    resetFloatingQuickNotesForTests();
    globalThis.window.sessionStorage.setItem(FLOATING_QUICK_NOTES_STORAGE_KEY, "[]");
    expect(getFloatingQuickNotes()).toHaveLength(0);

    // A fresh page load re-reads the same sessionStorage contents.
    resetFloatingQuickNotesForTests();
    globalThis.window.sessionStorage.setItem(FLOATING_QUICK_NOTES_STORAGE_KEY, JSON.stringify(persisted));
    const restored = getFloatingQuickNotes();

    expect(restored).toHaveLength(2);
    expect(restored.map((item) => item.memoId)).toEqual(["q1", "q2"]);
    expect(restored[1]).toMatchObject({ x: 400, y: 300, width: 320, height: 280 });
  });

  test("ignores malformed persisted entries and off-screen positions", () => {
    globalThis.window.sessionStorage.setItem(
      FLOATING_QUICK_NOTES_STORAGE_KEY,
      JSON.stringify([
        null,
        { memoId: 42 },
        { memoId: "q1", x: 99999, y: 99999, width: 320, height: 280, collapsed: true, zIndex: 3 },
      ]),
    );

    const restored = getFloatingQuickNotes();

    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({
      memoId: "q1",
      x: 1440 - 320 - 8,
      y: 900 - FLOATING_QUICK_NOTE_COLLAPSED_HEIGHT_PX - 8,
      collapsed: true,
      zIndex: 3,
    });
  });

  test("clamps collapsed cards using collapsed height and re-clamps when expanded", () => {
    floatQuickNote("q1");
    toggleCollapseFloatingQuickNote("q1");

    moveFloatingQuickNote("q1", 100, 5000);
    expect(windowFor("q1").y).toBe(900 - FLOATING_QUICK_NOTE_COLLAPSED_HEIGHT_PX - 8);

    toggleCollapseFloatingQuickNote("q1");
    expect(windowFor("q1").collapsed).toBe(false);
    expect(windowFor("q1").y).toBe(900 - 280 - 8);
  });

  test("re-clamps floating cards inside the viewport after throttled window resize", async () => {
    floatQuickNote("q1");
    moveFloatingQuickNote("q1", 1100, 600);
    expect([windowFor("q1").x, windowFor("q1").y]).toEqual([1100, 600]);

    globalThis.window.innerWidth = 900;
    globalThis.window.innerHeight = 500;
    for (const listener of resizeListeners) listener();
    await new Promise((resolve) => setTimeout(resolve, 130));

    expect(windowFor("q1")).toMatchObject({
      x: 900 - 320 - 8,
      y: 500 - 280 - 8,
    });
  });
});
