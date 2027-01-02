import { expect, test } from "bun:test";
import { advanceStructuredMemoSyncBase } from "./structured-memo-sync.ts";

test("creation receipt replaces only the temporary base, even with clock skew", () => {
  const local = {
    id: "memo_a", revision: 0, contentHash: "0".repeat(64),
    updatedAt: "2027-01-02T01:00:01Z", contentMarkdown: "local edits",
  };
  const receipt = {
    ...local, contentHash: "a".repeat(64), contentMarkdown: "empty canvas",
    updatedAt: "2027-01-02T01:00:00Z",
  };
  const result = advanceStructuredMemoSyncBase(local, receipt);
  expect(result.contentHash).toBe(receipt.contentHash);
  expect(result.contentMarkdown).toBe(local.contentMarkdown);
  expect(advanceStructuredMemoSyncBase(local, { ...receipt, id: "memo_b" })).toBe(local);
  const realBase = { ...local, contentHash: "b".repeat(64) };
  expect(advanceStructuredMemoSyncBase(realBase, receipt)).toBe(realBase);
});
