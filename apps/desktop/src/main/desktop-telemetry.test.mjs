import { describe, expect, test } from "bun:test";
import {
  createDesktopTelemetryReporter,
  normalizeDesktopLocale,
  normalizeDesktopOsVersion,
} from "./desktop-telemetry.mjs";

describe("desktop telemetry reporter", () => {
  test("normalizes OS versions across macOS, Windows, and Linux", () => {
    expect(normalizeDesktopOsVersion({ platform: "darwin", systemVersion: "15.3.2" })).toBe("15.3");
    expect(normalizeDesktopOsVersion({ platform: "win32", systemVersion: "10.0.22631" })).toBe("11");
    expect(normalizeDesktopOsVersion({ platform: "win32", systemVersion: "10.0.19045" })).toBe("10");
    expect(
      normalizeDesktopOsVersion({
        platform: "linux",
        linuxOsReleaseText: 'NAME="Ubuntu"\nID=ubuntu\nVERSION_ID="24.04"\n',
      }),
    ).toBe("ubuntu-24.04");
    expect(normalizeDesktopLocale("zh-Hans-CN")).toBe("zh-CN");
  });

  test("never sends telemetry requests to the official cloud", async () => {
    const requests = [];
    const reporter = createDesktopTelemetryReporter({
      app: {
        isPackaged: true,
        getPath: () => "/tmp/edgeever-desk-telemetry",
        getVersion: () => "2.73.0",
        getLocale: () => "zh-CN",
      },
      getConfiguredApiBaseUrl: () => "http://192.168.1.99:8787",
      fetchImpl: async (url) => {
        requests.push(String(url));
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      },
    });

    reporter.start();
    expect(await reporter.report()).toBe(false);
    reporter.stop();
    expect(requests).toEqual([]);
  });
});
