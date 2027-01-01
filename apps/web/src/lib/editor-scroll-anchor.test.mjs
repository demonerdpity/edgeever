import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  DIAGRAM_ABOVE_VIEWPORT_SLACK_PX,
  OUTLINE_SCROLL_LOCK_DURATION_MS,
  OUTLINE_SCROLL_TOP_OFFSET_PX,
  compensateScrollForHeightDelta,
  lockOutlineScrollTarget,
  realignLockedOutlineTarget,
  releaseOutlineScrollLock,
  resolveContainerTopScrollTop,
  scrollElementToContainerTop,
} from "./editor-scroll-anchor.ts";

const createScroller = ({ top = 100, scrollTop = 0, scrollHeight = 2000, clientHeight = 600 } = {}) => {
  const listeners = new Map();
  const scroller = {
    scrollTop,
    scrollHeight,
    clientHeight,
    scrollCalls: [],
    getBoundingClientRect: () => ({ top }),
    scrollTo: (options) => {
      scroller.scrollCalls.push(options);
      scroller.scrollTop = options.top;
    },
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type) => listeners.delete(type),
    dispatch: (type, event = {}) => listeners.get(type)?.({ type, ...event }),
    hasListeners: () => listeners.size > 0,
  };
  return scroller;
};

const createTarget = (top, { connected = true } = {}) => ({
  isConnected: connected,
  getBoundingClientRect: () => ({ top }),
});

beforeEach(() => {
  jest.useFakeTimers();
  releaseOutlineScrollLock();
});

afterEach(() => {
  releaseOutlineScrollLock();
  jest.useRealTimers();
});

describe("outline scroll anchoring", () => {
  test("places a heading at the reading area's top", () => {
    const scroller = createScroller({ top: 100, scrollTop: 0 });
    const target = createTarget(800);

    scrollElementToContainerTop(scroller, target);

    expect(scroller.scrollCalls).toEqual([
      { top: 800 - 100 - OUTLINE_SCROLL_TOP_OFFSET_PX, behavior: "smooth" },
    ]);
    expect(scroller.scrollTop).toBe(800 - 100 - OUTLINE_SCROLL_TOP_OFFSET_PX);
  });

  test("accounts for the current scroll position and an explicit offset", () => {
    const scroller = createScroller({ top: 100, scrollTop: 400 });

    expect(resolveContainerTopScrollTop(scroller, createTarget(900), 24)).toBe(400 + 900 - 100 - 24);
  });

  test("clamps to the bottom when the note runs out of content", () => {
    const scroller = createScroller({ scrollHeight: 1200, clientHeight: 600 });

    scrollElementToContainerTop(scroller, createTarget(5000));

    expect(scroller.scrollTop).toBe(600);
  });

  test("clamps to the top instead of scrolling negative", () => {
    const scroller = createScroller({ scrollTop: 40 });

    scrollElementToContainerTop(scroller, createTarget(0));

    expect(scroller.scrollTop).toBe(0);
  });

  test("compensates a diagram that expands above the reading area", () => {
    const scroller = createScroller({ top: 100, scrollTop: 400 });
    const diagram = createTarget(40);

    compensateScrollForHeightDelta(scroller, diagram, 120);

    expect(scroller.scrollTop).toBe(520);
  });

  test("leaves the scroll position alone when the diagram is at or below the top edge", () => {
    const scroller = createScroller({ top: 100, scrollTop: 400 });
    const belowTopEdge = createTarget(100 + DIAGRAM_ABOVE_VIEWPORT_SLACK_PX);
    const inTheMiddle = createTarget(520);

    compensateScrollForHeightDelta(scroller, belowTopEdge, 120);
    compensateScrollForHeightDelta(scroller, inTheMiddle, 120);

    expect(scroller.scrollTop).toBe(400);
  });

  test("ignores empty height changes and notes that never scroll", () => {
    const atTop = createScroller({ top: 100, scrollTop: 0 });
    const scrolled = createScroller({ top: 100, scrollTop: 400 });

    compensateScrollForHeightDelta(atTop, createTarget(40), 120);
    compensateScrollForHeightDelta(scrolled, createTarget(40), 0);

    expect(atTop.scrollTop).toBe(0);
    expect(scrolled.scrollTop).toBe(400);
  });

  test("keeps a locked heading glued to the top while diagrams above it expand", () => {
    const scroller = createScroller({ top: 100, scrollTop: 0 });
    // A real element moves up as the container scrolls down; track that so the
    // assertions describe the viewport the reader actually sees.
    let pushedDown = 0;
    const heading = {
      isConnected: true,
      getBoundingClientRect: () => ({ top: 800 - scroller.scrollTop + pushedDown }),
    };
    scrollElementToContainerTop(scroller, heading, OUTLINE_SCROLL_TOP_OFFSET_PX, "instant");
    lockOutlineScrollTarget(scroller, heading, OUTLINE_SCROLL_TOP_OFFSET_PX);
    expect(heading.getBoundingClientRect().top).toBe(100 + OUTLINE_SCROLL_TOP_OFFSET_PX);

    // Diagrams above the heading expand by 300px, pushing it down the container.
    pushedDown = 300;
    compensateScrollForHeightDelta(scroller, createTarget(40), 300);

    expect(heading.getBoundingClientRect().top).toBe(100 + OUTLINE_SCROLL_TOP_OFFSET_PX);
    expect(realignLockedOutlineTarget(scroller)).toBe(true);
  });

  test("unlocks on the first wheel or touch the reader makes", () => {
    const scroller = createScroller({ scrollTop: 400 });
    lockOutlineScrollTarget(scroller, createTarget(800));

    scroller.dispatch("wheel");
    compensateScrollForHeightDelta(scroller, createTarget(40), 300);

    expect(scroller.scrollTop).toBe(700);
    expect(realignLockedOutlineTarget(scroller)).toBe(false);
  });

  test("unlocks on pointer down, page keys and when the lock expires", () => {
    const pointerScroller = createScroller();
    lockOutlineScrollTarget(pointerScroller, createTarget(800));
    pointerScroller.dispatch("pointerdown");
    expect(realignLockedOutlineTarget(pointerScroller)).toBe(false);

    const keyScroller = createScroller();
    lockOutlineScrollTarget(keyScroller, createTarget(800));
    keyScroller.dispatch("keydown", { key: "PageDown" });
    expect(realignLockedOutlineTarget(keyScroller)).toBe(false);

    const typedScroller = createScroller();
    lockOutlineScrollTarget(typedScroller, createTarget(800));
    typedScroller.dispatch("keydown", { key: "a" });
    expect(realignLockedOutlineTarget(typedScroller)).toBe(true);

    jest.advanceTimersByTime(OUTLINE_SCROLL_LOCK_DURATION_MS);
    expect(realignLockedOutlineTarget(typedScroller)).toBe(false);
    expect(typedScroller.hasListeners()).toBe(false);
  });

  test("drops the lock when the heading leaves the document", () => {
    const scroller = createScroller();
    lockOutlineScrollTarget(scroller, createTarget(800, { connected: false }));

    expect(realignLockedOutlineTarget(scroller)).toBe(false);
  });

  test("only the newest jump keeps a lock", () => {
    const first = createScroller();
    const second = createScroller({ top: 100 });
    lockOutlineScrollTarget(first, createTarget(800));
    lockOutlineScrollTarget(second, createTarget(1200));

    expect(realignLockedOutlineTarget(first)).toBe(false);
    expect(realignLockedOutlineTarget(second)).toBe(true);
    expect(first.hasListeners()).toBe(false);
  });
});
