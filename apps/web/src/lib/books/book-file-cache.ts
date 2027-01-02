import type { BookAnnotation, BookRecord } from "@edgeever/shared";

const DATABASE_NAME = "edgeever-book-files";
const DATABASE_VERSION = 2;
const FILES_STORE = "files";
const COVERS_STORE = "covers";
const META_STORE = "meta";
const CACHED_AT_INDEX = "cachedAt";
const CACHE_TIMEOUT_MS = 2_000;

export const BOOK_FILE_CACHE_MAX_ENTRIES = 20;
export const BOOK_COVER_CACHE_MAX_ENTRIES = 200;
export const BOOK_DETAIL_CACHE_MAX_ENTRIES = 60;
export const BOOK_MEMORY_CACHE_MAX_ENTRIES = 8;

export interface CachedBookFileRecord {
  bookId: string;
  fileHash: string;
  bytes: ArrayBuffer;
  cachedAt: number;
}

export interface CachedBookCoverRecord {
  cacheKey: string;
  blob: Blob;
  cachedAt: number;
}

export interface CachedBookDetailRecord {
  bookId: string;
  book: BookRecord;
  annotations: BookAnnotation[];
  cachedAt: number;
}

/**
 * Books opened most recently, kept in memory so switching back to one renders
 * without another IndexedDB read. Readers copy the bytes they transfer.
 */
const memoryBookFiles = new Map<string, { fileHash: string; bytes: Uint8Array<ArrayBuffer> }>();

const setMemoryBookFile = (bookId: string, fileHash: string, bytes: Uint8Array<ArrayBuffer>) => {
  memoryBookFiles.delete(bookId);
  memoryBookFiles.set(bookId, { fileHash, bytes });
  while (memoryBookFiles.size > BOOK_MEMORY_CACHE_MAX_ENTRIES) {
    const oldestKey = memoryBookFiles.keys().next().value;
    if (!oldestKey) break;
    memoryBookFiles.delete(oldestKey);
  }
};

/**
 * Synchronous hot-cache lookup for the bytes already held in memory.
 * Returns `null` when nothing is cached or the cached copy belongs to another file version.
 */
export const getMemoryCachedBookBytes = (
  bookId: string,
  expectedFileHash?: string,
): Uint8Array<ArrayBuffer> | null => {
  if (!bookId) return null;
  const entry = memoryBookFiles.get(bookId);
  if (!entry) return null;
  if (expectedFileHash && entry.fileHash !== expectedFileHash) return null;
  memoryBookFiles.delete(bookId);
  memoryBookFiles.set(bookId, entry);
  return entry.bytes;
};

const requestResult = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener(
      "error",
      () => reject(request.error ?? new Error("IndexedDB request failed.")),
      { once: true },
    );
  });

const transactionDone = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve(), { once: true });
    transaction.addEventListener(
      "abort",
      () => reject(transaction.error ?? new Error("IndexedDB transaction aborted.")),
      { once: true },
    );
    transaction.addEventListener(
      "error",
      () => reject(transaction.error ?? new Error("IndexedDB transaction failed.")),
      { once: true },
    );
  });

const settleWithinTimeout = <T>(promise: Promise<T>, fallback: T): Promise<T> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), CACHE_TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });

const createStore = (db: IDBDatabase, name: string, keyPath: string) => {
  const store = db.createObjectStore(name, { keyPath });
  store.createIndex(CACHED_AT_INDEX, "cachedAt");
};

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable."));
      return;
    }

    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let settled = false;

    // The v1 file store is kept as is; covers and book details are additive.
    request.addEventListener("upgradeneeded", () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FILES_STORE)) createStore(db, FILES_STORE, "bookId");
      if (!db.objectStoreNames.contains(COVERS_STORE)) createStore(db, COVERS_STORE, "cacheKey");
      if (!db.objectStoreNames.contains(META_STORE)) createStore(db, META_STORE, "bookId");
    });

    request.addEventListener(
      "success",
      () => {
        if (settled) {
          request.result.close();
          return;
        }
        settled = true;
        resolve(request.result);
      },
      { once: true },
    );

    request.addEventListener(
      "error",
      () => {
        settled = true;
        reject(request.error ?? new Error("Failed to open book file cache."));
      },
      { once: true },
    );

    request.addEventListener(
      "blocked",
      () => {
        settled = true;
        reject(new Error("Book file cache upgrade is blocked."));
      },
      { once: true },
    );
  });

