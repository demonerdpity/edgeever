import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { globSync, readFileSync } from "node:fs";
import { restoreJsonMemos } from "./backup-service.ts";
import { listMemos } from "./memo-list-service.ts";
import { createSelfHostedStorageAdapter } from "./self-hosted-storage-adapter.ts";
import {
  createMemoRecord,
  deleteMemoRecord,
  getMemoDetail,
  restoreMemoRecord,
  updateMemoRecord,
} from "./memo-service.ts";
import { getNotebook, listNotebooks } from "./notebook-service.ts";

const WORKSPACE_ID = "ws_qn";
const NOTEBOOK_ID = "nb_notes";
const actor = { actorType: "user", actorId: "usr_qn" };

const opened = [];
afterEach(() => opened.splice(0).forEach((close) => close()));

const setup = () => {
  const sqlite = new Database(":memory:");
  opened.push(() => sqlite.close());
  for (const file of globSync("migrations/*.sql").sort()) sqlite.exec(readFileSync(file, "utf8"));
  sqlite.exec(`
    INSERT INTO workspaces (id, name) VALUES ('${WORKSPACE_ID}', 'Quick Notes');
    INSERT INTO notebooks (id, workspace_id, name, slug, is_deleted, created_at, updated_at)
      VALUES ('${NOTEBOOK_ID}', '${WORKSPACE_ID}', 'Notes', 'notes', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  `);
  const storage = createSelfHostedStorageAdapter(sqlite, "/tmp/edgeever-quick-notes-test-unused");
  return { sqlite, storage, db: storage.db };
};

const createQuick = (db, title, contentMarkdown = "quick body") =>
  createMemoRecord(db, WORKSPACE_ID, { notebookId: NOTEBOOK_ID, title, contentMarkdown, isQuickNote: true }, actor, "user");

const createNote = (db, title, contentMarkdown = "note body") =>
  createMemoRecord(db, WORKSPACE_ID, { notebookId: NOTEBOOK_ID, title, contentMarkdown }, actor, "user");

