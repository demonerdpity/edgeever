import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchEdgeEverApp } from "./index.ts";
import { createSelfHostedStorageAdapter } from "./self-hosted-storage-adapter.ts";
import { createEdgeEverClient } from "../../../packages/client/src/index.ts";

const PNG_BYTES = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  "base64",
));
const COVER_BYTES = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
));

const temporaryDirectories = [];
let environment;
let database;
let resourcesDirectory;

const executionContext = () => ({ waitUntil: () => undefined, passThroughOnException: () => undefined });

const call = (path, init) => fetchEdgeEverApp(
  new Request(`http://edgeever.test${path}`, init),
  environment,
  executionContext(),
);

const callJson = async (path, init) => {
  const response = await call(path, init);
  const body = await response.json();
  if (!response.ok) throw new Error(`${response.status}: ${JSON.stringify(body)}`);
  return body;
};

const uploadBook = (bytes, filename, fields = {}) => {
  const form = new FormData();
  form.append("file", new File([bytes], filename, { type: "application/octet-stream" }));
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return call("/api/v1/books/upload", { method: "POST", body: form });
};

const uploadBookJson = async (bytes, filename, fields = {}) => {
  const response = await uploadBook(bytes, filename, fields);
  const body = await response.json();
  if (!response.ok) throw new Error(`${response.status}: ${JSON.stringify(body)}`);
  return { ...body, status: response.status };
};

beforeEach(async () => {
  const directory = await mkdtemp(`${tmpdir()}/edgeever-bookshelf-`);
  temporaryDirectories.push(directory);
  database = new Database(join(directory, "edgeever.sqlite"), { create: true });
  database.exec("PRAGMA foreign_keys = ON");
  const migrationDirectory = new URL("../../../migrations/", import.meta.url);
  for (const name of (await readdir(migrationDirectory)).filter((value) => value.endsWith(".sql")).sort()) {
    database.exec(await readFile(new URL(name, migrationDirectory), "utf8"));
  }
  database.query("INSERT OR IGNORE INTO workspaces (id, name, is_personal) VALUES ('ws_default', 'Personal', 1)").run();

  resourcesDirectory = join(directory, "resources");
  environment = {
    storage: createSelfHostedStorageAdapter(database, resourcesDirectory),
    EDGE_EVER_ALLOW_UNAUTHENTICATED: "true",
    EDGE_EVER_RUNTIME: "self-hosted-bun",
  };
});

