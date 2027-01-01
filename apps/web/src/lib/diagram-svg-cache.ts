// Two-tier SVG cache for Mermaid/D2 diagrams. A long note re-renders every
// diagram it shows; the L1 map makes returning to a note (or re-mounting a
// block) paint instantly with zero layout jump, and the IndexedDB tier keeps
// those SVGs across reloads so Mermaid/ELK only ever runs once per source.
// v3: the fast worker renderer emits pure SVG <text> (no <foreignObject>), so
// older cached markup is refreshed instead of reused.
export const DIAGRAM_SVG_CACHE_VERSION = "v3";

// L1: synchronous, so a node view can read it while building its first state.
export const DIAGRAM_SVG_MEMORY_CACHE_LIMIT = 400;

// L2: persisted, and the only tier that survives a reload.
export const DIAGRAM_SVG_PERSISTED_CACHE_LIMIT = 600;
export const DIAGRAM_SVG_PERSISTED_EVICT_COUNT = 100;

// Another tab holding an older version open can leave the upgrade blocked, and
// a wedged transaction never settles. Neither may hold a diagram render, so
// every storage step gives up after this and falls back to the memory tier.
export const DIAGRAM_CACHE_TIMEOUT_MS = 1_500;

const DATABASE_NAME = "edgeever-diagram-svg-cache";
const DATABASE_VERSION = 1;
const STORE_NAME = "svgs";
const TIMESTAMP_INDEX = "ts";

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export interface DiagramCacheKeyInput {
  language: string;
  /** `auto` and the explicit zinc themes draw with different palettes, so both are part of the key. */
  mermaidThemePreference?: string;
  mermaidTheme: string;
  appPalette: string;
  resolvedTheme: string;
  source: string;
}

// Two 32-bit FNV-1a passes with different seeds: enough to make an accidental
// collision between two diagrams in one note effectively impossible, while
// keeping the key short instead of hashing in the whole diagram source.
const fnv1a = (text: string, seed: number): number => {
  let hash = seed;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return hash >>> 0;
};

export const buildDiagramCacheKey = ({
  language,
  mermaidThemePreference = "auto",
  mermaidTheme,
  appPalette,
  resolvedTheme,
  source,
}: DiagramCacheKeyInput): string => {
  // Windows notes arrive with CRLF; the diagram is identical either way, so
  // normalize before hashing to keep one entry per diagram.
  const normalized = source.replace(/\r\n?/g, "\n").trim();
  const primary = fnv1a(normalized, FNV_OFFSET_BASIS).toString(16);
  const secondary = fnv1a(normalized, FNV_OFFSET_BASIS ^ FNV_PRIME).toString(16);
  return `${DIAGRAM_SVG_CACHE_VERSION}:${language}:${mermaidThemePreference}:${mermaidTheme}:${appPalette}:${resolvedTheme}:${normalized.length}:${primary}_${secondary}`;
};

const isRenderableSvg = (svg: string | null | undefined): svg is string =>
  typeof svg === "string" && svg.includes("<svg");

const memoryCache = new Map<string, string>();

const rememberInMemory = (key: string, svg: string) => {
  // Re-inserting moves the entry to the end of the Map, which is what makes
  // evicting the first key an LRU and not a FIFO.
  memoryCache.delete(key);
  memoryCache.set(key, svg);
  if (memoryCache.size <= DIAGRAM_SVG_MEMORY_CACHE_LIMIT) return;
  const oldest = memoryCache.keys().next().value;
  if (oldest !== undefined) memoryCache.delete(oldest);
};

/** Synchronous L1 read: a cache hit here is what lets a block paint its SVG in the first frame. */
export const getCachedDiagramSvgSync = (key: string): string | null => {
  const cached = memoryCache.get(key);
  if (cached === undefined) return null;
  rememberInMemory(key, cached);
  return cached;
};

type PersistedSvg = { key: string; svg: string; ts: number };

const requestResult = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.addEventListener("success", () => resolve(request.result), { once: true });
  request.addEventListener("error", () => reject(request.error ?? new Error("IndexedDB request failed.")), { once: true });
});

const transactionDone = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
  transaction.addEventListener("complete", () => resolve(), { once: true });
  transaction.addEventListener("abort", () => reject(transaction.error ?? new Error("IndexedDB transaction was aborted.")), { once: true });
  transaction.addEventListener("error", () => reject(transaction.error ?? new Error("IndexedDB transaction failed.")), { once: true });
});

// Resolves with `onTimeout()` instead of waiting forever when the promise has
// not settled within the cache timeout. A rejection resolves the same way: the
// caller only needs to know that storage did not answer in time.
const settleWithinCacheTimeout = <T>(promise: Promise<T>, onTimeout: () => T): Promise<T> => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(onTimeout()), DIAGRAM_CACHE_TIMEOUT_MS);
  promise.then(
    (value) => {
      clearTimeout(timer);
      resolve(value);
    },
    () => {
      clearTimeout(timer);
      resolve(onTimeout());
    },
  );
});

