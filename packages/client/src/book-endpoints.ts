import type {
  BookAnnotation,
  BookAnnotationColor,
  BookAnnotationKind,
  BookBacklinksResult,
  BookDetailResult,
  BookFormat,
  BookImportResult,
  BookListResult,
  BookReadingStatus,
  BookRecord,
  BookSourceBrowseResult,
  BookSourceConfig,
  BookSourceDownloadInput,
  BookSourceKind,
  BookSourceListResult,
  BookSourceRecord,
  BookUpdateInput,
  BookWebScrapeInput,
} from "@edgeever/shared";
import type { createRequestTransport } from "./request-transport";

export type BookListQuery = {
  status?: BookReadingStatus | null;
  collection?: string | null;
  format?: BookFormat | null;
  q?: string | null;
};

export type BookUploadOptions = {
  /** Used when the uploaded blob carries no file name. */
  filename?: string;
  cover?: Blob | null;
  title?: string;
  author?: string;
  collectionName?: string;
  status?: BookReadingStatus;
  sourceUrl?: string;
};

export type BookAnnotationCreatePayload = {
  kind?: BookAnnotationKind;
  color?: BookAnnotationColor;
  quote?: string;
  note?: string;
  anchor: string;
  locationLabel?: string;
};

export type BookAnnotationUpdatePayload = {
  color?: BookAnnotationColor;
  quote?: string;
  note?: string;
  locationLabel?: string;
};

export type BookSourceCreatePayload = {
  name: string;
  kind: BookSourceKind;
  url: string;
  enabled?: boolean;
  allowPrivateNetwork?: boolean;
  config?: BookSourceConfig;
};

export type BookSourceUpdatePayload = Partial<BookSourceCreatePayload>;

const bookPath = (bookId: string) => `/api/v1/books/${encodeURIComponent(bookId)}`;

const sourcePath = (sourceId: string) => `/api/v1/book-sources/${encodeURIComponent(sourceId)}`;

const blobName = (blob: Blob, fallback: string) =>
  blob instanceof File && blob.name.trim() ? blob.name : fallback;

/** The server infers the book format from the uploaded file name. */
const bookFileName = (blob: Blob) => {
  if (blob instanceof File && blob.name.trim()) return blob.name;
  const type = blob.type.toLowerCase();
  if (type.includes("pdf")) return "book.pdf";
  if (type.startsWith("text/")) return "book.txt";
  return "book.epub";
};

const appendText = (form: FormData, name: string, value: string | undefined | null) => {
  const trimmed = value?.trim();
  if (trimmed) form.append(name, trimmed);
};

