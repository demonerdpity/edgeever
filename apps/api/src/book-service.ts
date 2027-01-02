import {
  DEFAULT_MEMO_TITLE,
  extractBookCitationsFromMarkdown,
  type BookAnnotation,
  type BookAnnotationColor,
  type BookAnnotationKind,
  type BookBacklinkMemo,
  type BookFormat,
  type BookReadingStatus,
  type BookRecord,
} from "@edgeever/shared";
import { createId, isoNow } from "./entity-utils";
import { sha256Bytes } from "./hash-utils";
import { resolveObjectStorage } from "./object-storage";
import type { DatabaseAdapter } from "./storage-contract";

/** The object-storage environment book files are stored in. */
export type BookStorageEnvironment = Parameters<typeof resolveObjectStorage>[0];

export const BOOK_MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

export const BOOK_CONTENT_TYPES: Record<BookFormat, string> = {
  epub: "application/epub+zip",
  pdf: "application/pdf",
  txt: "text/plain; charset=utf-8",
};

const BOOK_EXTENSIONS: Record<string, BookFormat> = { epub: "epub", pdf: "pdf", txt: "txt" };

export const resolveBookFormat = (filename: string): BookFormat | null => {
  const extension = /\.([a-z0-9]+)$/i.exec(filename.trim())?.[1]?.toLowerCase() ?? "";
  return Object.hasOwn(BOOK_EXTENSIONS, extension) ? BOOK_EXTENSIONS[extension] : null;
};

export const bookTitleFromFilename = (filename: string) =>
  filename.trim().replace(/\.[a-z0-9]+$/i, "").trim() || "Untitled book";

