import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createDesktopAppProtocolHandler } from "../apps/desktop/src/main/app-protocol.mjs";
import {
  DRAWIO_VERSION,
  DRAWIO_VERSION_FILE,
  OFFLINE_POSTCONFIG_JS,
  OFFLINE_PRECONFIG_JS,
  POSTCONFIG_THEME_MARKER,
  extractWebappRelativePath,
  isDrawioPrepared,
  prepareDrawioAssets,
  shouldKeepDrawioAsset,
  writeDrawioConfigs,
} from "./prepare-drawio-assets.mjs";
import { serveSelfHostedStatic } from "./self-hosted-static.mjs";

function createTarEntry(name, content) {
  const payload = Buffer.from(content, "utf8");
  const header = Buffer.alloc(512, 0);
  Buffer.from(name, "utf8").copy(header, 0, 0, 100);
  Buffer.from("0000644\0", "ascii").copy(header, 100);
  Buffer.from("0000000\0", "ascii").copy(header, 108);
  Buffer.from("0000000\0", "ascii").copy(header, 116);
  Buffer.from(`${payload.length.toString(8).padStart(11, "0")}\0`, "ascii").copy(header, 124);
  Buffer.from("00000000000\0", "ascii").copy(header, 136);
  header.fill(0x20, 148, 156);
  header[156] = "0".charCodeAt(0);
  Buffer.from("ustar\0", "ascii").copy(header, 257);
  Buffer.from("00", "ascii").copy(header, 263);

  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += header[i];
  Buffer.from(`${checksum.toString(8).padStart(6, "0")}\0 `, "ascii").copy(header, 148);

  const padding = (512 - (payload.length % 512)) % 512;
  return Buffer.concat([header, payload, Buffer.alloc(padding, 0)]);
}

function createTarGz(entries) {
  const chunks = entries.map(([name, content]) => createTarEntry(name, content));
  chunks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(chunks));
}

const UPSTREAM_POSTCONFIG_JS = "window.ICONSEARCH_PATH = null;\nwindow.ICON_SERVICE_PATH = null;\n";

describe("prepare-drawio-assets filters", () => {
  test("extracts normalized paths under */src/main/webapp/ and rejects unsafe paths", () => {
    expect(extractWebappRelativePath("drawio-33.0.9/src/main/webapp/index.html")).toBe("index.html");
    expect(extractWebappRelativePath("drawio-33.0.9/src/main/webapp/js/app.min.js")).toBe("js/app.min.js");
    expect(extractWebappRelativePath("drawio-33.0.9/src/main/java/App.java")).toBeNull();
    expect(extractWebappRelativePath("drawio-33.0.9/src/main/webapp/")).toBeNull();
    expect(extractWebappRelativePath("drawio-33.0.9/src/main/webapp/../secret.txt")).toBeNull();
  });

  test("keeps offline draw.io core assets and drops cloud/server/dev bloat", () => {
    for (const kept of [
      "index.html",
      "favicon.ico",
      "PreConfig.js",
      "PostConfig.js",
      "js/app.min.js",
      "js/viewer-static.min.js",
      "js/extensions.min.js",
      "js/shapes-14-6-5.min.js",
      "js/stencils.min.js",
      "js/PreConfig.js",
      "js/PostConfig.js",
      "js/bootstrap.js",
      "styles/grapheditor.css",
      "images/manifest.json",
      "resources/dia_zh.txt",
      "shapes/mxBasic.js",
      "stencils/basic.xml",
      "math4/es5/drawio-mathjax.min.js",
      "mxgraph/css/common.css",
      "mxgraph/images/maximize.gif",
    ]) {
      expect(shouldKeepDrawioAsset(kept)).toBe(true);
    }

    for (const dropped of [
      "WEB-INF/web.xml",
      "META-INF/MANIFEST.MF",
      "plugins/anonymize.js",
      "connect/confluence/macro.html",
      "dropbox.html",
      "onedrive3.html",
      "gdrive.html",
      "trello.html",
      "notion.html",
      "gitlab.html",
      "github.html",
      "js/dropbox/DropboxClient.js",
      "js/onedrive/OneDriveClient.js",
      "js/integrate.min.js",
      "js/viewer.min.js",
      "js/diagramly/EditorUi.js",
      "js/grapheditor/Graph.js",
      "mxgraph/src/mxClient.js",
      "mxgraph/mxClient.js",
      "../escape.js",
    ]) {
      expect(shouldKeepDrawioAsset(dropped)).toBe(false);
    }
  });
});