afterEach(async () => {
  database?.close();
  database = undefined;
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("book upload and listing", () => {
  test("stores an EPUB, deduplicates identical files, and lists the shelf", async () => {
    const epub = new TextEncoder().encode("PK\u0003\u0004epub payload");
    const first = await uploadBookJson(epub, "novel.epub", { collectionName: "Fiction", status: "reading" });

    expect(first.status).toBe(201);
    expect(first.deduplicated).toBe(false);
    expect(first.book).toMatchObject({
      title: "novel",
      format: "epub",
      fileSize: epub.byteLength,
      collectionName: "Fiction",
      status: "reading",
      progressPercent: 0,
      fileUrl: `/api/v1/books/${first.book.id}/file`,
      coverUrl: null,
    });

    const row = database.query("SELECT object_key, file_hash FROM books WHERE id = ?").get(first.book.id);
    expect(row.object_key).toBe(`workspaces/ws_default/books/${first.book.id}.epub`);
    expect(await readFile(join(resourcesDirectory, row.object_key))).toEqual(Buffer.from(epub));

    const duplicate = await uploadBookJson(epub, "another-name.epub");
    expect(duplicate.status).toBe(200);
    expect(duplicate.deduplicated).toBe(true);
    expect(duplicate.book.id).toBe(first.book.id);
    expect(database.query("SELECT COUNT(*) AS total FROM books").get().total).toBe(1);

    await uploadBookJson(new TextEncoder().encode("%PDF-1.7 pdf"), "paper.pdf", { status: "want" });
    await uploadBookJson(new TextEncoder().encode("plain text"), "notes.txt", { collectionName: "Fiction" });

    const shelf = await callJson("/api/v1/books");
    expect(shelf.books).toHaveLength(3);
    expect(shelf.collections).toEqual(["Fiction"]);
    expect(shelf.books.map((book) => book.format).sort()).toEqual(["epub", "pdf", "txt"]);

    expect((await callJson("/api/v1/books?status=want")).books.map((book) => book.format)).toEqual(["pdf"]);
    expect((await callJson("/api/v1/books?format=txt")).books.map((book) => book.title)).toEqual(["notes"]);
    expect((await callJson("/api/v1/books?collection=Fiction")).books).toHaveLength(2);
    expect((await callJson("/api/v1/books?q=paper")).books.map((book) => book.title)).toEqual(["paper"]);
  });

  test("rejects unsupported formats and oversized filters", async () => {
    const response = await uploadBook(new TextEncoder().encode("mobi"), "book.mobi");
    expect(response.status).toBe(400);

    expect((await call("/api/v1/books?status=unknown")).status).toBe(400);
    expect((await call("/api/v1/books?format=mobi")).status).toBe(400);
  });
});

describe("bookshelf client integration", () => {
  test("serves the shelf through the shared client SDK", async () => {
    const client = createEdgeEverClient({
      baseUrl: "http://edgeever.test",
      fetch: (input, init) => fetchEdgeEverApp(new Request(input, init), environment, executionContext()),
    });

    const uploaded = await client.uploadBook(
      new File([new TextEncoder().encode("smoke epub")], "smoke.epub", { type: "application/epub+zip" }),
      { collectionName: "Smoke" },
    );
    expect(uploaded.book.title).toBe("smoke");

    expect((await client.listBooks()).books.map((book) => book.id)).toEqual([uploaded.book.id]);
    expect((await client.getBook(uploaded.book.id)).book.collectionName).toBe("Smoke");

    const annotation = await client.createBookAnnotation(uploaded.book.id, { anchor: "loc-1", quote: "A line" });
    expect(annotation.annotation).toMatchObject({ kind: "highlight", color: "amber", quote: "A line" });
    expect((await client.listBookAnnotations(uploaded.book.id)).annotations).toHaveLength(1);

    const file = await fetchEdgeEverApp(new Request(client.getBookFileUrl(uploaded.book.id)), environment, executionContext());
    expect(file.status).toBe(200);
    expect(await file.text()).toBe("smoke epub");

    expect((await client.listBookSources()).sources.map((source) => source.id))
      .toEqual(["builtin-standard-ebooks", "builtin-gutenberg"]);
  });
});

describe("book metadata and file streaming", () => {
  test("edits metadata without touching the stored file and streams byte ranges", async () => {
    const bytes = Uint8Array.from({ length: 2048 }, (_, index) => index % 251);
    const { book } = await uploadBookJson(bytes, "manual.pdf");
    const objectKey = `workspaces/ws_default/books/${book.id}.pdf`;
    const storedBefore = await readFile(join(resourcesDirectory, objectKey));

    const updated = await callJson(`/api/v1/books/${book.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Field Manual", author: "Ada", progressPercent: 42.5, currentLocation: "page=12" }),
    });
    expect(updated.book).toMatchObject({ title: "Field Manual", author: "Ada", progressPercent: 42.5, currentLocation: "page=12" });
    expect(await readFile(join(resourcesDirectory, objectKey))).toEqual(storedBefore);

    const full = await call(`/api/v1/books/${book.id}/file`);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("application/pdf");
    expect(full.headers.get("content-disposition")).toStartWith("inline;");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(full.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(bytes);

    const ranged = await call(`/api/v1/books/${book.id}/file`, { headers: { Range: "bytes=10-19" } });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get("content-range")).toBe(`bytes 10-19/${bytes.byteLength}`);
    expect(ranged.headers.get("content-length")).toBe("10");
    expect(new Uint8Array(await ranged.arrayBuffer())).toEqual(bytes.slice(10, 20));

    const unsatisfiable = await call(`/api/v1/books/${book.id}/file`, { headers: { Range: "bytes=99999-" } });
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get("content-range")).toBe(`bytes */${bytes.byteLength}`);
  });

  test("stores and serves a book cover", async () => {
    const { book } = await uploadBookJson(new TextEncoder().encode("cover text"), "cover-book.txt");
    expect(book.coverUrl).toBeNull();

    const form = new FormData();
    form.append("file", new File([PNG_BYTES], "cover.png", { type: "image/png" }));
    const cover = await callJson(`/api/v1/books/${book.id}/cover`, { method: "POST", body: form });
    expect(cover.book.coverUrl).toBe(`/api/v1/books/${book.id}/cover`);

    const image = await call(`/api/v1/books/${book.id}/cover`);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(image.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(PNG_BYTES);

    const replaceForm = new FormData();
    replaceForm.append("file", new File([COVER_BYTES], "cover-2.png", { type: "image/png" }));
    await callJson(`/api/v1/books/${book.id}/cover`, { method: "POST", body: replaceForm });
    const files = await readdir(join(resourcesDirectory, "workspaces/ws_default/books"));
    expect(files.filter((name) => name.includes("-cover."))).toHaveLength(1);

    const invalid = new FormData();
    invalid.append("file", new File([new TextEncoder().encode("not an image")], "cover.png"));
    expect((await call(`/api/v1/books/${book.id}/cover`, { method: "POST", body: invalid })).status).toBe(400);
  });

  test("returns 404 for unknown books and missing covers", async () => {
    expect((await call("/api/v1/books/book_missing")).status).toBe(404);
    expect((await call("/api/v1/books/book_missing/file")).status).toBe(404);
    expect((await call("/api/v1/books/book_missing", { method: "DELETE" })).status).toBe(404);

    const { book } = await uploadBookJson(new TextEncoder().encode("no cover"), "plain.txt");
    expect((await call(`/api/v1/books/${book.id}/cover`)).status).toBe(404);
  });
});

describe("book annotations", () => {
  test("creates, updates, lists, and deletes annotations", async () => {
    const { book } = await uploadBookJson(new TextEncoder().encode("annotated"), "annotated.txt");

    const created = await callJson(`/api/v1/books/${book.id}/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "underline", color: "sage", quote: "A quote", anchor: "epubcfi(/6/2)", locationLabel: "p. 4" }),
    });
    expect(created.annotation).toMatchObject({
      bookId: book.id,
      kind: "underline",
      color: "sage",
      quote: "A quote",
      anchor: "epubcfi(/6/2)",
      locationLabel: "p. 4",
      note: "",
    });

    const bookmark = await callJson(`/api/v1/books/${book.id}/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "bookmark", anchor: "loc-9" }),
    });
    expect(bookmark.annotation).toMatchObject({ kind: "bookmark", color: "amber" });

    const patched = await callJson(`/api/v1/books/${book.id}/annotations/${created.annotation.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "My thought", color: "rose" }),
    });
    expect(patched.annotation).toMatchObject({ note: "My thought", color: "rose", quote: "A quote" });

    const listed = await callJson(`/api/v1/books/${book.id}/annotations`);
    expect(listed.annotations).toHaveLength(2);
    expect(listed.annotations[0].id).toBe(created.annotation.id);

    expect((await call(`/api/v1/books/${book.id}/annotations/${bookmark.annotation.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await callJson(`/api/v1/books/${book.id}/annotations`)).annotations).toHaveLength(1);

    const invalid = await call(`/api/v1/books/${book.id}/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anchor: "" }),
    });
    expect(invalid.status).toBe(400);
  });

  test("deletes a book together with its annotations and stored objects", async () => {
    const { book } = await uploadBookJson(new TextEncoder().encode("delete me"), "delete-me.txt");
    const coverForm = new FormData();
    coverForm.append("file", new File([PNG_BYTES], "cover.png", { type: "image/png" }));
    await callJson(`/api/v1/books/${book.id}/cover`, { method: "POST", body: coverForm });
    await callJson(`/api/v1/books/${book.id}/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anchor: "loc-1", quote: "Keep me safe" }),
    });

    expect((await call(`/api/v1/books/${book.id}`, { method: "DELETE" })).status).toBe(200);

    expect(database.query("SELECT COUNT(*) AS total FROM books").get().total).toBe(0);
    expect(database.query("SELECT COUNT(*) AS total FROM book_annotations").get().total).toBe(0);
    const bookDirectory = join(resourcesDirectory, "workspaces/ws_default/books");
    expect(await readdir(bookDirectory)).toEqual([]);
    expect((await call(`/api/v1/books/${book.id}`)).status).toBe(404);
  });

  test("lists active notes citing a book as backlinks", async () => {
    const { book } = await uploadBookJson(new TextEncoder().encode("backlink test"), "backlink.txt", { title: "Backlink Book" });
    const now = new Date().toISOString();
    database.exec(`
      INSERT INTO notebooks (id, workspace_id, name, created_at, updated_at)
      VALUES ('nb_test', 'ws_default', 'Test', '${now}', '${now}');
      INSERT INTO memos (id, workspace_id, notebook_id, title, excerpt, tags_json, is_pinned, is_archived, is_deleted, created_at, updated_at)
      VALUES
        ('memo_citing', 'ws_default', 'nb_test', 'Reading Notes', 'Notes excerpt', '[]', 0, 0, 0, '${now}', '${now}'),
        ('memo_deleted', 'ws_default', 'nb_test', 'Deleted Notes', 'Deleted', '[]', 0, 0, 1, '${now}', '${now}');
      INSERT INTO memo_contents (memo_id, content_json, content_markdown, content_text, content_hash)
      VALUES
        ('memo_citing', '{}', '> Key insight from book\n> — [《Backlink Book》· 第一章](edgeever-book://book/${book.id}?loc=chapter%3A0)', 'Key insight from book', 'h1'),
        ('memo_deleted', '{}', '[Deleted link](edgeever-book://book/${book.id})', 'Deleted link', 'h2');
    `);

    const response = await callJson(`/api/v1/books/${book.id}/backlinks`);
    expect(response.memos).toHaveLength(1);
    expect(response.memos[0]).toMatchObject({
      memoId: "memo_citing",
      title: "Reading Notes",
      notebookId: "nb_test",
      citations: [
        { loc: "chapter:0", label: "《Backlink Book》· 第一章", quote: "Key insight from book" },
      ],
    });
  });
});
