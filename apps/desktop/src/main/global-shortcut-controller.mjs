import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import {
  globalShortcutAccelerator,
  globalShortcutAcceleratorsConflict,
  normalizeGlobalShortcutBinding,
  parseStoredGlobalShortcuts,
  replaceGlobalShortcut,
} from "./global-shortcut.mjs";

export const createGlobalShortcutController = ({
  globalShortcut,
  getShortcutPath,
  onToggleWindow,
  onCaptureScreenshot,
  onQuickCapture,
  onRefreshTrayMenu,
  writeDiagnostic,
  readFileImpl = readFile,
  writeFileImpl = writeFile,
  renameImpl = rename,
  unlinkImpl = unlink,
}) => {
  // Every optional global shortcut is one slot: the saved binding and the one
  // Electron actually holds. All three share a single JSON file.
  const slots = {
    binding: { configured: null, registered: null, callback: onToggleWindow ?? (() => {}) },
    screenshot: { configured: null, registered: null, callback: onCaptureScreenshot ?? (() => {}) },
    quickCapture: { configured: null, registered: null, callback: onQuickCapture ?? (() => {}) },
  };
  const slotNames = Object.keys(slots);
  let globalShortcutUpdate = Promise.resolve();

  const shortcutIsRegistered = (binding) => Boolean(
    binding && globalShortcut.isRegistered(globalShortcutAccelerator(binding)),
  );

  const state = () => ({
    binding: slots.binding.configured,
    registered: shortcutIsRegistered(slots.binding.registered),
    screenshot: slots.screenshot.configured,
    screenshotRegistered: shortcutIsRegistered(slots.screenshot.registered),
    quickCapture: slots.quickCapture.configured,
    quickCaptureRegistered: shortcutIsRegistered(slots.quickCapture.registered),
  });

  const persistGlobalShortcutFile = async (slot, next) => {
    const targetPath = getShortcutPath();
    const temporaryPath = `${targetPath}.tmp`;
    const payload = Object.fromEntries(
      slotNames.map((name) => [name, name === slot ? next : slots[name].configured]),
    );
    try {
      await writeFileImpl(temporaryPath, JSON.stringify(payload), { mode: 0o600 });
      await renameImpl(temporaryPath, targetPath);
    } catch (error) {
      await unlinkImpl(temporaryPath).catch(() => {});
      throw error;
    }
  };

  const registerLoadedShortcut = (slot, binding) => {
    const accelerator = globalShortcutAccelerator(binding);
    if (!accelerator) return;
    try {
      if (globalShortcut.register(accelerator, slots[slot].callback)) {
        slots[slot].registered = binding;
        void writeDiagnostic("global-shortcut.registered", { slot, accelerator });
      } else {
        void writeDiagnostic("global-shortcut.registration-failed", { slot, accelerator });
      }
    } catch (error) {
      void writeDiagnostic("global-shortcut.registration-failed", {
        slot,
        accelerator,
        message: error instanceof Error ? error.message : String(error),
      });
      // Keep the preference so the user can change it when registration fails.
    }
  };

  const load = async () => {
    try {
      const stored = JSON.parse(await readFileImpl(getShortcutPath(), "utf8"));
      const parsed = parseStoredGlobalShortcuts(stored);
      for (const name of slotNames) slots[name].configured = parsed[name] ?? null;
    } catch {
      for (const name of slotNames) slots[name].configured = null;
    }
    for (const name of slotNames) registerLoadedShortcut(name, slots[name].configured);
    onRefreshTrayMenu?.();
  };

  const setNamedGlobalShortcut = (slot, value) => {
    const next = normalizeGlobalShortcutBinding(value);
    if (next === undefined) return Promise.resolve({ ...state(), error: "invalid" });
    const conflicts = slotNames
      .filter((name) => name !== slot)
      .some((name) => globalShortcutAcceleratorsConflict(next, slots[name].configured));
    if (conflicts) {
      return Promise.resolve({ ...state(), error: "unavailable" });
    }
    const entry = slots[slot];
    const update = async () => {
      const result = await replaceGlobalShortcut({
        globalShortcut,
        previous: entry.registered,
        next,
        callback: entry.callback,
        persist: (binding) => persistGlobalShortcutFile(slot, binding),
      });
      if (!result.ok) {
        void writeDiagnostic("global-shortcut.update-failed", { slot, reason: result.reason });
        return { ...state(), error: result.reason };
      }
      entry.configured = next;
      entry.registered = next;
      onRefreshTrayMenu?.();
      return state();
    };
    const result = globalShortcutUpdate.then(update, update);
    globalShortcutUpdate = result.then(() => undefined, () => undefined);
    return result;
  };

  return {
    state,
    getScreenshotShortcut: () => slots.screenshot.configured,
    getQuickCaptureShortcut: () => slots.quickCapture.configured,
    load,
    setGlobal: (value) => setNamedGlobalShortcut("binding", value),
    setScreenshot: (value) => setNamedGlobalShortcut("screenshot", value),
    setQuickCapture: (value) => setNamedGlobalShortcut("quickCapture", value),
  };
};
