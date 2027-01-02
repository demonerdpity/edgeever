// One pull-based queue for every diagram in the open note. Visible and nearby
// diagrams run in parallel up to the adaptive worker count, while background
// diagrams wait for the reader to sit still and then run in small batches, so
// a 39-diagram note warms every core without flooding the renderer.
import { getAdaptiveMermaidWorkerCount } from "./mermaid-worker-pool";

export const DIAGRAM_PRIORITY_VISIBLE = 0;
export const DIAGRAM_PRIORITY_NEARBY = 1;
export const DIAGRAM_PRIORITY_BACKGROUND = 2;

export type DiagramRenderPriority =
  | typeof DIAGRAM_PRIORITY_VISIBLE
  | typeof DIAGRAM_PRIORITY_NEARBY
  | typeof DIAGRAM_PRIORITY_BACKGROUND;

// Background diagrams wait for the reader to sit still…
export const DIAGRAM_USER_ACTIVITY_QUIET_MS = 600;
// …and then still sleep between batches, so scrolling back stays smooth.
export const DIAGRAM_BACKGROUND_COOLDOWN_MS = 180;
// Forced idle deadline, and the fallback timer where requestIdleCallback is missing.
export const DIAGRAM_PUMP_IDLE_TIMEOUT_MS = 80;
// Idle background diagrams render two at a time before the cooldown.
export const DIAGRAM_BACKGROUND_BATCH_SIZE = 2;
// Chrome pauses requestAnimationFrame in a hidden tab; without this fallback a
// background batch would wait for a frame that never comes.
export const DIAGRAM_FRAME_YIELD_TIMEOUT_MS = 50;
// Safety net so a render that never settles cannot hold a concurrency slot.
export const DIAGRAM_TASK_TIMEOUT_MS = 20_000;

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
// Value is true when the task was started as background work.
const runningTasks = new Map<RenderTask, boolean>();
let cancelIdlePump: (() => void) | null = null;
let cooldownTimer: ReturnType<typeof setTimeout> | null = null;
let quietTimer: ReturnType<typeof setTimeout> | null = null;
let activityListenersAttached = false;
let concurrencyOverride: number | null = null;
let taskTimeoutOverride: number | null = null;

const getMaxConcurrency = () => Math.max(1, concurrencyOverride ?? getAdaptiveMermaidWorkerCount());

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
  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
    setTimeout(resolve, 0);
    return;
  }
  // Whichever comes first wins, and the loser is cleaned up.
  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    window.cancelAnimationFrame(frame);
    resolve();
  };
  const frame = window.requestAnimationFrame(finish);
  const timer = window.setTimeout(finish, DIAGRAM_FRAME_YIELD_TIMEOUT_MS);
});

// The render is abandoned, not cancelled, so the slot is freed either way.
const runWithTaskTimeout = (task: RenderTask): Promise<void> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => resolve(), taskTimeoutOverride ?? DIAGRAM_TASK_TIMEOUT_MS);
  task.run().then(
    () => {
      clearTimeout(timer);
      resolve();
    },
    (error: unknown) => {
      clearTimeout(timer);
      reject(error);
    },
  );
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
  if (activityListenersAttached || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  activityListenersAttached = true;
  for (const type of ACTIVITY_EVENTS) {
    window.addEventListener(type, markUserInteraction, { passive: true, capture: true });
  }
};

const schedulePump = () => {
  if (cancelIdlePump || runningTasks.size >= getMaxConcurrency()) return;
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

const countRunningBackground = () => {
  let count = 0;
  for (const isBackground of runningTasks.values()) {
    if (isBackground) count += 1;
  }
  return count;
};

const finishTask = async (task: RenderTask, isBackground: boolean) => {
  try {
    await runWithTaskTimeout(task);
  } catch {
    // One broken diagram must not stall the diagrams queued behind it.
  }
  // Let the browser paint what the diagram just changed before reusing its slot.
  await yieldFrame();
  runningTasks.delete(task);

  const nextIndex = pickNextIndex();
  if (nextIndex < 0) return;
  const nextIsBackground = pendingTasks[nextIndex].priority === DIAGRAM_PRIORITY_BACKGROUND;
  if (isBackground && nextIsBackground && countRunningBackground() === 0) {
    if (cooldownTimer === null) {
      cooldownTimer = setTimeout(() => {
        cooldownTimer = null;
        schedulePump();
      }, DIAGRAM_BACKGROUND_COOLDOWN_MS);
    }
    return;
  }
  schedulePump();
};

const pump = () => {
  const limit = getMaxConcurrency();
  const backgroundLimit = Math.min(DIAGRAM_BACKGROUND_BATCH_SIZE, limit);
  while (runningTasks.size < limit) {
    const index = pickNextIndex();
    if (index < 0) return;
    const task = pendingTasks[index];
    // Visible and nearby diagrams always render, even mid-scroll; only background
    // work waits for the reader to stop and for the previous batch's cooldown.
    const isBackground = task.priority === DIAGRAM_PRIORITY_BACKGROUND;
    if (isBackground) {
      if (quietTimer !== null || cooldownTimer !== null) return;
      if (countRunningBackground() >= backgroundLimit) return;
    }

    pendingTasks.splice(index, 1);
    runningTasks.set(task, isBackground);
    void finishTask(task, isBackground);
  }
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
      if (pendingTasks.length === 0 && runningTasks.size === 0) {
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

/** Overrides the parallel limit so tests can pin serial or parallel behavior. */
export const setDiagramRenderConcurrencyForTests = (limit: number | null): void => {
  concurrencyOverride = limit;
};

/** Overrides the per-task watchdog so a test can trip it without waiting 20s. */
export const setDiagramTaskTimeoutForTests = (ms: number | null): void => {
  taskTimeoutOverride = ms;
};

/** Drops every queued task and pending timer, so a test starts from an empty scheduler. */
export const resetDiagramRenderSchedulerForTests = (): void => {
  pendingTasks = [];
  runningTasks.clear();
  concurrencyOverride = null;
  taskTimeoutOverride = null;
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
