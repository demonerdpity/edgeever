const DATABASE_NAME = "edgeever-book-files";
const DATABASE_VERSION = 1;
const STORE_NAME = "files";
const CACHED_AT_INDEX = "cachedAt";
const CACHE_TIMEOUT_MS = 2_000;

export const BOOK_FILE_CACHE_MAX_ENTRIES = 20;

export interface CachedBookFileRecord {
  bookId: string;
  fileHash: string;
  bytes: ArrayBuffer;
  cachedAt: number;
}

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

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable."));
      return;
    }

    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let settled = false;

    request.addEventListener("upgradeneeded", () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "bookId" });
        store.createIndex(CACHED_AT_INDEX, "cachedAt");
      }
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

const evictLeastRecentlyUsed = async (db: IDBDatabase): Promise<void> => {
  const countTx = db.transaction(STORE_NAME, "readonly");
  const count = await requestResult(countTx.objectStore(STORE_NAME).count());
  await transactionDone(countTx);

  const overflow = count - BOOK_FILE_CACHE_MAX_ENTRIES;
  if (overflow <= 0) return;

  const evictTx = db.transaction(STORE_NAME, "readwrite");
  const cursorReq = evictTx.objectStore(STORE_NAME).index(CACHED_AT_INDEX).openCursor();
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
 * Reads a cached book binary from IndexedDB and touches its LRU timestamp.
 * Silently returns `null` when IndexedDB is unavailable or the hash does not match.
 */
export const getCachedBookFile = async (
  bookId: string,
  expectedFileHash?: string,
): Promise<ArrayBuffer | null> => {
  if (!bookId || typeof indexedDB === "undefined") return null;

  const readRecord = async (): Promise<ArrayBuffer | null> => {
    try {
      const db = await getDatabase();
      const tx = db.transaction(STORE_NAME, "readonly");
      const record = (await requestResult(tx.objectStore(STORE_NAME).get(bookId))) as
        | CachedBookFileRecord
        | undefined;
      await transactionDone(tx);

      if (!record || !record.bytes) return null;
      const isArrayBuffer =
        record.bytes instanceof ArrayBuffer ||
        Object.prototype.toString.call(record.bytes) === "[object ArrayBuffer]";
      if (!isArrayBuffer) return null;
      if (expectedFileHash && record.fileHash !== expectedFileHash) return null;

      // Best-effort LRU timestamp touch.
      const touchTx = db.transaction(STORE_NAME, "readwrite");
      touchTx.objectStore(STORE_NAME).put({
        ...record,
        cachedAt: Date.now(),
      } satisfies CachedBookFileRecord);
      transactionDone(touchTx).catch(() => {});

      return record.bytes;
    } catch {
      return null;
    }
  };

  return settleWithinTimeout(readRecord(), null);
};

/**
 * Stores a book binary in IndexedDB and evicts oldest entries past 20 books.
 * Silently returns `false` when IndexedDB is unavailable or storage fails.
 */
export const putCachedBookFile = async (entry: {
  bookId: string;
  fileHash: string;
  bytes: ArrayBuffer | Uint8Array;
}): Promise<boolean> => {
  if (!entry.bookId || typeof indexedDB === "undefined") return false;

  const writeRecord = async (): Promise<boolean> => {
    try {
      const db = await getDatabase();
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({
        bookId: entry.bookId,
        fileHash: entry.fileHash,
        bytes: toArrayBuffer(entry.bytes),
        cachedAt: Date.now(),
      } satisfies CachedBookFileRecord);
      await transactionDone(tx);
      await evictLeastRecentlyUsed(db);
      return true;
    } catch {
      return false;
    }
  };

  return settleWithinTimeout(writeRecord(), false);
};

/** Removes a single cached book file. Silently ignores storage errors. */
export const deleteCachedBookFile = async (bookId: string): Promise<void> => {
  if (!bookId || typeof indexedDB === "undefined") return;
  try {
    const db = await getDatabase();
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(bookId);
    await transactionDone(tx);
  } catch {
    // Best-effort cleanup.
  }
};

/** Clears all cached book binaries. Silently ignores storage errors. */
export const clearBookFileCache = async (): Promise<void> => {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await getDatabase();
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    await transactionDone(tx);
  } catch {
    // Best-effort cleanup.
  }
};
