import { expect, test } from "bun:test";
import {
  ANDROID_INSTALL_UPDATE_SOURCES,
  findNewerMobileRelease,
  GITHUB_LATEST_RELEASE_URL,
} from "./mobile-release";

const responseWithTag = (tagName: string, androidVersion = tagName.replace(/^v/, "")) => new Response(JSON.stringify({
  assets: [{
    browser_download_url: `https://github.com/demonerdpity/edgeever/releases/download/${tagName}/edgeever-android-v${androidVersion}-arm64-v8a.apk`,
    digest: `sha256:${"a".repeat(64)}`,
    name: `edgeever-android-v${androidVersion}-arm64-v8a.apk`,
    size: 48_000_000,
  }],
  tag_name: tagName,
}), {
  headers: { "Content-Type": "application/json" },
  status: 200,
});

test("finds a newer formal GitHub release", async () => {
  const release = await findNewerMobileRelease("0.4.14", async () => responseWithTag("v0.4.15"));

  expect(release).toEqual({
    digest: `sha256:${"a".repeat(64)}`,
    downloadUrl: "https://github.com/demonerdpity/edgeever/releases/download/v0.4.15/edgeever-android-v0.4.15-arm64-v8a.apk",
    fileName: "edgeever-android-v0.4.15-arm64-v8a.apk",
    size: 48_000_000,
    version: "0.4.15",
  });
});

test("does not treat the current or an older release as an update", async () => {
  expect(await findNewerMobileRelease("0.4.15", async () => responseWithTag("v0.4.15"))).toBeNull();
  expect(await findNewerMobileRelease("0.4.15", async () => responseWithTag("v0.4.14"))).toBeNull();
});

test("uses the actual reused Android asset version instead of the overall release tag", async () => {
  expect(await findNewerMobileRelease("1.6.50", async () => responseWithTag("v1.7.0", "1.6.50"))).toBeNull();
  expect(await findNewerMobileRelease("1.6.49", async () => responseWithTag("v1.7.0", "1.6.50"))).toEqual({
    digest: `sha256:${"a".repeat(64)}`,
    downloadUrl: "https://github.com/demonerdpity/edgeever/releases/download/v1.7.0/edgeever-android-v1.6.50-arm64-v8a.apk",
    fileName: "edgeever-android-v1.6.50-arm64-v8a.apk",
    size: 48_000_000,
    version: "1.6.50",
  });
});

test("rejects invalid release responses instead of claiming the app is current", async () => {
  await expect(findNewerMobileRelease("0.4.14", async () => responseWithTag("latest"))).rejects.toThrow(
    "Invalid GitHub release version"
  );
  await expect(findNewerMobileRelease("0.4.14", async () => new Response(null, { status: 403 }))).rejects.toThrow(
    "status 403"
  );
  await expect(findNewerMobileRelease("0.4.14", async () => new Response(JSON.stringify({
    assets: [],
    tag_name: "v0.4.15",
  })))).rejects.toThrow("exactly one Android APK");
  await expect(findNewerMobileRelease("0.4.14", async () => new Response(JSON.stringify({
    assets: [{
      browser_download_url: "https://attacker.invalid/edgeever.apk",
      digest: `sha256:${"a".repeat(64)}`,
      name: "edgeever-android-v0.4.15-arm64-v8a.apk",
      size: 48_000_000,
    }],
    tag_name: "v0.4.15",
  })))).rejects.toThrow("exactly one Android APK");
});

test("falls back to recent formal releases when the latest release has no Android APK", async () => {
  const requestedUrls: string[] = [];
  const apkRelease = (tagName: string, extra: Record<string, unknown> = {}) => ({
    ...extra,
    assets: [{
      browser_download_url: `https://github.com/demonerdpity/edgeever/releases/download/${tagName}/edgeever-android-v${tagName.replace(/^v/, "")}-arm64-v8a.apk`,
      digest: `sha256:${"b".repeat(64)}`,
      name: `edgeever-android-v${tagName.replace(/^v/, "")}-arm64-v8a.apk`,
      size: 48_000_000,
    }],
    tag_name: tagName,
  });

  const release = await findNewerMobileRelease("2.85.4", async (input) => {
    const url = String(input);
    requestedUrls.push(url);
    if (url.endsWith("/releases/latest")) {
      return new Response(JSON.stringify({
        assets: [{
          browser_download_url: "https://github.com/demonerdpity/edgeever/releases/download/v2.85.8/EdgeEver-Setup-2.85.8.exe",
          digest: `sha256:${"c".repeat(64)}`,
          name: "EdgeEver-Setup-2.85.8.exe",
          size: 96_000_000,
        }],
        draft: false,
        prerelease: false,
        tag_name: "v2.85.8",
      }), { headers: { "Content-Type": "application/json" }, status: 200 });
    }
    return new Response(JSON.stringify([
      apkRelease("v2.85.8", { draft: true }),
      apkRelease("v2.85.7", { prerelease: true }),
      { assets: [], draft: false, prerelease: false, tag_name: "v2.85.6" },
      apkRelease("v2.85.5", { draft: false, prerelease: false }),
      apkRelease("v2.85.2", { draft: false, prerelease: false }),
    ]), { headers: { "Content-Type": "application/json" }, status: 200 });
  });

  expect(requestedUrls).toEqual([
    "https://api.github.com/repos/demonerdpity/edgeever/releases/latest",
    "https://api.github.com/repos/demonerdpity/edgeever/releases?per_page=10",
  ]);
  expect(release).toEqual({
    digest: `sha256:${"b".repeat(64)}`,
    downloadUrl: "https://github.com/demonerdpity/edgeever/releases/download/v2.85.5/edgeever-android-v2.85.5-arm64-v8a.apk",
    fileName: "edgeever-android-v2.85.5-arm64-v8a.apk",
    size: 48_000_000,
    version: "2.85.5",
  });
});

test("offers the latest GitHub Release as the manual update destination", () => {
  expect(ANDROID_INSTALL_UPDATE_SOURCES).toEqual([
    {
      id: "github",
      url: GITHUB_LATEST_RELEASE_URL,
    },
  ]);
});
