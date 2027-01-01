// Scroll anchoring for outline jumps. Clicking an outline heading must land it
// at the top of the reading area and keep it there: Mermaid/D2 diagrams above
// the heading finish rendering in the background and push everything below them
// down, so a jump needs a short lock plus a height compensation for diagrams
// that expand above whatever the reader is currently looking at.
export const OUTLINE_SCROLL_TOP_OFFSET_PX = 16;

export const OUTLINE_SCROLL_LOCK_DURATION_MS = 2000;

// A diagram whose top edge is above the reading area's top edge moves the
// content the reader is looking at; anything below it does not.
export const DIAGRAM_ABOVE_VIEWPORT_SLACK_PX = 8;

const LOCK_INTERRUPT_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

const LOCK_INTERRUPT_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

type OutlineScrollLock = {
  container: HTMLElement;
  target: HTMLElement;
  topOffsetPx: number;
  release: () => void;
};

let activeLock: OutlineScrollLock | null = null;

const maxScrollTop = (container: HTMLElement) =>
  Math.max(0, container.scrollHeight - container.clientHeight);

const clampContainerScrollTop = (container: HTMLElement, value: number) =>
  Math.min(Math.max(value, 0), maxScrollTop(container));

export const resolveContainerTopScrollTop = (
  container: HTMLElement,
  target: HTMLElement,
  topOffsetPx = OUTLINE_SCROLL_TOP_OFFSET_PX,
) => clampContainerScrollTop(
  container,
  container.scrollTop + target.getBoundingClientRect().top
    - container.getBoundingClientRect().top
    - topOffsetPx,
);

export const scrollElementToContainerTop = (
  container: HTMLElement,
  target: HTMLElement,
  topOffsetPx = OUTLINE_SCROLL_TOP_OFFSET_PX,
  behavior: ScrollBehavior = "smooth",
) => {
  container.scrollTo({ top: resolveContainerTopScrollTop(container, target, topOffsetPx), behavior });
};

const releaseLock = (lock: OutlineScrollLock | null) => {
  if (!lock || activeLock !== lock) return;
  activeLock = null;
  lock.release();
};

export const releaseOutlineScrollLock = () => releaseLock(activeLock);

export const lockOutlineScrollTarget = (
  container: HTMLElement,
  target: HTMLElement,
  topOffsetPx = OUTLINE_SCROLL_TOP_OFFSET_PX,
  durationMs = OUTLINE_SCROLL_LOCK_DURATION_MS,
) => {
  releaseOutlineScrollLock();

  const lock: OutlineScrollLock = { container, target, topOffsetPx, release: () => {} };
  const interrupt = (event: Event) => {
    if (event.type === "keydown" && !LOCK_INTERRUPT_KEYS.has((event as KeyboardEvent).key)) return;
    releaseLock(lock);
  };
  const timer = setTimeout(() => releaseLock(lock), durationMs);
  for (const type of LOCK_INTERRUPT_EVENTS) {
    container.addEventListener(type, interrupt, { passive: true });
  }
  lock.release = () => {
    clearTimeout(timer);
    for (const type of LOCK_INTERRUPT_EVENTS) {
      container.removeEventListener(type, interrupt);
    }
  };
  activeLock = lock;
};

// Keeps a locked heading glued to the reading area's top after anything above
// it changed height. Returns whether a lock was actually active.
export const realignLockedOutlineTarget = (container: HTMLElement): boolean => {
  const lock = activeLock;
  if (!lock || lock.container !== container) return false;
  if (!lock.target.isConnected) {
    releaseLock(lock);
    return false;
  }
  scrollElementToContainerTop(container, lock.target, lock.topOffsetPx, "instant");
  return true;
};

export const compensateScrollForHeightDelta = (
  container: HTMLElement,
  element: HTMLElement,
  deltaHeightPx: number,
) => {
  if (!deltaHeightPx) return;
  if (realignLockedOutlineTarget(container)) return;
  if (container.scrollTop <= 0) return;
  const elementTop = element.getBoundingClientRect().top;
  const containerTop = container.getBoundingClientRect().top;
  if (elementTop >= containerTop + DIAGRAM_ABOVE_VIEWPORT_SLACK_PX) return;
  container.scrollTop += deltaHeightPx;
};