let databasePromise: Promise<IDBDatabase> | null = null;

const getDatabase = (): Promise<IDBDatabase> => {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is unavailable."));
  }
  databasePromise ??= (async () => {
    try {
      const db = await settleWithinTimeout<IDBDatabase | null>(openDatabase(), null);
      if (!db) throw new Error("Timed out opening book file cache.");
      db.addEventListener("close", () => {
        databasePromise = null;
      });
      return db;
    } catch (error) {
      databasePromise = null;
      throw error;
    }
  })();
  return databasePromise;
};

const toArrayBuffer = (bytes: ArrayBuffer | Uint8Array): ArrayBuffer => {
  if (bytes instanceof ArrayBuffer) return bytes;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
};

const isArrayBuffer = (value: unknown): value is ArrayBuffer =>
  value instanceof ArrayBuffer || Object.prototype.toString.call(value) === "[object ArrayBuffer]";

const toCachedBytes = (value: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer> | null => {
  if (isArrayBuffer(value)) return new Uint8Array(value);
  if (value instanceof Uint8Array) return new Uint8Array(toArrayBuffer(value));
  return null;
};

const evictLeastRecentlyUsed = async (
  db: IDBDatabase,
  storeName: string,
  maxEntries: number,
): Promise<void> => {
  const countTx = db.transaction(storeName, "readonly");
  const count = await requestResult(countTx.objectStore(storeName).count());
  await transactionDone(countTx);

  const overflow = count - maxEntries;
  if (overflow <= 0) return;

  const evictTx = db.transaction(storeName, "readwrite");
  const cursorReq = evictTx.objectStore(storeName).index(CACHED_AT_INDEX).openCursor();
  let removed = 0;
  cursorReq.addEventListener("success", () => {
    const cursor = cursorReq.result;
    if (!cursor || removed >= overflow) return;
    cursor.delete();
    removed += 1;
    cursor.continue();
  });
  await transactionDone(evictTx);
};

/**
 * Reads a cached book binary (memory hot cache first, then IndexedDB) and touches its LRU timestamp.
 * Silently returns `null` when IndexedDB is unavailable or the hash does not match.
 */
export const getCachedBookFile = async (
  bookId: string,
  expectedFileHash?: string,
): Promise<ArrayBuffer | null> => {
  if (!bookId) return null;

  const memoryBytes = getMemoryCachedBookBytes(bookId, expectedFileHash);
  if (memoryBytes) return memoryBytes.buffer;

  if (typeof indexedDB === "undefined") return null;

  const readRecord = async (): Promise<ArrayBuffer | null> => {
    try {
      const db = await getDatabase();
      const tx = db.transaction(FILES_STORE, "readonly");
      const record = (await requestResult(tx.objectStore(FILES_STORE).get(bookId))) as
        | CachedBookFileRecord
        | undefined;
      await transactionDone(tx);

      if (!record || !record.bytes) return null;
      if (expectedFileHash && record.fileHash !== expectedFileHash) return null;
      const bytes = toCachedBytes(record.bytes);
      if (!bytes) return null;

      setMemoryBookFile(bookId, record.fileHash, bytes);

      // Best-effort LRU timestamp touch.
      const touchTx = db.transaction(FILES_STORE, "readwrite");
      touchTx.objectStore(FILES_STORE).put({
        ...record,
        cachedAt: Date.now(),
      } satisfies CachedBookFileRecord);
      transactionDone(touchTx).catch(() => {});

      return bytes.buffer;
    } catch {
      return null;
    }
  };

  return settleWithinTimeout(readRecord(), null);
};

/**
 * Stores a book binary in the memory hot cache and IndexedDB (evicting past 20 books).
 * Silently returns `false` when IndexedDB is unavailable or storage fails.
 */
export const putCachedBookFile = async (entry: {
  bookId: string;
  fileHash: string;
  bytes: ArrayBuffer | Uint8Array;
}): Promise<boolean> => {
  if (!entry.bookId) return false;
  const buffer = toArrayBuffer(entry.bytes);
  setMemoryBookFile(entry.bookId, entry.fileHash, new Uint8Array(buffer));
  if (typeof indexedDB === "undefined") return false;

  const writeRecord = async (): Promise<boolean> => {
    try {
      const db = await getDatabase();
      const tx = db.transaction(FILES_STORE, "readwrite");
      tx.objectStore(FILES_STORE).put({
        bookId: entry.bookId,
        fileHash: entry.fileHash,
        bytes: buffer,
        cachedAt: Date.now(),
      } satisfies CachedBookFileRecord);
      await transactionDone(tx);
      await evictLeastRecentlyUsed(db, FILES_STORE, BOOK_FILE_CACHE_MAX_ENTRIES);
      return true;
    } catch {
      return false;
    }
  };

  return settleWithinTimeout(writeRecord(), false);
};

/** Reads a cached shelf cover by its versioned cache key. Returns `null` on miss. */
export const getCachedBookCover = async (cacheKey: string): Promise<Blob | null> => {
  if (!cacheKey || typeof indexedDB === "undefined") return null;

  const readRecord = async (): Promise<Blob | null> => {
    try {
      const db = await getDatabase();
      const tx = db.transaction(COVERS_STORE, "readonly");
      const record = (await requestResult(tx.objectStore(COVERS_STORE).get(cacheKey))) as
        | CachedBookCoverRecord
        | undefined;
      await transactionDone(tx);
      if (!record?.blob) return null;

      const touchTx = db.transaction(COVERS_STORE, "readwrite");
      touchTx.objectStore(COVERS_STORE).put({ ...record, cachedAt: Date.now() } satisfies CachedBookCoverRecord);
      transactionDone(touchTx).catch(() => {});
      return record.blob;
    } catch {
      return null;
    }
  };

  return settleWithinTimeout(readRecord(), null);
};

/** Persists a shelf cover so a restart can paint it without touching the network. */
export const putCachedBookCover = async (cacheKey: string, blob: Blob): Promise<boolean> => {
  if (!cacheKey || !blob || typeof indexedDB === "undefined") return false;

  const writeRecord = async (): Promise<boolean> => {
    try {
      const db = await getDatabase();
      const tx = db.transaction(COVERS_STORE, "readwrite");
      tx.objectStore(COVERS_STORE).put({ cacheKey, blob, cachedAt: Date.now() } satisfies CachedBookCoverRecord);
      await transactionDone(tx);
      await evictLeastRecentlyUsed(db, COVERS_STORE, BOOK_COVER_CACHE_MAX_ENTRIES);
      return true;
    } catch {
      return false;
    }
  };

  return settleWithinTimeout(writeRecord(), false);
};

/** Reads the persisted book metadata and its annotations. Returns `null` on miss. */
export const getCachedBookDetail = async (
  bookId: string,
): Promise<{ book: BookRecord; annotations: BookAnnotation[] } | null> => {
  if (!bookId || typeof indexedDB === "undefined") return null;

  const readRecord = async () => {
    try {
      const db = await getDatabase();
      const tx = db.transaction(META_STORE, "readonly");
      const record = (await requestResult(tx.objectStore(META_STORE).get(bookId))) as
        | CachedBookDetailRecord
        | undefined;
      await transactionDone(tx);
      if (!record?.book) return null;

      const touchTx = db.transaction(META_STORE, "readwrite");
      touchTx.objectStore(META_STORE).put({ ...record, cachedAt: Date.now() } satisfies CachedBookDetailRecord);
      transactionDone(touchTx).catch(() => {});
      return { book: record.book, annotations: record.annotations ?? [] };
    } catch {
      return null;
    }
  };

  return settleWithinTimeout(readRecord(), null);
};

/** Persists one book's metadata and annotations so the next open renders instantly. */
export const putCachedBookDetail = async (
  bookId: string,
  detail: { book: BookRecord; annotations: BookAnnotation[] },
): Promise<boolean> => {
  if (!bookId || !detail?.book || typeof indexedDB === "undefined") return false;

  const writeRecord = async (): Promise<boolean> => {
    try {
      const db = await getDatabase();
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).put({
        bookId,
        book: detail.book,
        annotations: detail.annotations ?? [],
        cachedAt: Date.now(),
      } satisfies CachedBookDetailRecord);
      await transactionDone(tx);
      await evictLeastRecentlyUsed(db, META_STORE, BOOK_DETAIL_CACHE_MAX_ENTRIES);
      return true;
    } catch {
      return false;
    }
  };

  return settleWithinTimeout(writeRecord(), false);
};

