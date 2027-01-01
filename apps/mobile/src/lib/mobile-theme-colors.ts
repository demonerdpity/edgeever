import type { MobileAppPalette } from "./preferences";

export type MobileResolvedTheme = "light" | "dark";
export type MobileThemeColorUsage = "foreground" | "background" | "border";

/** Semantic colors resolved for a concrete (theme, app palette) pair. */
export type MobilePaletteColors = {
  canvas: string;
  sidebar: string;
  card: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  neutralFill: string;
  neutralFillStrong: string;
  neutralSolid: string;
  onNeutralSolid: string;
};

type MobilePaletteToken = keyof MobilePaletteColors;

type MobilePaletteDefinition = {
  light: MobilePaletteColors;
  dark: MobilePaletteColors;
};

/**
 * Built-in palettes shared with the web/desktop app. Core values for each
 * palette follow the product design tokens; supporting surfaces are derived
 * from the same hue so native chrome and the DOM editor stay in sync.
 */
export const MOBILE_PALETTE_COLORS: Record<MobileAppPalette, MobilePaletteDefinition> = {
  "claude-warm": {
    light: {
      canvas: "#F7F4EE",
      sidebar: "#F5F2EB",
      card: "#FAF8F3",
      border: "#E6E0D5",
      borderStrong: "#D5CFC2",
      accent: "#5B7285",
      accentSoft: "#EEF2F5",
      onAccent: "#FFFFFF",
      text: "#2E2D2A",
      textSecondary: "#575350",
      textTertiary: "#7D786F",
      neutralFill: "#EAE4DA",
      neutralFillStrong: "#DCD5C8",
      neutralSolid: "#2E2D2A",
      onNeutralSolid: "#F7F4EE",
    },
    dark: {
      canvas: "#161513",
      sidebar: "#1D1B18",
      card: "#23211E",
      border: "#33302B",
      borderStrong: "#4A453E",
      accent: "#8CA3B8",
      accentSoft: "#262E34",
      onAccent: "#161513",
      text: "#E8E4DC",
      textSecondary: "#B8B1A5",
      textTertiary: "#8F887D",
      neutralFill: "#2A2723",
      neutralFillStrong: "#3A3630",
      neutralSolid: "#3E3A33",
      onNeutralSolid: "#F5F1E8",
    },
  },
  "morandi-blue": {
    light: {
      canvas: "#EFF2F6",
      sidebar: "#E6EBF1",
      card: "#F9FBFD",
      border: "#D6DEE8",
      borderStrong: "#BCC8D6",
      accent: "#4A7298",
      accentSoft: "#DCE7F2",
      onAccent: "#FFFFFF",
      text: "#1E2833",
      textSecondary: "#52606E",
      textTertiary: "#667382",
      neutralFill: "#E6EBF1",
      neutralFillStrong: "#D5DEE8",
      neutralSolid: "#2B3642",
      onNeutralSolid: "#F7FAFC",
    },
    dark: {
      canvas: "#161B22",
      sidebar: "#1B2129",
      card: "#202833",
      border: "#2E3845",
      borderStrong: "#435063",
      accent: "#7AA2C9",
      accentSoft: "#1F2D3C",
      onAccent: "#10161D",
      text: "#E4EBF2",
      textSecondary: "#A9B6C4",
      textTertiary: "#8794A3",
      neutralFill: "#242C37",
      neutralFillStrong: "#313B49",
      neutralSolid: "#38434F",
      onNeutralSolid: "#F2F6FA",
    },
  },
  "mist-violet": {
    light: {
      canvas: "#F3F1F7",
      sidebar: "#EAE6F1",
      card: "#FBF9FD",
      border: "#DCD6E7",
      borderStrong: "#C5BDD5",
      accent: "#7B63A6",
      accentSoft: "#E8E1F3",
      onAccent: "#FFFFFF",
      text: "#221E2C",
      textSecondary: "#5B546C",
      textTertiary: "#6F6781",
      neutralFill: "#EAE6F1",
      neutralFillStrong: "#DBD5E6",
      neutralSolid: "#302B3C",
      onNeutralSolid: "#F9F7FC",
    },
    dark: {
      canvas: "#181620",
      sidebar: "#1E1B28",
      card: "#252232",
      border: "#353046",
      borderStrong: "#4B4560",
      accent: "#A792D1",
      accentSoft: "#2C2740",
      onAccent: "#17131F",
      text: "#ECE7F5",
      textSecondary: "#B3ABC4",
      textTertiary: "#9189A3",
      neutralFill: "#282536",
      neutralFillStrong: "#373349",
      neutralSolid: "#403B52",
      onNeutralSolid: "#F6F3FB",
    },
  },
  "linear-slate": {
    light: {
      canvas: "#F1F2F4",
      sidebar: "#E8EAEE",
      card: "#FFFFFF",
      border: "#DCDFE5",
      borderStrong: "#C4C9D2",
      accent: "#5E6AD2",
      accentSoft: "#E3E6F8",
      onAccent: "#FFFFFF",
      text: "#1B1D22",
      textSecondary: "#545A65",
      textTertiary: "#6B727E",
      neutralFill: "#E8EAEE",
      neutralFillStrong: "#D9DCE3",
      neutralSolid: "#2A2D34",
      onNeutralSolid: "#F7F8FA",
    },
    dark: {
      canvas: "#111215",
      sidebar: "#16181D",
      card: "#1B1E24",
      border: "#2A2E38",
      borderStrong: "#3E4452",
      accent: "#818CF8",
      accentSoft: "#222741",
      onAccent: "#0F1117",
      text: "#E7E9EE",
      textSecondary: "#A4AAB6",
      textTertiary: "#878E9A",
      neutralFill: "#20242B",
      neutralFillStrong: "#2D323D",
      neutralSolid: "#353B47",
      onNeutralSolid: "#F3F5F9",
    },
  },
  "everforest-sage": {
    light: {
      canvas: "#F2EFE4",
      sidebar: "#E9E5D7",
      card: "#FAF8F0",
      border: "#DBD6C4",
      borderStrong: "#C3BDAA",
      accent: "#5B8A68",
      accentSoft: "#DFEADD",
      onAccent: "#FFFFFF",
      text: "#23281F",
      textSecondary: "#5A6254",
      textTertiary: "#6C7466",
      neutralFill: "#E9E5D7",
      neutralFillStrong: "#DAD5C4",
      neutralSolid: "#2C322B",
      onNeutralSolid: "#F7F5EC",
    },
    dark: {
      canvas: "#1E2320",
      sidebar: "#232925",
      card: "#29302B",
      border: "#3A443D",
      borderStrong: "#4F5D53",
      accent: "#83B08E",
      accentSoft: "#28382D",
      onAccent: "#131915",
      text: "#E4E9E1",
      textSecondary: "#A9B4A8",
      textTertiary: "#8D998E",
      neutralFill: "#2E3631",
      neutralFillStrong: "#3C473F",
      neutralSolid: "#434F47",
      onNeutralSolid: "#F1F5EF",
    },
  },
};

