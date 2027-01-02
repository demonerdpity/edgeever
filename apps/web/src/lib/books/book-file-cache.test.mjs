import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BOOK_MEMORY_CACHE_MAX_ENTRIES,
  clearBookFileCache,
  deleteCachedBookFile,
  getCachedBookDetail,
  getCachedBookCover,
  getCachedBookFile,
  getMemoryCachedBookBytes,
  prefetchBookBinary,
  putCachedBookFile,
  putCachedBookListSnapshot,
  readCachedBookListSnapshot,
} from "./book-file-cache.ts";

const bytesOf = (text) => new Uint8Array([...text].map((char) => char.charCodeAt(0)));

const textOf = (bytes) => [...bytes].map((code) => String.fromCharCode(code)).join("");

test("memory hot cache returns the stored bytes synchronously", async () => {
  const stored = await putCachedBookFile({
    bookId: "memory-hit",
    fileHash: "hash-a",
    bytes: bytesOf("epub-binary"),
  });

  // IndexedDB is unavailable in this test process; the memory tier still fills.
  assert.equal(stored, false);
  assert.equal(textOf(getMemoryCachedBookBytes("memory-hit", "hash-a")), "epub-binary");
  assert.equal(textOf(getMemoryCachedBookBytes("memory-hit")), "epub-binary");
});

test("memory hot cache ignores a book whose file hash changed", async () => {
  await putCachedBookFile({ bookId: "hash-change", fileHash: "hash-old", bytes: bytesOf("old") });

  assert.equal(getMemoryCachedBookBytes("hash-change", "hash-old") !== null, true);
  assert.equal(getMemoryCachedBookBytes("hash-change", "hash-new"), null);
  assert.equal(getMemoryCachedBookBytes("hash-change", "hash-old") !== null, true);
});

test("getCachedBookFile serves the memory tier and misses without a cache", async () => {
  await putCachedBookFile({ bookId: "file-read", fileHash: "hash-file", bytes: bytesOf("file") });

  const cached = await getCachedBookFile("file-read", "hash-file");
  assert.equal(textOf(new Uint8Array(cached)), "file");
  assert.equal(await getCachedBookFile("file-read", "hash-other"), null);
  assert.equal(await getCachedBookFile("never-cached"), null);
});

test("memory hot cache keeps only the most recent books", async () => {
  const bookIds = Array.from({ length: BOOK_MEMORY_CACHE_MAX_ENTRIES + 1 }, (_, index) => `lru-${index}`);
  for (const [index, bookId] of bookIds.entries()) {
    await putCachedBookFile({ bookId, fileHash: "hash", bytes: bytesOf(`book-${index}`) });
  }

  const [evicted, ...kept] = bookIds;
  assert.equal(getMemoryCachedBookBytes(evicted), null);
  for (const bookId of kept) {
    assert.notEqual(getMemoryCachedBookBytes(bookId), null);
  }

  await deleteCachedBookFile("lru-1");
  assert.equal(getMemoryCachedBookBytes("lru-1"), null);
});

test("prefetch shares one network request per book and stores the result", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url) => {
    requested.push(url);
    return new Response(bytesOf("prefetched"), { status: 200 });
  };

  try {
    const book = { id: "prefetch-dedupe", fileHash: "hash-prefetch" };
    await Promise.all([
      prefetchBookBinary(book, "https://example.test/book/file", "token"),
      prefetchBookBinary(book, "https://example.test/book/file", "token"),
    ]);

    assert.deepEqual(requested, ["https://example.test/book/file"]);
    assert.equal(textOf(getMemoryCachedBookBytes(book.id, book.fileHash)), "prefetched");

    // A later hover is served from the warm cache instead of the network.
    await prefetchBookBinary(book, "https://example.test/book/file", "token");
    assert.equal(requested.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    await clearBookFileCache();
  }
});

test("prefetch swallows network failures and retries on the next call", async () => {
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    throw new Error("offline");
  };

  try {
    const book = { id: "prefetch-failure", fileHash: "hash-failure" };
    await prefetchBookBinary(book, "https://example.test/book/file", null);
    await prefetchBookBinary(book, "https://example.test/book/file", null);

    assert.equal(attempts, 2);
    assert.equal(getMemoryCachedBookBytes(book.id), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cover and detail caches degrade to misses without IndexedDB", async () => {
  assert.equal(await getCachedBookCover("https://example.test/api/v1/books/1/cover?v=1"), null);
  assert.equal(await getCachedBookDetail("detail-miss"), null);
});

test("shelf list snapshot round-trips through localStorage and rejects junk", () => {
  assert.equal(readCachedBookListSnapshot(), null);

  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
    },
  };

  try {
    const books = [{ id: "snapshot-1", title: "Snapshot", fileHash: "hash-1" }];
    putCachedBookListSnapshot({ books, collections: ["Tech"] }, 1700000000000);

    assert.deepEqual(readCachedBookListSnapshot(), {
      books,
      collections: ["Tech"],
      savedAt: 1700000000000,
    });

    store.set([...store.keys()][0], "{broken-json");
    assert.equal(readCachedBookListSnapshot(), null);
  } finally {
    delete globalThis.window;
  }
});
