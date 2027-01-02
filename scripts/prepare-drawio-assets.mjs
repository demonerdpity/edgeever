import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGunzip } from "node:zlib";

export const DRAWIO_VERSION = "33.0.9";
export const DEFAULT_DRAWIO_TARBALL_URL = `https://github.com/jgraph/drawio/archive/refs/tags/v${DRAWIO_VERSION}.tar.gz`;
export const DRAWIO_VERSION_FILE = ".drawio-version";
export const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export const defaultOutputDir = join(projectRoot, "apps", "web", "public", "drawio");

const KEPT_TOP_LEVEL_FILES = new Set([
  "index.html",
  "favicon.ico",
  "PreConfig.js",
  "PostConfig.js",
]);

const KEPT_TOP_LEVEL_DIRS = new Set([
  "js",
  "styles",
  "images",
  "resources",
  "shapes",
  "stencils",
  "math4",
  "mxgraph",
]);

const EXCLUDED_SEGMENT_PATTERN = /^(?:WEB-INF|META-INF|plugins|connect|dropbox|onedrive|gdrive|trello|notion|gitlab|github)$/i;
const EXCLUDED_JS_CLOUD_FILE_PATTERN = /(?:^|\/)(?:dropbox|onedrive|gdrive|trello|notion|gitlab|github)[^/]*$/i;
const EXCLUDED_DEV_OR_INTEGRATION_PATH_PATTERN = /^(?:js\/(?:diagramly|grapheditor)\/|js\/(?:integrate\.min|viewer\.min|embed\.dev)\.js$|mxgraph\/(?:src\/|mxClient\.js$))/;

export const OFFLINE_PRECONFIG_JS = `/**
 * EdgeEver offline draw.io pre-configuration.
 * Disables cloud storage integrations and outbound telemetry/network requests.
 */
window.DRAWIO_PUBLIC_BUILD = true;
window.EXPORT_URL = "";
window.SAVE_URL = "";
window.OPEN_URL = "";
window.PROXY_URL = "";
window.PLANT_URL = "";
window.DRAWIO_BASE_URL = ".";
window.DRAWIO_VIEWER_URL = null;
window.DRAWIO_LIGHTBOX_URL = "";
window.DRAW_MATH_URL = "math4/es5";
window.DRAWIO_CONFIG = window.DRAWIO_CONFIG || {};
window.urlParams = window.urlParams || {};
window.urlParams["offline"] = "1";
window.urlParams["stealth"] = "1";
window.urlParams["sync"] = "manual";
window.urlParams["gapi"] = "0";
window.urlParams["db"] = "0";
window.urlParams["od"] = "0";
window.urlParams["gh"] = "0";
window.urlParams["gl"] = "0";
window.urlParams["tr"] = "0";
`;

/** Marks the block EdgeEver owns inside draw.io's own `js/PostConfig.js`. */
export const POSTCONFIG_THEME_MARKER = "// EdgeEver theme bridge (generated; do not edit).";

/**
 * Injected into draw.io's `js/PostConfig.js`. The embed host posts
 * `{ action: "edgeever-theme", isDark, vars }` on every theme change; this
 * listener turns those resolved colors into one stylesheet so the offline
 * workbench inherits the EdgeEver palette instead of draw.io's default chrome.
 */
