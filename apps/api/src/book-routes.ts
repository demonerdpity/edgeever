import {
  BOOK_FORMATS,
  BOOK_READING_STATUSES,
  BookAnnotationCreateSchema,
  BookAnnotationUpdateSchema,
  BookUpdateSchema,
  PUBLISH_IMAGE_EXTENSIONS,
  detectPublishImageMimeType,
  type BookFormat,
  type BookReadingStatus,
} from "@edgeever/shared";
import { zValidator } from "@hono/zod-validator";
import type { Hono } from "hono";
import type { AppContext, AppEnv } from "./api-context";
import {
  BOOK_CONTENT_TYPES,
  BOOK_MAX_UPLOAD_BYTES,
  bookTitleFromFilename,
  createAnnotationRow,
  deleteAnnotationRow,
  deleteBookRecord,
  getAnnotationRow,
  getBookObject,
  getBookRow,
  listAnnotationRows,
  listBookBacklinks,
  listBookCollections,
  listBookRows,
  mapAnnotation,
  mapBook,
  resolveBookFormat,
  saveImportedBook,
  updateAnnotationRow,
  updateBookCover,
  updateBookRow,
  type BookRow,
} from "./book-service";
import { parseByteRange, rangeNotSatisfiable } from "./byte-range";
import { apiError, badRequest, notFound } from "./http-errors";
import { resolveObjectStorage } from "./object-storage";
import { getWorkspaceId, requireScopes } from "./request-auth";
import type { BlobObjectAdapter } from "./storage-contract";

const formText = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

const pickStatus = (value: string | undefined | null) =>
  value && (BOOK_READING_STATUSES as readonly string[]).includes(value) ? value as BookReadingStatus : null;

const pickFormat = (value: string | undefined | null) =>
  value && (BOOK_FORMATS as readonly string[]).includes(value) ? value as BookFormat : null;

type CoverImage = { bytes: Uint8Array; mimeType: string; extension: string };

const readCoverImage = async (file: File): Promise<CoverImage | null> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = detectPublishImageMimeType(bytes);
  return mimeType ? { bytes, mimeType, extension: PUBLISH_IMAGE_EXTENSIONS[mimeType] } : null;
};

const coverBadRequest = (context: AppContext) =>
  badRequest(context, "Covers must be PNG, JPEG, GIF, WebP, or AVIF images.");

/** File names inside Content-Disposition must stay ASCII and quote-free. */
const contentDispositionName = (book: BookRow) => {
  const base = book.title.replace(/[^\w.\- ]+/g, "_").trim() || "book";
  return `${base}.${book.format}`;
};

const createBookFileResponse = (
  book: BookRow,
  object: BlobObjectAdapter,
  range: { offset: number; length: number } | null,
) => {
  const headers = new Headers();
  const length = object.range?.length ?? book.file_size;
  headers.set("Content-Type", BOOK_CONTENT_TYPES[book.format]);
  headers.set("Content-Disposition", `inline; filename="${contentDispositionName(book)}"`);
  headers.set("Content-Length", String(length));
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "private, max-age=86400");
  headers.set("ETag", object.httpEtag ?? `"${book.file_hash}"`);
  if (object.uploaded) headers.set("Last-Modified", object.uploaded.toUTCString());
  if (range) {
    headers.set("Content-Range", `bytes ${range.offset}-${range.offset + length - 1}/${book.file_size}`);
  }
  return new Response(object.responseBlob ?? object.body, { status: range ? 206 : 200, headers });
};

