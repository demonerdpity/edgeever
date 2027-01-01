import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  DIAGRAM_BACKGROUND_COOLDOWN_MS,
  DIAGRAM_FRAME_YIELD_TIMEOUT_MS,
  DIAGRAM_PRIORITY_BACKGROUND,
  DIAGRAM_PRIORITY_NEARBY,
  DIAGRAM_PRIORITY_VISIBLE,
  DIAGRAM_PUMP_IDLE_TIMEOUT_MS,
  DIAGRAM_TASK_TIMEOUT_MS,
  DIAGRAM_USER_ACTIVITY_QUIET_MS,
  enqueueDiagramRenderTask,
  markUserInteraction,
  resetDiagramRenderSchedulerForTests,
  setDiagramRenderConcurrencyForTests,
} from "./diagram-render-scheduler.ts";

const flushMicrotasks = async () => {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
};

// Timers only fire when the test advances them, and the scheduler's awaits are
// resolved in between, so every step below is deterministic.
const advance = async (ms) => {
  jest.advanceTimersByTime(ms);
  await flushMicrotasks();
};

// One pull: the idle callback fires, the task runs, the frame yield passes.
const pull = async () => {
  await advance(DIAGRAM_PUMP_IDLE_TIMEOUT_MS);
  await advance(0);
};

const createHarness = () => {
  const runs = [];
  const enqueue = (id, priority, run) => enqueueDiagramRenderTask({
    priority,
    run: run ?? (async () => {
      runs.push(id);
    }),
  });
  return { runs, enqueue };
};

beforeEach(() => {
  jest.useFakeTimers();
  resetDiagramRenderSchedulerForTests();
  // Serial by default so the ordering tests below stay deterministic.
  setDiagramRenderConcurrencyForTests(1);
});

afterEach(() => {
  resetDiagramRenderSchedulerForTests();
  jest.useRealTimers();
});

