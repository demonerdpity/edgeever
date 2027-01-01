import { beforeEach, describe, expect, jest, test } from "bun:test";
import {
  DIAGRAM_CACHE_TIMEOUT_MS,
  DIAGRAM_SVG_MEMORY_CACHE_LIMIT,
  DIAGRAM_SVG_PERSISTED_CACHE_LIMIT,
  buildDiagramCacheKey,
  getCachedDiagramSvg,
  getCachedDiagramSvgSync,
  resetDiagramSvgCacheForTests,
  setCachedDiagramSvg,
} from "./diagram-svg-cache.ts";

const SVG = '<svg viewBox="0 0 10 10"><rect width="10" height="10" /></svg>';

const createEventSource = () => {
  const listeners = new Map();
  return {
    addEventListener(type, handler, options) {
      const list = listeners.get(type) ?? [];
      list.push({ handler, once: Boolean(options && options.once) });
      listeners.set(type, list);
    },
    emit(type) {
      const list = listeners.get(type) ?? [];
      listeners.set(type, list.filter((entry) => !entry.once));
      for (const entry of list) entry.handler({ type });
    },
  };
};

// Just enough IndexedDB for the cache: open/upgrade, put/get/count, and a ts
// cursor, with every request delivered asynchronously like the real thing.
const createFakeIndexedDb = () => {
  const databases = new Map();

  const createStoreFacade = (store, operations) => {
    const schedule = (run) => {
      const request = { ...createEventSource(), result: undefined, error: null };
      operations.push(() => {
        try {
          request.result = run();
          request.emit("success");
        } catch (error) {
          request.error = error;
          request.emit("error");
        }
      });
      return request;
    };

    return {
      count: () => schedule(() => store.records.size),
      get: (key) => schedule(() => store.records.get(key)),
      put: (value) => schedule(() => {
        store.records.set(value.key, value);
        return value.key;
      }),
      delete: (key) => schedule(() => {
        store.records.delete(key);
        return undefined;
      }),
      index: () => ({
        openCursor: () => {
          const request = { ...createEventSource(), result: null, error: null };
          operations.push(() => {
            const entries = [...store.records.values()].sort((left, right) => left.ts - right.ts);
            let position = 0;
            const emitCurrent = () => {
              const entry = entries[position];
              request.result = entry
                ? {
                    value: entry,
                    delete: () => store.records.delete(entry.key),
                    continue: () => {
                      position += 1;
                      emitCurrent();
                    },
                  }
                : null;
              request.emit("success");
            };
            emitCurrent();
          });
          return request;
        },
      }),
    };
  };

  const createDatabase = (name) => {
    const stores = new Map();
    return {
      name,
      stores,
      objectStoreNames: { contains: (storeName) => stores.has(storeName) },
      createObjectStore(storeName, options) {
        const store = { keyPath: options && options.keyPath, records: new Map() };
        stores.set(storeName, store);
        return {
          createIndex: () => ({ name: "index" }),
          store,
        };
      },
      transaction(storeName) {
        const store = stores.get(storeName);
        const operations = [];
        const transaction = {
          ...createEventSource(),
          objectStore: () => createStoreFacade(store, operations),
        };
        queueMicrotask(() => {
          for (const operation of operations) operation();
          // Completing one hop later lets an `await`ed request attach its
          // completion listener before the transaction reports "complete".
          queueMicrotask(() => transaction.emit("complete"));
        });
        return transaction;
      },
    };
  };

  return {
    databases,
    records(storeName) {
      for (const entry of databases.values()) {
        const store = entry.database.stores.get(storeName);
        if (store) return store.records;
      }
      return null;
    },
    open(name, version) {
      const request = { ...createEventSource(), result: undefined, error: null };
      queueMicrotask(() => {
        let entry = databases.get(name);
        const isNew = !entry;
        if (!entry) {
          entry = { version: 0, database: createDatabase(name) };
          databases.set(name, entry);
        }
        request.result = entry.database;
        if (isNew || entry.version < version) {
          entry.version = version;
          request.emit("upgradeneeded");
        }
        request.emit("success");
      });
      return request;
    },
  };
};

const settle = async () => {
  for (let index = 0; index < 200; index += 1) await Promise.resolve();
};

const keyFor = (source, rest = {}) => buildDiagramCacheKey({
  language: "mermaid",
  mermaidTheme: "claude-warm",
  appPalette: "claude-warm",
  resolvedTheme: "light",
  source,
  ...rest,
});

beforeEach(() => {
  resetDiagramSvgCacheForTests();
  delete globalThis.indexedDB;
});

describe("diagram SVG cache key", () => {
  test("is a short, versioned, deterministic key", () => {
    const source = "graph TD\n  A[Client] --> B[API]";
    const key = keyFor(source);

    expect(key.startsWith("v3:mermaid:auto:claude-warm:claude-warm:light:")).toBe(true);
    expect(key.endsWith(`:${source.length}:`)).toBe(false);
    expect(key).toBe(keyFor(source));
    expect(key.length).toBeLessThan(120);
    expect(key).toContain(`:${source.length}:`);
  });

  test("changes whenever the source, the theme or the palette changes", () => {
    const source = "graph TD\n  A --> B";
    const base = keyFor(source);

    expect(keyFor(`${source}\n  B --> C`)).not.toBe(base);
    expect(keyFor(source, { mermaidTheme: "zinc-dark" })).not.toBe(base);
    // `auto` and an explicit theme may resolve to the same zinc name yet draw with different palettes.
    expect(keyFor(source, { mermaidThemePreference: "zinc-light" })).not.toBe(base);
    expect(keyFor(source, { appPalette: "linear-slate" })).not.toBe(base);
    expect(keyFor(source, { resolvedTheme: "dark" })).not.toBe(base);
    expect(keyFor(source, { language: "d2" })).not.toBe(base);
  });

  test("gives the same key to a note saved with CRLF line endings", () => {
    expect(keyFor("graph TD\r\n  A --> B")).toBe(keyFor("graph TD\n  A --> B"));
  });
});