export const registerBookRoutes = (app: Hono<AppEnv>) => {
  app.get("/api/v1/books", async (context) => {
    const denied = requireScopes(context, "read:resources");
    if (denied) return denied;

    const status = context.req.query("status");
    const format = context.req.query("format");
    if (status && !pickStatus(status)) return badRequest(context, "Unknown reading status filter.");
    if (format && !pickFormat(format)) return badRequest(context, "Unknown book format filter.");

    const workspaceId = getWorkspaceId(context);
    const books = await listBookRows(context.env.storage.db, workspaceId, {
      status: pickStatus(status),
      format: pickFormat(format),
      collection: context.req.query("collection")?.trim() || null,
      q: context.req.query("q")?.trim() || null,
    });
    return context.json({
      books: books.map(mapBook),
      collections: await listBookCollections(context.env.storage.db, workspaceId),
    });
  });

  app.post("/api/v1/books/upload", async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const form = await context.req.raw.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return badRequest(context, "Expected multipart form field named file.");
    }
    if (file.size > BOOK_MAX_UPLOAD_BYTES) {
      return apiError(context, "payload_too_large", "Books are limited to 200 MiB.", 413);
    }
    const format = resolveBookFormat(file.name);
    if (!format) return badRequest(context, "Only EPUB, PDF, and TXT books can be imported.");

    const coverFile = form.get("cover");
    const cover = coverFile instanceof File && coverFile.size > 0 ? await readCoverImage(coverFile) : null;
    if (coverFile instanceof File && coverFile.size > 0 && !cover) return coverBadRequest(context);

    const workspaceId = getWorkspaceId(context);
    const { book, deduplicated } = await saveImportedBook(context.env, {
      workspaceId,
      title: formText(form, "title") ?? bookTitleFromFilename(file.name),
      author: formText(form, "author") ?? "",
      collectionName: formText(form, "collectionName") ?? "",
      status: pickStatus(formText(form, "status")) ?? undefined,
      sourceUrl: formText(form, "sourceUrl"),
      format,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });

    const row = cover ? await getBookRow(context.env.storage.db, workspaceId, book.id) : null;
    const saved = cover && row ? await updateBookCover(context.env, { workspaceId, book: row, ...cover }) : book;
    return context.json({ book: saved, deduplicated }, deduplicated ? 200 : 201);
  });

  app.get("/api/v1/books/:id", async (context) => {
    const denied = requireScopes(context, "read:resources");
    if (denied) return denied;

    const workspaceId = getWorkspaceId(context);
    const book = await getBookRow(context.env.storage.db, workspaceId, context.req.param("id"));
    if (!book) return notFound(context, "Book not found.");
    return context.json({
      book: mapBook(book),
      annotations: (await listAnnotationRows(context.env.storage.db, workspaceId, book.id)).map(mapAnnotation),
    });
  });

  app.patch("/api/v1/books/:id", zValidator("json", BookUpdateSchema), async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const workspaceId = getWorkspaceId(context);
    const bookId = context.req.param("id");
    const book = await getBookRow(context.env.storage.db, workspaceId, bookId);
    if (!book) return notFound(context, "Book not found.");
    const updated = await updateBookRow(context.env.storage.db, workspaceId, bookId, context.req.valid("json"));
    if (!updated) return notFound(context, "Book not found.");
    return context.json({ book: mapBook(updated) });
  });

  app.post("/api/v1/books/:id/cover", async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const workspaceId = getWorkspaceId(context);
    const book = await getBookRow(context.env.storage.db, workspaceId, context.req.param("id"));
    if (!book) return notFound(context, "Book not found.");

    const form = await context.req.raw.formData();
    const file = form.get("file") ?? form.get("cover");
    if (!(file instanceof File) || file.size === 0) {
      return badRequest(context, "Expected multipart form field named file.");
    }
    const cover = await readCoverImage(file);
    if (!cover) return coverBadRequest(context);

    return context.json({ book: await updateBookCover(context.env, { workspaceId, book, ...cover }) });
  });

  app.delete("/api/v1/books/:id", async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const deleted = await deleteBookRecord(
      context.env,
      getWorkspaceId(context),
      context.req.param("id"),
    );
    return deleted ? context.json({ ok: true }) : notFound(context, "Book not found.");
  });

  app.get("/api/v1/books/:id/file", async (context) => {
    const denied = requireScopes(context, "read:resources");
    if (denied) return denied;

    const workspaceId = getWorkspaceId(context);
    const book = await getBookRow(context.env.storage.db, workspaceId, context.req.param("id"));
    if (!book) return notFound(context, "Book not found.");

    const byteRange = parseByteRange(context.req.header("range"), book.file_size);
    if (byteRange.kind === "invalid") return rangeNotSatisfiable(book.file_size);

    const range = byteRange.kind === "range" ? byteRange.range : null;
    const object = await getBookObject(context.env, book, range ?? undefined);
    if (!object) return notFound(context, "The book file is missing from storage.");
    return createBookFileResponse(book, object, range);
  });

  app.get("/api/v1/books/:id/cover", async (context) => {
    const denied = requireScopes(context, "read:resources");
    if (denied) return denied;

    const book = await getBookRow(context.env.storage.db, getWorkspaceId(context), context.req.param("id"));
    if (!book) return notFound(context, "Book not found.");
    if (!book.cover_object_key) return notFound(context, "This book has no cover.");

    const { store } = await resolveObjectStorage(context.env);
    const object = await store.get(book.cover_object_key);
    if (!object) return notFound(context, "The book cover is missing from storage.");

    const bytes = object.responseBlob
      ? new Uint8Array(await object.responseBlob.arrayBuffer())
      : new Uint8Array(await new Response(object.body).arrayBuffer());
    const headers = new Headers();
    headers.set("Content-Type", detectPublishImageMimeType(bytes) ?? "application/octet-stream");
    headers.set("Content-Length", String(bytes.byteLength));
    headers.set("Cache-Control", "private, max-age=86400");
    if (object.httpEtag) headers.set("ETag", object.httpEtag);
    return new Response(bytes, { headers });
  });

  app.get("/api/v1/books/:id/backlinks", async (context) => {
    const denied = requireScopes(context, "read:resources", "read:memos");
    if (denied) return denied;

    const workspaceId = getWorkspaceId(context);
    const book = await getBookRow(context.env.storage.db, workspaceId, context.req.param("id"));
    if (!book) return notFound(context, "Book not found.");
    const memos = await listBookBacklinks(context.env.storage.db, workspaceId, book.id);
    return context.json({ memos });
  });

  app.get("/api/v1/books/:id/annotations", async (context) => {
    const denied = requireScopes(context, "read:resources");
    if (denied) return denied;

    const workspaceId = getWorkspaceId(context);
    const book = await getBookRow(context.env.storage.db, workspaceId, context.req.param("id"));
    if (!book) return notFound(context, "Book not found.");
    const annotations = await listAnnotationRows(context.env.storage.db, workspaceId, book.id);
    return context.json({ annotations: annotations.map(mapAnnotation) });
  });

  app.post("/api/v1/books/:id/annotations", zValidator("json", BookAnnotationCreateSchema), async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const workspaceId = getWorkspaceId(context);
    const book = await getBookRow(context.env.storage.db, workspaceId, context.req.param("id"));
    if (!book) return notFound(context, "Book not found.");

    const annotation = await createAnnotationRow(
      context.env.storage.db,
      workspaceId,
      book.id,
      context.req.valid("json"),
    );
    return context.json({ annotation }, 201);
  });

  app.patch(
    "/api/v1/books/:id/annotations/:annotationId",
    zValidator("json", BookAnnotationUpdateSchema),
    async (context) => {
      const denied = requireScopes(context, "write:resources");
      if (denied) return denied;

      const workspaceId = getWorkspaceId(context);
      const bookId = context.req.param("id");
      const annotation = await getAnnotationRow(
        context.env.storage.db,
        workspaceId,
        bookId,
        context.req.param("annotationId"),
      );
      if (!annotation) return notFound(context, "Annotation not found.");

      const updated = await updateAnnotationRow(
        context.env.storage.db,
        workspaceId,
        annotation,
        context.req.valid("json"),
      );
      return context.json({ annotation: updated });
    },
  );

  app.delete("/api/v1/books/:id/annotations/:annotationId", async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const deleted = await deleteAnnotationRow(
      context.env.storage.db,
      getWorkspaceId(context),
      context.req.param("id"),
      context.req.param("annotationId"),
    );
    return deleted ? context.json({ ok: true }) : notFound(context, "Annotation not found.");
  });
};
