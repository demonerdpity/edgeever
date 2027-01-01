import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import mermaid from "mermaid";
import { MermaidRenderSkippedError, canUseFastMermaidWorker, renderThemedMermaidSvg } from "./mermaid-renderer.ts";

test("official Mermaid accepts an implicit flowchart direction and reads the diagram configuration", async () => {
  const source = `%%{init: {"flowchart": {"curve": "linear"}}}%%
flowchart
  A --> B`;

  expect(await mermaid.parse(source)).toMatchObject({
    diagramType: "flowchart-v2",
    config: { flowchart: { curve: "linear" } },
  });
});

test("renderThemedMermaidSvg skips queued work when shouldStart returns false", async () => {
  await expect(
    renderThemedMermaidSvg("graph TD\n  A --> B", {
      palette: {
        bg: "#ffffff",
        fg: "#0f172a",
        line: "#64748b",
        accent: "#16a06e",
        muted: "#64748b",
        surface: "#f8fafc",
        border: "#cbd5e1",
      },
      font: "Inter, sans-serif",
      padding: 24,
      shouldStart: () => false,
    }),
  ).rejects.toBeInstanceOf(MermaidRenderSkippedError);
});

test("MermaidCodeBlock gates off-screen rendering behind IntersectionObserver", () => {
  const source = readFileSync(new URL("../components/MermaidCodeBlock.tsx", import.meta.url), "utf8");
  expect(source).toContain("IntersectionObserver");
  expect(source).toContain("MermaidRenderSkippedError");
  expect(source).toContain("shouldStart");
});

test("canUseFastMermaidWorker routes supported families to the worker and the rest to official Mermaid", () => {
  for (const source of [
    "flowchart TD\n  A --> B",
    "graph LR\n  A --> B",
    "stateDiagram-v2\n  [*] --> Idle",
    "sequenceDiagram\n  A->>B: hi",
    "classDiagram\n  class Order",
    "erDiagram\n  USER ||--o{ ORDER : places",
    "xychart-beta\n  bar [1, 2]",
    "%% note\nflowchart LR\n  A --> B",
  ]) {
    expect(canUseFastMermaidWorker(source), source).toBe(true);
  }

  for (const source of [
    "mindmap\n  root((Root))",
    "gantt\n  title Plan\n  section A\n  Task :a1, 2026-01-01, 3d",
    "pie title Share\n  \"A\" : 60",
    "gitGraph\n  commit",
    "timeline\n  2026 : Launch",
    "---\nconfig:\n  layout: elk\n---\nflowchart TD\n  A --> B",
    "---\ntitle: Flow\n---\nflowchart TD\n  A --> B",
    "%%{init: {\"theme\": \"base\"}}%%\nflowchart TD\n  A --> B",
    "%% note\n%%{init: {\"layout\": \"dagre\"}}%%\nflowchart TD\n  A --> B",
  ]) {
    expect(canUseFastMermaidWorker(source), source).toBe(false);
  }
});