describe("diagram SVG cache", () => {
  test("serves a warm entry synchronously", () => {
    const key = keyFor("graph TD\n  A --> B");
    expect(getCachedDiagramSvgSync(key)).toBeNull();

    setCachedDiagramSvg(key, SVG);
    expect(getCachedDiagramSvgSync(key)).toBe(SVG);
  });

  test("never caches an empty or non-SVG payload", () => {
    const key = keyFor("graph TD\n  A --> B");
    setCachedDiagramSvg(key, "");
    setCachedDiagramSvg(key, "Syntax error in text");

    expect(getCachedDiagramSvgSync(key)).toBeNull();
  });

  test("keeps the memory tier bounded", () => {
    for (let index = 0; index < DIAGRAM_SVG_MEMORY_CACHE_LIMIT; index += 1) {
      setCachedDiagramSvg(keyFor(`graph TD\n  A${index} --> B`), SVG);
    }
    const first = keyFor("graph TD\n  A0 --> B");
    // Reading keeps the entry fresh, so the next write must evict something else.
    expect(getCachedDiagramSvgSync(first)).toBe(SVG);

    setCachedDiagramSvg(keyFor("graph TD\n  Anew --> B"), SVG);

    expect(getCachedDiagramSvgSync(first)).toBe(SVG);
    expect(getCachedDiagramSvgSync(keyFor("graph TD\n  A1 --> B"))).toBeNull();
  });

  test("falls back to the memory tier when IndexedDB is unavailable", async () => {
    const key = keyFor("graph TD\n  A --> B");
    expect(await getCachedDiagramSvg(key)).toBeNull();

    setCachedDiagramSvg(key, SVG);
    await settle();
    expect(await getCachedDiagramSvg(key)).toBe(SVG);
  });

  test("reads a persisted entry back after the memory tier is gone", async () => {
    globalThis.indexedDB = createFakeIndexedDb();
    const key = keyFor("graph TD\n  A --> B");

    setCachedDiagramSvg(key, SVG);
    await settle();
    resetDiagramSvgCacheForTests();
    expect(getCachedDiagramSvgSync(key)).toBeNull();

    expect(await getCachedDiagramSvg(key)).toBe(SVG);
    // The L2 hit backfills L1, so the next mount paints synchronously.
    expect(getCachedDiagramSvgSync(key)).toBe(SVG);
  });

  test("gives up on a blocked upgrade instead of waiting on another tab", async () => {
    const fakeIndexedDb = createFakeIndexedDb();
    const openNormally = fakeIndexedDb.open;
    fakeIndexedDb.open = () => {
      const request = { ...createEventSource(), result: undefined, error: null };
      queueMicrotask(() => request.emit("blocked"));
      return request;
    };
    globalThis.indexedDB = fakeIndexedDb;
    const key = keyFor("graph TD\n  A --> B");

    expect(await getCachedDiagramSvg(key)).toBeNull();

    // The other tab closes: the tier must recover without a page reload.
    fakeIndexedDb.open = openNormally;
    setCachedDiagramSvg(key, SVG);
    await settle();
    resetDiagramSvgCacheForTests();
    expect(getCachedDiagramSvgSync(key)).toBeNull();
    expect(await getCachedDiagramSvg(key)).toBe(SVG);
  });

  test("gives up on an open that never answers", async () => {
    jest.useFakeTimers();
    try {
      globalThis.indexedDB = { open: () => ({ ...createEventSource(), result: undefined, error: null }) };
      const pending = getCachedDiagramSvg(keyFor("graph TD\n  A --> B"));
      await settle();
      jest.advanceTimersByTime(DIAGRAM_CACHE_TIMEOUT_MS);
      await settle();
      expect(await pending).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test("evicts the oldest persisted entries past the limit", async () => {
    const fakeIndexedDb = createFakeIndexedDb();
    globalThis.indexedDB = fakeIndexedDb;

    // Seed one over the limit, oldest first.
    setCachedDiagramSvg(keyFor("graph TD\n  A0 --> B"), SVG);
    await settle();
    const records = fakeIndexedDb.records("svgs");
    expect(records).not.toBeNull();
    const seeded = [...records.keys()];
    expect(seeded.length).toBe(1);

    for (let index = 1; index <= DIAGRAM_SVG_PERSISTED_CACHE_LIMIT; index += 1) {
      records.set(`seeded-${index}`, { key: `seeded-${index}`, svg: SVG, ts: Date.now() + index });
    }

    setCachedDiagramSvg(keyFor("graph TD\n  Anew --> B"), SVG);
    await settle();

    expect(records.size).toBeLessThanOrEqual(DIAGRAM_SVG_PERSISTED_CACHE_LIMIT);
    expect(records.has(seeded[0])).toBe(false);
  });
});