describe("diagram render scheduler", () => {
  test("renders visible diagrams before nearby ones and nearby before background ones", async () => {
    const { runs, enqueue } = createHarness();
    enqueue("background", DIAGRAM_PRIORITY_BACKGROUND);
    enqueue("nearby", DIAGRAM_PRIORITY_NEARBY);
    enqueue("visible", DIAGRAM_PRIORITY_VISIBLE);

    await pull();
    expect(runs).toEqual(["visible"]);

    await pull();
    expect(runs).toEqual(["visible", "nearby"]);

    await pull();
    expect(runs).toEqual(["visible", "nearby", "background"]);
  });

  test("never starts the next diagram before the previous one resolves", async () => {
    const { runs, enqueue } = createHarness();
    let releaseFirst;
    const firstRender = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    enqueue("a", DIAGRAM_PRIORITY_VISIBLE, async () => {
      await firstRender;
      runs.push("a");
    });
    enqueue("b", DIAGRAM_PRIORITY_VISIBLE);

    await pull();
    expect(runs).toEqual([]);

    await advance(DIAGRAM_PUMP_IDLE_TIMEOUT_MS * 4);
    expect(runs).toEqual([]);

    releaseFirst();
    await flushMicrotasks();
    await pull();
    expect(runs).toEqual(["a"]);

    await pull();
    expect(runs).toEqual(["a", "b"]);
  });

  test("updatePriority moves a queued diagram to the front", async () => {
    const { runs, enqueue } = createHarness();
    enqueue("a", DIAGRAM_PRIORITY_NEARBY);
    enqueue("b", DIAGRAM_PRIORITY_NEARBY);
    const farAway = enqueue("c", DIAGRAM_PRIORITY_BACKGROUND);

    farAway.updatePriority(DIAGRAM_PRIORITY_VISIBLE);

    await pull();
    expect(runs).toEqual(["c"]);

    await pull();
    expect(runs).toEqual(["c", "a"]);

    await pull();
    expect(runs).toEqual(["c", "a", "b"]);
  });

  test("keeps background diagrams paused while the reader is active but renders visible ones", async () => {
    const { runs, enqueue } = createHarness();
    markUserInteraction();
    enqueue("background", DIAGRAM_PRIORITY_BACKGROUND);
    enqueue("visible", DIAGRAM_PRIORITY_VISIBLE);

    await pull();
    expect(runs).toEqual(["visible"]);

    await advance(DIAGRAM_PUMP_IDLE_TIMEOUT_MS * 4);
    expect(runs).toEqual(["visible"]);

    // Just short of the quiet window: still nothing.
    await advance(DIAGRAM_USER_ACTIVITY_QUIET_MS - DIAGRAM_PUMP_IDLE_TIMEOUT_MS * 4 - 1);
    expect(runs).toEqual(["visible"]);

    await advance(1);
    await pull();
    expect(runs).toEqual(["visible", "background"]);
  });

  test("refreshes the quiet window on every new interaction", async () => {
    const { runs, enqueue } = createHarness();
    markUserInteraction();
    enqueue("background", DIAGRAM_PRIORITY_BACKGROUND);

    await advance(DIAGRAM_USER_ACTIVITY_QUIET_MS / 2);
    markUserInteraction();
    await advance(DIAGRAM_USER_ACTIVITY_QUIET_MS / 2);
    expect(runs).toEqual([]);

    await advance(DIAGRAM_USER_ACTIVITY_QUIET_MS / 2);
    await pull();
    expect(runs).toEqual(["background"]);
  });

  test("sleeps between background diagrams", async () => {
    const { runs, enqueue } = createHarness();
    enqueue("a", DIAGRAM_PRIORITY_BACKGROUND);
    enqueue("b", DIAGRAM_PRIORITY_BACKGROUND);

    await pull();
    expect(runs).toEqual(["a"]);

    await pull();
    expect(runs).toEqual(["a"]);

    await advance(DIAGRAM_BACKGROUND_COOLDOWN_MS);
    await pull();
    expect(runs).toEqual(["a", "b"]);
  });

  test("a visible diagram does not wait for the background cooldown", async () => {
    const { runs, enqueue } = createHarness();
    enqueue("a", DIAGRAM_PRIORITY_BACKGROUND);
    enqueue("b", DIAGRAM_PRIORITY_BACKGROUND);

    await pull();
    expect(runs).toEqual(["a"]);

    enqueue("c", DIAGRAM_PRIORITY_VISIBLE);
    await pull();
    expect(runs).toEqual(["a", "c"]);
  });

  test("cancelling a waiting diagram removes it and stops the timers", async () => {
    const { runs, enqueue } = createHarness();
    const waiting = enqueue("a", DIAGRAM_PRIORITY_BACKGROUND);
    waiting.cancel();

    await advance(DIAGRAM_USER_ACTIVITY_QUIET_MS * 4);
    expect(runs).toEqual([]);
  });

  test("cancelling the diagram behind a running one does not interrupt the running one", async () => {
    const { runs, enqueue } = createHarness();
    let releaseFirst;
    const firstRender = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    enqueue("a", DIAGRAM_PRIORITY_VISIBLE, async () => {
      await firstRender;
      runs.push("a");
    });
    const waiting = enqueue("b", DIAGRAM_PRIORITY_VISIBLE);

    await pull();
    waiting.cancel();
    releaseFirst();
    await flushMicrotasks();
    await pull();
    await pull();

    expect(runs).toEqual(["a"]);
  });

  test("a failing diagram does not stall the ones behind it", async () => {
    const { runs, enqueue } = createHarness();
    enqueue("broken", DIAGRAM_PRIORITY_VISIBLE, async () => {
      throw new Error("render failed");
    });
    enqueue("b", DIAGRAM_PRIORITY_VISIBLE);

    await expect(pull()).resolves.toBeUndefined();
    await pull();
    expect(runs).toEqual(["b"]);
  });

  test("a hung diagram releases its slot when the watchdog fires", async () => {
    const { runs, enqueue } = createHarness();
    enqueue("hung", DIAGRAM_PRIORITY_VISIBLE, () => new Promise(() => {}));
    enqueue("b", DIAGRAM_PRIORITY_VISIBLE);

    await pull();
    expect(runs).toEqual([]);

    await advance(DIAGRAM_TASK_TIMEOUT_MS - 1);
    expect(runs).toEqual([]);

    // The freed slot goes through the frame yield before the queue resumes.
    await advance(1);
    await pull();
    await pull();
    expect(runs).toEqual(["b"]);
  });

  test("drains a hidden tab where requestAnimationFrame never fires", async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    // A frozen rAF is exactly what a backgrounded Chrome tab gives the scheduler.
    globalThis.window = {
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: (handler, ms) => setTimeout(handler, ms),
      clearTimeout: (handle) => clearTimeout(handle),
      addEventListener: () => {},
    };
    try {
      const { runs, enqueue } = createHarness();
      enqueue("a", DIAGRAM_PRIORITY_VISIBLE);
      enqueue("b", DIAGRAM_PRIORITY_VISIBLE);

      await pull();
      expect(runs).toEqual(["a"]);

      await advance(DIAGRAM_FRAME_YIELD_TIMEOUT_MS);
      await pull();
      expect(runs).toEqual(["a", "b"]);
    } finally {
      if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
      else delete globalThis.window;
    }
  });
});

