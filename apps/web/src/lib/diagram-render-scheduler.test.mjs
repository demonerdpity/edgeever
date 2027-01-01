import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  DIAGRAM_BACKGROUND_COOLDOWN_MS,
  DIAGRAM_PRIORITY_BACKGROUND,
  DIAGRAM_PRIORITY_NEARBY,
  DIAGRAM_PRIORITY_VISIBLE,
  DIAGRAM_PUMP_IDLE_TIMEOUT_MS,
  DIAGRAM_USER_ACTIVITY_QUIET_MS,
  enqueueDiagramRenderTask,
  markUserInteraction,
  resetDiagramRenderSchedulerForTests,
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
});