export const OFFLINE_POSTCONFIG_JS = `${POSTCONFIG_THEME_MARKER}
(function () {
  var STYLE_ID = "edgeever-drawio-theme";

  function readPayload(data) {
    if (!data) return null;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch (error) {
        return null;
      }
    }
    if (!data || typeof data !== "object" || data.action !== "edgeever-theme") return null;
    return data;
  }

  function buildCss(vars, isDark) {
    var canvas = vars.canvas || "#f7f4ee";
    var editor = vars.editor || canvas;
    var sidebar = vars.sidebar || editor;
    var divider = vars.divider || "rgba(0, 0, 0, 0.12)";
    var hover = vars.hover || sidebar;
    var selection = vars.selection || hover;
    var brand = vars.brand || "#5b7285";
    var brandHover = vars.brandHover || brand;
    var fg = vars.fg || "#1f1f1f";
    var page = isDark ? vars.surface || editor : editor;

    return [
      ".geDiagramContainer{background:" + canvas + " !important;}",
      ".geBackgroundPage{background:" + page + " !important;border-color:" + divider + " !important;box-shadow:0 1px 3px rgba(0, 0, 0, 0.10);}",
      ".geMenubarContainer,.geToolbarContainer,.geToolbar,.geTabContainer{background:" + sidebar + " !important;color:" + fg + " !important;border-color:" + divider + " !important;}",
      ".geMenubarContainer,.geToolbarContainer{border-bottom:1px solid " + divider + " !important;}",
      ".geToolbarContainer .geButton,.geToolbarContainer .geTitle,.geMenubarContainer .geItem{border-radius:6px;}",
      ".geToolbarContainer .geButton:hover,.geToolbarContainer .geTitle:hover,.geMenubarContainer .geItem:hover{background:" + hover + " !important;}",
      ".geToolbarContainer .geButton.geActive,.geToolbarContainer .geTitle.geActive,.geToolbarContainer .geButton:active{background:" + selection + " !important;color:" + fg + " !important;}",
      ".geSidebarContainer,.geFormatContainer,.geDialog,.mxWindow{background:" + sidebar + " !important;border:1px solid " + divider + " !important;border-radius:10px;box-shadow:0 10px 24px rgba(0, 0, 0, 0.12);color:" + fg + " !important;}",
      ".geHsplit,.geVsplit{background:transparent !important;border-color:" + divider + " !important;}",
      ".mxWindowTitle,.geWindowTitle{background:" + sidebar + " !important;color:" + fg + " !important;border-bottom:1px solid " + divider + " !important;}",
      ".geSidebarContainer .geTitle,.geFormatContainer .geTitle{color:" + fg + " !important;}",
      ".geSidebar .geItem:hover,.geSidebarContainer .geItem:hover{background:" + hover + " !important;}",
      ".gePrimaryBtn{background:" + brand + " !important;border-color:" + brand + " !important;color:#ffffff !important;border-radius:6px;}",
      ".gePrimaryBtn:hover{background:" + brandHover + " !important;border-color:" + brandHover + " !important;}",
      "input,textarea,select{background:" + editor + " !important;border:1px solid " + divider + " !important;color:" + fg + " !important;border-radius:6px;}",
      "hr,.geSeparator{border-color:" + divider + " !important;}"
    ].join("\\n");
  }

  function applyTheme(payload) {
    var css = buildCss(payload.vars || {}, !!payload.isDark);
    var style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(style);
    }
    style.textContent = css;
    if (document.documentElement) {
      document.documentElement.setAttribute("data-edgeever-theme", payload.isDark ? "dark" : "light");
    }
  }

  window.addEventListener("message", function (event) {
    var payload = readPayload(event.data);
    if (payload) applyTheme(payload);
  });
})();
`;

export function extractWebappRelativePath(tarEntryPath) {
  if (typeof tarEntryPath !== "string" || !tarEntryPath || tarEntryPath.includes("\0")) {
    return null;
  }
  const normalized = tarEntryPath.replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "");
  const match = /^[^/]+\/src\/main\/webapp\/(.+)$/.exec(normalized);
  if (!match) return null;
  const relativePath = match[1].replace(/\/+$/, "");
  if (!relativePath) return null;
  const segments = relativePath.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return null;
  }
  return segments.join("/");
}

export function shouldKeepDrawioAsset(relativePath) {
  if (typeof relativePath !== "string" || !relativePath || relativePath.includes("\0")) {
    return false;
  }
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!normalized) return false;
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return false;
  }

  const [topLevel] = segments;
  if (segments.length === 1) {
    return KEPT_TOP_LEVEL_FILES.has(topLevel);
  }
  if (!KEPT_TOP_LEVEL_DIRS.has(topLevel)) {
    return false;
  }
  if (segments.some((segment) => EXCLUDED_SEGMENT_PATTERN.test(segment))) {
    return false;
  }
  if (EXCLUDED_DEV_OR_INTEGRATION_PATH_PATTERN.test(normalized)) {
    return false;
  }
  if (topLevel === "js" && EXCLUDED_JS_CLOUD_FILE_PATTERN.test(normalized)) {
    return false;
  }
  return true;
}