export const getMobilePaletteColors = (
  theme: MobileResolvedTheme,
  appPalette: MobileAppPalette = "claude-warm",
): MobilePaletteColors => {
  const definition = MOBILE_PALETTE_COLORS[appPalette] ?? MOBILE_PALETTE_COLORS["claude-warm"];
  return definition[theme];
};

// Original mobile styles were authored against the neutral white/gray light
// palette and the brand green. Each entry maps to a semantic palette token so
// every built-in palette resolves both its light and dark surfaces.
const foregroundTokens: Record<string, MobilePaletteToken> = {
  "#020617": "text",
  "#0f172a": "text",
  "#18181b": "text",
  "#1e293b": "text",
  "#17211a": "text",
  "#27272a": "text",
  "#2a3037": "text",
  "#334155": "textSecondary",
  "#363c44": "textSecondary",
  "#404040": "textSecondary",
  "#45494e": "textSecondary",
  "#475569": "textSecondary",
  "#525252": "textSecondary",
  "#525b66": "textSecondary",
  "#64748b": "textSecondary",
  "#7b8490": "textTertiary",
  "#94a3b8": "textTertiary",
  "#047857": "accent",
  "#059669": "accent",
  "#10b981": "accent",
  "#12c578": "accent",
  "#16a06e": "accent",
  "#24cf83": "accent",
  "#15803d": "accent",
};

const backgroundTokens: Record<string, MobilePaletteToken> = {
  "#ffffff": "card",
  "#fff": "card",
  "#f8fafc": "canvas",
  "#f7f8fa": "canvas",
  "#f7faf7": "canvas",
  "#f8f8f8": "canvas",
  "#f1f5f9": "neutralFill",
  "#f3f5f8": "neutralFill",
  "#f3f4f6": "neutralFill",
  "#f0f0f0": "neutralFill",
  "#e2e8f0": "neutralFillStrong",
  "#e4e7ec": "neutralFillStrong",
  "#e8ecf0": "neutralFillStrong",
  "#cbd5e1": "neutralFillStrong",
  "#020617": "neutralSolid",
  "#0f172a": "neutralSolid",
  "#18181b": "neutralSolid",
  "#27272a": "neutralSolid",
  "#2a3037": "neutralSolid",
  "#45494e": "neutralSolid",
  "#363c44": "neutralSolid",
  "#334155": "neutralSolid",
  "#525252": "neutralSolid",
  "#047857": "accent",
  "#059669": "accent",
  "#10b981": "accent",
  "#12c578": "accent",
  "#16a06e": "accent",
  "#24cf83": "accent",
};

const borderTokens: Record<string, MobilePaletteToken> = {
  "#ffffff": "card",
  "#fff": "card",
  "#f1f5f9": "border",
  "#f3f5f8": "border",
  "#e2e8f0": "border",
  "#e4e7ec": "border",
  "#e8ecf0": "border",
  "#dce7dd": "border",
  "#cbd5e1": "borderStrong",
  "#cad8cc": "borderStrong",
  "#2a3037": "borderStrong",
  "#45494e": "borderStrong",
  "#363c44": "borderStrong",
  "#525252": "borderStrong",
  "#0f172a": "borderStrong",
  "#020617": "borderStrong",
  "#334155": "borderStrong",
  "#047857": "accent",
  "#059669": "accent",
  "#10b981": "accent",
  "#12c578": "accent",
  "#16a06e": "accent",
  "#24cf83": "accent",
};

