import { expect, test } from "bun:test";
import { splitHitsByRun } from "./txt-highlights.ts";

test("keeps offsets across annotation boundaries and paragraph separators", () => {
  const hits = [{ start: 1, end: 5 }, { start: 6, end: 8 }];
  const runs = [{ start: 0, end: 3 }, { start: 3, end: 5 }, { start: 6, end: 9 }];
  expect([...splitHitsByRun(hits, runs)]).toEqual([
    [{ start: 1, end: 3 }], [{ start: 0, end: 2 }], [{ start: 0, end: 2 }],
  ]);
});

test("handles dense matches without shifting adjacent or empty runs", () => {
  const hits = Array.from({ length: 5100 }, (_, i) => ({ start: 2 * i, end: 2 * i + 1 }));
  const parts = [...splitHitsByRun(hits, [{ start: 0, end: 10200 }, { start: 10201, end: 10205 }])];
  expect(parts[0]).toEqual(hits);
  expect(parts[1]).toEqual([]);
});