async function writeFileIfChanged(filePath, content) {
  try {
    if ((await readFile(filePath, "utf8")) === content) return false;
  } catch {
    // Missing file: fall through and write it.
  }
  await writeFile(filePath, content, "utf8");
  return true;
}

const buildPostConfig = (existing) => {
  // Keep draw.io's own PostConfig statements (offline icon paths etc.) and only
  // own the trailing EdgeEver block, so regenerating stays idempotent.
  const base = existing.split(POSTCONFIG_THEME_MARKER)[0].trimEnd();
  return `${base ? `${base}\n\n` : ""}${OFFLINE_POSTCONFIG_JS}`;
};

/**
 * Writes the generated offline `js/PreConfig.js` and `js/PostConfig.js` into an
 * already extracted draw.io bundle. Returns which files actually changed.
 */
export async function writeDrawioConfigs(outputDir) {
  const jsDir = join(outputDir, "js");
  await mkdir(jsDir, { recursive: true });
  const preConfigChanged = await writeFileIfChanged(join(jsDir, "PreConfig.js"), OFFLINE_PRECONFIG_JS);
  const postConfigPath = join(jsDir, "PostConfig.js");
  let existingPostConfig = "";
  try {
    existingPostConfig = await readFile(postConfigPath, "utf8");
  } catch {
    existingPostConfig = "";
  }
  const postConfigChanged = await writeFileIfChanged(postConfigPath, buildPostConfig(existingPostConfig));
  return { preConfigChanged, postConfigChanged };
}