export const createBookEndpoints = (transport: ReturnType<typeof createRequestTransport>) => {
  const { request } = transport;
  const absolute = (path: string) => `${transport.getBaseUrl()}${path}`;

  const books = {
    listBooks: (query: BookListQuery = {}) => {
      const params = new URLSearchParams();
      if (query.status) params.set("status", query.status);
      if (query.format) params.set("format", query.format);
      if (query.collection) params.set("collection", query.collection);
      if (query.q) params.set("q", query.q);
      const suffix = params.toString();
      return request<BookListResult>(`/api/v1/books${suffix ? `?${suffix}` : ""}`);
    },

    uploadBook: (file: Blob, options: BookUploadOptions = {}) => {
      const form = new FormData();
      form.append("file", file, options.filename ?? bookFileName(file));
      appendText(form, "title", options.title);
      appendText(form, "author", options.author);
      appendText(form, "collectionName", options.collectionName);
      appendText(form, "status", options.status);
      appendText(form, "sourceUrl", options.sourceUrl);
      if (options.cover) form.append("cover", options.cover, blobName(options.cover, "cover.png"));
      return request<BookImportResult>("/api/v1/books/upload", { method: "POST", body: form });
    },

    getBook: (bookId: string) => request<BookDetailResult>(bookPath(bookId)),

    listBookBacklinks: (bookId: string) => request<BookBacklinksResult>(`${bookPath(bookId)}/backlinks`),

    updateBook: (bookId: string, input: BookUpdateInput) =>
      request<{ book: BookRecord }>(bookPath(bookId), { method: "PATCH", body: JSON.stringify(input) }),

    uploadBookCover: (bookId: string, file: Blob) => {
      const form = new FormData();
      form.append("file", file, blobName(file, "cover.png"));
      return request<{ book: BookRecord }>(`${bookPath(bookId)}/cover`, { method: "POST", body: form });
    },

    deleteBook: (bookId: string) => request<{ ok: true }>(bookPath(bookId), { method: "DELETE" }),

    getBookFileUrl: (bookId: string) => absolute(`${bookPath(bookId)}/file`),

    getBookCoverUrl: (bookId: string) => absolute(`${bookPath(bookId)}/cover`),

    listBookAnnotations: (bookId: string) =>
      request<{ annotations: BookAnnotation[] }>(`${bookPath(bookId)}/annotations`),

    createBookAnnotation: (bookId: string, input: BookAnnotationCreatePayload) =>
      request<{ annotation: BookAnnotation }>(`${bookPath(bookId)}/annotations`, {
        method: "POST",
        body: JSON.stringify(input),
      }),

    updateBookAnnotation: (bookId: string, annotationId: string, input: BookAnnotationUpdatePayload) =>
      request<{ annotation: BookAnnotation }>(
        `${bookPath(bookId)}/annotations/${encodeURIComponent(annotationId)}`,
        { method: "PATCH", body: JSON.stringify(input) },
      ),

    deleteBookAnnotation: (bookId: string, annotationId: string) =>
      request<{ ok: true }>(`${bookPath(bookId)}/annotations/${encodeURIComponent(annotationId)}`, {
        method: "DELETE",
      }),
  };

  const bookSources = {
    listBookSources: () => request<BookSourceListResult>("/api/v1/book-sources"),

    createBookSource: (input: BookSourceCreatePayload) =>
      request<{ source: BookSourceRecord }>("/api/v1/book-sources", {
        method: "POST",
        body: JSON.stringify(input),
      }),

    updateBookSource: (sourceId: string, input: BookSourceUpdatePayload) =>
      request<{ source: BookSourceRecord }>(sourcePath(sourceId), {
        method: "PATCH",
        body: JSON.stringify(input),
      }),

    deleteBookSource: (sourceId: string) =>
      request<{ ok: true }>(sourcePath(sourceId), { method: "DELETE" }),

    importLegadoSources: (input: string) =>
      request<{ imported: number }>("/api/v1/book-sources/import-legado", {
        method: "POST",
        body: JSON.stringify({ input }),
      }),

    browseBookSource: (sourceId: string, options: { url?: string | null; q?: string | null } = {}) => {
      const params = new URLSearchParams();
      if (options.url) params.set("url", options.url);
      if (options.q) params.set("q", options.q);
      const suffix = params.toString();
      return request<BookSourceBrowseResult>(`${sourcePath(sourceId)}/browse${suffix ? `?${suffix}` : ""}`);
    },

    downloadFromBookSource: (sourceId: string, input: BookSourceDownloadInput) =>
      request<BookImportResult>(`${sourcePath(sourceId)}/download`, {
        method: "POST",
        body: JSON.stringify(input),
      }),

    scrapeWebBook: (input: BookWebScrapeInput) =>
      request<BookImportResult>("/api/v1/book-sources/scrape-webbook", {
        method: "POST",
        body: JSON.stringify(input),
      }),

    getBookSourceProxyImageUrl: (url: string, sourceId?: string | null) => {
      const suffix = sourceId ? `&sourceId=${encodeURIComponent(sourceId)}` : "";
      return absolute(`/api/v1/book-sources/proxy-image?url=${encodeURIComponent(url)}${suffix}`);
    },
  };

  return { books, bookSources };
};
