import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  DIAGRAM_BACKGROUND_IDLE_TIMEOUT_MS,
  DIAGRAM_BACKGROUND_RENDER_BUFFER_MS,
  scheduleBackgroundDiagramRender,
} from "./diagram-render-scheduler.ts";

let cancellations = [];

const schedule = (task) => {
  const cancel = scheduleBackgroundDiagramRender(task);
  cancellations.push(cancel);
  return cancel;
};

beforeEach(() => {
  cancellations = [];
  jest.useFakeTimers();
});

afterEach(() => {
  for (const cancel of cancellations) cancel();
  jest.useRealTimers();
});

describe("diagram background render scheduler", () => {
  test("holds off off-screen diagrams for the first-screen buffer", () => {
    const runs = [];
    schedule(() => runs.push("a"));

    jest.advanceTimersByTime(DIAGRAM_BACKGROUND_RENDER_BUFFER_MS - 1);
    expect(runs).toEqual([]);

    jest.advanceTimersByTime(1);
    expect(runs).toEqual(["a"]);
  });

  test("renders one queued diagram per idle tick", () => {
    const runs = [];
    for (const id of ["a", "b", "c"]) schedule(() => runs.push(id));

    jest.advanceTimersByTime(DIAGRAM_BACKGROUND_RENDER_BUFFER_MS);
    expect(runs).toEqual(["a"]);

    jest.advanceTimersByTime(DIAGRAM_BACKGROUND_IDLE_TIMEOUT_MS);
    expect(runs).toEqual(["a", "b"]);

    jest.advanceTimersByTime(DIAGRAM_BACKGROUND_IDLE_TIMEOUT_MS);
    expect(runs).toEqual(["a", "b", "c"]);

    jest.advanceTimersByTime(DIAGRAM_BACKGROUND_IDLE_TIMEOUT_MS * 4);
    expect(runs).toEqual(["a", "b", "c"]);
  });

  test("cancelling a queued diagram removes it right away", () => {
    const runs = [];
    const cancel = schedule(() => runs.push("a"));
    cancel();

    jest.advanceTimersByTime(DIAGRAM_BACKGROUND_RENDER_BUFFER_MS + DIAGRAM_BACKGROUND_IDLE_TIMEOUT_MS * 4);
    expect(runs).toEqual([]);
  });

  test("buffers again for diagrams that arrive after the queue drains", () => {
    const runs = [];
    schedule(() => runs.push("a"));
    jest.advanceTimersByTime(DIAGRAM_BACKGROUND_RENDER_BUFFER_MS);
    expect(runs).toEqual(["a"]);

    schedule(() => runs.push("b"));
    jest.advanceTimersByTime(DIAGRAM_BACKGROUND_RENDER_BUFFER_MS - 1);
    expect(runs).toEqual(["a"]);

    jest.advanceTimersByTime(1);
    expect(runs).toEqual(["a", "b"]);
  });

  test("a failing diagram does not stall the ones behind it", () => {
    const runs = [];
    schedule(() => {
      throw new Error("render failed");
    });
    schedule(() => runs.push("b"));

    expect(() => jest.advanceTimersByTime(DIAGRAM_BACKGROUND_RENDER_BUFFER_MS)).not.toThrow();
    expect(runs).toEqual([]);

    jest.advanceTimersByTime(DIAGRAM_BACKGROUND_IDLE_TIMEOUT_MS);
    expect(runs).toEqual(["b"]);
  });
});
