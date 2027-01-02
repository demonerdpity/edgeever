import {
  MERMAID_THEME_PALETTES,
  type AppPaletteId,
  type MermaidThemeName,
  type MermaidThemePalette,
  type MermaidThemePreference,
  type ResolvedTheme,
} from "../components/ThemeProvider";

export type SemanticDiagramMode = "light" | "dark";

/**
 * Low-saturation diagram palettes that follow the app palette. `auto` uses
 * these so a diagram sits in the note like another layer of the page instead of
 * a neutral (or pure white) panel dropped on top of it.
 */
export const APP_PALETTE_MERMAID_PALETTES: Record<AppPaletteId, Record<SemanticDiagramMode, MermaidThemePalette>> = {
  "claude-warm": {
    light: { bg: "#FBF9F4", surface: "#F2EDE3", border: "#D8CFC0", fg: "#3D3B37", line: "#7D7568", muted: "#69645C", accent: "#5B7285" },
    dark: { bg: "#23221E", surface: "#2C2A25", border: "#444038", fg: "#E6E1D8", line: "#9C9486", muted: "#B5AEA2", accent: "#8CA3B8" },
  },
  "morandi-blue": {
    light: { bg: "#FCFDFE", surface: "#EFF4F8", border: "#CBD8E3", fg: "#2D3A46", line: "#657B8F", muted: "#586B7D", accent: "#4A7298" },
    dark: { bg: "#242D39", surface: "#2C3746", border: "#3F5066", fg: "#E1E8F0", line: "#8CA2B8", muted: "#A7B9CB", accent: "#7AA2C9" },
  },
  "mist-violet": {
    light: { bg: "#FDFCFE", surface: "#F3EFF8", border: "#D8CEE6", fg: "#352F42", line: "#776A8E", muted: "#655B78", accent: "#7B63A6" },
    dark: { bg: "#2A2638", surface: "#332E44", border: "#4B4362", fg: "#E6E1F0", line: "#9D91B5", muted: "#B5ABC9", accent: "#A792D1" },
  },
  "linear-slate": {
    light: { bg: "#FAFBFC", surface: "#F2F4F7", border: "#D6DBE4", fg: "#262B36", line: "#687182", muted: "#596170", accent: "#5E6AD2" },
    dark: { bg: "#20242B", surface: "#282D36", border: "#3C4352", fg: "#E3E6EC", line: "#8E96A6", muted: "#A7AEBC", accent: "#818CF8" },
  },
  "everforest-sage": {
    light: { bg: "#FDFCF7", surface: "#F1F2E8", border: "#D1D6C5", fg: "#363D34", line: "#6E7B6A", muted: "#5C6858", accent: "#5B8A68" },
    dark: { bg: "#2E3630", surface: "#374039", border: "#4D5A50", fg: "#E3E8DF", line: "#95A495", muted: "#AEBCAD", accent: "#83B08E" },
  },
};

/**
 * The palette a diagram draws with. `auto` follows the app palette and the
 * resolved light/dark mode; an explicit preference keeps its own zinc palette.
 */
export const resolveMermaidThemePalette = ({
  mermaidThemePreference = "auto",
  mermaidTheme,
  appPalette,
  resolvedTheme,
}: {
  mermaidThemePreference?: MermaidThemePreference;
  mermaidTheme: MermaidThemeName;
  appPalette: AppPaletteId;
  resolvedTheme: ResolvedTheme;
}): MermaidThemePalette => {
  if (mermaidThemePreference !== "auto") return MERMAID_THEME_PALETTES[mermaidTheme];
  return APP_PALETTE_MERMAID_PALETTES[appPalette]?.[resolvedTheme]
    ?? APP_PALETTE_MERMAID_PALETTES["claude-warm"][resolvedTheme];
};

/**
 * Accent tokens used by semantic diagram classes. Mirrors the --brand-green-*
 * variables in styles/globals/theme-tokens.css for every app palette.
 */
export interface AccentColorSet {
  accent: string;
  soft: string;
  border: string;
  text: string;
}

