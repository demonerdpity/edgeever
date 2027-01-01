// Parallel pool for the DOM-free beautiful-mermaid renderer. Each worker owns
// its own ELK instance, so diagrams render off the main thread while idle
// workers are handed the highest-priority (visible) diagram first.
import type { RenderOptions } from "beautiful-mermaid";
import type { MermaidWorkerRequest, MermaidWorkerResponse } from "./mermaid-worker";

// Each worker keeps a ~1.5 MiB beautiful-mermaid + ELK instance alive; half the
// cores (clamped to 2–4) fills a typical machine without oversubscribing it.
export const getAdaptiveMermaidWorkerCount = (): number =>
  Math.max(2, Math.min(4, Math.floor(((typeof navigator !== "undefined" ? navigator.hardwareConcurrency : 4) || 4) / 2)));

// A worker that never posts back (a wedged layout, a swallowed script error)
// would keep its slot reserved forever, which is what leaves diagrams stuck on
// "rendering" until the page is reloaded.
export const MERMAID_WORKER_RENDER_TIMEOUT_MS = 12_000;

type PendingRender = {
  id: number;
  source: string;
  options: RenderOptions;
  priority: number;
  order: number;
  resolve: (svg: string | null) => void;
};

type WorkerSlot = {
  worker: Worker;
  activeId: number | null;
};

type ActiveRender = {
  request: PendingRender;
  slot: WorkerSlot;
  timer: ReturnType<typeof setTimeout> | null;
};

let slots: WorkerSlot[] = [];
let pendingRenders: PendingRender[] = [];
let activeRenders = new Map<number, ActiveRender>();
let nextRequestId = 1;
let nextOrder = 0;
let poolUnavailable = false;
let workerCountOverride: number | null = null;
let workerFactoryOverride: (() => Worker) | null = null;
let renderTimeoutOverride: number | null = null;

const defaultWorkerFactory = () =>
  new Worker(new URL("./mermaid-worker.ts", import.meta.url), { type: "module" });

const canUseWorker = () =>
  workerFactoryOverride !== null || (typeof Worker === "function" && typeof window !== "undefined");

const getPoolSize = () => Math.max(1, workerCountOverride ?? getAdaptiveMermaidWorkerCount());

const terminateSlot = (slot: WorkerSlot) => {
  try {
    slot.worker.terminate();
  } catch {
    // The worker may already have failed on its own.
  }
};

const clearRenderTimer = (entry: ActiveRender) => {
  if (entry.timer === null) return;
  clearTimeout(entry.timer);
  entry.timer = null;
};

// A single wedged worker is dropped on its own instead of poisoning the pool:
// the next request builds a fresh worker, and this one falls back to official
// Mermaid like any other worker failure.
const handleRenderTimeout = (id: number) => {
  const entry = activeRenders.get(id);
  if (!entry) return;
  activeRenders.delete(id);
  slots = slots.filter((candidate) => candidate !== entry.slot);
  terminateSlot(entry.slot);
  entry.request.resolve(null);
  pump();
};

// A worker script that cannot load (or an environment without workers) keeps
// failing, so resolve everything with `null` and let callers use official
// Mermaid instead of retrying a broken pool forever.
const settleUnavailable = () => {
  poolUnavailable = true;
  for (const entry of activeRenders.values()) {
    clearRenderTimer(entry);
    entry.slot.activeId = null;
    entry.request.resolve(null);
  }
  activeRenders.clear();
  for (const request of pendingRenders) request.resolve(null);
  pendingRenders = [];
  for (const slot of slots) terminateSlot(slot);
  slots = [];
};

const pickNextPending = (): PendingRender | null => {
  let bestIndex = -1;
  for (let index = 0; index < pendingRenders.length; index += 1) {
    const candidate = pendingRenders[index];
    const best = bestIndex === -1 ? null : pendingRenders[bestIndex];
    if (!best || candidate.priority < best.priority
      || (candidate.priority === best.priority && candidate.order < best.order)) {
      bestIndex = index;
    }
  }
  return bestIndex === -1 ? null : pendingRenders[bestIndex];
};