describe("parallel diagram render scheduler", () => {
  const createDeferredHarness = () => {
    const events = [];
    const releases = [];
    const enqueueDeferred = (id, priority) => enqueueDiagramRenderTask({
      priority,
      run: () => new Promise((resolve) => {
        events.push(`start:${id}`);
        releases.push(() => {
          events.push(`end:${id}`);
          resolve();
        });
      }),
    });
    return { events, releases, enqueueDeferred };
  };

  test("runs up to the concurrency limit in parallel and refills a freed slot", async () => {
    setDiagramRenderConcurrencyForTests(2);
    const { events, releases, enqueueDeferred } = createDeferredHarness();
    enqueueDeferred("a", DIAGRAM_PRIORITY_VISIBLE);
    enqueueDeferred("b", DIAGRAM_PRIORITY_VISIBLE);
    enqueueDeferred("c", DIAGRAM_PRIORITY_VISIBLE);

    await pull();
    expect(events).toEqual(["start:a", "start:b"]);

    releases.shift()();
    await flushMicrotasks();
    await pull();
    await pull();
    expect(events).toEqual(["start:a", "start:b", "end:a", "start:c"]);
  });

  test("dispatches the freed slot to the highest-priority waiting diagram", async () => {
    setDiagramRenderConcurrencyForTests(2);
    const { events, releases, enqueueDeferred } = createDeferredHarness();
    enqueueDeferred("a", DIAGRAM_PRIORITY_VISIBLE);
    enqueueDeferred("b", DIAGRAM_PRIORITY_VISIBLE);
    enqueueDeferred("background", DIAGRAM_PRIORITY_BACKGROUND);
    const promoted = enqueueDeferred("promoted", DIAGRAM_PRIORITY_BACKGROUND);

    await pull();
    expect(events).toEqual(["start:a", "start:b"]);

    // A diagram scrolled into view jumps ahead of the background queue.
    promoted.updatePriority(DIAGRAM_PRIORITY_VISIBLE);
    releases.shift()();
    await flushMicrotasks();
    await pull();
    await pull();
    expect(events).toEqual(["start:a", "start:b", "end:a", "start:promoted"]);
  });

  test("renders idle background diagrams in batches of two after the cooldown", async () => {
    setDiagramRenderConcurrencyForTests(4);
    const { runs, enqueue } = createHarness();
    enqueue("a", DIAGRAM_PRIORITY_BACKGROUND);
    enqueue("b", DIAGRAM_PRIORITY_BACKGROUND);
    enqueue("c", DIAGRAM_PRIORITY_BACKGROUND);

    await pull();
    expect(runs).toEqual(["a", "b"]);

    await pull();
    expect(runs).toEqual(["a", "b"]);

    await advance(DIAGRAM_BACKGROUND_COOLDOWN_MS);
    await pull();
    expect(runs).toEqual(["a", "b", "c"]);
  });

  test("never lets background work exceed its two-at-a-time batch", async () => {
    setDiagramRenderConcurrencyForTests(4);
    const { events, enqueueDeferred } = createDeferredHarness();
    enqueueDeferred("a", DIAGRAM_PRIORITY_BACKGROUND);
    enqueueDeferred("b", DIAGRAM_PRIORITY_BACKGROUND);
    enqueueDeferred("c", DIAGRAM_PRIORITY_BACKGROUND);

    await pull();
    expect(events).toEqual(["start:a", "start:b"]);
  });

  test("visible diagrams run alongside a background batch without waiting for its cooldown", async () => {
    setDiagramRenderConcurrencyForTests(3);
    const { events, releases, enqueueDeferred } = createDeferredHarness();
    enqueueDeferred("a", DIAGRAM_PRIORITY_BACKGROUND);
    enqueueDeferred("b", DIAGRAM_PRIORITY_BACKGROUND);
    enqueueDeferred("c", DIAGRAM_PRIORITY_VISIBLE);

    await pull();
    expect(events).toEqual(["start:c", "start:a", "start:b"]);

    releases.shift()();
    await flushMicrotasks();
    await pull();
    expect(events).toContain("end:c");
  });
});