const tokenMaps: Record<MobileThemeColorUsage, Record<string, MobilePaletteToken>> = {
  foreground: foregroundTokens,
  background: backgroundTokens,
  border: borderTokens,
};

// Values already expressed in the old dark palette still remap to the active
// palette when a component picks a dark-mode color directly.
const darkForegroundAliases: Record<string, MobilePaletteToken> = {
  "#f2f2f2": "text",
  "#e8eaed": "text",
  "#dddddf": "textSecondary",
  "#b6b6b8": "textSecondary",
  "#949598": "textTertiary",
  "#34d399": "accent",
  "#36d98e": "accent",
  "#6ee7b7": "accent",
};

const darkBackgroundAliases: Record<string, MobilePaletteToken> = {
  "#121315": "canvas",
  "#1d1e20": "card",
  "#27282a": "neutralFill",
  "#2d3035": "neutralFill",
  "#323437": "neutralFillStrong",
  "#383a3d": "neutralFillStrong",
  "#3a3e45": "neutralSolid",
  "#484a4c": "neutralSolid",
};

const darkBorderAliases: Record<string, MobilePaletteToken> = {
  "#1d1e20": "card",
  "#2c2e31": "border",
  "#383a3d": "border",
  "#4e5156": "borderStrong",
  "#555961": "borderStrong",
};

const darkAliasMaps: Record<MobileThemeColorUsage, Record<string, MobilePaletteToken>> = {
  foreground: darkForegroundAliases,
  background: darkBackgroundAliases,
  border: darkBorderAliases,
};

const semanticDarkMaps: Record<MobileThemeColorUsage, Record<string, string>> = {
  foreground: {
    "#0f766e": "#5eead4",
    "#134e4a": "#99f6e4",
    "#92400e": "#fde68a",
    "#78350f": "#fde68a",
    "#b45309": "#fbbf24",
    "#c2410c": "#fdba74",
    "#1d4ed8": "#93c5fd",
    "#1e3a8a": "#bfdbfe",
    "#991b1b": "#fca5a5",
    "#dc2626": "#fca5a5",
    "#b91c1c": "#fca5a5",
    "#be123c": "#fda4af",
    "#e11d48": "#fb7185",
  },
  background: {
    "#ecfdf5": "#21342b",
    "#ecfdf3": "#21342b",
    "#d1fae5": "#21342b",
    "#f0fdf4": "#1c2b24",
    "#fef2f2": "#450a0a",
    "#fff1f2": "#4c0519",
    "#fffbeb": "#451a03",
    "#fef3c7": "#78350f",
    "#fff7ed": "#431407",
    "#eff6ff": "#172554",
    "#ccfbf1": "#134e4a",
  },
  border: {
    "#a7f3d0": "#5b8270",
    "#fecaca": "#7f1d1d",
    "#fda4af": "#9f1239",
    "#bbf7d0": "#5b8270",
    "#fde68a": "#92400e",
    "#bfdbfe": "#1e3a8a",
    "#fecdd3": "#9f1239",
  },
};

export const resolveMobileThemeColor = (
  value: string | undefined,
  theme: MobileResolvedTheme,
  usage: MobileThemeColorUsage = "foreground",
  appPalette: MobileAppPalette = "claude-warm",
) => {
  if (typeof value !== "string") {
    return value;
  }
  const key = value.toLowerCase();
  const colors = getMobilePaletteColors(theme, appPalette);
  const token = tokenMaps[usage][key] ?? (theme === "dark" ? darkAliasMaps[usage][key] : undefined);
  if (token) {
    return colors[token];
  }
  if (theme === "dark") {
    return semanticDarkMaps[usage][key] ?? value;
  }
  return value;
};

export const resolveMobileThemeStyles = <T extends Record<string, unknown>>(
  styleSheet: T,
  theme: MobileResolvedTheme,
  appPalette: MobileAppPalette = "claude-warm",
): T => {
  return Object.fromEntries(
    Object.entries(styleSheet).map(([styleName, styleValue]) => {
      if (!styleValue || typeof styleValue !== "object") {
        return [styleName, styleValue];
      }
      const resolvedStyle = Object.fromEntries(
        Object.entries(styleValue).map(([property, value]) => {
          if (property === "color" || property === "tintColor") {
            return [property, typeof value === "string" ? resolveMobileThemeColor(value, theme, "foreground", appPalette) : value];
          }
          if (property === "backgroundColor") {
            return [property, typeof value === "string" ? resolveMobileThemeColor(value, theme, "background", appPalette) : value];
          }
          if (property.startsWith("border") && property.endsWith("Color")) {
            return [property, typeof value === "string" ? resolveMobileThemeColor(value, theme, "border", appPalette) : value];
          }
          return [property, value];
        })
      );
      return [styleName, resolvedStyle];
    })
  ) as T;
};