async function isFile(filePath) {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

export async function isDrawioPrepared(outputDir = defaultOutputDir, version = DRAWIO_VERSION) {
  try {
    const installedVersion = (await readFile(join(outputDir, DRAWIO_VERSION_FILE), "utf8")).trim();
    if (installedVersion !== version) return false;
  } catch {
    return false;
  }
  const [hasIndex, hasAppBundle] = await Promise.all([
    isFile(join(outputDir, "index.html")),
    isFile(join(outputDir, "js", "app.min.js")),
  ]);
  return hasIndex && hasAppBundle;
}

function readTarString(buffer, start, end) {
  let zero = buffer.indexOf(0, start);
  if (zero === -1 || zero > end) zero = end;
  return buffer.subarray(start, zero).toString("utf8");
}

function readTarSize(buffer) {
  // GNU base-256 size encoding sets the high bit of byte 124.
  if ((buffer[124] & 0x80) !== 0) {
    let size = 0n;
    for (let i = 125; i < 136; i++) {
      size = (size << 8n) | BigInt(buffer[i]);
    }
    return Number(size);
  }
  const raw = readTarString(buffer, 124, 136).trim();
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 8);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid tar entry size: ${JSON.stringify(raw)}`);
  }
  return parsed;
}

function parsePaxHeader(content) {
  const result = {};
  let offset = 0;
  while (offset < content.length) {
    const space = content.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(content.subarray(offset, space).toString("ascii"), 10);
    if (!Number.isFinite(length) || length <= 0 || offset + length > content.length) break;
    const record = content.subarray(space + 1, offset + length - 1).toString("utf8");
    const eq = record.indexOf("=");
    if (eq > 0) {
      result[record.slice(0, eq)] = record.slice(eq + 1);
    }
    offset += length;
  }
  return result;
}

function isAllZeroBlock(block) {
  for (let i = 0; i < block.length; i++) {
    if (block[i] !== 0) return false;
  }
  return true;
}

export async function extractDrawioTarball(tarballPath, targetDir) {
  const gunzip = createReadStream(tarballPath).pipe(createGunzip());
  const createdDirs = new Set([targetDir]);
  await mkdir(targetDir, { recursive: true });

  const ensureParentDir = async (filePath) => {
    const parent = dirname(filePath);
    if (createdDirs.has(parent)) return;
    await mkdir(parent, { recursive: true });
    createdDirs.add(parent);
  };

  let buffer = Buffer.alloc(0);
  let state = "header";
  let remaining = 0;
  let padding = 0;
  let zeroBlocks = 0;
  let currentEntry = null;
  let entryChunks = [];
  let pendingPax = null;
  let pendingLongName = null;
  let extractedFiles = 0;
  let extractedBytes = 0;

  const finalizeEntry = async () => {
    if (!currentEntry) return;
    if (currentEntry.kind === "pax") {
      pendingPax = parsePaxHeader(Buffer.concat(entryChunks));
    } else if (currentEntry.kind === "longname") {
      pendingLongName = Buffer.concat(entryChunks).toString("utf8").replace(/\0+$/, "");
    } else if (currentEntry.kind === "file") {
      const destination = join(targetDir, currentEntry.relativePath);
      await ensureParentDir(destination);
      const data = entryChunks.length === 1 ? entryChunks[0] : Buffer.concat(entryChunks);
      await writeFile(destination, data);
      extractedFiles += 1;
      extractedBytes += data.length;
    }
    currentEntry = null;
    entryChunks = [];
  };

  for await (const chunk of gunzip) {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);

    while (buffer.length > 0) {
      if (state === "header") {
        if (buffer.length < 512) break;
        const header = buffer.subarray(0, 512);
        buffer = buffer.subarray(512);

        if (isAllZeroBlock(header)) {
          zeroBlocks += 1;
          if (zeroBlocks >= 2) {
            buffer = Buffer.alloc(0);
            break;
          }
          continue;
        }
        zeroBlocks = 0;

        const name = readTarString(header, 0, 100);
        const prefix = readTarString(header, 345, 500);
        const rawSize = readTarSize(header);
        const typeflag = String.fromCharCode(header[156]);
        const fullName = pendingPax?.path ?? pendingLongName ?? (prefix ? `${prefix}/${name}` : name);
        const size = pendingPax?.size !== undefined ? Number(pendingPax.size) : rawSize;
        const entryPadding = (512 - (size % 512)) % 512;

        if (typeflag === "x") {
          currentEntry = { kind: "pax" };
          entryChunks = [];
          remaining = size;
          padding = entryPadding;
          state = remaining > 0 ? "collect" : "padding";
          if (state === "padding") await finalizeEntry();
          continue;
        }
        if (typeflag === "L") {
          currentEntry = { kind: "longname" };
          entryChunks = [];
          remaining = size;
          padding = entryPadding;
          state = remaining > 0 ? "collect" : "padding";
          if (state === "padding") await finalizeEntry();
          continue;
        }

        // Clear per-entry extended headers once consumed by a real entry.
        pendingPax = null;
        pendingLongName = null;

        const isRegularFile = typeflag === "0" || typeflag === "\0";
        const relativePath = isRegularFile ? extractWebappRelativePath(fullName) : null;
        if (relativePath && shouldKeepDrawioAsset(relativePath)) {
          currentEntry = { kind: "file", relativePath };
          entryChunks = [];
          remaining = size;
          padding = entryPadding;
          if (remaining === 0) {
            await finalizeEntry();
            state = padding > 0 ? "padding" : "header";
          } else {
            state = "collect";
          }
        } else {
          remaining = size + entryPadding;
          state = remaining > 0 ? "skip" : "header";
        }
      } else if (state === "collect") {
        const take = Math.min(remaining, buffer.length);
        entryChunks.push(Buffer.from(buffer.subarray(0, take)));
        buffer = buffer.subarray(take);
        remaining -= take;
        if (remaining === 0) {
          await finalizeEntry();
          state = padding > 0 ? "padding" : "header";
        }
      } else if (state === "padding") {
        const take = Math.min(padding, buffer.length);
        buffer = buffer.subarray(take);
        padding -= take;
        if (padding === 0) {
          state = "header";
        }
      } else if (state === "skip") {
        const take = Math.min(remaining, buffer.length);
        buffer = buffer.subarray(take);
        remaining -= take;
        if (remaining === 0) {
          state = "header";
        }
      }
    }
  }

  return { extractedFiles, extractedBytes };
}

async function downloadTarball(url, destinationPath, fetchImpl = fetch, log = console.log) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetchImpl(url, {
        redirect: "follow",
        headers: { "User-Agent": "edgeever-drawio-prepare" },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      await writeFile(destinationPath, bytes);
      return bytes.byteLength;
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        log(`[drawio] Download attempt ${attempt}/3 failed (${error.message}); retrying...`);
        await new Promise((resolveDelay) => setTimeout(resolveDelay, attempt * 1500));
      }
    }
  }
  throw new Error(`Failed to download draw.io tarball from ${url}: ${lastError?.message ?? lastError}`);
}

export async function prepareDrawioAssets({
  outputDir = defaultOutputDir,
  version = DRAWIO_VERSION,
  tarballUrl = process.env.EDGEEVER_DRAWIO_TARBALL_URL || DEFAULT_DRAWIO_TARBALL_URL,
  skip = process.env.EDGEEVER_SKIP_DRAWIO_PREPARE === "1",
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  if (skip) {
    log("[drawio] EDGEEVER_SKIP_DRAWIO_PREPARE=1; skipping draw.io asset preparation.");
    return { skipped: true, reason: "env" };
  }

  if (await isDrawioPrepared(outputDir, version)) {
    // The tarball is already unpacked, but the generated configs must still be
    // refreshed so local runs and CI pick up config changes without a download.
    const config = await writeDrawioConfigs(outputDir);
    log(
      `[drawio] Offline draw.io v${version} already prepared at ${outputDir}; refreshed generated configs`
      + ` (PreConfig.js ${config.preConfigChanged ? "updated" : "unchanged"},`
      + ` PostConfig.js ${config.postConfigChanged ? "updated" : "unchanged"}).`,
    );
    return { skipped: true, reason: "up-to-date", version, outputDir, ...config };
  }

  const tempDir = await mkdtemp(join(tmpdir(), "edgeever-drawio-"));
  const tarballPath = join(tempDir, `drawio-v${version}.tar.gz`);
  const parentDir = dirname(outputDir);
  await mkdir(parentDir, { recursive: true });
  const stagingDir = join(parentDir, `.drawio-staging-${process.pid}-${Date.now()}`);

  try {
    log(`[drawio] Downloading draw.io v${version} from ${tarballUrl}...`);
    const downloadedBytes = await downloadTarball(tarballUrl, tarballPath, fetchImpl, log);
    log(`[drawio] Downloaded ${(downloadedBytes / (1024 * 1024)).toFixed(2)} MiB; extracting offline webapp assets...`);

    const { extractedFiles, extractedBytes } = await extractDrawioTarball(tarballPath, stagingDir);

    const hasIndex = await isFile(join(stagingDir, "index.html"));
    const hasAppBundle = await isFile(join(stagingDir, "js", "app.min.js"));
    if (!hasIndex || !hasAppBundle) {
      throw new Error(
        `Extracted draw.io bundle is incomplete (index.html=${hasIndex}, js/app.min.js=${hasAppBundle})`,
      );
    }

    await writeDrawioConfigs(stagingDir);
    await writeFile(join(stagingDir, DRAWIO_VERSION_FILE), `${version}\n`, "utf8");

    await rm(outputDir, { recursive: true, force: true });
    await rename(stagingDir, outputDir);

    log(
      `[drawio] Prepared draw.io v${version} (${extractedFiles} files, ${(extractedBytes / (1024 * 1024)).toFixed(2)} MiB) in ${outputDir}.`,
    );
    return {
      skipped: false,
      version,
      outputDir,
      extractedFiles,
      extractedBytes,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
    await rm(stagingDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await prepareDrawioAssets();
}
