import type { MemoSummary } from "@edgeever/shared";
import type { EdgeEverRepository } from "./repository";

/** IndexedDB can return the collection in one pass. HTTP and the sidecar cap pages at 200. */
export async function readWorkspaceCollection(
  repository: Pick<EdgeEverRepository, "listMemos">,
  kind: "note" | "quick",
  signal?: AbortSignal,
) {
  const items = new Map<string, MemoSummary>();
  const seen = new Set<string>();
  let cursor: string | null = null;
  let offset = 0;
  do {
    signal?.throwIfAborted();
    const page = await repository.listMemos({
      kind, notebookId: null, trash: false, filter: "all",
      sort: kind === "quick" ? "created-desc" : "updated-desc",
      offset, cursor, limit: 200, includeTotal: false, collectLocal: true,
    });
    for (const memo of page.memos) items.set(memo.id, memo);
    offset += page.memos.length;
    cursor = page.nextCursor;
    if (cursor && (!page.memos.length || seen.has(cursor))) {
      throw new Error("Memo collection cursor did not advance");
    }
    if (cursor) seen.add(cursor);
  } while (cursor);
  return { memos: [...items.values()], totalCount: items.size, nextCursor: null };
}
