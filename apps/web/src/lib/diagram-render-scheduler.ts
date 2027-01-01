// Two-tier diagram rendering. Diagrams inside 2x the viewport render on their
// own, so a freshly opened note paints its first screens first; everything
// further down is queued here and rendered one at a time once the main thread
// goes idle, which keeps the reader from ever waiting on an off-screen diagram.
export const DIAGRAM_BACKGROUND_RENDER_BUFFER_MS = 350;

// Both the idle callback's forced deadline and the timer used where
// requestIdleCallback is unavailable. One diagram per tick, never a batch.
export const DIAGRAM_BACKGROUND_IDLE_TIMEOUT_MS = 80;

type ScheduledRender = { task: () => void };

const queue: ScheduledRender[] = [];
let bufferTimer: ReturnType<typeof setTimeout> | null = null;
let cancelIdle: (() => void) | null = null;

type IdleCallbackHost = typeof globalThis & {
  requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

const requestIdle = (callback: () => void): (() => void) => {
  const host = globalThis as IdleCallbackHost;
  if (typeof host.requestIdleCallback === "function") {
    const handle = host.requestIdleCallback(callback, { timeout: DIAGRAM_BACKGROUND_IDLE_TIMEOUT_MS });
    return () => host.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(callback, DIAGRAM_BACKGROUND_IDLE_TIMEOUT_MS);
  return () => clearTimeout(handle);
};

const stopTimers = () => {
  if (bufferTimer !== null) {
    clearTimeout(bufferTimer);
    bufferTimer = null;
  }
  cancelIdle?.();
  cancelIdle = null;
};

const pump = () => {
  cancelIdle = null;
  const next = queue.shift();
  if (next) {
    try {
      next.task();
    } catch {
      // One broken diagram must not stall the diagrams queued behind it.
    }
  }
  if (queue.length > 0) cancelIdle = requestIdle(pump);
};

export const scheduleBackgroundDiagramRender = (task: () => void): (() => void) => {
  const entry: ScheduledRender = { task };
  queue.push(entry);
  if (bufferTimer === null && cancelIdle === null) {
    bufferTimer = setTimeout(() => {
      bufferTimer = null;
      pump();
    }, DIAGRAM_BACKGROUND_RENDER_BUFFER_MS);
  }
  return () => {
    const index = queue.indexOf(entry);
    if (index >= 0) queue.splice(index, 1);
    if (queue.length === 0) stopTimers();
  };
};
