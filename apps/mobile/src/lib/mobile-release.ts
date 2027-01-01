import { clean, gt, valid } from "semver";

const LATEST_RELEASE_API_URL = "https://api.github.com/repos/demonerdpity/edgeever/releases/latest";
const RECENT_RELEASES_API_URL = "https://api.github.com/repos/demonerdpity/edgeever/releases?per_page=10";

export const GITHUB_LATEST_RELEASE_URL = "https://github.com/demonerdpity/edgeever/releases/latest";

type MobileInstallUpdateSourceBase = {
  url: string;
};

export type MobileInstallUpdateSource =
  | MobileInstallUpdateSourceBase & {
    applicationId: string;
    fallbackUrl: string;
    id: "google-play";
  }
  | MobileInstallUpdateSourceBase & {
    id: "github";
  };

/** Manual destinations presented when a newer Android binary is available. */
export const ANDROID_INSTALL_UPDATE_SOURCES: readonly MobileInstallUpdateSource[] = [
  {
    id: "github",
    url: GITHUB_LATEST_RELEASE_URL,
  },
];

type GitHubRelease = {
  assets?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  tag_name?: unknown;
};

export type MobileRelease = {
  digest: string;
  downloadUrl: string;
  fileName: string;
  size: number;
  version: string;
};

const normalizeVersion = (value: string) => {
  const normalized = clean(value);
  return normalized && valid(normalized) ? normalized : null;
};

const ANDROID_ASSET_PATTERN = /^edgeever-android-v(\d+\.\d+\.\d+)-arm64-v8a\.apk$/;

const findAndroidReleaseAsset = (assets: unknown): MobileRelease | null => {
  if (!Array.isArray(assets)) return null;
  const releases = assets
    .map((asset) => {
      if (
        !asset ||
        typeof asset !== "object" ||
        !("name" in asset) ||
        typeof asset.name !== "string"
      ) {
        return null;
      }
      const version = ANDROID_ASSET_PATTERN.exec(asset.name)?.[1];
      if (
        !version ||
        !("browser_download_url" in asset) ||
        typeof asset.browser_download_url !== "string" ||
        !asset.browser_download_url.startsWith("https://github.com/demonerdpity/edgeever/releases/download/") ||
        !("digest" in asset) ||
        typeof asset.digest !== "string" ||
        !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
        !("size" in asset) ||
        typeof asset.size !== "number" ||
        !Number.isSafeInteger(asset.size) ||
        asset.size <= 0
      ) {
        return null;
      }
      return {
        digest: asset.digest,
        downloadUrl: asset.browser_download_url,
        fileName: asset.name,
        size: asset.size,
        version,
      };
    })
    .filter((release): release is MobileRelease => Boolean(release));
  return releases.length === 1 ? releases[0] : null;
};

const fetchGitHubRelease = async (fetchRelease: typeof fetch) => {
  const response = await fetchRelease(LATEST_RELEASE_API_URL, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub release check failed with status ${response.status}`);
  }
  return await response.json() as GitHubRelease;
};

// Desktop-only releases can become "latest". Scan recent formal releases for the
// newest one that actually ships an Android APK; lack of a usable list is not an update.
const findRecentAndroidRelease = async (fetchRelease: typeof fetch): Promise<MobileRelease | null> => {
  let releases: unknown;
  try {
    const response = await fetchRelease(RECENT_RELEASES_API_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!response.ok) return null;
    releases = await response.json();
  } catch {
    return null;
  }
  if (!Array.isArray(releases)) return null;
  for (const release of releases) {
    if (!release || typeof release !== "object" || !("assets" in release)) continue;
    if (("draft" in release && release.draft) || ("prerelease" in release && release.prerelease)) continue;
    const asset = findAndroidReleaseAsset(release.assets);
    if (asset) return asset;
  }
  return null;
};

export const findNewerMobileRelease = async (
  currentVersion: string,
  fetchRelease: typeof fetch = fetch
): Promise<MobileRelease | null> => {
  const normalizedCurrentVersion = normalizeVersion(currentVersion);
  if (!normalizedCurrentVersion) {
    throw new Error(`Invalid installed app version: ${currentVersion}`);
  }

  const release = await fetchGitHubRelease(fetchRelease);
  if (typeof release.tag_name !== "string") {
    throw new Error("GitHub release response does not contain a version tag");
  }
  const releaseVersion = normalizeVersion(release.tag_name);
  if (!releaseVersion) {
    throw new Error(`Invalid GitHub release version: ${release.tag_name}`);
  }
  const latestRelease = findAndroidReleaseAsset(release.assets)
    ?? await findRecentAndroidRelease(fetchRelease);
  if (!latestRelease) {
    throw new Error("GitHub release response does not contain exactly one Android APK");
  }

  return gt(latestRelease.version, normalizedCurrentVersion) ? latestRelease : null;
};