export const APP_PALETTE_ACCENTS: Record<AppPaletteId, Record<SemanticDiagramMode, AccentColorSet>> = {
  "claude-warm": {
    light: { accent: "#5b7285", soft: "#eef2f5", border: "#d3dce3", text: "#44596a" },
    dark: { accent: "#8ca3b8", soft: "#222931", border: "#46545f", text: "#a8bccd" },
  },
  "morandi-blue": {
    light: { accent: "#4a7298", soft: "#edf3f8", border: "#b9cfe0", text: "#355c7d" },
    dark: { accent: "#7aa2c9", soft: "#1a2634", border: "#3a5975", text: "#a6c6e2" },
  },
  "mist-violet": {
    light: { accent: "#7b63a6", soft: "#f3eff9", border: "#cbbbe2", text: "#5f4a85" },
    dark: { accent: "#a792d1", soft: "#241f34", border: "#514169", text: "#c7b7e6" },
  },
  "linear-slate": {
    light: { accent: "#5e6ad2", soft: "#eef0fb", border: "#c3c9f0", text: "#4650b0" },
    dark: { accent: "#818cf8", soft: "#1c1e38", border: "#39408a", text: "#aeb5fb" },
  },
  "everforest-sage": {
    light: { accent: "#5b8a68", soft: "#eff4ee", border: "#b9d0b8", text: "#476d54" },
    dark: { accent: "#83b08e", soft: "#1e2a22", border: "#3d5a45", text: "#a7cfb0" },
  },
};

export interface SemanticDiagramColors {
  mode: SemanticDiagramMode;
  canvas: string;
  text: string;
  mutedText: string;
  line: string;
  surface: string;
  border: string;
  focusFill: string;
  focusStroke: string;
  focusText: string;
  dimFill: string;
  dimStroke: string;
  dimText: string;
  externalFill: string;
  externalStroke: string;
  externalText: string;
  warnFill: string;
  warnStroke: string;
  warnText: string;
}

const ROLE_COLORS: Record<SemanticDiagramMode, Pick<
  SemanticDiagramColors,
  "externalFill" | "externalStroke" | "externalText" | "warnFill" | "warnStroke" | "warnText"
>> = {
  light: {
    externalFill: "#eef2f7",
    externalStroke: "#94a3b8",
    externalText: "#475569",
    warnFill: "#fef3c7",
    warnStroke: "#d97706",
    warnText: "#92400e",
  },
  dark: {
    externalFill: "#242a32",
    externalStroke: "#64748b",
    externalText: "#b6c2d1",
    warnFill: "#3a2a12",
    warnStroke: "#f59e0b",
    warnText: "#fcd34d",
  },
};

