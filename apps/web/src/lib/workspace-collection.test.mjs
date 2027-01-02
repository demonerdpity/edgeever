import { expect, test } from "bun:test";
import { readWorkspaceCollection } from "./workspace-collection.ts";

for (const kind of ["note", "quick"]) test(kind + " reads capped pages and deduplicates updates", async () => {
  const offsets = [];
  const repository = {
    async listMemos(params) {
      offsets.push(params.offset);
      expect(params.includeTotal).toBe(false);
      expect(params.kind).toBe(kind);
      expect(params.cursor).toBe(params.offset ? "token-" + params.offset : null);
      const start = params.offset;
      return {
        memos: Array.from({ length: start === 400 ? 2 : 200 }, (_, i) => ({ id: String(start + i - (start === 400 ? 1 : 0)) })),
        nextCursor: start < 400 ? "token-" + (start + 200) : null,
      };
    },
  };
  const result = await readWorkspaceCollection(repository, kind);
  expect(offsets).toEqual([0, 200, 400]);
  expect(result.totalCount).toBe(401);
  expect(result.memos.at(-1).id).toBe("400");
});

test("stops if a backend repeats its cursor", async () => {
  const listMemos = async () => ({ memos: [{ id: "one" }], nextCursor: "same" });
  await expect(readWorkspaceCollection({ listMemos }, "note")).rejects.toThrow("cursor");
});