const inFlightPrefetches = new Map<string, Promise<void>>();

/**
 * Warms the binary cache for a book the user is likely to open (shelf hover).
 * Cached copies short-circuit, repeat calls share one request, and failures stay silent.
 */
export const prefetchBookBinary = (
  book: Pick<BookRecord, "id" | "fileHash">,
  fetchUrl: string,
  token?: string | null,
): Promise<void> => {
  if (!book?.id || !fetchUrl) return Promise.resolve();
  if (getMemoryCachedBookBytes(book.id, book.fileHash)) return Promise.resolve();

  const existing = inFlightPrefetches.get(book.id);
  if (existing) return existing;

  const task = (async () => {
    const cached = await getCachedBookFile(book.id, book.fileHash);
    if (cached) return;

    const response = await fetch(fetchUrl, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) return;
    const buffer = await response.arrayBuffer();
    await putCachedBookFile({ bookId: book.id, fileHash: book.fileHash, bytes: buffer });
  })()
    .catch(() => {
      // Prefetching is best effort and must never disturb the shelf.
    })
    .finally(() => {
      inFlightPrefetches.delete(book.id);
    });

  inFlightPrefetches.set(book.id, task);
  return task;
};

/** Removes a single cached book file. Silently ignores storage errors. */
export const deleteCachedBookFile = async (bookId: string): Promise<void> => {
  if (!bookId) return;
  memoryBookFiles.delete(bookId);
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await getDatabase();
    const tx = db.transaction(FILES_STORE, "readwrite");
    tx.objectStore(FILES_STORE).delete(bookId);
    await transactionDone(tx);
  } catch {
    // Best-effort cleanup.
  }
};

