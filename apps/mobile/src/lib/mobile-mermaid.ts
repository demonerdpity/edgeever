import { getMobilePaletteColors } from "./mobile-theme-colors";
import type { MobileAppPalette } from "./preferences";

const MOBILE_MERMAID_SEMANTIC_CLASSES = ["focus", "secondary", "dim", "external", "warn"] as const;
type MobileMermaidSemanticClass = (typeof MOBILE_MERMAID_SEMANTIC_CLASSES)[number];

// classDef is only valid for these graph-like diagrams. Sequence, mindmap,
// gantt, pie, er and other diagram types must keep their source untouched.
const MERMAID_CLASS_DEF_HEADER = /^(?:flowchart|graph|stateDiagram(?:-v2)?|classDiagram(?:-v2)?)\b/i;

const getMermaidDeclarationLine = (source: string) => {
  const lines = source.split(/\r?\n/);
  let start = lines.findIndex((line) => line.trim().length > 0);
  if (start === -1) return "";
  if (lines[start].trim() === "---") {
    const closing = lines.findIndex((line, index) => index > start && line.trim() === "---");
    if (closing === -1) return "";
    start = closing + 1;
  }
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line && !line.startsWith("%%")) return line;
  }
  return "";
};

const getCustomClassDefNames = (source: string) => {
  const names = new Set<string>();
  for (const match of source.matchAll(/\bclassDef\s+([^\n;]+)/g)) {
    for (const token of match[1].trim().split(/\s+/)) {
      // Class names come first; the first `property:value` token starts styles.
      if (token.includes(":")) break;
      for (const name of token.split(",")) {
        if (name) names.add(name);
      }
    }
  }
  return names;
};

const getSemanticClassStyles = (
  theme: "light" | "dark",
  appPalette: MobileAppPalette,
): Record<MobileMermaidSemanticClass, string> => {
  const palette = getMobilePaletteColors(theme, appPalette);
  const warn = theme === "dark"
    ? { fill: "#78350F", stroke: "#FBBF24", text: "#FDE68A" }
    : { fill: "#FEF3C7", stroke: "#D97706", text: "#92400E" };
  return {
    focus: `fill:${palette.accentSoft},stroke:${palette.accent},stroke-width:2.5px,color:${palette.text}`,
    secondary: `fill:${palette.neutralFill},stroke:${palette.borderStrong},color:${palette.textSecondary}`,
    dim: `fill:${palette.canvas},stroke:${palette.border},color:${palette.textTertiary}`,
    external: `fill:${palette.card},stroke:${palette.textTertiary},stroke-dasharray:5 5,color:${palette.textSecondary}`,
    warn: `fill:${warn.fill},stroke:${warn.stroke},stroke-width:1.5px,color:${warn.text}`,
  };
};

/**
 * Appends theme-aware semantic classes (`:::focus`, `:::secondary`, `:::dim`,
 * `:::external`, `:::warn`) to Mermaid sources that support `classDef`.
 * Diagrams with an explicit same-name `classDef` keep their own styling.
 */
export const injectMobileMermaidSemanticClasses = (
  source: string,
  theme: "light" | "dark",
  appPalette: MobileAppPalette = "claude-warm",
) => {
  if (!MERMAID_CLASS_DEF_HEADER.test(getMermaidDeclarationLine(source))) return source;
  const customClassDefs = getCustomClassDefNames(source);
  const styles = getSemanticClassStyles(theme, appPalette);
  const definitions = MOBILE_MERMAID_SEMANTIC_CLASSES
    .filter((name) => !customClassDefs.has(name))
    .map((name) => `classDef ${name} ${styles[name]}`);
  if (definitions.length === 0) return source;
  const separator = source.endsWith("\n") ? "" : "\n";
  return `${source}${separator}${definitions.join("\n")}`;
};

export const getMobileMarkdownFenceLanguage = (sourceInfo: unknown) =>
  typeof sourceInfo === "string" ? sourceInfo.trim().split(/\s+/)[0]?.toLowerCase() ?? "" : "";

export const trimMobileMarkdownFenceContent = (content: string) =>
  content.endsWith("\n") ? content.slice(0, -1) : content;

/**
 * Mermaid uses the SVG 2 `auto-start-reverse` marker orientation for arrows.
 * Browsers support it, but react-native-svg parses marker `orient` as a
 * numeric angle and crashes while drawing the SVG. `auto` keeps the arrow
 * direction compatible on native without changing the Mermaid source.
 */
export const sanitizeMobileMermaidSvg = (svg: string) =>
  svg.replace(/(\borient\s*=\s*)(["'])auto-start-reverse\2/gi, "$1$2auto$2");

export const getMermaidSvgAspectRatio = (svg: string) => {
  const viewBox = /viewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(svg);
  const width = Number(viewBox?.[1]);
  const height = Number(viewBox?.[2]);
  return width > 0 && height > 0 ? width / height : 1.6;
};
