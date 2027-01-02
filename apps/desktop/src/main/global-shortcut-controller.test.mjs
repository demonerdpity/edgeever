import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGlobalShortcutController } from "./global-shortcut-controller.mjs";

const createFakeGlobalShortcut = () => {
  const registered = new Map();
  return {
    registered,
    register: (accelerator, callback) => {
      registered.set(accelerator, callback);
      return true;
    },
    unregister: (accelerator) => {
      registered.delete(accelerator);
    },
    isRegistered: (accelerator) => registered.has(accelerator),
  };
};

test("global shortcut controller persists every slot, detects conflicts, and reloads cleanly", async () => {
  const root = await mkdtemp(join(tmpdir(), "edgeever-shortcut-ctrl-"));
  const shortcutPath = join(root, "global-shortcut.json");
  const fakeShortcut = createFakeGlobalShortcut();
  let trayRefreshes = 0;
  const diagnostics = [];
  const captures = [];

  try {
    const controller = createGlobalShortcutController({
      globalShortcut: fakeShortcut,
      getShortcutPath: () => shortcutPath,
      onToggleWindow: () => {},
      onCaptureScreenshot: () => {},
      onQuickCapture: () => captures.push("quick-capture"),
      onRefreshTrayMenu: () => { trayRefreshes += 1; },
      writeDiagnostic: (event, details) => diagnostics.push([event, details]),
    });

    await controller.load();
    expect(controller.state()).toEqual({
      binding: null,
      registered: false,
      screenshot: null,
      screenshotRegistered: false,
      quickCapture: null,
      quickCaptureRegistered: false,
    });

    const toggleBinding = { key: "e", ctrl: true, meta: false, alt: false, shift: true };
    const screenshotBinding = { key: "s", ctrl: true, meta: false, alt: false, shift: true };
    const quickCaptureBinding = { key: "q", ctrl: true, meta: false, alt: false, shift: true };

    const first = await controller.setGlobal(toggleBinding);
    expect(first.registered).toBe(true);
    expect(first.binding).toEqual(toggleBinding);

    const conflict = await controller.setScreenshot(toggleBinding);
    expect(conflict.error).toBe("unavailable");

    const second = await controller.setScreenshot(screenshotBinding);
    expect(second.screenshotRegistered).toBe(true);
    expect(controller.getScreenshotShortcut()).toEqual(screenshotBinding);

    // Quick capture is the third slot and conflicts with both existing ones.
    expect((await controller.setQuickCapture(toggleBinding)).error).toBe("unavailable");
    expect((await controller.setQuickCapture(screenshotBinding)).error).toBe("unavailable");
    const third = await controller.setQuickCapture(quickCaptureBinding);
    expect(third.quickCaptureRegistered).toBe(true);
    expect(third.quickCapture).toEqual(quickCaptureBinding);
    expect(controller.getQuickCaptureShortcut()).toEqual(quickCaptureBinding);
    expect((await controller.setGlobal(quickCaptureBinding)).error).toBe("unavailable");
    expect(trayRefreshes).toBe(4);

    fakeShortcut.registered.get("Control+Shift+Q")();
    expect(captures).toEqual(["quick-capture"]);

    const saved = JSON.parse(await readFile(shortcutPath, "utf8"));
    expect(saved).toEqual({
      binding: toggleBinding,
      screenshot: screenshotBinding,
      quickCapture: quickCaptureBinding,
    });

    const reloadedShortcut = createFakeGlobalShortcut();
    const reloaded = createGlobalShortcutController({
      globalShortcut: reloadedShortcut,
      getShortcutPath: () => shortcutPath,
      onToggleWindow: () => {},
      onCaptureScreenshot: () => {},
      onQuickCapture: () => {},
      onRefreshTrayMenu: () => {},
      writeDiagnostic: () => {},
    });
    await reloaded.load();
    expect(reloaded.state()).toEqual({
      binding: toggleBinding,
      registered: true,
      screenshot: screenshotBinding,
      screenshotRegistered: true,
      quickCapture: quickCaptureBinding,
      quickCaptureRegistered: true,
    });

    // Clearing one slot leaves the other two registered and on disk.
    const cleared = await controller.setQuickCapture(null);
    expect(cleared.quickCapture).toBeNull();
    expect(cleared.quickCaptureRegistered).toBe(false);
    expect(JSON.parse(await readFile(shortcutPath, "utf8"))).toEqual({
      binding: toggleBinding,
      screenshot: screenshotBinding,
      quickCapture: null,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