/** Clears all cached book binaries. Silently ignores storage errors. */
export const clearBookFileCache = async (): Promise<void> => {
  memoryBookFiles.clear();
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await getDatabase();
    const tx = db.transaction(FILES_STORE, "readwrite");
    tx.objectStore(FILES_STORE).clear();
    await transactionDone(tx);
  } catch {
    // Best-effort cleanup.
  }
};

const LIST_SNAPSHOT_STORAGE_KEY = "edgeever.bookshelf.list-snapshot.v1";

export type CachedBookListSnapshot = {
  books: BookRecord[];
  collections: string[];
  savedAt: number;
};

/**
 * The shelf list painted last time, so a restart shows covers and titles before the
 * network replies. `null` when nothing usable is stored or storage is unreachable.
 */
export const readCachedBookListSnapshot = (): CachedBookListSnapshot | null => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LIST_SNAPSHOT_STORAGE_KEY) ?? "null") as CachedBookListSnapshot | null;
    return Array.isArray(parsed?.books) && Array.isArray(parsed.collections) && typeof parsed.savedAt === "number" ? parsed : null;
  } catch {
    return null;
  }
};

/** Persists the default shelf list; `savedAt` is the server response time it belongs to. */
export const putCachedBookListSnapshot = (
  data: { books: BookRecord[]; collections: string[] },
  savedAt: number,
): void => {
  try {
    window.localStorage.setItem(
      LIST_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({ books: data.books, collections: data.collections, savedAt }),
    );
  } catch {
    // Ignore storage errors in restricted environments.
  }
};
