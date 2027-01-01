// One pull-based queue for every diagram in the open note. Each task is pulled
// only after the previous one finished (plus a frame), so a 39-diagram note can
// never flood the renderer with 39 concurrent Mermaid/ELK jobs and leave the
// reader waiting behind a queue they cannot see.
export const DIAGRAM_PRIORITY_VISIBLE = 0;
export const DIAGRAM_PRIORITY_NEARBY = 1;
export const DIAGRAM_PRIORITY_BACKGROUND = 2;

export type DiagramRenderPriority =
  | typeof DIAGRAM_PRIORITY_VISIBLE
  | typeof DIAGRAM_PRIORITY_NEARBY
  | typeof DIAGRAM_PRIORITY_BACKGROUND;

// Background diagrams wait for the reader to sit still…
export const DIAGRAM_USER_ACTIVITY_QUIET_MS = 600;
// …and then still sleep between each other, so scrolling back stays smooth.
export const DIAGRAM_BACKGROUND_COOLDOWN_MS = 180;
// Forced idle deadline, and the fallback timer where requestIdleCallback is missing.
export const DIAGRAM_PUMP_IDLE_TIMEOUT_MS = 80;

const ACTIVITY_EVENTS = ["scroll", "wheel", "pointerdown", "keydown"] as const;

export interface DiagramRenderTaskHandle {
  /** Re-sorts the task without restarting it; a diagram scrolled into view jumps to the front. */
  updatePriority: (nextPriority: DiagramRenderPriority) => void;
  /** Drops a task that is still waiting. A task already running finishes on its own. */
  cancel: () => void;
}

type RenderTask = {
  priority: DiagramRenderPriority;
  run: () => Promise<void>;
};

type IdleCallbackHost = typeof globalThis & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

let pendingTasks: RenderTask[] = [];
let runningTask: RenderTask | null = null;
let cancelIdlePump: (() => void) | null = null;
let cooldownTimer: ReturnType<typeof setTimeout> | null = null;
let quietTimer: ReturnType<typeof setTimeout> | null = null;
let activityListenersAttached = false;

const requestIdle = (callback: () => void): (() => void) => {
  const host = globalThis as IdleCallbackHost;
  if (typeof host.requestIdleCallback === "function") {
    const handle = host.requestIdleCallback(callback, { timeout: DIAGRAM_PUMP_IDLE_TIMEOUT_MS });
    return () => host.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(callback, DIAGRAM_PUMP_IDLE_TIMEOUT_MS);
  return () => clearTimeout(handle);
};

const yieldFrame = () => new Promise<void>((resolve) => {
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => resolve());
    return;
  }
  setTimeout(resolve, 0);
});

/** Records reader activity. Background diagrams pause until the note has been still for a moment. */
export const markUserInteraction = (): void => {
  if (quietTimer !== null) clearTimeout(quietTimer);
  quietTimer = setTimeout(() => {
    quietTimer = null;
    schedulePump();
  }, DIAGRAM_USER_ACTIVITY_QUIET_MS);
};

const attachActivityListeners = () => {
  if (activityListenersAttached || typeof window === "undefined") return;
  activityListenersAttached = true;
  for (const type of ACTIVITY_EVENTS) {
    window.addEventListener(type, markUserInteraction, { passive: true, capture: true });
  }
};

const schedulePump = () => {
  if (runningTask || cancelIdlePump) return;
  cancelIdlePump = requestIdle(() => {
    cancelIdlePump = null;
    pump();
  });
};

// Lowest priority number wins; ties keep enqueue order.
const pickNextIndex = (): number => {
  let best = -1;
  for (let index = 0; index < pendingTasks.length; index += 1) {
    if (best === -1 || pendingTasks[index].priority < pendingTasks[best].priority) best = index;
  }
  return best;
};

const finishTask = async (task: RenderTask) => {
  const isBackground = task.priority === DIAGRAM_PRIORITY_BACKGROUND;
  try {
    await task.run();
  } catch {
    // One broken diagram must not stall the diagrams queued behind it.
  }
  // Let the browser paint what the diagram just changed before the next one starts.
  await yieldFrame();
  runningTask = null;

  const nextIndex = pickNextIndex();
  if (nextIndex < 0) return;
  if (isBackground && pendingTasks[nextIndex].priority === DIAGRAM_PRIORITY_BACKGROUND) {
    cooldownTimer = setTimeout(() => {
      cooldownTimer = null;
      schedulePump();
    }, DIAGRAM_BACKGROUND_COOLDOWN_MS);
    return;
  }
  schedulePump();
};

const pump = () => {
  if (runningTask) return;
  const index = pickNextIndex();
  if (index < 0) return;
  const task = pendingTasks[index];
  // Visible and nearby diagrams always render, even mid-scroll; only background
  // work waits for the reader to stop and for the previous one's cooldown.
  if (task.priority === DIAGRAM_PRIORITY_BACKGROUND && (quietTimer !== null || cooldownTimer !== null)) return;

  pendingTasks.splice(index, 1);
  runningTask = task;
  void finishTask(task);
};

export const enqueueDiagramRenderTask = ({
  priority,
  run,
}: {
  priority: DiagramRenderPriority;
  run: () => Promise<void>;
}): DiagramRenderTaskHandle => {
  const task: RenderTask = { priority, run };
  pendingTasks.push(task);
  attachActivityListeners();
  schedulePump();

  return {
    updatePriority: (nextPriority) => {
      if (!pendingTasks.includes(task)) return;
      task.priority = nextPriority;
      schedulePump();
    },
    cancel: () => {
      const index = pendingTasks.indexOf(task);
      if (index < 0) return;
      pendingTasks.splice(index, 1);
      if (pendingTasks.length === 0 && !runningTask) {
        cancelIdlePump?.();
        cancelIdlePump = null;
        if (cooldownTimer !== null) {
          clearTimeout(cooldownTimer);
          cooldownTimer = null;
        }
      }
    },
  };
};

/** Drops every queued task and pending timer, so a test starts from an empty scheduler. */
export const resetDiagramRenderSchedulerForTests = (): void => {
  pendingTasks = [];
  runningTask = null;
  cancelIdlePump?.();
  cancelIdlePump = null;
  if (cooldownTimer !== null) {
    clearTimeout(cooldownTimer);
    cooldownTimer = null;
  }
  if (quietTimer !== null) {
    clearTimeout(quietTimer);
    quietTimer = null;
  }
};