describe("prepare-drawio-assets idempotency and extraction", () => {
  test("detects prepared directory and skips redundant downloads", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "edgeever-drawio-test-"));
    const outputDir = join(tempRoot, "drawio");
    try {
      expect(await isDrawioPrepared(outputDir, DRAWIO_VERSION)).toBe(false);

      const skippedByEnv = await prepareDrawioAssets({
        outputDir,
        skip: true,
        log: () => {},
      });
      expect(skippedByEnv.skipped).toBe(true);
      expect(skippedByEnv.reason).toBe("env");

      const archive = createTarGz([
        [`drawio-${DRAWIO_VERSION}/src/main/webapp/index.html`, "<!doctype html><title>drawio</title>"],
        [`drawio-${DRAWIO_VERSION}/src/main/webapp/js/app.min.js`, "window.App = {};"],
        [`drawio-${DRAWIO_VERSION}/src/main/webapp/js/bootstrap.js`, "// bootstrap"],
        [`drawio-${DRAWIO_VERSION}/src/main/webapp/js/PostConfig.js`, UPSTREAM_POSTCONFIG_JS],
        [`drawio-${DRAWIO_VERSION}/src/main/webapp/stencils/basic.xml`, "<shapes/>"],
        [`drawio-${DRAWIO_VERSION}/src/main/webapp/WEB-INF/web.xml`, "<web-app/>"],
        [`drawio-${DRAWIO_VERSION}/src/main/webapp/connect/jira/index.html`, "<html/>"],
        [`drawio-${DRAWIO_VERSION}/src/main/webapp/js/integrate.min.js`, "// bloated"],
      ]);

      let fetchCalls = 0;
      const mockFetch = async () => {
        fetchCalls += 1;
        return new Response(archive, { status: 200 });
      };

      const firstRun = await prepareDrawioAssets({
        outputDir,
        tarballUrl: "https://example.invalid/drawio.tar.gz",
        fetchImpl: mockFetch,
        log: () => {},
      });
      expect(firstRun.skipped).toBe(false);
      expect(fetchCalls).toBe(1);
      expect(await isDrawioPrepared(outputDir, DRAWIO_VERSION)).toBe(true);
      expect((await readFile(join(outputDir, DRAWIO_VERSION_FILE), "utf8")).trim()).toBe(DRAWIO_VERSION);
      expect(await readFile(join(outputDir, "js", "PreConfig.js"), "utf8")).toBe(OFFLINE_PRECONFIG_JS);
      expect(await readFile(join(outputDir, "js", "PostConfig.js"), "utf8"))
        .toBe(`${UPSTREAM_POSTCONFIG_JS.trimEnd()}\n\n${OFFLINE_POSTCONFIG_JS}`);
      expect(await readFile(join(outputDir, "stencils", "basic.xml"), "utf8")).toBe("<shapes/>");
      await expect(stat(join(outputDir, "WEB-INF", "web.xml"))).rejects.toThrow();
      await expect(stat(join(outputDir, "connect", "jira", "index.html"))).rejects.toThrow();
      await expect(stat(join(outputDir, "js", "integrate.min.js"))).rejects.toThrow();

      // Second run must short-circuit without invoking fetch.
      const secondRun = await prepareDrawioAssets({
        outputDir,
        tarballUrl: "https://example.invalid/drawio.tar.gz",
        fetchImpl: mockFetch,
        log: () => {},
      });
      expect(secondRun.skipped).toBe(true);
      expect(secondRun.reason).toBe("up-to-date");
      expect(secondRun.postConfigChanged).toBe(false);
      expect(secondRun.preConfigChanged).toBe(false);
      expect(fetchCalls).toBe(1);

      // Mismatched version must invalidate readiness.
      expect(await isDrawioPrepared(outputDir, "0.0.0")).toBe(false);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});

