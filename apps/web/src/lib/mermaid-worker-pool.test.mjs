import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  MERMAID_WORKER_RENDER_TIMEOUT_MS,
  getAdaptiveMermaidWorkerCount,
  renderMermaidInWorker,
  resetMermaidWorkerPoolForTests,
  setMermaidWorkerFactoryForTests,
  setMermaidWorkerPoolSizeForTests,
} from "./mermaid-worker-pool.ts";

const originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");

const createFakeWorkers = () => {
  const created = [];
  class FakeWorker {
    constructor() {
      this.received = [];
      this.terminated = false;
      created.push(this);
    }
    postMessage(message) {
      this.received.push(message);
    }
    terminate() {
      this.terminated = true;
    }
    respond(message, svg) {
      this.onmessage?.({ data: { id: message.id, ok: true, svg } });
    }
    fail(message, error) {
      this.onmessage?.({ data: { id: message.id, ok: false, error } });
    }
  }
  return {
    created,
    install: () => setMermaidWorkerFactoryForTests(() => new FakeWorker()),
  };
};

beforeEach(() => {
  resetMermaidWorkerPoolForTests();
});

afterEach(() => {
  resetMermaidWorkerPoolForTests();
  if (originalWorker) Object.defineProperty(globalThis, "Worker", originalWorker);
  else delete globalThis.Worker;
});

describe("adaptive Mermaid worker count", () => {
  test("uses half the cores clamped between 2 and 4", () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      for (const [cores, expected] of [[1, 2], [2, 2], [4, 2], [8, 4], [16, 4], [undefined, 2]]) {
        Object.defineProperty(globalThis, "navigator", {
          value: { hardwareConcurrency: cores },
          configurable: true,
        });
        expect(getAdaptiveMermaidWorkerCount(), `${cores} cores`).toBe(expected);
      }
    } finally {
      if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    }
  });
});