const CSS_COLOR_PATTERN = /^(?:#[\da-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%+-]+\)|[a-z]+)$/i;

export const getAccentColorSet = (
  appPalette: AppPaletteId,
  mode: SemanticDiagramMode,
  readCss?: (name: string) => string | null,
): AccentColorSet => {
  const fallback = APP_PALETTE_ACCENTS[appPalette]?.[mode] ?? APP_PALETTE_ACCENTS["claude-warm"][mode];
  const read = readCss ?? (typeof document !== "undefined" && typeof getComputedStyle === "function"
    ? (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name)
    : null);
  if (!read) return fallback;

  const readColor = (name: string) => {
    const value = read(name)?.trim();
    return value && CSS_COLOR_PATTERN.test(value) ? value : null;
  };
  return {
    accent: readColor("--brand-green") ?? fallback.accent,
    soft: readColor("--brand-green-soft") ?? fallback.soft,
    border: readColor("--brand-green-border") ?? fallback.border,
    text: readColor("--brand-green-text") ?? fallback.text,
  };
};

export const createSemanticDiagramColors = (
  palette: MermaidThemePalette,
  accent: AccentColorSet,
  mode: SemanticDiagramMode,
): SemanticDiagramColors => {
  const surface = palette.surface ?? palette.bg;
  const border = palette.border ?? palette.muted ?? palette.fg;
  const mutedText = palette.muted ?? palette.fg;
  return {
    mode,
    canvas: palette.bg,
    text: palette.fg,
    mutedText,
    line: palette.line ?? mutedText,
    surface,
    border,
    focusFill: accent.soft,
    focusStroke: accent.accent,
    focusText: accent.text,
    dimFill: surface,
    dimStroke: border,
    dimText: mutedText,
    ...ROLE_COLORS[mode],
  };
};

export const defaultSemanticDiagramColors = (
  mermaidTheme: MermaidThemeName = "zinc-light",
): SemanticDiagramColors => {
  const mode: SemanticDiagramMode = mermaidTheme === "zinc-dark" ? "dark" : "light";
  return createSemanticDiagramColors(
    MERMAID_THEME_PALETTES[mermaidTheme],
    APP_PALETTE_ACCENTS["claude-warm"][mode],
    mode,
  );
};

export const resolveSemanticDiagramColors = ({
  mermaidThemePreference,
  mermaidTheme,
  appPalette,
  resolvedTheme,
}: {
  mermaidThemePreference?: MermaidThemePreference;
  mermaidTheme: MermaidThemeName;
  appPalette: AppPaletteId;
  resolvedTheme: ResolvedTheme;
}): SemanticDiagramColors => {
  const effectivePreference: MermaidThemePreference = mermaidThemePreference ?? mermaidTheme;
  const mode: SemanticDiagramMode = effectivePreference === "auto"
    ? resolvedTheme
    : mermaidTheme === "zinc-dark" ? "dark" : "light";
  // Follow the page's live --brand-green tokens while the diagram mode matches
  // the page theme; an explicit Mermaid theme override keeps its own contrast.
  const accent = mode === resolvedTheme
    ? getAccentColorSet(appPalette, resolvedTheme)
    : APP_PALETTE_ACCENTS[appPalette]?.[mode] ?? APP_PALETTE_ACCENTS["claude-warm"][mode];
  return createSemanticDiagramColors(
    resolveMermaidThemePalette({ mermaidThemePreference: effectivePreference, mermaidTheme, appPalette, resolvedTheme }),
    accent,
    mode,
  );
};

export const getOfficialMermaidThemeVariables = (
  palette: MermaidThemePalette,
  accentColors?: AccentColorSet,
) => {
  const surface = palette.surface ?? palette.bg;
  const accent = palette.accent ?? palette.line ?? palette.fg;
  const highlight = accentColors?.accent ?? accent;
  const line = palette.line ?? palette.muted ?? palette.fg;
  const border = palette.border ?? palette.muted ?? accent;

  return {
    background: palette.bg,
    primaryColor: surface,
    primaryTextColor: palette.fg,
    primaryBorderColor: border,
    secondaryColor: surface,
    secondaryTextColor: palette.fg,
    secondaryBorderColor: border,
    tertiaryColor: surface,
    tertiaryTextColor: palette.fg,
    tertiaryBorderColor: border,
    fontSize: "12px",
    textColor: palette.fg,
    lineColor: line,
    mainBkg: surface,
    nodeBorder: border,
    nodeTextColor: palette.fg,
    edgeLabelBackground: palette.bg,
    clusterBkg: palette.bg,
    clusterBorder: border,
    titleColor: palette.fg,
    actorBkg: surface,
    actorBorder: border,
    actorTextColor: palette.fg,
    actorLineColor: line,
    signalColor: highlight,
    signalTextColor: palette.fg,
    labelBoxBkgColor: surface,
    labelBoxBorderColor: border,
    labelTextColor: palette.fg,
    loopTextColor: palette.fg,
    noteBkgColor: surface,
    noteBorderColor: border,
    noteTextColor: palette.fg,
    activationBkgColor: surface,
    activationBorderColor: highlight,
    sequenceNumberColor: highlight,
    stateBkg: surface,
    stateBorder: border,
    stateLabelColor: palette.fg,
    transitionColor: line,
    labelBackgroundColor: palette.bg,
  };
};

const MERMAID_SEMANTIC_CLASS_NAMES = ["focus", "secondary", "dim", "external", "warn"] as const;

/** Diagram families that accept `classDef` statements. Others (sequence, mindmap, pie…) do not. */
const MERMAID_CLASS_DEF_SUPPORTED = /^(?:flowchart|graph|stateDiagram(?:-v2)?|classDiagram(?:-v2)?)\b/;
const MERMAID_CLASS_DEF_PATTERN = /^\s*classDef\s+([A-Za-z_][\w-]*)/gm;

const stripLeadingText = (text: string) => {
  let rest = text.trimStart();
  if (rest.startsWith("---")) {
    const end = rest.indexOf("\n---", 3);
    if (end !== -1) {
      const nextLine = rest.indexOf("\n", end + 4);
      rest = nextLine === -1 ? "" : rest.slice(nextLine + 1).trimStart();
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    if (rest.startsWith("%%{")) {
      const end = rest.indexOf("%%", 3);
      if (end !== -1) {
        rest = rest.slice(end + 2).trimStart();
        changed = true;
      }
    } else if (rest.startsWith("%%")) {
      const newline = rest.indexOf("\n");
      rest = newline === -1 ? "" : rest.slice(newline + 1).trimStart();
      changed = true;
    }
  }
  return rest;
};

export const getMermaidDiagramHeader = (source: string): string =>
  stripLeadingText(source.replace(/\r\n?/g, "\n")).split("\n", 1)[0]?.trim() ?? "";

/** True when the source pins a layout through frontmatter config or a `%%{init:…}%%` directive. */
export const hasMermaidCustomLayout = (source: string): boolean => {
  const normalized = source.replace(/\r\n?/g, "\n");
  const frontmatter = normalized.match(/^\s*---\n([\s\S]*?)\n---(?:\n|$)/);
  if (frontmatter && /\blayout\s*:/.test(frontmatter[1])) return true;
  const directives = normalized.match(/^\s*(?:%%\{[\s\S]*?\}%%\s*\n?)+/);
  return Boolean(directives && /\blayout\b/.test(directives[0]));
};

/**
 * Appends semantic `classDef` statements (`focus`, `secondary`, `dim`, `external`,
 * `warn`) for flowcharts, state diagrams and class diagrams when the source does
 * not define them. Other diagram types are returned untouched to avoid parser errors.
 */
export const injectMermaidSemanticClasses = (
  source: string,
  colors: SemanticDiagramColors,
): string => {
  if (!MERMAID_CLASS_DEF_SUPPORTED.test(getMermaidDiagramHeader(source))) return source;

  const defined = new Set<string>();
  for (const match of source.matchAll(MERMAID_CLASS_DEF_PATTERN)) {
    defined.add(match[1]);
  }

  const definitions: Record<(typeof MERMAID_SEMANTIC_CLASS_NAMES)[number], string> = {
    focus: `classDef focus fill:${colors.focusFill},stroke:${colors.focusStroke},stroke-width:2.5px,color:${colors.focusText},font-weight:bold`,
    secondary: `classDef secondary fill:${colors.dimFill},stroke:${colors.dimStroke},color:${colors.dimText}`,
    dim: `classDef dim fill:${colors.dimFill},stroke:${colors.dimStroke},color:${colors.dimText}`,
    external: `classDef external fill:${colors.externalFill},stroke:${colors.externalStroke},stroke-dasharray:5 4,color:${colors.externalText}`,
    warn: `classDef warn fill:${colors.warnFill},stroke:${colors.warnStroke},stroke-width:2px,color:${colors.warnText}`,
  };

  const missing = MERMAID_SEMANTIC_CLASS_NAMES
    .filter((name) => !defined.has(name))
    .map((name) => definitions[name]);
  if (missing.length === 0) return source;

  return `${source.replace(/\s+$/, "")}\n${missing.join("\n")}\n`;
};