export type BookRow = {
  id: string;
  workspace_id: string;
  title: string;
  author: string;
  description: string;
  format: BookFormat;
  status: BookReadingStatus;
  collection_name: string;
  file_hash: string;
  file_size: number;
  object_key: string;
  cover_object_key: string | null;
  source_url: string | null;
  progress_percent: number;
  current_location: string | null;
  total_units: number;
  last_read_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type BookAnnotationRow = {
  id: string;
  workspace_id: string;
  book_id: string;
  kind: BookAnnotationKind;
  color: BookAnnotationColor;
  quote: string;
  note: string;
  anchor: string;
  location_label: string;
  created_at: string;
  updated_at: string;
};

const BOOK_COLUMNS = `SELECT id, workspace_id, title, author, description, format, status, collection_name,
  file_hash, file_size, object_key, cover_object_key, source_url, progress_percent, current_location,
  total_units, last_read_at, created_at, updated_at, deleted_at FROM books`;

const ANNOTATION_COLUMNS = `SELECT id, workspace_id, book_id, kind, color, quote, note, anchor,
  location_label, created_at, updated_at FROM book_annotations`;

const bookFileUrl = (bookId: string) => `/api/v1/books/${encodeURIComponent(bookId)}/file`;

export const mapBook = (row: BookRow): BookRecord => ({
  id: row.id,
  title: row.title,
  author: row.author,
  description: row.description,
  format: row.format,
  status: row.status,
  collectionName: row.collection_name,
  fileHash: row.file_hash,
  fileSize: row.file_size,
  sourceUrl: row.source_url,
  progressPercent: row.progress_percent,
  currentLocation: row.current_location,
  totalUnits: row.total_units,
  lastReadAt: row.last_read_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  fileUrl: bookFileUrl(row.id),
  coverUrl: row.cover_object_key ? `/api/v1/books/${encodeURIComponent(row.id)}/cover` : null,
});

export const mapAnnotation = (row: BookAnnotationRow): BookAnnotation => ({
  id: row.id,
  bookId: row.book_id,
  kind: row.kind,
  color: row.color,
  quote: row.quote,
  note: row.note,
  anchor: row.anchor,
  locationLabel: row.location_label,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const getBookRow = (db: DatabaseAdapter, workspaceId: string, bookId: string) =>
  db.prepare(`${BOOK_COLUMNS} WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1`)
    .bind(workspaceId, bookId)
    .first<BookRow>();

export const getBookRowByHash = (db: DatabaseAdapter, workspaceId: string, fileHash: string) =>
  db.prepare(`${BOOK_COLUMNS} WHERE workspace_id = ? AND file_hash = ? AND deleted_at IS NULL LIMIT 1`)
    .bind(workspaceId, fileHash)
    .first<BookRow>();

export type BookListFilters = {
  status?: BookReadingStatus | null;
  collection?: string | null;
  format?: BookFormat | null;
  q?: string | null;
  limit?: number;
};

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

export const listBookRows = async (
  db: DatabaseAdapter,
  workspaceId: string,
  filters: BookListFilters = {},
): Promise<BookRow[]> => {
  const clauses = ["workspace_id = ?", "deleted_at IS NULL"];
  const params: unknown[] = [workspaceId];

  if (filters.status) {
    clauses.push("status = ?");
    params.push(filters.status);
  }
  if (filters.collection) {
    clauses.push("collection_name = ?");
    params.push(filters.collection);
  }
  if (filters.format) {
    clauses.push("format = ?");
    params.push(filters.format);
  }
  const query = filters.q?.trim();
  if (query) {
    const pattern = `%${escapeLike(query)}%`;
    clauses.push("(title LIKE ? ESCAPE '\\' OR author LIKE ? ESCAPE '\\' OR collection_name LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern, pattern);
  }

  params.push(filters.limit ?? 500);
  const result = await db.prepare(
    `${BOOK_COLUMNS} WHERE ${clauses.join(" AND ")}
     ORDER BY last_read_at DESC, updated_at DESC LIMIT ?`,
  ).bind(...params).all<BookRow>();
  return result.results;
};

export const listBookCollections = async (db: DatabaseAdapter, workspaceId: string) => {
  const result = await db.prepare(
    `SELECT DISTINCT collection_name FROM books
     WHERE workspace_id = ? AND deleted_at IS NULL AND collection_name <> ''
     ORDER BY collection_name ASC`,
  ).bind(workspaceId).all<{ collection_name: string }>();
  return result.results.map((row) => row.collection_name);
};

export type ImportedBookInput = {
  workspaceId: string;
  title: string;
  format: BookFormat;
  bytes: Uint8Array;
  author?: string;
  description?: string;
  collectionName?: string;
  status?: BookReadingStatus;
  sourceUrl?: string | null;
};

const bookObjectKey = (workspaceId: string, bookId: string, extension: string) =>
  `workspaces/${workspaceId}/books/${bookId}.${extension}`;

/** Stores a book file once per workspace; a repeat import resolves to the first copy. */
export const saveImportedBook = async (
  env: BookStorageEnvironment,
  input: ImportedBookInput,
): Promise<{ book: BookRecord; deduplicated: boolean }> => {
  const { db } = env.storage;
  const fileHash = await sha256Bytes(input.bytes);
  const existing = await getBookRowByHash(db, input.workspaceId, fileHash);
  if (existing) return { book: mapBook(existing), deduplicated: true };

  const bookId = createId("book");
  const objectKey = bookObjectKey(input.workspaceId, bookId, input.format);
  const now = isoNow();
  const { store } = await resolveObjectStorage(env);

  await store.put(objectKey, input.bytes, { httpMetadata: { contentType: BOOK_CONTENT_TYPES[input.format] } });
  try {
    await db.prepare(
      `INSERT INTO books (id, workspace_id, title, author, description, format, status, collection_name,
        file_hash, file_size, object_key, source_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      bookId,
      input.workspaceId,
      input.title,
      input.author?.trim() ?? "",
      input.description ?? "",
      input.format,
      input.status ?? "reading",
      input.collectionName?.trim() ?? "",
      fileHash,
      input.bytes.byteLength,
      objectKey,
      input.sourceUrl ?? null,
      now,
      now,
    ).run();
  } catch (error) {
    await store.delete(objectKey);
    throw error;
  }

  return {
    book: mapBook({
      id: bookId,
      workspace_id: input.workspaceId,
      title: input.title,
      author: input.author?.trim() ?? "",
      description: input.description ?? "",
      format: input.format,
      status: input.status ?? "reading",
      collection_name: input.collectionName?.trim() ?? "",
      file_hash: fileHash,
      file_size: input.bytes.byteLength,
      object_key: objectKey,
      cover_object_key: null,
      source_url: input.sourceUrl ?? null,
      progress_percent: 0,
      current_location: null,
      total_units: 0,
      last_read_at: null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    }),
    deduplicated: false,
  };
};

export type BookUpdateInput = {
  title?: string;
  author?: string;
  description?: string;
  status?: BookReadingStatus;
  collectionName?: string;
  progressPercent?: number;
  currentLocation?: string | null;
  totalUnits?: number;
  lastReadAt?: string | null;
};

const BOOK_UPDATE_COLUMNS: Record<keyof BookUpdateInput, string> = {
  title: "title",
  author: "author",
  description: "description",
  status: "status",
  collectionName: "collection_name",
  progressPercent: "progress_percent",
  currentLocation: "current_location",
  totalUnits: "total_units",
  lastReadAt: "last_read_at",
};

export const updateBookRow = async (
  db: DatabaseAdapter,
  workspaceId: string,
  bookId: string,
  patch: BookUpdateInput,
): Promise<BookRow | null> => {
  const assignments: string[] = [];
  const params: unknown[] = [];
  for (const [key, column] of Object.entries(BOOK_UPDATE_COLUMNS)) {
    const value = patch[key as keyof BookUpdateInput];
    if (value === undefined) continue;
    assignments.push(`${column} = ?`);
    params.push(value);
  }
  if (!assignments.length) return getBookRow(db, workspaceId, bookId);

  assignments.push("updated_at = ?");
  params.push(isoNow(), workspaceId, bookId);
  await db.prepare(`UPDATE books SET ${assignments.join(", ")} WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`)
    .bind(...params)
    .run();
  return getBookRow(db, workspaceId, bookId);
};

export const updateBookCover = async (
  env: BookStorageEnvironment,
  input: { workspaceId: string; book: BookRow; bytes: Uint8Array; mimeType: string; extension: string },
) => {
  const { db } = env.storage;
  const { store } = await resolveObjectStorage(env);
  const coverObjectKey = `workspaces/${input.workspaceId}/books/${input.book.id}-cover.${input.extension}`;

  await store.put(coverObjectKey, input.bytes, { httpMetadata: { contentType: input.mimeType } });
  const updatedAt = isoNow();
  await db.prepare(
    "UPDATE books SET cover_object_key = ?, updated_at = ? WHERE workspace_id = ? AND id = ?",
  ).bind(coverObjectKey, updatedAt, input.workspaceId, input.book.id).run();

  if (input.book.cover_object_key && input.book.cover_object_key !== coverObjectKey) {
    await store.delete(input.book.cover_object_key);
  }
  return mapBook({ ...input.book, cover_object_key: coverObjectKey, updated_at: updatedAt });
};

/** Removes the book, its annotations, and the stored file plus cover. */
export const deleteBookRecord = async (env: BookStorageEnvironment, workspaceId: string, bookId: string) => {
  const { db } = env.storage;
  const book = await getBookRow(db, workspaceId, bookId);
  if (!book) return false;

  await db.prepare("DELETE FROM book_annotations WHERE workspace_id = ? AND book_id = ?")
    .bind(workspaceId, bookId)
    .run();
  await db.prepare("DELETE FROM books WHERE workspace_id = ? AND id = ?").bind(workspaceId, bookId).run();

  const { store } = await resolveObjectStorage(env);
  const keys = book.cover_object_key ? [book.object_key, book.cover_object_key] : [book.object_key];
  await store.delete(keys);
  return true;
};

export const getBookObject = async (env: BookStorageEnvironment, book: BookRow, range?: { offset: number; length: number }) => {
  const { store } = await resolveObjectStorage(env);
  return store.get(book.object_key, range ? { range } : undefined);
};

export const listAnnotationRows = async (db: DatabaseAdapter, workspaceId: string, bookId: string) => {
  const result = await db.prepare(
    `${ANNOTATION_COLUMNS} WHERE workspace_id = ? AND book_id = ? ORDER BY created_at ASC`,
  ).bind(workspaceId, bookId).all<BookAnnotationRow>();
  return result.results;
};

export const getAnnotationRow = (db: DatabaseAdapter, workspaceId: string, bookId: string, annotationId: string) =>
  db.prepare(`${ANNOTATION_COLUMNS} WHERE workspace_id = ? AND book_id = ? AND id = ? LIMIT 1`)
    .bind(workspaceId, bookId, annotationId)
    .first<BookAnnotationRow>();

export const createAnnotationRow = async (
  db: DatabaseAdapter,
  workspaceId: string,
  bookId: string,
  input: { kind: BookAnnotationKind; color: BookAnnotationColor; quote: string; note: string; anchor: string; locationLabel: string },
) => {
  const id = createId("note");
  const now = isoNow();
  await db.prepare(
    `INSERT INTO book_annotations (id, workspace_id, book_id, kind, color, quote, note, anchor, location_label, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, workspaceId, bookId, input.kind, input.color, input.quote, input.note, input.anchor, input.locationLabel, now, now)
    .run();

  return mapAnnotation({
    id,
    workspace_id: workspaceId,
    book_id: bookId,
    kind: input.kind,
    color: input.color,
    quote: input.quote,
    note: input.note,
    anchor: input.anchor,
    location_label: input.locationLabel,
    created_at: now,
    updated_at: now,
  });
};

export const updateAnnotationRow = async (
  db: DatabaseAdapter,
  workspaceId: string,
  annotation: BookAnnotationRow,
  patch: { color?: BookAnnotationColor; quote?: string; note?: string; locationLabel?: string },
) => {
  const columns: Array<[string, string]> = [];
  if (patch.color !== undefined) columns.push(["color", patch.color]);
  if (patch.quote !== undefined) columns.push(["quote", patch.quote]);
  if (patch.note !== undefined) columns.push(["note", patch.note]);
  if (patch.locationLabel !== undefined) columns.push(["location_label", patch.locationLabel]);
  if (!columns.length) return mapAnnotation(annotation);

  await db.prepare(
    `UPDATE book_annotations SET ${columns.map(([column]) => `${column} = ?`).join(", ")}, updated_at = ?
     WHERE workspace_id = ? AND book_id = ? AND id = ?`,
  ).bind(...columns.map(([, value]) => value), isoNow(), workspaceId, annotation.book_id, annotation.id).run();

  const updated = await getAnnotationRow(db, workspaceId, annotation.book_id, annotation.id);
  return updated ? mapAnnotation(updated) : null;
};

export const deleteAnnotationRow = async (db: DatabaseAdapter, workspaceId: string, bookId: string, annotationId: string) => {
  const result = await db.prepare("DELETE FROM book_annotations WHERE workspace_id = ? AND book_id = ? AND id = ?")
    .bind(workspaceId, bookId, annotationId)
    .run();
  return Number(result.meta.changes ?? 0) > 0;
};

type BookBacklinkRow = {
  id: string;
  title: string | null;
  notebook_id: string;
  updated_at: string;
  excerpt: string | null;
  content_markdown: string | null;
};

/** Finds active notes in the workspace that link to `bookId` via `edgeever-book://`. */
export const listBookBacklinks = async (
  db: DatabaseAdapter,
  workspaceId: string,
  bookId: string,
): Promise<BookBacklinkMemo[]> => {
  const encodedId = encodeURIComponent(bookId.trim());
  const pattern = `%edgeever-book://book/${escapeLike(encodedId)}%`;
  const result = await db.prepare(
    `SELECT m.id, m.title, m.notebook_id, m.updated_at, m.excerpt, mc.content_markdown
     FROM memos m
     INNER JOIN memo_contents mc ON mc.memo_id = m.id
     WHERE m.workspace_id = ? AND m.is_deleted = 0
       AND mc.content_markdown LIKE ? ESCAPE '\\'
     ORDER BY m.updated_at DESC
     LIMIT 100`,
  ).bind(workspaceId, pattern).all<BookBacklinkRow>();

  const backlinks: BookBacklinkMemo[] = [];
  for (const row of result.results) {
    const citations = extractBookCitationsFromMarkdown(row.content_markdown ?? "", bookId);
    if (citations.length === 0) continue;
    backlinks.push({
      memoId: row.id,
      title: row.title?.trim() || DEFAULT_MEMO_TITLE,
      notebookId: row.notebook_id,
      updatedAt: row.updated_at,
      excerpt: row.excerpt?.trim() || citations[0]?.quote || "",
      citations,
    });
  }
  return backlinks;
};