describe("Mermaid worker pool", () => {
  test("falls back without spawning when workers or the browser host are unavailable", async () => {
    globalThis.Worker = class {
      constructor() {
        throw new Error("must not spawn without a window");
      }
    };
    expect(await renderMermaidInWorker("graph TD\n  A --> B", {})).toBeNull();

    delete globalThis.Worker;
    expect(await renderMermaidInWorker("graph TD\n  A --> B", {})).toBeNull();
  });

  test("spawns workers lazily and caps the pool at its size", async () => {
    setMermaidWorkerPoolSizeForTests(2);
    const workers = createFakeWorkers();
    workers.install();
    expect(workers.created).toHaveLength(0);

    const first = renderMermaidInWorker("graph TD\n  A --> B", {}, 0);
    const second = renderMermaidInWorker("graph TD\n  B --> C", {}, 1);
    const third = renderMermaidInWorker("graph TD\n  C --> D", {}, 2);

    expect(workers.created).toHaveLength(2);
    expect(workers.created.map((worker) => worker.received.length)).toEqual([1, 1]);

    const firstMessage = workers.created[0].received[0];
    const secondMessage = workers.created[1].received[0];
    workers.created[0].respond(firstMessage, "<svg>first</svg>");
    expect(await first).toBe("<svg>first</svg>");

    // The freed worker picks up the queued diagram; no third worker spawns.
    expect(workers.created).toHaveLength(2);
    expect(workers.created[0].received).toHaveLength(2);
    const thirdMessage = workers.created[0].received[1];
    expect(thirdMessage.source).toBe("graph TD\n  C --> D");

    workers.created[1].respond(secondMessage, "<svg>second</svg>");
    workers.created[0].respond(thirdMessage, "<svg>third</svg>");
    expect(await second).toBe("<svg>second</svg>");
    expect(await third).toBe("<svg>third</svg>");
  });

  test("hands a freed worker to the highest-priority queued diagram first", async () => {
    setMermaidWorkerPoolSizeForTests(2);
    const workers = createFakeWorkers();
    workers.install();

    const first = renderMermaidInWorker("background-a", {}, 2);
    const second = renderMermaidInWorker("background-b", {}, 2);
    const low = renderMermaidInWorker("background-c", {}, 2);
    const high = renderMermaidInWorker("visible-d", { padding: 24 }, 0);

    const workerA = workers.created[0];
    const workerB = workers.created[1];
    const firstMessage = workerA.received[0];
    const secondMessage = workerB.received[0];

    workerA.respond(firstMessage, "<svg>a</svg>");
    expect(await first).toBe("<svg>a</svg>");
    expect(workerA.received[1].source).toBe("visible-d");
    expect(workerA.received[1].options).toEqual({ padding: 24 });

    const highMessage = workerA.received[1];
    workerB.respond(secondMessage, "<svg>b</svg>");
    expect(await second).toBe("<svg>b</svg>");
    expect(workerB.received[1].source).toBe("background-c");

    workerA.respond(highMessage, "<svg>d</svg>");
    workerB.respond(workerB.received[1], "<svg>c</svg>");
    expect(await high).toBe("<svg>d</svg>");
    expect(await low).toBe("<svg>c</svg>");
  });

  test("resolves null for a failed or non-SVG render but keeps the worker alive", async () => {
    const workers = createFakeWorkers();
    workers.install();

    const failed = renderMermaidInWorker("broken", {});
    const worker = workers.created[0];
    worker.fail(worker.received[0], "parse error");
    expect(await failed).toBeNull();

    const malformed = renderMermaidInWorker("graph TD\n  A --> B", {});
    worker.respond(worker.received[1], "not an svg");
    expect(await malformed).toBeNull();

    const healthy = renderMermaidInWorker("graph TD\n  A --> B", {});
    worker.respond(worker.received[2], "<svg>ok</svg>");
    expect(await healthy).toBe("<svg>ok</svg>");
    expect(workers.created).toHaveLength(1);
  });

  test("settles every queued render with fallback when the worker script fails", async () => {
    setMermaidWorkerPoolSizeForTests(2);
    const workers = createFakeWorkers();
    workers.install();

    const first = renderMermaidInWorker("a", {});
    const second = renderMermaidInWorker("b", {});
    const third = renderMermaidInWorker("c", {});
    expect(workers.created).toHaveLength(2);

    workers.created[0].onerror(new Error("failed to load worker"));

    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(await third).toBeNull();
    expect(workers.created.every((worker) => worker.terminated)).toBe(true);

    // The pool stays on the fallback path instead of respawning broken workers.
    expect(await renderMermaidInWorker("d", {})).toBeNull();
    expect(workers.created).toHaveLength(2);
  });

  test("falls back when a worker cannot be constructed", async () => {
    setMermaidWorkerFactoryForTests(() => {
      throw new Error("worker blocked");
    });
    expect(await renderMermaidInWorker("graph TD\n  A --> B", {})).toBeNull();
  });
});

describe("Mermaid worker render watchdog", () => {
  test("abandons a wedged worker, drops only that slot and keeps the queue moving", async () => {
    jest.useFakeTimers();
    try {
      setMermaidWorkerPoolSizeForTests(1);
      const workers = createFakeWorkers();
      workers.install();

      const stuck = renderMermaidInWorker("graph TD\n  A --> B", {}, 0);
      const queued = renderMermaidInWorker("graph TD\n  B --> C", {}, 1);
      expect(workers.created).toHaveLength(1);
      expect(workers.created[0].received).toHaveLength(1);

      jest.advanceTimersByTime(MERMAID_WORKER_RENDER_TIMEOUT_MS);

      // The caller silently falls back to official Mermaid…
      expect(await stuck).toBeNull();
      expect(workers.created[0].terminated).toBe(true);
      // …and the pool rebuilds instead of staying poisoned.
      expect(workers.created).toHaveLength(2);
      const replacement = workers.created[1];
      expect(replacement.received[0].source).toBe("graph TD\n  B --> C");

      replacement.respond(replacement.received[0], "<svg>queued</svg>");
      expect(await queued).toBe("<svg>queued</svg>");
    } finally {
      jest.useRealTimers();
    }
  });

  test("clears the watchdog once a render answers", async () => {
    jest.useFakeTimers();
    try {
      const workers = createFakeWorkers();
      workers.install();

      const done = renderMermaidInWorker("graph TD\n  A --> B", {});
      const worker = workers.created[0];
      worker.respond(worker.received[0], "<svg>ok</svg>");
      expect(await done).toBe("<svg>ok</svg>");

      jest.advanceTimersByTime(MERMAID_WORKER_RENDER_TIMEOUT_MS * 2);
      expect(worker.terminated).toBe(false);
      expect(workers.created).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
