import type { MermaidConfig } from "mermaid";
import type { MermaidThemePalette } from "../components/ThemeProvider";
import { getCachedDiagramSvgSync, setCachedDiagramSvg } from "./diagram-svg-cache";
import {
  getMermaidDiagramHeader,
  getOfficialMermaidThemeVariables,
  hasMermaidCustomLayout,
  injectMermaidSemanticClasses,
  type SemanticDiagramColors,
} from "./mermaid-theme";
import { renderMermaidInWorker } from "./mermaid-worker-pool";

let officialModule: Promise<typeof import("mermaid")["default"]> | undefined;
let officialQueue: Promise<unknown> = Promise.resolve();
// A single pathological diagram must not hold the queue forever.
const OFFICIAL_RENDER_TIMEOUT_MS = 15_000;
let renderSequence = 0;
let elkLayoutsRegistered = false;
let elkLayoutsPromise: Promise<void> | undefined;
let lastInitConfigKey: string | null = null;

const FLOWCHART_HEADER = /^(?:flowchart|graph)\b/;
const SUBGRAPH_PATTERN = /^\s*subgraph\b/m;
// Diagram families beautiful-mermaid parses without a DOM.
const FAST_MERMAID_HEADER = /^(?:flowchart|graph|stateDiagram(?:-v2)?|sequenceDiagram|classDiagram(?:-v2)?|erDiagram|xychart(?:-beta)?)\b/;

const hasLeadingConfig = (source: string): boolean => {
  const normalized = source.replace(/\r\n?/g, "\n");
  let rest = normalized.trimStart();
  if (rest.startsWith("---")) return true;
  while (rest.startsWith("%%")) {
    if (rest.startsWith("%%{")) return true;
    const newline = rest.indexOf("\n");
    rest = newline === -1 ? "" : rest.slice(newline + 1).trimStart();
  }
  return false;
};

/**
 * True when the diagram can take the fast worker path: a supported header and
 * no frontmatter or `%%{init:…}%%` directive whose Mermaid options
 * beautiful-mermaid would ignore. Everything else stays on official Mermaid.
 */
export const canUseFastMermaidWorker = (source: string): boolean => {
  if (hasLeadingConfig(source) || hasMermaidCustomLayout(source)) return false;
  return FAST_MERMAID_HEADER.test(getMermaidDiagramHeader(source));
};

// ELK untangles crowded flowcharts, but it blocks the main thread for several
// times as long as the built-in dagre layout. Only flowcharts that actually
// need it (nested subgraphs, or one long enough to get tangled) pay for it.
export const MERMAID_ELK_MIN_SOURCE_LINES = 22;

const ensureElkLayouts = async (mermaid: typeof import("mermaid")["default"]) => {
  if (elkLayoutsRegistered) return;
  // Layout loaders are registered once globally; load ELK lazily so diagrams
  // that stay on dagre never download or parse it.
  elkLayoutsPromise ??= import("@mermaid-js/layout-elk")
    .then(({ default: layouts }) => {
      mermaid.registerLayoutLoaders(layouts);
      elkLayoutsRegistered = true;
    })
    .catch((error) => {
      elkLayoutsPromise = undefined;
      throw error;
    });
  await elkLayoutsPromise;
};

const countSourceLines = (source: string): number => source
  .replace(/\r\n?/g, "\n")
  .split("\n")
  .filter((line) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !trimmed.startsWith("%%");
  })
  .length;

/**
 * Simple flowcharts get dagre, which lays them out just as clearly 5-10x faster;
 * nested or long flowcharts and every other diagram family keep ELK, which is
 * what they render with today. Null when the source pins its own layout.
 */
export const resolveMermaidLayout = (source: string): "elk" | "dagre" | null => {
  if (hasMermaidCustomLayout(source)) return null;
  if (!FLOWCHART_HEADER.test(getMermaidDiagramHeader(source))) return "elk";
  if (SUBGRAPH_PATTERN.test(source)) return "elk";
  return countSourceLines(source) >= MERMAID_ELK_MIN_SOURCE_LINES ? "elk" : "dagre";
};

// A flaky network must not pin the module for the rest of the session: dropping
// the cached promise lets the next diagram try the import again.
const loadOfficialMermaid = () => {
  officialModule ??= import("mermaid")
    .then(({ default: module }) => module)
    .catch((error) => {
      officialModule = undefined;
      throw error;
    });
  return officialModule;
};

const withOfficialRenderTimeout = <T>(work: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Mermaid render timed out.")), OFFICIAL_RENDER_TIMEOUT_MS);
  work.then(
    (value) => {
      clearTimeout(timer);
      resolve(value);
    },
    (error: unknown) => {
      clearTimeout(timer);
      reject(error);
    },
  );
});

const yieldAfterQueuedRender = () => new Promise<void>((resolve) => {
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => window.setTimeout(resolve, 0));
    return;
  }
  setTimeout(resolve, 0);
});

export class MermaidRenderSkippedError extends Error {
  constructor() {
    super("Mermaid render skipped because the diagram is no longer active");
    this.name = "MermaidRenderSkippedError";
  }
}

export interface RenderMermaidOptions {
  palette: MermaidThemePalette;
  font: string;
  padding: number;
  shouldStart?: () => boolean;
  semanticColors?: SemanticDiagramColors;
  /**
   * Shared diagram cache key, read here and written by the caller. A hit
   * returns immediately and never touches the render queue.
   */
  cacheKey?: string;
  /** Scheduler priority (0 = visible) used to order parallel worker renders. */
  priority?: number;
}