const handleMessage = (slot: WorkerSlot, response: MermaidWorkerResponse) => {
  const entry = activeRenders.get(response.id);
  if (!entry) return;
  clearRenderTimer(entry);
  activeRenders.delete(response.id);
  slot.activeId = null;
  const svg = response.ok && response.svg.includes("<svg") ? response.svg : null;
  entry.request.resolve(svg);
  pump();
};

const handleWorkerFailure = () => {
  if (poolUnavailable) return;
  settleUnavailable();
};

const createSlot = (): WorkerSlot | null => {
  try {
    const worker = (workerFactoryOverride ?? defaultWorkerFactory)();
    const slot: WorkerSlot = { worker, activeId: null };
    worker.onmessage = (event: MessageEvent<MermaidWorkerResponse>) => handleMessage(slot, event.data);
    worker.onerror = () => handleWorkerFailure();
    worker.onmessageerror = () => handleWorkerFailure();
    slots.push(slot);
    return slot;
  } catch {
    settleUnavailable();
    return null;
  }
};

const pump = () => {
  if (poolUnavailable) return;
  while (pendingRenders.length > 0) {
    let slot = slots.find((candidate) => candidate.activeId === null);
    if (!slot) {
      if (slots.length >= getPoolSize()) return;
      slot = createSlot() ?? undefined;
      if (!slot) return;
    }
    const request = pickNextPending();
    if (!request) return;
    pendingRenders.splice(pendingRenders.indexOf(request), 1);
    slot.activeId = request.id;
    const entry: ActiveRender = { request, slot, timer: null };
    activeRenders.set(request.id, entry);
    try {
      const message: MermaidWorkerRequest = {
        id: request.id,
        source: request.source,
        options: request.options,
      };
      entry.timer = setTimeout(
        () => handleRenderTimeout(request.id),
        renderTimeoutOverride ?? MERMAID_WORKER_RENDER_TIMEOUT_MS,
      );
      slot.worker.postMessage(message);
    } catch {
      clearRenderTimer(entry);
      activeRenders.delete(request.id);
      slot.activeId = null;
      request.resolve(null);
      handleWorkerFailure();
      return;
    }
  }
};

/**
 * Queues a diagram for an off-thread render. Resolves to the SVG markup, or
 * `null` when workers are unavailable or the render fails, which tells the
 * caller to silently fall back to the official Mermaid renderer.
 * Lower `priority` numbers (0 = visible) are dispatched first.
 */
export const renderMermaidInWorker = (
  source: string,
  options: RenderOptions,
  priority = 0,
): Promise<string | null> => {
  if (poolUnavailable || !canUseWorker()) return Promise.resolve(null);
  return new Promise((resolve) => {
    pendingRenders.push({ id: nextRequestId++, source, options, priority, order: nextOrder++, resolve });
    pump();
  });
};

export const setMermaidWorkerPoolSizeForTests = (size: number | null): void => {
  workerCountOverride = size;
};

export const setMermaidWorkerFactoryForTests = (factory: (() => Worker) | null): void => {
  workerFactoryOverride = factory;
};

export const setMermaidWorkerRenderTimeoutForTests = (ms: number | null): void => {
  renderTimeoutOverride = ms;
};

/** Terminates every worker and resolves queued renders with `null`, so a test starts clean. */
export const resetMermaidWorkerPoolForTests = (): void => {
  for (const entry of activeRenders.values()) {
    clearRenderTimer(entry);
    entry.request.resolve(null);
  }
  activeRenders.clear();
  for (const request of pendingRenders) request.resolve(null);
  pendingRenders = [];
  for (const slot of slots) terminateSlot(slot);
  slots = [];
  poolUnavailable = false;
  workerCountOverride = null;
  workerFactoryOverride = null;
  renderTimeoutOverride = null;
  nextRequestId = 1;
  nextOrder = 0;
};