describe("prepare-drawio-assets generated configs", () => {
  test("keeps draw.io upstream PostConfig statements and owns only the theme block", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "edgeever-drawio-config-"));
    try {
      const upstreamPostConfig = join(tempRoot, "js", "PostConfig.js");
      await mkdir(join(tempRoot, "js"), { recursive: true });
      await writeFile(upstreamPostConfig, UPSTREAM_POSTCONFIG_JS, "utf8");

      const firstWrite = await writeDrawioConfigs(tempRoot);
      expect(firstWrite).toEqual({ preConfigChanged: true, postConfigChanged: true });

      const postConfig = await readFile(upstreamPostConfig, "utf8");
      expect(postConfig.startsWith(UPSTREAM_POSTCONFIG_JS.trimEnd())).toBe(true);
      expect(postConfig).toContain(POSTCONFIG_THEME_MARKER);
      expect(postConfig).toContain('action !== "edgeever-theme"');
      expect(await readFile(join(tempRoot, "js", "PreConfig.js"), "utf8")).toBe(OFFLINE_PRECONFIG_JS);

      // Regenerating must be idempotent instead of appending a second block.
      const secondWrite = await writeDrawioConfigs(tempRoot);
      expect(secondWrite).toEqual({ preConfigChanged: false, postConfigChanged: false });
      expect(postConfig.split(POSTCONFIG_THEME_MARKER)).toHaveLength(2);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  test("refreshes generated configs of an already prepared directory without downloading", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "edgeever-drawio-refresh-"));
    const outputDir = join(tempRoot, "drawio");
    try {
      await mkdir(join(outputDir, "js"), { recursive: true });
      await writeFile(join(outputDir, "index.html"), "<!doctype html><title>drawio</title>");
      await writeFile(join(outputDir, "js", "app.min.js"), "window.App = {};");
      await writeFile(join(outputDir, DRAWIO_VERSION_FILE), `${DRAWIO_VERSION}\n`);
      await writeFile(join(outputDir, "js", "PreConfig.js"), "// stale");
      await writeFile(
        join(outputDir, "js", "PostConfig.js"),
        `${UPSTREAM_POSTCONFIG_JS.trimEnd()}\n\n${POSTCONFIG_THEME_MARKER}\nconsole.log("stale");\n`,
      );
      expect(await isDrawioPrepared(outputDir, DRAWIO_VERSION)).toBe(true);

      let fetchCalls = 0;
      const result = await prepareDrawioAssets({
        outputDir,
        tarballUrl: "https://example.invalid/drawio.tar.gz",
        fetchImpl: async () => {
          fetchCalls += 1;
          throw new Error("download must not run for a prepared directory");
        },
        log: () => {},
      });

      expect(result.skipped).toBe(true);
      expect(result.reason).toBe("up-to-date");
      expect(result.preConfigChanged).toBe(true);
      expect(result.postConfigChanged).toBe(true);
      expect(fetchCalls).toBe(0);
      expect(await readFile(join(outputDir, "js", "PreConfig.js"), "utf8")).toBe(OFFLINE_PRECONFIG_JS);
      expect(await readFile(join(outputDir, "js", "PostConfig.js"), "utf8"))
        .toBe(`${UPSTREAM_POSTCONFIG_JS.trimEnd()}\n\n${OFFLINE_POSTCONFIG_JS}`);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});

describe("static MIME types for offline draw.io assets", () => {
  test("self-hosted-static serves draw.io XML, text, image, font, and WASM MIME types", async () => {
    const webDir = await mkdtemp(join(tmpdir(), "edgeever-drawio-static-"));
    try {
      await mkdir(join(webDir, "drawio"), { recursive: true });
      const fixtures = [
        ["/drawio/stencils.xml", "<shapes/>", "application/xml; charset=utf-8"],
        ["/drawio/dia_zh.txt", "key=value", "text/plain; charset=utf-8"],
        ["/drawio/icon.gif", "GIF89a", "image/gif"],
        ["/drawio/favicon.ico", "ico", "image/x-icon"],
        ["/drawio/photo.jpg", "jpg", "image/jpeg"],
        ["/drawio/photo.jpeg", "jpeg", "image/jpeg"],
        ["/drawio/font.woff", "woff", "font/woff"],
        ["/drawio/font.ttf", "ttf", "font/ttf"],
        ["/drawio/layout.wasm", "wasm", "application/wasm"],
      ];
      await Promise.all(
        fixtures.map(([rel, body]) => writeFile(join(webDir, rel), body)),
      );
      for (const [rel, , expectedContentType] of fixtures) {
        const response = await serveSelfHostedStatic(
          new Request(`http://localhost${rel}`),
          webDir,
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toBe(expectedContentType);
      }
    } finally {
      await rm(webDir, { recursive: true, force: true });
    }
  });

  test("desktop app-protocol serves .xml files with application/xml; charset=utf-8", async () => {
    const webRoot = await mkdtemp(join(tmpdir(), "edgeever-drawio-protocol-"));
    try {
      await mkdir(join(webRoot, "drawio", "stencils"), { recursive: true });
      await writeFile(join(webRoot, "drawio", "stencils", "basic.xml"), "<shapes/>");
      const handle = createDesktopAppProtocolHandler({ webRoot });
      const response = await handle(new Request("edgeever-app://app/drawio/stencils/basic.xml"));
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
      expect(await response.text()).toBe("<shapes/>");
    } finally {
      await rm(webRoot, { recursive: true, force: true });
    }
  });
});
