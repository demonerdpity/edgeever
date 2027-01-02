import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SHORTCUT_SETTINGS,
  QUICK_CAPTURE_DOUBLE_TAP_INTERVAL_MS,
  createDoubleTapTracker,
  formatShortcutBinding,
  getDoubleTapShortcutAction,
  handleDoubleTapKeyboardEvent,
  resetDoubleTapTracker,
} from "./app-helpers.ts";

const keyEvent = (key, timeStamp, extra = {}) => ({
  type: "keydown",
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  timeStamp,
  ...extra,
});

const keyUp = (key, timeStamp) => keyEvent(key, timeStamp, { type: "keyup" });
const tab = (timeStamp, extra = {}) => keyEvent("Tab", timeStamp, extra);
const shift = (timeStamp, extra = {}) => keyEvent("Shift", timeStamp, extra);
const tabOptions = { key: "Tab", intervalMs: QUICK_CAPTURE_DOUBLE_TAP_INTERVAL_MS };

describe("quick capture Double Tab shortcut", () => {
  test("defaults to a bare Double Tab that counts taps faster than Double Shift", () => {
    expect(DEFAULT_SHORTCUT_SETTINGS.openQuickCapture).toEqual({
      key: "Tab",
      ctrlOrMeta: false,
      shift: false,
      alt: false,
      doubleTap: true,
    });
    expect(QUICK_CAPTURE_DOUBLE_TAP_INTERVAL_MS).toBe(280);
    expect(formatShortcutBinding(DEFAULT_SHORTCUT_SETTINGS.openQuickCapture, "Win32")).toBe("Tab ×2");
    expect(formatShortcutBinding(DEFAULT_SHORTCUT_SETTINGS.openQuickCapture, "MacIntel")).toBe("Tab ×2");
    expect(getDoubleTapShortcutAction(DEFAULT_SHORTCUT_SETTINGS, "Tab")).toBe("openQuickCapture");
    expect(getDoubleTapShortcutAction(DEFAULT_SHORTCUT_SETTINGS, "Shift")).toBe("openQuickSwitcher");
  });

  test("opens Quick Capture on two Tab taps within 280ms", () => {
    const tracker = createDoubleTapTracker();
    expect(handleDoubleTapKeyboardEvent(tracker, tab(0), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tracker, keyUp("Tab", 40), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tracker, tab(270), tabOptions)).toBe(true);
  });

  test("ignores a second Tab that arrives after the interval", () => {
    const tracker = createDoubleTapTracker();
    expect(handleDoubleTapKeyboardEvent(tracker, tab(0), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tracker, tab(281), tabOptions)).toBe(false);
    // The late tap only re-arms the count, so the next quick tap completes it.
    expect(handleDoubleTapKeyboardEvent(tracker, tab(400), tabOptions)).toBe(true);
  });

  test("never counts Shift+Tab, Ctrl+Tab and other chords", () => {
    const shifted = createDoubleTapTracker();
    expect(handleDoubleTapKeyboardEvent(shifted, tab(0), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(shifted, tab(100, { shiftKey: true }), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(shifted, tab(200), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(shifted, tab(300), tabOptions)).toBe(true);

    // A held modifier drops the pending tap, so the next clean pair is needed.
    const holding = createDoubleTapTracker();
    expect(handleDoubleTapKeyboardEvent(holding, tab(0), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(holding, tab(100, { ctrlKey: true }), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(holding, tab(200, { altKey: true }), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(holding, tab(300, { metaKey: true }), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(holding, tab(400), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(holding, tab(500), tabOptions)).toBe(true);
  });

  test("resets the count when another key is typed between the two taps", () => {
    const tracker = createDoubleTapTracker();
    expect(handleDoubleTapKeyboardEvent(tracker, tab(0), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tracker, keyEvent("a", 100), tabOptions)).toBe(false);
    // While the letter is still down its Tab does not arm either.
    expect(handleDoubleTapKeyboardEvent(tracker, tab(150), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tracker, keyUp("a", 200), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tracker, tab(300), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tracker, tab(400), tabOptions)).toBe(true);
  });

  test("keeps Double Shift and Double Tab on separate trackers", () => {
    const shiftTracker = createDoubleTapTracker();
    const tabTracker = createDoubleTapTracker();

    // A Tab between two Shift taps breaks the Double Shift, not the other way round.
    expect(handleDoubleTapKeyboardEvent(shiftTracker, shift(0))).toBe(false);
    expect(handleDoubleTapKeyboardEvent(shiftTracker, tab(100))).toBe(false);
    expect(handleDoubleTapKeyboardEvent(shiftTracker, keyUp("Tab", 150))).toBe(false);
    expect(handleDoubleTapKeyboardEvent(shiftTracker, shift(200))).toBe(false);
    expect(handleDoubleTapKeyboardEvent(shiftTracker, shift(300))).toBe(true);

    // And two Shift taps never complete a Double Tab.
    expect(handleDoubleTapKeyboardEvent(tabTracker, tab(0), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tabTracker, shift(100), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tabTracker, keyUp("Shift", 150), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tabTracker, tab(200), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tabTracker, tab(300), tabOptions)).toBe(true);
  });

  test("forgets a pending tap after a blur reset", () => {
    const tracker = createDoubleTapTracker();
    expect(handleDoubleTapKeyboardEvent(tracker, tab(0), tabOptions)).toBe(false);
    resetDoubleTapTracker(tracker);
    expect(handleDoubleTapKeyboardEvent(tracker, tab(100), tabOptions)).toBe(false);
    expect(handleDoubleTapKeyboardEvent(tracker, tab(200), tabOptions)).toBe(true);
  });

  test("moves the shortcut to a chord once the user rebinds it", () => {
    const rebound = {
      ...DEFAULT_SHORTCUT_SETTINGS,
      openQuickCapture: { key: "q", ctrlOrMeta: false, ctrl: true, meta: false, shift: false, alt: true },
    };
    expect(getDoubleTapShortcutAction(rebound, "Tab")).toBeNull();
    expect(formatShortcutBinding(rebound.openQuickCapture, "Win32")).toBe("Ctrl + Alt + Q");
  });
});
