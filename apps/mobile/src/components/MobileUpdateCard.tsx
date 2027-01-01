import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { StyleSheet, View } from "react-native";
import { ActivityIndicator, RefreshCw } from "./icons";
import { Pressable, Text } from "./LocalizedText";
import { useMobileLocale, getMobileCatalog } from "../lib/mobile-locale";
import { useMobileUpdate } from "../lib/mobile-update";
import { useMobileTheme, resolveMobileThemeStyles } from "../lib/mobile-theme";

export const MobileUpdateCard = () => {
  const { resolvedLocale } = useMobileLocale();
  const { resolvedTheme, appPalette } = useMobileTheme();
  const { availableVersion, checkForUpdate, downloadProgress, hasUpdate, isSupported, openUpdate, status, updateKind } = useMobileUpdate();
  const busy = status === "checking" || status === "downloading";
  const styles = resolveMobileThemeStyles(baseStyles, resolvedTheme, appPalette);
  const updateCopy = getMobileCatalog(resolvedLocale).mobile.update;
  const checkLabel = status === "checking"
    ? updateCopy.checking
    : updateCopy.checkForUpdates;
  const installLabel = availableVersion ? `${updateCopy.downloadUpdate} v${availableVersion}` : updateCopy.downloadUpdate;
  const openLabel = status === "downloading"
    ? downloadProgress !== null
      ? `${updateCopy.downloadingUpdate} ${downloadProgress}%`
      : updateCopy.downloadingUpdate
    : status === "ready"
      ? updateCopy.restartToApply
      : updateKind === "install"
        ? installLabel
        : updateKind === "ota"
          ? updateCopy.downloadUpdate
          : updateKind === "play"
            ? updateCopy.updateWithGooglePlay
            : updateCopy.chooseSource;

  return (
    <View style={styles.card}>
      <View style={styles.copy}>
        <Text style={styles.title}>{getMobileCatalog(resolvedLocale).mobile.update.title}</Text>
        <Text style={styles.description}>
          {getMobileCatalog(resolvedLocale).mobile.update.description}
        </Text>
        <Text style={styles.version}>
          {getMobileCatalog(resolvedLocale).mobile.update.currentVersion}: v{Updates.runtimeVersion ?? Constants.expoConfig?.version ?? "unknown"}
        </Text>
      </View>
      {hasUpdate ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy, disabled: busy }}
          disabled={busy}
          onPress={() => void openUpdate()}
          style={[styles.button, busy && styles.buttonDisabled]}
        >
          {status === "downloading" ? <ActivityIndicator color="#2a3037" size="small" /> : <RefreshCw color="#2a3037" size={16} />}
          <Text style={styles.buttonText}>{openLabel}</Text>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={() => void checkForUpdate()}
        style={[styles.button, busy && styles.buttonDisabled]}
      >
        {status === "checking" ? <ActivityIndicator color="#2a3037" size="small" /> : <RefreshCw color="#2a3037" size={16} />}
        <Text style={styles.buttonText}>{checkLabel}</Text>
      </Pressable>
      {!isSupported ? (
        <Text style={styles.hint}>
          {getMobileCatalog(resolvedLocale).mobile.update.releaseBuildsOnly}
        </Text>
      ) : null}
    </View>
  );
};

const baseStyles = StyleSheet.create({
  card: {
    borderTopColor: "#f1f5f9",
    borderTopWidth: 1,
    gap: 12,
    padding: 16,
  },
  copy: {
    gap: 4,
  },
  title: {
    color: "#2a3037",
    fontSize: 14,
    fontWeight: "700",
  },
  description: {
    color: "#64748b",
    fontSize: 12,
    lineHeight: 17,
  },
  version: {
    color: "#64748b",
    fontSize: 12,
    fontVariant: ["tabular-nums"],
    lineHeight: 17,
  },
  button: {
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#f1f5f9",
    borderColor: "#e2e8f0",
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 14,
  },
  buttonDisabled: {
    opacity: 0.65,
  },
  buttonText: {
    color: "#2a3037",
    fontSize: 13,
    fontWeight: "700",
  },
  hint: {
    color: "#94a3b8",
    fontSize: 11,
    lineHeight: 16,
  },
});