const renderWithWorker = async (
  source: string,
  { palette, font, padding, semanticColors, priority }: Pick<
    RenderMermaidOptions,
    "palette" | "font" | "padding" | "semanticColors" | "priority"
  >,
): Promise<string | null> => {
  const themedSource = semanticColors
    ? injectMermaidSemanticClasses(source, semanticColors)
    : source;
  try {
    return await renderMermaidInWorker(themedSource, {
      bg: palette.bg,
      fg: palette.fg,
      line: palette.line,
      accent: palette.accent,
      muted: palette.muted,
      surface: palette.surface,
      border: palette.border,
      font,
      padding,
    }, priority);
  } catch {
    return null;
  }
};

export const renderThemedMermaidSvg = async (
  source: string,
  { palette, font, padding, shouldStart, semanticColors, cacheKey, priority }: RenderMermaidOptions,
): Promise<string> => {
  if (cacheKey) {
    const cached = getCachedDiagramSvgSync(cacheKey);
    if (cached !== null) return cached;
  }

  // Off-main-thread fast path. Any failure resolves to null and falls through
  // to the official Mermaid queue below without surfacing an error.
  if (canUseFastMermaidWorker(source)) {
    if (shouldStart && !shouldStart()) {
      throw new MermaidRenderSkippedError();
    }
    const fastSvg = await renderWithWorker(source, { palette, font, padding, semanticColors, priority });
    if (fastSvg !== null) {
      if (cacheKey) setCachedDiagramSvg(cacheKey, fastSvg);
      return fastSvg;
    }
    if (shouldStart && !shouldStart()) {
      throw new MermaidRenderSkippedError();
    }
  }

  // Mermaid configuration is global. Serialize initialization and rendering
  // so concurrent previews and exports keep their own appearance.
  const result = officialQueue.then(async () => {
    if (shouldStart && !shouldStart()) {
      throw new MermaidRenderSkippedError();
    }
    // Another block may have rendered the same diagram while this one waited.
    const queuedHit = cacheKey ? getCachedDiagramSvgSync(cacheKey) : null;
    if (queuedHit !== null) return queuedHit;

    const mermaid = await loadOfficialMermaid();
    if (shouldStart && !shouldStart()) {
      throw new MermaidRenderSkippedError();
    }
    // Only diagrams that stay on ELK wait for the layout module to load.
    const layout = resolveMermaidLayout(source);
    if (layout === "elk") await ensureElkLayouts(mermaid);
    if (shouldStart && !shouldStart()) {
      throw new MermaidRenderSkippedError();
    }
    const themedSource = semanticColors
      ? injectMermaidSemanticClasses(source, semanticColors)
      : source;
    const accentColors = semanticColors
      ? {
          accent: semanticColors.focusStroke,
          soft: semanticColors.focusFill,
          border: semanticColors.border,
          text: semanticColors.focusText,
        }
      : undefined;
    const config: MermaidConfig = {
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: "base",
      // A note can pin its own layout through frontmatter or an `%%{init:…}%%`
      // directive. Mermaid's own default is ELK, so `dagre` is spelled out for
      // the simple flowcharts that opt into it.
      ...(layout ? { layout } : {}),
      fontFamily: font,
      themeVariables: getOfficialMermaidThemeVariables(palette, accentColors),
      flowchart: {
        diagramPadding: padding,
        nodeSpacing: 32,
        rankSpacing: 40,
        padding: 12,
      },
      // Keep label metrics the same in the measurement host and inside note prose.
      themeCSS: `
        foreignObject, text { letter-spacing: normal; }
        .node > rect.basic.label-container { rx: 5px; ry: 5px; }
        .cluster > rect { rx: 6px; ry: 6px; }
        .edgeLabel .labelBkg { border-radius: 3px; }
        .edgeLabel rect { opacity: 1; rx: 3px; ry: 3px; }
      `,
    };
    // Re-initializing for every diagram costs real time in a long note; the
    // configuration only changes with the theme, the font or the layout choice.
    const initConfigKey = JSON.stringify(config);
    if (initConfigKey !== lastInitConfigKey) {
      mermaid.initialize(config);
      lastInitConfigKey = initConfigKey;
    }
    // `contain: strict` keeps the measurement host fully isolated: without it,
    // appending it into a 70 KB note re-lays out the whole document.
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-99999px;top:0;visibility:hidden;contain:strict;pointer-events:none;width:1200px;height:1200px";
    // Mermaid measures HTML labels in viewport pixels but sizes them in SVG
    // units. Keep the temporary measurement host at 1×, including when the
    // document is scaled. The returned SVG still follows the user's zoom.
    const documentZoom = document.body.currentCSSZoom || 1;
    host.style.zoom = documentZoom === 1 ? "reset" : String(1 / documentZoom);
    document.body.appendChild(host);
    try {
      const { svg } = await withOfficialRenderTimeout(
        mermaid.render(`edgeever-mermaid-${++renderSequence}`, themedSource, host),
      );
      return svg;
    } finally {
      host.remove();
    }
  });
  // Yield a frame between queued renders so newly mounted diagrams can expand
  // and off-screen observers can update before the next diagram starts.
  officialQueue = result.catch(() => undefined).then(yieldAfterQueuedRender);
  return result;
};