describe("quick notes data layer", () => {
  test("stores is_quick_note on create and exposes isQuickNote on detail and summaries", async () => {
    const { sqlite, db } = setup();
    const quick = await createQuick(db, "Quick one");
    const note = await createNote(db, "Regular one");

    expect(quick.isQuickNote).toBe(true);
    expect(note.isQuickNote).toBe(false);
    expect(sqlite.query("SELECT is_quick_note FROM memos WHERE id = ?").get(quick.id).is_quick_note).toBe(1);
    expect(sqlite.query("SELECT is_quick_note FROM memos WHERE id = ?").get(note.id).is_quick_note).toBe(0);
  });

  test("keeps quick notes out of ordinary lists and returns them only for the quick kind or searches", async () => {
    const { db } = setup();
    const quick = await createQuick(db, "Quick idea", "buy milk today");
    const note = await createNote(db, "Regular note", "buy bread today");

    const defaults = await listMemos(db, { workspaceId: WORKSPACE_ID });
    expect(defaults.memos.map((memo) => memo.id)).toEqual([note.id]);

    const notesOnly = await listMemos(db, { workspaceId: WORKSPACE_ID, kind: "note" });
    expect(notesOnly.memos.map((memo) => memo.id)).toEqual([note.id]);

    const quickOnly = await listMemos(db, { workspaceId: WORKSPACE_ID, kind: "quick" });
    expect(quickOnly.memos.map((memo) => memo.id)).toEqual([quick.id]);
    expect(quickOnly.memos[0].isQuickNote).toBe(true);

    const all = await listMemos(db, { workspaceId: WORKSPACE_ID, kind: "all" });
    expect(all.memos.map((memo) => memo.id).sort()).toEqual([note.id, quick.id].sort());

    const search = await listMemos(db, { workspaceId: WORKSPACE_ID, query: "buy" });
    expect(search.memos.map((memo) => memo.id).sort()).toEqual([note.id, quick.id].sort());

    const searchQuick = await listMemos(db, { workspaceId: WORKSPACE_ID, query: "milk" });
    expect(searchQuick.memos.map((memo) => memo.id)).toEqual([quick.id]);

    const searchNotesOnly = await listMemos(db, { workspaceId: WORKSPACE_ID, query: "milk", kind: "note" });
    expect(searchNotesOnly.memos).toEqual([]);
  });

  test("ignores the All Notes hidden-notebook preference for quick notes", async () => {
    const { sqlite, db } = setup();
    const quick = await createQuick(db, "Hidden notebook quick");
    sqlite.exec(`INSERT INTO all_notes_hidden_notebooks (user_id, notebook_id) VALUES ('usr_hidden', '${NOTEBOOK_ID}')`);

    const hidden = await listMemos(db, {
      workspaceId: WORKSPACE_ID,
      scope: "all-notes",
      userId: "usr_hidden",
    });
    expect(hidden.memos).toEqual([]);

    const quickOnly = await listMemos(db, {
      workspaceId: WORKSPACE_ID,
      scope: "all-notes",
      userId: "usr_hidden",
      kind: "quick",
    });
    expect(quickOnly.memos.map((memo) => memo.id)).toEqual([quick.id]);
  });

  test("excludes quick notes from notebook memo counts and last-updated timestamps", async () => {
    const { db } = setup();
    await createQuick(db, "Quick count");
    const note = await createNote(db, "Regular count");

    const notebook = await getNotebook(db, WORKSPACE_ID, NOTEBOOK_ID);
    expect(notebook.memoCount).toBe(1);
    expect(notebook.lastMemoUpdatedAt).toBe(note.updatedAt);

    const [listed] = await listNotebooks(db, WORKSPACE_ID);
    expect(listed.memoCount).toBe(1);
  });

  test("supports metadata-only quick-note updates and one-step promotion without an edit session", async () => {
    const { db, sqlite } = setup();
    const quick = await createQuick(db, "Promote me");

    const pinned = await updateMemoRecord(db, WORKSPACE_ID, quick.id, { isQuickNote: false }, actor, "user", true);
    expect("error" in pinned).toBe(false);
    expect(pinned.memo.isQuickNote).toBe(false);
    expect(sqlite.query("SELECT is_quick_note FROM memos WHERE id = ?").get(quick.id).is_quick_note).toBe(0);

    const requick = await updateMemoRecord(db, WORKSPACE_ID, quick.id, { isQuickNote: true }, actor, "user", true);
    expect("error" in requick).toBe(false);
    expect(requick.memo.isQuickNote).toBe(true);

    const promoted = await updateMemoRecord(
      db,
      WORKSPACE_ID,
      quick.id,
      { notebookId: NOTEBOOK_ID, title: "Promoted note", isQuickNote: false },
      actor,
      "user",
      true,
    );
    expect("error" in promoted).toBe(false);
    expect(promoted.memo).toMatchObject({ title: "Promoted note", notebookId: NOTEBOOK_ID, isQuickNote: false });
    expect((await getMemoDetail(db, WORKSPACE_ID, quick.id)).isQuickNote).toBe(false);

    const listed = await listMemos(db, { workspaceId: WORKSPACE_ID });
    expect(listed.memos.map((memo) => memo.id)).toEqual([quick.id]);
    const quickOnly = await listMemos(db, { workspaceId: WORKSPACE_ID, kind: "quick" });
    expect(quickOnly.memos).toEqual([]);
  });

  test("keeps quick notes visible and restorable in trash", async () => {
    const { db, storage } = setup();
    const quick = await createQuick(db, "Trash quick");
    const note = await createNote(db, "Trash note");

    await deleteMemoRecord({ storage }, WORKSPACE_ID, quick.id, false, actor);
    await deleteMemoRecord({ storage }, WORKSPACE_ID, note.id, false, actor);

    const trash = await listMemos(db, { workspaceId: WORKSPACE_ID, includeTrash: true });
    expect(trash.memos.map((memo) => memo.id).sort()).toEqual([note.id, quick.id].sort());
    expect(trash.memos.find((memo) => memo.id === quick.id).isQuickNote).toBe(true);

    const trashNoteKind = await listMemos(db, { workspaceId: WORKSPACE_ID, includeTrash: true, kind: "note" });
    expect(trashNoteKind.memos.map((memo) => memo.id).sort()).toEqual([note.id, quick.id].sort());

    const restored = await restoreMemoRecord(db, WORKSPACE_ID, quick.id, actor);
    expect(restored.isQuickNote).toBe(true);
    const quickOnly = await listMemos(db, { workspaceId: WORKSPACE_ID, kind: "quick" });
    expect(quickOnly.memos.map((memo) => memo.id)).toEqual([quick.id]);
  });

  test("preserves isQuickNote in JSON backups and defaults legacy backups to false", async () => {
    const { db } = setup();
    const now = "2026-01-02T00:00:00.000Z";
    const backupMemo = (id, isQuickNote) => ({
      id,
      notebookId: NOTEBOOK_ID,
      title: id,
      excerpt: "",
      tags: [],
      isPinned: false,
      ...(isQuickNote === undefined ? {} : { isQuickNote }),
      isArchived: false,
      isDeleted: false,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      contentJson: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "backup body" }] }] },
      contentMarkdown: "backup body",
      contentText: "backup body",
      contentHash: "backup-hash",
      sourceMemoIds: [],
      mergeSourceCount: 0,
      mergedIntoMemoId: null,
    });

    await restoreJsonMemos(db, WORKSPACE_ID, [
      { memo: backupMemo("memo_backup_quick", true), revisions: [], resources: [] },
      { memo: backupMemo("memo_backup_legacy"), revisions: [], resources: [] },
    ]);

    expect((await getMemoDetail(db, WORKSPACE_ID, "memo_backup_quick")).isQuickNote).toBe(true);
    expect((await getMemoDetail(db, WORKSPACE_ID, "memo_backup_legacy")).isQuickNote).toBe(false);
  });
});
