// This module runs only in a dedicated worker; keep it free of DOM access.
import { renderMermaidSVG, type RenderOptions } from "beautiful-mermaid";

export interface MermaidWorkerRequest {
  id: number;
  source: string;
  options: RenderOptions;
}

export type MermaidWorkerResponse =
  | { id: number; ok: true; svg: string }
  | { id: number; ok: false; error: string };

// `beautiful-mermaid`'s `ensureElk()` runs `if (hadSelf) globalThis.self = origSelf`.
// On a real DedicatedWorkerGlobalScope `self` is a getter-only prototype property,
// so assigning to `globalThis.self` throws. Shadowing `self` as a writable own
// property (plus a non-DOM `document` stub so elk.bundled.js uses its in-memory
// FakeWorker instead of hooking worker `onmessage`) makes it 100% Worker-safe.
const workerGlobal = globalThis as Record<string, unknown>;
if (typeof workerGlobal.document === "undefined") {
  workerGlobal.document = {};
}
try {
  Object.defineProperty(globalThis, "self", {
    value: globalThis,
    writable: true,
    configurable: true,
  });
} catch {
  // Ignore if the runtime forbids shadowing `self`; pool falls back cleanly.
}

globalThis.addEventListener("message", ({ data }: MessageEvent<MermaidWorkerRequest>) => {
  try {
    // Strip external Google Fonts @import so offline/local notes never fire
    // network requests per diagram; host CSS sets the note font family.
    const svg = renderMermaidSVG(data.source, data.options).replace(/@import\s+url\([^)]+\);\s*/g, "");
    globalThis.postMessage({ id: data.id, ok: true, svg } satisfies MermaidWorkerResponse);
  } catch (error) {
    globalThis.postMessage({
      id: data.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    } satisfies MermaidWorkerResponse);
  }
});
