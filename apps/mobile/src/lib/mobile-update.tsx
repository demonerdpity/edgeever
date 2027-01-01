import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Constants from "expo-constants";
import { AppState, Linking, Platform, type AppStateStatus } from "react-native";
import * as Updates from "expo-updates";
import { Alert } from "../components/LocalizedText";
import { apkUpdates, googlePlayUpdates, openGooglePlayDetails } from "../../modules/edgeever-app-store";
import { MobilePlayUpdate } from "./mobile-play-update";
import { useMobileLocale, getMobileCatalog, formatMobileCopy } from "./mobile-locale";
import {
  ANDROID_INSTALL_UPDATE_SOURCES,
  findNewerMobileRelease,
  type MobileInstallUpdateSource,
  type MobileRelease,
} from "./mobile-release";
import { openMobileInstallUpdateSource } from "./mobile-update-destination";

const FOREGROUND_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

type MobileUpdateStatus = "idle" | "checking" | "available" | "downloading" | "ready";
export type MobileUpdateKind = "install" | "ota" | "play";

type MobileUpdateContextValue = {
  availableVersion: string | null;
  checkForUpdate: () => Promise<void>;
  downloadProgress: number | null;
  hasUpdate: boolean;
  installedVersion: string | null;
  isSupported: boolean;
  openUpdate: () => Promise<void>;
  status: MobileUpdateStatus;
  updateKind: MobileUpdateKind | null;
};

const MobileUpdateContext = createContext<MobileUpdateContextValue>({
  availableVersion: null,
  checkForUpdate: async () => undefined,
  downloadProgress: null,
  hasUpdate: false,
  installedVersion: null,
  isSupported: false,
  openUpdate: async () => undefined,
  status: "idle",
  updateKind: null,
});
const MobileUpdateAvailableContext = createContext(false);