const openDatabase = () => new Promise<IDBDatabase>((resolve, reject) => {
  // Private windows and non-browser hosts have no IndexedDB at all.
  if (typeof indexedDB === "undefined") {
    reject(new Error("IndexedDB is unavailable."));
    return;
  }
  const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
  let settled = false;
  request.addEventListener("upgradeneeded", () => {
    const database = request.result;
    if (database.objectStoreNames.contains(STORE_NAME)) return;
    database.createObjectStore(STORE_NAME, { keyPath: "key" }).createIndex(TIMESTAMP_INDEX, "ts");
  });
  request.addEventListener("success", () => {
    // A connection that arrives after we gave up would hold the version open.
    if (settled) {
      request.result.close();
      return;
    }
    settled = true;
    resolve(request.result);
  }, { once: true });
  request.addEventListener("error", () => {
    settled = true;
    reject(request.error ?? new Error("Diagram cache is unavailable."));
  }, { once: true });
  // Another tab still running an older version keeps the upgrade waiting. The
  // memory tier can serve this session, so stop waiting on the upgrade.
  request.addEventListener("blocked", () => {
    settled = true;
    reject(new Error("Diagram cache upgrade is blocked by another tab."));
  }, { once: true });
});

let databasePromise: Promise<IDBDatabase> | null = null;

const getDatabase = () => {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB is unavailable."));
  databasePromise ??= (async () => {
    try {
      const database = await settleWithinCacheTimeout<IDBDatabase | null>(openDatabase(), () => null);
      if (database !== null) return database;
      throw new Error("Timed out opening the diagram cache.");
    } catch (error) {
      // A failed, blocked or timed-out open must not poison the tier for the
      // rest of the session.
      databasePromise = null;
      throw error;
    }
  })();
  return databasePromise;
};

const evictPersistedSvgs = async (database: IDBDatabase) => {
  const countTransaction = database.transaction(STORE_NAME, "readonly");
  const count = await requestResult(countTransaction.objectStore(STORE_NAME).count());
  await transactionDone(countTransaction);
  if (count <= DIAGRAM_SVG_PERSISTED_CACHE_LIMIT) return;

  const transaction = database.transaction(STORE_NAME, "readwrite");
  const request = transaction.objectStore(STORE_NAME).index(TIMESTAMP_INDEX).openCursor();
  let removed = 0;
  request.addEventListener("success", () => {
    const cursor = request.result;
    if (!cursor || removed >= DIAGRAM_SVG_PERSISTED_EVICT_COUNT) return;
    cursor.delete();
    removed += 1;
    cursor.continue();
  });
  await transactionDone(transaction);
};

const writePersistedSvg = async (key: string, svg: string) => {
  const database = await getDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  transaction.objectStore(STORE_NAME).put({ key, svg, ts: Date.now() } satisfies PersistedSvg);
  await transactionDone(transaction);
  await evictPersistedSvgs(database);
};

/** Writes L1 immediately and L2 in the background. Only real SVG markup is cached, never an error state. */
export const setCachedDiagramSvg = (key: string, svg: string): void => {
  if (!isRenderableSvg(svg)) return;
  rememberInMemory(key, svg);
  writePersistedSvg(key, svg).catch(() => {
    // Persistence is best effort: without it the cache simply stops at L1.
  });
};

/** L1 first, then IndexedDB. Resolves to null instead of throwing when storage is unavailable. */
export const getCachedDiagramSvg = async (key: string): Promise<string | null> => {
  const cached = getCachedDiagramSvgSync(key);
  if (cached !== null) return cached;

  const readPersistedSvg = async (): Promise<string | null> => {
    try {
      const database = await getDatabase();
      const transaction = database.transaction(STORE_NAME, "readonly");
      const record = await requestResult(transaction.objectStore(STORE_NAME).get(key)) as PersistedSvg | undefined;
      await transactionDone(transaction);
      if (!record || !isRenderableSvg(record.svg)) return null;
      rememberInMemory(key, record.svg);
      return record.svg;
    } catch {
      return null;
    }
  };

  // A stuck transaction must not keep the caller waiting: the diagram renders
  // instead, and the next read tries a fresh connection.
  return settleWithinCacheTimeout<string | null>(readPersistedSvg(), () => {
    databasePromise = null;
    return null;
  });
};

/** Drops the in-memory tier (and the database handle) so a test can exercise the L2 path from a clean slate. */
export const resetDiagramSvgCacheForTests = (): void => {
  memoryCache.clear();
  databasePromise = null;
};
