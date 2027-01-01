import { requireNativeModule } from "expo";

export type GooglePlayOpenResult = "disabled" | "not-installed" | "opened" | "unavailable";

export type ApkUpdateInstallResult =
  | "launched"
  | "permission-required"
  | "signature-mismatch"
  | "checksum-mismatch"
  | "download-failed"
  | "invalid-request"
  | "unsupported";

export type ApkUpdateProgress = {
  progress: number;
  receivedBytes: number;
  totalBytes: number;
};

export type ApkUpdateInstallResponse = {
  status: ApkUpdateInstallResult;
  message?: string;
};

type ApkUpdateInstallRequest = {
  downloadUrl: string;
  fileName: string;
  expectedDigest: string;
};

type EdgeEverAppStoreNativeModule = {
  openGooglePlayDetails: (applicationId: string) => Promise<GooglePlayOpenResult | boolean>;
  getGooglePlayUpdate?: () => Promise<GooglePlayUpdateState>;
  startGooglePlayUpdate?: () => Promise<GooglePlayUpdateResult>;
  completeGooglePlayUpdate?: () => Promise<boolean>;
  downloadAndInstallApk?: (
    downloadUrl: string,
    fileName: string,
    expectedDigest: string
  ) => Promise<ApkUpdateInstallResponse>;
  addListener: {
    (event: "onGooglePlayUpdate", listener: (state: GooglePlayUpdateState) => void): { remove: () => void };
    (event: "onApkUpdateProgress", listener: (progress: ApkUpdateProgress) => void): { remove: () => void };
  };
};

export type GooglePlayUpdateState = {
  status: "unavailable" | "available" | "downloading" | "ready";
  versionCode: number;
};
export type GooglePlayUpdateResult = "accepted" | "cancelled" | "unavailable";

// Older installed binaries can receive this JS through OTA before the native SDK.
// Missing native methods must therefore behave like an unavailable Play update.
export const googlePlayUpdates = {
  async check(): Promise<GooglePlayUpdateState> {
    try {
      return await requireNativeModule<EdgeEverAppStoreNativeModule>("EdgeEverAppStore")
        .getGooglePlayUpdate?.() ?? { status: "unavailable", versionCode: 0 };
    } catch {
      return { status: "unavailable", versionCode: 0 };
    }
  },
  async start(): Promise<GooglePlayUpdateResult> {
    try {
      return await requireNativeModule<EdgeEverAppStoreNativeModule>("EdgeEverAppStore")
        .startGooglePlayUpdate?.() ?? "unavailable";
    } catch {
      return "unavailable";
    }
  },
  async complete(): Promise<boolean> {
    try {
      return await requireNativeModule<EdgeEverAppStoreNativeModule>("EdgeEverAppStore")
        .completeGooglePlayUpdate?.() ?? false;
    } catch {
      return false;
    }
  },
  subscribe(listener: (state: GooglePlayUpdateState) => void): { remove: () => void } {
    try {
      const module = requireNativeModule<EdgeEverAppStoreNativeModule>("EdgeEverAppStore");
      return module.getGooglePlayUpdate
        ? module.addListener("onGooglePlayUpdate", listener)
        : { remove() {} };
    } catch {
      return { remove() {} };
    }
  },
};

// Same compatibility rule as Play: an older binary without the native APK updater
// reports "unsupported" so the JS layer can fall back to the GitHub release page.
export const apkUpdates = {
  async downloadAndInstall(request: ApkUpdateInstallRequest): Promise<ApkUpdateInstallResponse> {
    try {
      const nativeModule = requireNativeModule<EdgeEverAppStoreNativeModule>("EdgeEverAppStore");
      if (!nativeModule.downloadAndInstallApk) {
        return { status: "unsupported" };
      }
      return await nativeModule.downloadAndInstallApk(
        request.downloadUrl,
        request.fileName,
        request.expectedDigest
      );
    } catch {
      return { status: "unsupported" };
    }
  },
  subscribeProgress(listener: (progress: ApkUpdateProgress) => void): { remove: () => void } {
    try {
      const module = requireNativeModule<EdgeEverAppStoreNativeModule>("EdgeEverAppStore");
      return module.downloadAndInstallApk
        ? module.addListener("onApkUpdateProgress", listener)
        : { remove() {} };
    } catch {
      return { remove() {} };
    }
  },
};

export const openGooglePlayDetails = async (applicationId: string): Promise<GooglePlayOpenResult> => {
  const result = await requireNativeModule<EdgeEverAppStoreNativeModule>("EdgeEverAppStore")
    .openGooglePlayDetails(applicationId);
  if (result === true) {
    return "opened";
  }
  if (result === false) {
    return "unavailable";
  }
  return result;
};