export const MobileUpdateProvider = ({ children }: { children: ReactNode }) => {
  const { resolvedLocale } = useMobileLocale();
  const [installRelease, setInstallRelease] = useState<MobileRelease | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [status, setStatus] = useState<MobileUpdateStatus>("idle");
  const [updateKind, setUpdateKind] = useState<MobileUpdateKind | null>(null);
  const activeCheckRef = useRef<Promise<void> | null>(null);
  const lastAutomaticCheckRef = useRef(0);
  const playActiveRef = useRef(false);
  const playUpdate = useMemo(() => new MobilePlayUpdate(googlePlayUpdates, (state) => {
    if (state.status === "unavailable") {
      if (playActiveRef.current) {
        playActiveRef.current = false;
        setUpdateKind("install");
        setStatus("available");
      }
      return;
    }
    playActiveRef.current = true;
    setUpdateKind("play");
    setStatus(state.status);
  }), []);
  const isSupported = !__DEV__ && (Platform.OS === "android" || Updates.isEnabled);
  const installedVersion = Updates.runtimeVersion ?? Constants.expoConfig?.version ?? null;

  const showLinkError = useCallback(() => {
    Alert.alert(
      getMobileCatalog(resolvedLocale).mobile.update.linkOpenFailed,
      getMobileCatalog(resolvedLocale).mobile.update.linkOpenFailedHint
    );
  }, [resolvedLocale]);

  const openManualUpdateSource = useCallback((source: MobileInstallUpdateSource) => {
    void openMobileInstallUpdateSource(source, {
      linking: Linking,
      openGooglePlayDetails,
    }).then((result) => {
      if (result.status !== "google-play-unavailable") {
        return;
      }
      if (result.reason === "not-installed") {
        Alert.alert(
          getMobileCatalog(resolvedLocale).mobile.update.playNotInstalled,
          getMobileCatalog(resolvedLocale).mobile.update.playNotInstalledHint
        );
        return;
      }
      const { fallbackUrl, reason } = result;
      const copy = reason === "disabled"
        ? {
          message: getMobileCatalog(resolvedLocale).mobile.update.playDisabledHint,
          title: getMobileCatalog(resolvedLocale).mobile.update.playDisabled,
        }
        : {
          message: getMobileCatalog(resolvedLocale).mobile.update.playUnavailableHint,
          title: getMobileCatalog(resolvedLocale).mobile.update.playUnavailable,
        };
      Alert.alert(copy.title, copy.message, [
        {
          text: getMobileCatalog(resolvedLocale).common.cancel,
          style: "cancel",
        },
        {
          text: getMobileCatalog(resolvedLocale).mobile.update.openWebListing,
          onPress: () => {
            void Linking.openURL(fallbackUrl).catch(showLinkError);
          },
        },
      ]);
    }).catch(() => {
      showLinkError();
    });
  }, [resolvedLocale, showLinkError]);

  const openInstallUpdateOptions = useCallback((release: MobileRelease | null) => {
    const github = ANDROID_INSTALL_UPDATE_SOURCES.find((source) => source.id === "github");
    if (!github) {
      return;
    }
    Alert.alert(
      getMobileCatalog(resolvedLocale).mobile.update.available,
      !release
        ? getMobileCatalog(resolvedLocale).mobile.update.chooseSourceHint
        : formatMobileCopy(getMobileCatalog(resolvedLocale).mobile.update.releaseAvailable, { version: release.version }),
      [
        {
          text: getMobileCatalog(resolvedLocale).mobile.update.later,
          style: "cancel",
        },
        {
          icon: "github",
          text: getMobileCatalog(resolvedLocale).mobile.update.sources[github.id],
          onPress: () => openManualUpdateSource(github),
        },
      ]
    );
  }, [resolvedLocale, openManualUpdateSource]);

  const runCheck = useCallback((userInitiated: boolean) => {
    if (activeCheckRef.current) {
      return activeCheckRef.current;
    }

    if (!isSupported) {
      if (userInitiated) {
        Alert.alert(
          getMobileCatalog(resolvedLocale).mobile.update.unsupported,
          getMobileCatalog(resolvedLocale).mobile.update.unsupportedHint
        );
      }
      return Promise.resolve();
    }

    const check = (async () => {
      try {
        setStatus("checking");
        if (Platform.OS === "android") {
          try {
            if (!installedVersion) {
              throw new Error("Installed app version is unavailable");
            }
            const release = await findNewerMobileRelease(installedVersion);
            if (release) {
              setInstallRelease(release);
              setUpdateKind("install");
              setStatus("available");
              return;
            }
          } catch {
            // Fall back to Expo's in-app update check when the release API is unavailable.
          }
        }

        const result = Updates.isEnabled ? await Updates.checkForUpdateAsync() : { isAvailable: false };

        if (!result.isAvailable) {
          setInstallRelease(null);
          setUpdateKind(null);
          setStatus("idle");
          if (userInitiated) {
            const updateCopy = getMobileCatalog(resolvedLocale).mobile.update;
            Alert.alert(updateCopy.none, updateCopy.noneHint);
          }
          return;
        }

        setUpdateKind("ota");
        setStatus("available");
      } catch {
        setInstallRelease(null);
        setUpdateKind(null);
        setStatus("idle");
      }
    })();

    activeCheckRef.current = check;
    void check.finally(() => {
      activeCheckRef.current = null;
    });
    return check;
  }, [resolvedLocale, installedVersion, isSupported]);

  const completePlayUpdate = useCallback(async () => {
    if (await googlePlayUpdates.complete()) return;
    Alert.alert(
      getMobileCatalog(resolvedLocale).mobile.update.installFailed,
      getMobileCatalog(resolvedLocale).mobile.update.installFailedHint,
      [
        { text: getMobileCatalog(resolvedLocale).mobile.update.later, style: "cancel" },
        { text: getMobileCatalog(resolvedLocale).mobile.update.chooseSource, onPress: () => openInstallUpdateOptions(installRelease) },
      ]
    );
  }, [resolvedLocale, installRelease, openInstallUpdateOptions]);

  useEffect(() => {
    if (Platform.OS !== "android" || !isSupported) return;
    const subscription = googlePlayUpdates.subscribe(playUpdate.receive);
    return () => subscription.remove();
  }, [isSupported, playUpdate]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = apkUpdates.subscribeProgress((progress) => {
      setDownloadProgress(progress.progress);
    });
    return () => subscription.remove();
  }, []);

  const readyPromptVersionRef = useRef<number | null>(null);
  useEffect(() => {
    if (updateKind !== "play" || status !== "ready" || readyPromptVersionRef.current === playUpdate.state.versionCode) return;
    readyPromptVersionRef.current = playUpdate.state.versionCode;
    Alert.alert(
      getMobileCatalog(resolvedLocale).mobile.update.ready,
      getMobileCatalog(resolvedLocale).mobile.update.playReadyHint,
      [
        { text: getMobileCatalog(resolvedLocale).mobile.update.later, style: "cancel" },
        { text: getMobileCatalog(resolvedLocale).mobile.update.restart, onPress: () => { void completePlayUpdate(); } },
      ]
    );
  }, [completePlayUpdate, resolvedLocale, playUpdate, status, updateKind]);

  useEffect(() => {
    const attemptAutomaticCheck = () => {
      if (Date.now() - lastAutomaticCheckRef.current < FOREGROUND_CHECK_INTERVAL_MS) {
        return;
      }
      lastAutomaticCheckRef.current = Date.now();
      void runCheck(false);
    };
    const timer = setTimeout(attemptAutomaticCheck, 1_500);
    const subscription = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      if (nextState === "active") {
        attemptAutomaticCheck();
      }
    });

    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [isSupported, runCheck]);

  const installAndroidRelease = async (release: MobileRelease): Promise<void> => {
    const zh = resolvedLocale.startsWith("zh");
    const github = ANDROID_INSTALL_UPDATE_SOURCES.find((source) => source.id === "github");
    setStatus("downloading");
    setDownloadProgress(0);
    const result = await apkUpdates.downloadAndInstall({
      downloadUrl: release.downloadUrl,
      fileName: release.fileName,
      expectedDigest: release.digest,
    });
    setDownloadProgress(null);
    setStatus("available");

    if (result.status === "launched") {
      return;
    }
    if (result.status === "permission-required") {
      Alert.alert(
        zh ? "需要安装权限" : "Install permission required",
        zh
          ? "请开启「允许来自此来源的应用」授权后返回，再次点击更新按钮即可直接安装（安装包已缓存，无需重新下载）。"
          : "Allow installing from this source, then come back and tap update again to install. The APK is already cached, so it will not be downloaded again."
      );
      return;
    }
    if (result.status === "signature-mismatch") {
      Alert.alert(
        zh ? "安装包签名不一致" : "Signature mismatch",
        zh
          ? "新版本安装包与当前已安装应用的签名不一致，无法直接覆盖安装。"
          : "The new package is not signed by the same key as the installed app, so it cannot be installed over it.",
        [
          { style: "cancel", text: zh ? "取消" : "Cancel" },
          ...(github ? [{
            icon: "github" as const,
            onPress: () => openManualUpdateSource(github),
            text: zh ? "浏览器下载" : "Download in browser",
          }] : []),
        ]
      );
      return;
    }
    Alert.alert(
      zh ? "更新失败" : "Update failed",
      result.message
        ? `${zh ? "下载或安装更新失败：" : "Could not download or install the update: "}${result.message}`
        : zh
          ? "下载或安装更新失败，请重试或从 GitHub 下载。"
          : "Could not download or install the update. Try again or download it from GitHub.",
      [
        { style: "cancel", text: zh ? "取消" : "Cancel" },
        ...(github ? [{
          icon: "github" as const,
          onPress: () => openManualUpdateSource(github),
          text: zh ? "从 GitHub 下载" : "Download from GitHub",
        }] : []),
        {
          onPress: () => {
            void installAndroidRelease(release);
          },
          text: zh ? "重试" : "Retry",
        },
      ]
    );
  };

  const openUpdate = useCallback(async () => {
    if (updateKind === "play") {
      if (status === "ready") {
        await completePlayUpdate();
      } else if (AppState.currentState !== "background") {
        const result = await playUpdate.start();
        if (result === "unavailable") openInstallUpdateOptions(null);
      }
      return;
    }
    if (updateKind === "install") {
      if (Platform.OS !== "android") {
        return;
      }
      if (installRelease) {
        await installAndroidRelease(installRelease);
      } else {
        openInstallUpdateOptions(null);
      }
      return;
    }

    if (updateKind !== "ota" || !isSupported) {
      return;
    }

    try {
      if (status === "ready") {
        await Updates.reloadAsync();
        return;
      }

      setStatus("downloading");
      const result = await Updates.fetchUpdateAsync();
      if (!result.isNew) {
        setUpdateKind(null);
        setStatus("idle");
        Alert.alert(
          getMobileCatalog(resolvedLocale).mobile.update.none,
          getMobileCatalog(resolvedLocale).mobile.update.noneHint,
        );
        return;
      }

      setStatus("ready");
      Alert.alert(
        getMobileCatalog(resolvedLocale).mobile.update.ready,
        getMobileCatalog(resolvedLocale).mobile.update.readyHint,
        [
          {
            text: getMobileCatalog(resolvedLocale).mobile.update.later,
            style: "cancel",
          },
          {
            text: getMobileCatalog(resolvedLocale).mobile.update.restart,
            onPress: () => {
              void Updates.reloadAsync();
            },
          },
        ]
      );
    } catch {
      setStatus("available");
      Alert.alert(
        getMobileCatalog(resolvedLocale).mobile.update.failed,
        getMobileCatalog(resolvedLocale).mobile.update.failedHint
      );
    }
  }, [completePlayUpdate, resolvedLocale, installRelease, isSupported, openInstallUpdateOptions, playUpdate, status, updateKind]);

  const hasUpdate = status === "available" || status === "ready" || status === "downloading";
  const availableVersion = installRelease?.version ?? null;
  const value = useMemo<MobileUpdateContextValue>(
    () => ({
      availableVersion,
      checkForUpdate: () => {
        return runCheck(true);
      },
      downloadProgress,
      hasUpdate,
      installedVersion,
      isSupported,
      openUpdate,
      status,
      updateKind,
    }),
    [availableVersion, downloadProgress, hasUpdate, installedVersion, isSupported, openUpdate, runCheck, status, updateKind]
  );

  return (
    <MobileUpdateAvailableContext.Provider value={hasUpdate}>
      <MobileUpdateContext.Provider value={value}>{children}</MobileUpdateContext.Provider>
    </MobileUpdateAvailableContext.Provider>
  );
};

export const useMobileUpdate = () => useContext(MobileUpdateContext);
export const useMobileUpdateAvailable = () => useContext(MobileUpdateAvailableContext);
