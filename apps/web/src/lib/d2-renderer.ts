import DOMPurify from "dompurify";
import {
  defaultSemanticDiagramColors,
  type SemanticDiagramColors,
} from "./mermaid-theme";

type D2Module = typeof import("@terrastruct/d2");
type D2Client = InstanceType<D2Module["D2"]>;

const D2_SEMANTIC_CLASS_NAMES = ["focus", "secondary", "dim", "external", "warn"] as const;
const D2_CLASSES_KEY_PATTERN = /classes\s*\.\s*([A-Za-z_][\w-]*)\s*:/g;
const D2_CACHE_LIMIT = 48;

export class D2RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "D2RenderError";
  }
}

/** Finds the `classes: { … }` map body, respecting quoted strings and nested braces. */
const findD2ClassesBlock = (source: string): string | null => {
  const match = /\bclasses\s*:\s*\{/.exec(source);
  if (!match) return null;
  const start = match.index + match[0].length - 1;
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\"") {
      index += 1;
      while (index < source.length && source[index] !== "\"") {
        if (source[index] === "\\") index += 1;
        index += 1;
      }
      continue;
    }
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start + 1, index);
    }
  }
  return null;
};

const collectDefinedD2ClassNames = (source: string): Set<string> => {
  const names = new Set<string>();
  for (const match of source.matchAll(D2_CLASSES_KEY_PATTERN)) {
    names.add(match[1]);
  }
  const block = findD2ClassesBlock(source);
  if (!block) return names;

  let depth = 0;
  for (let index = 0; index < block.length; index += 1) {
    const char = block[index];
    if (char === "\"") {
      index += 1;
      while (index < block.length && block[index] !== "\"") {
        if (block[index] === "\\") index += 1;
        index += 1;
      }
      continue;
    }
    if (char === "{") {
      depth += 1;
      continue;
    }
    if (char === "}") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== 0) continue;
    const keyMatch = /^([A-Za-z_][\w-]*)\s*:/.exec(block.slice(index));
    if (keyMatch && (index === 0 || /[\s;]/.test(block[index - 1]))) {
      names.add(keyMatch[1]);
      index += keyMatch[1].length;
    }
  }
  return names;
};

const buildD2SemanticClassBlock = (
  missing: readonly (typeof D2_SEMANTIC_CLASS_NAMES)[number][],
  colors: SemanticDiagramColors,
): string => {
  const styles: Record<(typeof D2_SEMANTIC_CLASS_NAMES)[number], string[]> = {
    focus: [
      `stroke: ${JSON.stringify(colors.focusStroke)}`,
      "stroke-width: 3",
      `fill: ${JSON.stringify(colors.focusFill)}`,
      `font-color: ${JSON.stringify(colors.focusText)}`,
      "bold: true",
      "shadow: true",
    ],
    secondary: [
      "opacity: 0.72",
      `stroke: ${JSON.stringify(colors.dimStroke)}`,
      `fill: ${JSON.stringify(colors.dimFill)}`,
      `font-color: ${JSON.stringify(colors.dimText)}`,
    ],
    dim: [
      "opacity: 0.72",
      `stroke: ${JSON.stringify(colors.dimStroke)}`,
      `fill: ${JSON.stringify(colors.dimFill)}`,
      `font-color: ${JSON.stringify(colors.dimText)}`,
    ],
    external: [
      "stroke-dash: 4",
      `stroke: ${JSON.stringify(colors.externalStroke)}`,
      `fill: ${JSON.stringify(colors.externalFill)}`,
      `font-color: ${JSON.stringify(colors.externalText)}`,
    ],
    warn: [
      `stroke: ${JSON.stringify(colors.warnStroke)}`,
      "stroke-width: 3",
      `fill: ${JSON.stringify(colors.warnFill)}`,
      `font-color: ${JSON.stringify(colors.warnText)}`,
      "bold: true",
    ],
  };
  const entries = missing.map((name) => [
    `  ${name}: {`,
    "    style: {",
    ...styles[name].map((line) => `      ${line}`),
    "    }",
    "  }",
  ].join("\n"));
  return `classes: {\n${entries.join("\n")}\n}`;
};

/**
 * Appends a `classes` map with the semantic classes (`focus`, `secondary`,
 * `dim`, `external`, `warn`) the source does not already define. D2 allows
 * referencing a class (`A.class: focus`) before or after its definition.
 */
export const injectD2SemanticClasses = (
  source: string,
  colors: SemanticDiagramColors,
): string => {
  if (!source.trim()) return source;
  const defined = collectDefinedD2ClassNames(source);
  const missing = D2_SEMANTIC_CLASS_NAMES.filter((name) => !defined.has(name));
  if (missing.length === 0) return source;
  return `${source.replace(/\s+$/, "")}\n\n${buildD2SemanticClassBlock(missing, colors)}\n`;
};

const D2_ERROR_LOCATION_PATTERN = /^(?:[^:]+):(\d+):(\d+):\s*(.*)$/;

