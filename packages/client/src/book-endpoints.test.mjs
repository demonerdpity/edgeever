import { describe, expect, test } from "bun:test";
import { createEdgeEverClient } from "./index.ts";

const createRecorder = () => {
  const calls = [];
  const client = createEdgeEverClient({
    baseUrl: "https://notes.example/",
    fetch: async (input, init = {}) => {
      calls.push({
        url: new URL(input),
        method: init.method ?? "GET",
        body: init.body,
      });
      return new Response(JSON.stringify({ books: [], collections: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  return { client, calls };
};

describe("bookshelf client endpoints", () => {
  test("lists books with encoded filters", async () => {
    const { client, calls } = createRecorder();

    await client.listBooks({ status: "want", format: "epub", collection: "Sci Fi", q: "dune & sons" });
    await client.listBooks();

    expect(calls[0].url.pathname).toBe("/api/v1/books");
    expect(calls[0].url.searchParams.get("collection")).toBe("Sci Fi");
    expect(calls[0].url.searchParams.get("q")).toBe("dune & sons");
    expect(calls[0].url.searchParams.get("status")).toBe("want");
    expect(calls[0].url.searchParams.get("format")).toBe("epub");
    expect(calls[1].url.search).toBe("");
  });

  test("uploads a book as multipart form data and keeps the file name", async () => {
    const { client, calls } = createRecorder();
    const file = new File(["epub"], "novel.epub", { type: "application/epub+zip" });

    await client.uploadBook(file, { title: "Novel", collectionName: "Fiction", status: "reading" });
    await client.uploadBook(new Blob(["pdf"], { type: "application/pdf" }));

    expect(calls[0].method).toBe("POST");
    expect(calls[0].url.pathname).toBe("/api/v1/books/upload");
    const form = calls[0].body;
    expect(form.get("file").name).toBe("novel.epub");
    expect(form.get("title")).toBe("Novel");
    expect(form.get("collectionName")).toBe("Fiction");
    expect(form.get("status")).toBe("reading");
    expect(calls[1].body.get("file").name).toBe("book.pdf");
  });

  test("updates metadata, annotations, and builds absolute file URLs", async () => {
    const { client, calls } = createRecorder();

    await client.updateBook("book_1", { title: "Renamed", progressPercent: 12 });
    await client.updateBookAnnotation("book_1", "note 1", { note: "Thought" });
    await client.deleteBookAnnotation("book_1", "note 1");

    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].url.pathname).toBe("/api/v1/books/book_1");
    expect(JSON.parse(calls[0].body)).toEqual({ title: "Renamed", progressPercent: 12 });
    expect(calls[1].url.pathname).toBe("/api/v1/books/book_1/annotations/note%201");
    expect(calls[2].method).toBe("DELETE");
    expect(client.getBookFileUrl("book/1")).toBe("https://notes.example/api/v1/books/book%2F1/file");
    expect(client.getBookCoverUrl("book_1")).toBe("https://notes.example/api/v1/books/book_1/cover");
  });

  test("browses sources and proxies covers through the instance", async () => {
    const { client, calls } = createRecorder();

    await client.browseBookSource("builtin-gutenberg", { q: "moby dick", url: "https://www.gutenberg.org/ebooks/search.opds/?query=moby" });
    await client.importLegadoSources('{"bookSourceName":"x"}');
    await client.scrapeWebBook({ url: "https://docs.example/book/", title: "Docs" });

    expect(calls[0].url.pathname).toBe("/api/v1/book-sources/builtin-gutenberg/browse");
    expect(calls[0].url.searchParams.get("q")).toBe("moby dick");
    expect(calls[1].url.pathname).toBe("/api/v1/book-sources/import-legado");
    expect(JSON.parse(calls[1].body)).toEqual({ input: '{"bookSourceName":"x"}' });
    expect(calls[2].url.pathname).toBe("/api/v1/book-sources/scrape-webbook");
    expect(client.getBookSourceProxyImageUrl("https://cdn.example/a b.jpg", "builtin-gutenberg"))
      .toBe("https://notes.example/api/v1/book-sources/proxy-image?url=https%3A%2F%2Fcdn.example%2Fa%20b.jpg&sourceId=builtin-gutenberg");
    expect(client.getBookSourceProxyImageUrl("https://cdn.example/a.jpg"))
      .toBe("https://notes.example/api/v1/book-sources/proxy-image?url=https%3A%2F%2Fcdn.example%2Fa.jpg");
  });

  test("exposes books and bookSources as namespaces next to the flat methods", () => {
    const { client } = createRecorder();

    expect(client.books.listBooks).toBe(client.listBooks);
    expect(client.bookSources.listBookSources).toBe(client.listBookSources);
  });
});
