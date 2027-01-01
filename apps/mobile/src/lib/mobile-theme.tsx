import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import {
  DEFAULT_MOBILE_APP_PALETTE,
  readMobileAppPalette,
  readMobileThemePreference,
  writeMobileAppPalette,
  writeMobileThemePreference,
  type MobileAppPalette,
  type MobileThemePreference,
} from "./preferences";
import {
  getMobilePaletteColors,
  type MobilePaletteColors,
  type MobileResolvedTheme,
} from "./mobile-theme-colors";
export {
  getMobilePaletteColors,
  MOBILE_PALETTE_COLORS,
  resolveMobileThemeColor,
  resolveMobileThemeStyles,
  type MobilePaletteColors,
  type MobileResolvedTheme,
} from "./mobile-theme-colors";

type MobileThemeContextValue = {
  preference: MobileThemePreference;
  resolvedTheme: MobileResolvedTheme;
  appPalette: MobileAppPalette;
  paletteColors: MobilePaletteColors;
  setPreference: (preference: MobileThemePreference) => void;
  setAppPalette: (palette: MobileAppPalette) => void;
  toggleTheme: () => void;
};

const MobileThemeContext = createContext<MobileThemeContextValue | null>(null);

export const MobileThemeProvider = ({ children }: { children: ReactNode }) => {
  const systemTheme = useColorScheme();
  const [preference, setPreferenceState] = useState<MobileThemePreference>("system");
  const [appPalette, setAppPaletteState] = useState<MobileAppPalette>(DEFAULT_MOBILE_APP_PALETTE);

  useEffect(() => {
    let active = true;
    void Promise.all([
      readMobileThemePreference().catch(() => "system" as const),
      readMobileAppPalette(),
    ]).then(([storedPreference, storedPalette]) => {
      if (active) {
        setPreferenceState(storedPreference);
        setAppPaletteState(storedPalette);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const resolvedTheme: MobileResolvedTheme = preference === "system" ? (systemTheme === "dark" ? "dark" : "light") : preference;
  const paletteColors = useMemo(
    () => getMobilePaletteColors(resolvedTheme, appPalette),
    [appPalette, resolvedTheme],
  );
  const value = useMemo<MobileThemeContextValue>(() => ({
    preference,
    resolvedTheme,
    appPalette,
    paletteColors,
    setPreference: (nextPreference) => {
      setPreferenceState(nextPreference);
      void writeMobileThemePreference(nextPreference);
    },
    setAppPalette: (nextPalette) => {
      setAppPaletteState(nextPalette);
      void writeMobileAppPalette(nextPalette).catch(() => undefined);
    },
    toggleTheme: () => {
      const nextPreference = resolvedTheme === "dark" ? "light" : "dark";
      setPreferenceState(nextPreference);
      void writeMobileThemePreference(nextPreference);
    },
  }), [appPalette, paletteColors, preference, resolvedTheme]);

  return <MobileThemeContext.Provider value={value}>{children}</MobileThemeContext.Provider>;
};

export const useMobileTheme = () => {
  const context = useContext(MobileThemeContext);
  if (!context) {
    throw new Error("useMobileTheme must be used within MobileThemeProvider");
  }
  return context;
};