/** Turns D2's JSON diagnostics into readable "Line N, column M: message" lines. */
export const formatD2ErrorMessage = (error: unknown): string => {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  try {
    const parsed = JSON.parse(raw) as Array<{ errmsg?: unknown }>;
    if (Array.isArray(parsed)) {
      const seen = new Set<string>();
      const lines: string[] = [];
      for (const item of parsed) {
        const errmsg = typeof item?.errmsg === "string" ? item.errmsg.split("\n")[0]?.trim() ?? "" : "";
        if (!errmsg) continue;
        const match = D2_ERROR_LOCATION_PATTERN.exec(errmsg);
        const formatted = match ? `Line ${match[1]}, column ${match[2]}: ${match[3]}` : errmsg;
        if (seen.has(formatted)) continue;
        seen.add(formatted);
        lines.push(formatted);
        if (lines.length >= 3) break;
      }
      if (lines.length > 0) return lines.join("\n");
    }
  } catch {
    // Plain-text worker errors fall through unchanged.
  }
  return raw || "D2 render failed";
};

const getPurifier = () => {
  if (typeof DOMPurify.sanitize === "function") return DOMPurify;
  const createPurifier = DOMPurify as unknown as (win: Window) => typeof DOMPurify;
  if (typeof createPurifier === "function" && typeof globalThis.window !== "undefined") {
    return createPurifier(globalThis.window);
  }
  return DOMPurify;
};

const SANITIZE_CONFIG = {
  USE_PROFILES: { svg: true, svgFilters: true },
  // D2 embeds its font faces and class rules in a <style> element.
  ADD_TAGS: ["style"],
  FORBID_TAGS: ["script", "foreignObject", "iframe", "object", "embed"],
  FORBID_ATTR: ["onload", "onerror", "onclick", "onmouseover", "onfocus", "onmouseenter", "onmouseleave"],
};

/** Strictly sanitizes D2's SVG output before it is injected into the DOM. */
export const sanitizeDiagramSvg = (svg: string): string =>
  String(getPurifier().sanitize(svg, SANITIZE_CONFIG));

const withIntrinsicSvgSize = (svg: string): string => {
  const rootTag = /<svg\b([^>]*)>/.exec(svg);
  if (!rootTag) return svg;
  const width = /\bwidth\s*=/.test(rootTag[1]);
  const height = /\bheight\s*=/.test(rootTag[1]);
  if (width && height) return svg;
  const viewBox = /\bviewBox\s*=\s*["']([^"']+)["']/.exec(rootTag[1])?.[1]
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (!viewBox || viewBox.length !== 4 || !(viewBox[2] > 0 && viewBox[3] > 0)) return svg;
  return svg.replace(rootTag[0], `<svg${rootTag[1]} width="${viewBox[2]}" height="${viewBox[3]}">`);
};

let d2ClientPromise: Promise<D2Client> | undefined;
let d2Queue: Promise<unknown> = Promise.resolve();
let d2RenderSequence = 0;
const d2Cache = new Map<string, string>();

const getD2Client = () => {
  d2ClientPromise ??= import("@terrastruct/d2")
    .then(({ D2 }) => new D2())
    .catch((error) => {
      d2ClientPromise = undefined;
      throw error;
    });
  return d2ClientPromise;
};

export interface RenderD2Options {
  colors?: SemanticDiagramColors;
}

/** Tears down the shared WASM worker; mainly useful for tests and teardown. */
export const disposeD2Renderer = async (): Promise<void> => {
  if (!d2ClientPromise) return;
  const client = await d2ClientPromise.catch(() => null);
  d2ClientPromise = undefined;
  d2Cache.clear();
  await client?.dispose();
};

export const renderThemedD2Svg = (
  source: string,
  { colors = defaultSemanticDiagramColors() }: RenderD2Options = {},
): Promise<string> => {
  const trimmed = source.trim();
  if (!trimmed) return Promise.resolve("");
  const cacheKey = JSON.stringify([trimmed, colors]);
  const cached = d2Cache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  // One WASM worker serves every caller; serialize renders so each SVG keeps
  // its own theme options and the worker never interleaves requests.
  const task = d2Queue.then(async () => {
    const existing = d2Cache.get(cacheKey);
    if (existing) return existing;
    const client = await getD2Client();
    const themedSource = injectD2SemanticClasses(trimmed, colors);
    let svg: string;
    try {
      svg = await client.renderSVG(themedSource, {
        layout: "elk",
        pad: 24,
        noXMLTag: true,
        center: true,
        salt: `edgeever-${++d2RenderSequence}`,
        themeID: colors.mode === "dark" ? 200 : 0,
        themeOverrides: {
          n7: colors.canvas,
          n1: colors.text,
          n2: colors.mutedText,
          b1: colors.line,
          b6: colors.surface,
        },
      });
    } catch (error) {
      throw new D2RenderError(formatD2ErrorMessage(error));
    }
    const sanitized = withIntrinsicSvgSize(sanitizeDiagramSvg(svg));
    if (d2Cache.size >= D2_CACHE_LIMIT) {
      const oldest = d2Cache.keys().next().value;
      if (oldest !== undefined) d2Cache.delete(oldest);
    }
    d2Cache.set(cacheKey, sanitized);
    return sanitized;
  });
  d2Queue = task.catch(() => undefined);
  return task;
};
