// @ts-expect-error -- simple-mind-map does not ship generated TypeScript declarations.
import MindMap from "simple-mind-map";
// @ts-expect-error -- simple-mind-map plugin has no type declarations.
import Drag from "simple-mind-map/src/plugins/Drag.js";
// @ts-expect-error -- simple-mind-map plugin has no type declarations.
import Export from "simple-mind-map/src/plugins/Export.js";
// @ts-expect-error -- simple-mind-map xmind parser has no type declarations.
import xmindParser from "simple-mind-map/src/parse/xmind.js";
import {
  createDefaultMindMapScene,
  extractMindMapTexts,
  MINDMAP_STRUCTURE_LAYOUTS,
  type MindMapNodeData,
  type MindMapSceneData,
  type MindMapStructureLayout,
} from "@edgeever/shared";
import {
  ChevronDown,
  CornerDownRight,
  Download,
  GitBranch,
  Maximize2,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { IconTooltip } from "@/components/editor/EditorPaneChrome";
import { useAppearanceTheme } from "@/components/ThemeProvider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { downloadBlob } from "@/lib/infographic-image-export";
import { cn } from "@/lib/utils";

type MindMapInstance = {
  on: (event: string, fn: (...args: unknown[]) => void) => void;
  off: (event: string, fn: (...args: unknown[]) => void) => void;
  execCommand: (command: string, ...args: unknown[]) => void;
  getData: (withConfig?: boolean) => unknown;
  setData: (data: MindMapNodeData) => void;
  setFullData: (data: Record<string, unknown>) => void;
  getLayout: () => string;
  setLayout: (layout: MindMapStructureLayout, notRender?: boolean) => void;
  setThemeConfig: (config: Record<string, unknown>, notRender?: boolean) => void;
  setMode: (mode: "readonly" | "edit") => void;
  resize: () => void;
  destroy: () => void;
  export: (type: string, isDownload?: boolean, name?: string, ...args: unknown[]) => Promise<string | null>;
  renderer?: {
    activeNodeList?: unknown[];
    textEdit?: {
      isShowTextEdit?: () => boolean;
      hideEditTextBox?: () => void;
      show?: (params: {
        node: unknown;
        isFromKeyDown?: boolean;
        isInserting?: boolean;
      }) => void;
    };
  };
  view: {
    narrow: () => void;
    enlarge: () => void;
    fit: () => void;
  };
};

type XMindParserApi = {
  parseXmindFile: (file: File) => Promise<MindMapNodeData>;
  transformToXmind: (data: MindMapNodeData, name: string) => Promise<Blob>;
};

const typedXMindParser = xmindParser as XMindParserApi;

let pluginsRegistered = false;
const ensureMindMapPlugins = () => {
  if (pluginsRegistered) return;
  MindMap.usePlugin(Drag);
  MindMap.usePlugin(Export);
  pluginsRegistered = true;
};

const LAYOUT_LABEL_KEYS: Record<MindMapStructureLayout, string> = {
  logicalStructure: "mindmap.layoutLogical",
  mindMap: "mindmap.layoutMindMap",
  organizationStructure: "mindmap.layoutOrg",
  catalogOrganization: "mindmap.layoutCatalog",
  timeline: "mindmap.layoutTimeline",
  fishbone: "mindmap.layoutFishbone",
};

const FONT_FAMILY =
  '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif';

type MindMapPalette = {
  canvas: string;
  brand: string;
  brandBorder: string;
  divider: string;
};

const MINDMAP_PALETTE_FALLBACK: Record<"light" | "dark", MindMapPalette> = {
  light: { canvas: "#f7f4ee", brand: "#5b7285", brandBorder: "#4b6070", divider: "#cbd3d9" },
  dark: { canvas: "#1c1e21", brand: "#7e95a8", brandBorder: "#6e8699", divider: "#3f464f" },
};

/** Reads the live EdgeEver palette so the canvas follows the app theme. */
const readMindMapPalette = (isDark: boolean): MindMapPalette => {
  const fallback = MINDMAP_PALETTE_FALLBACK[isDark ? "dark" : "light"];
  if (typeof document === "undefined") return fallback;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallbackValue: string) => style.getPropertyValue(name).trim() || fallbackValue;
  return {
    canvas: read("--workspace-editor", fallback.canvas),
    brand: read("--brand-green", fallback.brand),
    brandBorder: read("--brand-green-hover", fallback.brandBorder),
    divider: read("--workspace-divider", fallback.divider),
  };
};

const mindMapThemeKey = (isDark: boolean, palette: MindMapPalette) =>
  [isDark ? "dark" : "light", palette.canvas, palette.brand, palette.brandBorder, palette.divider].join("|");

const buildMindMapThemeConfig = (isDark: boolean, palette: MindMapPalette): Record<string, unknown> =>
  isDark
    ? {
        backgroundColor: palette.canvas,
        lineColor: palette.brand,
        lineWidth: 1.5,
        lineStyle: "curve",
        lineRadius: 6,
        generalizationLineColor: palette.brand,
        root: {
          shape: "rectangle",
          fillColor: palette.brand,
          color: "#f2f0ea",
          fontFamily: FONT_FAMILY,
          fontSize: 16,
          fontWeight: "bold",
          borderColor: palette.brandBorder,
          borderWidth: 1,
          borderRadius: 8,
        },
        second: {
          shape: "rectangle",
          fillColor: "#26292e",
          color: "#e4e2dc",
          fontFamily: FONT_FAMILY,
          fontSize: 14,
          borderColor: palette.divider,
          borderWidth: 1,
          borderRadius: 6,
        },
        node: {
          shape: "rectangle",
          fillColor: "#1c1e21",
          color: "#e4e2dc",
          fontFamily: FONT_FAMILY,
          fontSize: 13,
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 4,
        },
      }
    : {
        backgroundColor: palette.canvas,
        lineColor: palette.brand,
        lineWidth: 1.5,
        lineStyle: "curve",
        lineRadius: 6,
        generalizationLineColor: palette.brand,
        root: {
          shape: "rectangle",
          fillColor: palette.brand,
          color: "#faf8f4",
          fontFamily: FONT_FAMILY,
          fontSize: 16,
          fontWeight: "bold",
          borderColor: palette.brandBorder,
          borderWidth: 1,
          borderRadius: 8,
        },
        second: {
          shape: "rectangle",
          fillColor: "#ffffff",
          color: "#2e2d2a",
          fontFamily: FONT_FAMILY,
          fontSize: 14,
          borderColor: palette.divider,
          borderWidth: 1,
          borderRadius: 6,
        },
        node: {
          shape: "rectangle",
          fillColor: "transparent",
          color: "#2e2d2a",
          fontFamily: FONT_FAMILY,
          fontSize: 13,
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 4,
        },
      };

const isSupportedLayout = (value: unknown): value is MindMapStructureLayout =>
  typeof value === "string"
  && (MINDMAP_STRUCTURE_LAYOUTS as readonly string[]).includes(value);

const parseSceneJson = (
  sceneJson: string | null | undefined,
  fallbackRootText: string,
): MindMapSceneData => {
  if (!sceneJson || !sceneJson.trim()) {
    return createDefaultMindMapScene(fallbackRootText);
  }
  try {
    const parsed = JSON.parse(sceneJson) as Partial<MindMapSceneData> & {
      data?: MindMapNodeData["data"];
      children?: MindMapNodeData[];
    };
    if (parsed && typeof parsed === "object") {
      if (parsed.root && typeof parsed.root === "object" && parsed.root.data) {
        return {
          root: parsed.root,
          layout: isSupportedLayout(parsed.layout) ? parsed.layout : "logicalStructure",
          ...(typeof parsed.theme === "string" ? { theme: parsed.theme } : {}),
          ...(parsed.view !== undefined ? { view: parsed.view } : {}),
        };
      }
      if (parsed.data && typeof parsed.data === "object") {
        return {
          layout: "logicalStructure",
          root: {
            data: parsed.data,
            children: Array.isArray(parsed.children) ? parsed.children : [],
          },
        };
      }
    }
  } catch {
    // Fall back to default scene when stored JSON is malformed.
  }
  return createDefaultMindMapScene(fallbackRootText);
};

const decodeBase64Utf8 = (base64: string): string => {
  const binary = window.atob(base64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
};

const decodeDataUrlToText = (dataUrl: string): string => {
  const trimmed = dataUrl.trim();
  if (trimmed.startsWith("<svg") || trimmed.startsWith("<?xml")) return trimmed;
  const base64Prefix = /^data:image\/svg\+xml(?:;charset=[^;,]+)?;base64,/i;
  if (base64Prefix.test(trimmed)) {
    return decodeBase64Utf8(trimmed.replace(base64Prefix, ""));
  }
  const utf8Prefix = /^data:image\/svg\+xml(?:;charset=[^,]+)?,/i;
  if (utf8Prefix.test(trimmed)) {
    const payload = trimmed.replace(utf8Prefix, "");
    try {
      return decodeURIComponent(payload);
    } catch {
      return payload;
    }
  }
  return trimmed;
};

const dataUrlToBlob = (dataUrl: string, fallbackType: string): Blob => {
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex === -1) return new Blob([dataUrl], { type: fallbackType });
  const header = dataUrl.slice(0, commaIndex);
  const body = dataUrl.slice(commaIndex + 1);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mimeType = mimeMatch?.[1] ?? fallbackType;
  if (/;base64$/i.test(header)) {
    const binary = window.atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }
  return new Blob([decodeURIComponent(body)], { type: mimeType });
};

const ensureStandaloneSvgMarkup = (rawSvg: string): string => {
  const trimmed = rawSvg.trim();
  if (!trimmed || !/<svg\b/i.test(trimmed)) return trimmed;
  const parser = new DOMParser();
  const doc = parser.parseFromString(trimmed, "image/svg+xml");
  const svg = doc.querySelector("svg");
  if (!svg || doc.querySelector("parsererror")) return trimmed;

  if (!svg.getAttribute("xmlns")) {
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }
  const widthAttr = Number.parseFloat(svg.getAttribute("width") ?? "");
  const heightAttr = Number.parseFloat(svg.getAttribute("height") ?? "");
  const viewBox = svg.getAttribute("viewBox");

  if (!viewBox && Number.isFinite(widthAttr) && widthAttr > 0 && Number.isFinite(heightAttr) && heightAttr > 0) {
    svg.setAttribute("viewBox", `0 0 ${Math.ceil(widthAttr)} ${Math.ceil(heightAttr)}`);
    svg.setAttribute("width", String(Math.ceil(widthAttr)));
    svg.setAttribute("height", String(Math.ceil(heightAttr)));
  } else if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && Number.isFinite(parts[2]) && parts[2] > 0 && Number.isFinite(parts[3]) && parts[3] > 0) {
      if (!Number.isFinite(widthAttr) || widthAttr <= 0) svg.setAttribute("width", String(Math.ceil(parts[2])));
      if (!Number.isFinite(heightAttr) || heightAttr <= 0) svg.setAttribute("height", String(Math.ceil(parts[3])));
    }
  }
  return new XMLSerializer().serializeToString(svg);
};

const sanitizeExportBasename = (title: string | undefined, fallback: string) =>
  (title?.trim() || fallback).replace(/[\\/:*?"<>|]/g, "-").slice(0, 80);

const sanitizeSvgTitle = (title: string | undefined, fallback: string) =>
  (title?.trim() || fallback).replace(/[<>&"']/g, "");

export type MindMapSnapshot = {
  sceneJson: string;
  svgText: string;
  nodeCount: number;
  texts: string[];
  isEmpty: boolean;
};

export type SimpleMindMapCanvasHandle = {
  captureSnapshot: () => Promise<MindMapSnapshot>;
  getSceneJson: () => string;
  importXmindFile: (file: File) => Promise<void>;
  exportXmind: () => Promise<void>;
  exportSvg: () => Promise<void>;
  exportPng: () => Promise<void>;
  fitView: () => void;
};

export type SimpleMindMapCanvasProps = {
  initialSceneJson?: string | null;
  title?: string;
  readOnly?: boolean;
  className?: string;
  onDirtyChange?: (dirty: boolean) => void;
  onSceneChange?: (sceneJson: string) => void;
  onSaveRequested?: () => void;
  onStatusMessage?: (message: string, isError?: boolean) => void;
};

export const SimpleMindMapCanvas = forwardRef<SimpleMindMapCanvasHandle, SimpleMindMapCanvasProps>(
  (
    {
      initialSceneJson,
      title,
      readOnly = false,
      className,
      onDirtyChange,
      onSceneChange,
      onSaveRequested,
      onStatusMessage,
    },
    ref,
  ) => {
    const { t } = useTranslation();
    const { resolvedTheme } = useAppearanceTheme();
    const isDark = resolvedTheme === "dark";
    const appliedThemeKeyRef = useRef("");

    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const canvasHostRef = useRef<HTMLDivElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const mindMapRef = useRef<MindMapInstance | null>(null);
    const initializedRef = useRef(false);
    const suppressDirtyRef = useRef(false);
    const lastAppliedInitialJsonRef = useRef<string | null | undefined>(initialSceneJson);

    const onDirtyChangeRef = useRef(onDirtyChange);
    onDirtyChangeRef.current = onDirtyChange;
    const onSceneChangeRef = useRef(onSceneChange);
    onSceneChangeRef.current = onSceneChange;
    const onSaveRequestedRef = useRef(onSaveRequested);
    onSaveRequestedRef.current = onSaveRequested;
    const onStatusMessageRef = useRef(onStatusMessage);
    onStatusMessageRef.current = onStatusMessage;
    const titleRef = useRef(title);
    titleRef.current = title;
    const readOnlyRef = useRef(readOnly);
    readOnlyRef.current = readOnly;

    const initialScene = useMemo(
      () => parseSceneJson(initialSceneJson, title || t("mindmap.rootPlaceholder")),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [],
    );

    const [layout, setLayout] = useState<MindMapStructureLayout>(
      initialScene.layout ?? "logicalStructure",
    );
    const [hasActiveNode, setHasActiveNode] = useState(false);
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);
    const [busy, setBusy] = useState(false);
    const [paletteRevision, setPaletteRevision] = useState(0);

    const getNormalizedScene = useCallback((): MindMapSceneData => {
      const instance = mindMapRef.current;
      if (!instance) {
        return parseSceneJson(initialSceneJson, titleRef.current || t("mindmap.rootPlaceholder"));
      }
      const raw = instance.getData(true) as {
        root?: MindMapNodeData;
        layout?: unknown;
        theme?: { template?: string } | string;
        view?: unknown;
      };
      const root = raw?.root ?? createDefaultMindMapScene(t("mindmap.rootPlaceholder")).root;
      const instanceLayout = instance.getLayout();
      const currentLayout: MindMapStructureLayout = isSupportedLayout(raw?.layout)
        ? raw.layout
        : isSupportedLayout(instanceLayout)
          ? instanceLayout
          : "logicalStructure";
      const themeName =
        typeof raw?.theme === "string"
          ? raw.theme
          : typeof raw?.theme?.template === "string"
            ? raw.theme.template
            : undefined;
      return {
        root,
        layout: currentLayout,
        ...(themeName ? { theme: themeName } : {}),
        ...(raw?.view !== undefined ? { view: raw.view } : {}),
      };
    }, [initialSceneJson, t]);

    const getNormalizedSceneRef = useRef(getNormalizedScene);
    getNormalizedSceneRef.current = getNormalizedScene;

    const captureSnapshot = useCallback(async (): Promise<MindMapSnapshot> => {
      const instance = mindMapRef.current;
      if (!instance) {
        const fallback = createDefaultMindMapScene(titleRef.current || t("mindmap.rootPlaceholder"));
        const { texts, nodeCount } = extractMindMapTexts(fallback.root);
        return {
          sceneJson: JSON.stringify(fallback),
          svgText: "",
          nodeCount,
          texts,
          isEmpty: nodeCount === 0,
        };
      }

      instance.renderer?.textEdit?.hideEditTextBox?.();
      const scene = getNormalizedScene();
      const sceneJson = JSON.stringify(scene);
      const { texts, nodeCount } = extractMindMapTexts(scene.root);
      const safeTitle = sanitizeSvgTitle(titleRef.current, t("mindmap.title"));

      let svgText = "";
      try {
        const exported = await instance.export("svg", false, safeTitle);
        if (typeof exported === "string" && exported.trim()) {
          svgText = ensureStandaloneSvgMarkup(decodeDataUrlToText(exported));
        }
      } catch {
        svgText = "";
      }

      return {
        sceneJson,
        svgText,
        nodeCount,
        texts,
        isEmpty: nodeCount === 0 || (nodeCount === 1 && texts.length === 0),
      };
    }, [getNormalizedScene, t]);

    // Palette switches recolor the document root without changing light/dark,
    // so watch the root attributes instead of only relying on `resolvedTheme`.
    useEffect(() => {
      if (typeof MutationObserver === "undefined") return;
      const observer = new MutationObserver(() => {
        setPaletteRevision((revision) => revision + 1);
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-app-palette", "data-ui-surface"],
      });
      return () => observer.disconnect();
    }, []);

    const handleImportXmindFile = useCallback(
      async (file: File) => {
        const instance = mindMapRef.current;
        if (!instance || readOnlyRef.current) return;
        setBusy(true);
        try {
          const parsedRoot = await typedXMindParser.parseXmindFile(file);
          if (!parsedRoot || typeof parsedRoot !== "object" || !parsedRoot.data) {
            throw new Error(t("mindmap.importFailed"));
          }
          instance.setData(parsedRoot);
          window.requestAnimationFrame(() => {
            instance.view.fit();
          });
          onSceneChangeRef.current?.(JSON.stringify(getNormalizedSceneRef.current()));
          onDirtyChangeRef.current?.(true);
          onStatusMessageRef.current?.(t("mindmap.importSuccess"), false);
        } catch {
          onStatusMessageRef.current?.(t("mindmap.importFailed"), true);
        } finally {
          setBusy(false);
        }
      },
      [t],
    );

    const handleExportXmind = useCallback(async () => {
      const instance = mindMapRef.current;
      if (!instance) return;
      setBusy(true);
      try {
        instance.renderer?.textEdit?.hideEditTextBox?.();
        const scene = getNormalizedScene();
        const baseName = sanitizeExportBasename(titleRef.current, t("mindmap.rootPlaceholder"));
        const blob = await typedXMindParser.transformToXmind(scene.root, baseName);
        downloadBlob(blob, `${baseName}.xmind`);
      } catch {
        onStatusMessageRef.current?.(t("mindmap.saveFailed"), true);
      } finally {
        setBusy(false);
      }
    }, [getNormalizedScene, t]);

    const handleExportSvg = useCallback(async () => {
      setBusy(true);
      try {
        const snapshot = await captureSnapshot();
        if (!snapshot.svgText) {
          throw new Error(t("mindmap.saveFailed"));
        }
        const baseName = sanitizeExportBasename(titleRef.current, t("mindmap.rootPlaceholder"));
        downloadBlob(
          new Blob([snapshot.svgText], { type: "image/svg+xml;charset=utf-8" }),
          `${baseName}.svg`,
        );
      } catch {
        onStatusMessageRef.current?.(t("mindmap.saveFailed"), true);
      } finally {
        setBusy(false);
      }
    }, [captureSnapshot, t]);

    const handleExportPng = useCallback(async () => {
      const instance = mindMapRef.current;
      if (!instance) return;
      setBusy(true);
      try {
        instance.renderer?.textEdit?.hideEditTextBox?.();
        const baseName = sanitizeExportBasename(titleRef.current, t("mindmap.rootPlaceholder"));
        const pngDataUrl = await instance.export("png", false, baseName);
        if (typeof pngDataUrl !== "string" || !pngDataUrl) {
          throw new Error(t("mindmap.saveFailed"));
        }
        downloadBlob(dataUrlToBlob(pngDataUrl, "image/png"), `${baseName}.png`);
      } catch {
        onStatusMessageRef.current?.(t("mindmap.saveFailed"), true);
      } finally {
        setBusy(false);
      }
    }, [t]);

    // Mount simple-mind-map instance once per component lifecycle.
    useEffect(() => {
      const host = canvasHostRef.current;
      if (!host) return;
      ensureMindMapPlugins();

      const initialPalette = readMindMapPalette(isDark);
      const instance = new MindMap({
        el: host,
        data: initialScene.root,
        layout: initialScene.layout ?? "logicalStructure",
        theme: "default",
        themeConfig: buildMindMapThemeConfig(isDark, initialPalette),
        readonly: readOnlyRef.current,
        fit: true,
        addHistoryOnInit: true,
        enableFreeDrag: false,
        customCheckEnableShortcut: (event: KeyboardEvent) => {
          const target = event.target as HTMLElement | null;
          if (!target) return false;
          if (target.classList?.contains("smm-node-edit-wrap")) return true;
          if (
            target.tagName === "INPUT"
            || target.tagName === "TEXTAREA"
            || target.tagName === "SELECT"
          ) {
            return false;
          }
          if (target === document.body) return true;
          return Boolean(wrapperRef.current?.contains(target));
        },
      }) as MindMapInstance;

      mindMapRef.current = instance;
      appliedThemeKeyRef.current = mindMapThemeKey(isDark, initialPalette);
      initializedRef.current = false;

      const handleDataChange = () => {
        if (!initializedRef.current) {
          initializedRef.current = true;
          return;
        }
        if (suppressDirtyRef.current) return;
        onSceneChangeRef.current?.(JSON.stringify(getNormalizedSceneRef.current()));
        onDirtyChangeRef.current?.(true);
      };

      const handleTextEditChange = () => {
        if (!initializedRef.current || suppressDirtyRef.current) return;
        onDirtyChangeRef.current?.(true);
      };

      const handleNodeActive = (...args: unknown[]) => {
        const list = Array.isArray(args[1]) ? args[1] : [];
        setHasActiveNode(list.length > 0);
      };

      const handleBackForward = (...args: unknown[]) => {
        const index = typeof args[0] === "number" ? args[0] : 0;
        const length = typeof args[1] === "number" ? args[1] : 0;
        setCanUndo(index > 0);
        setCanRedo(index < length - 1);
      };

      const handleLayoutChange = (...args: unknown[]) => {
        if (isSupportedLayout(args[0])) {
          setLayout(args[0]);
          if (initializedRef.current && !suppressDirtyRef.current) {
            onSceneChangeRef.current?.(JSON.stringify(getNormalizedSceneRef.current()));
            onDirtyChangeRef.current?.(true);
          }
        }
      };

      const handleHideTextEdit = () => {
        // Keep focus inside the mind-map host after committing a node edit so
        // subsequent Tab/Enter presses stay isolated from global shortcuts.
        if (document.activeElement === document.body) {
          wrapperRef.current?.focus({ preventScroll: true });
        }
      };

      instance.on("data_change", handleDataChange);
      instance.on("node_text_edit_change", handleTextEditChange);
      instance.on("node_active", handleNodeActive);
      instance.on("back_forward", handleBackForward);
      instance.on("layout_change", handleLayoutChange);
      instance.on("hide_text_edit", handleHideTextEdit);

      const readyTimer = window.setTimeout(() => {
        initializedRef.current = true;
      }, 150);

      let resizeRaf = 0;
      let appliedFirstLayout = false;
      const resizeObserver =
        typeof ResizeObserver !== "undefined"
          ? new ResizeObserver((entries) => {
              const rect = entries[0]?.contentRect;
              // The editor mounts before layout settles, so the first callback can
              // report a zero-size host and leave the canvas offset or invisible.
              if (!appliedFirstLayout && rect && rect.width > 0 && rect.height > 0) {
                appliedFirstLayout = true;
                if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
                resizeRaf = window.requestAnimationFrame(() => {
                  instance.resize();
                  instance.view.fit();
                });
                return;
              }
              if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
              resizeRaf = window.requestAnimationFrame(() => {
                mindMapRef.current?.resize();
              });
            })
          : null;
      resizeObserver?.observe(host);

      // Isolate Tab keyup from the floating smm-node-edit-wrap mounted on document.body
      // so consecutive Tab presses never trigger EdgeEver's global double-Tab quick capture.
      const handleDocumentKeyUp = (event: KeyboardEvent) => {
        if (event.key !== "Tab" && event.key !== "Enter") return;
        const target = event.target as HTMLElement | null;
        if (
          target?.classList?.contains("smm-node-edit-wrap")
          || (target && wrapperRef.current?.contains(target))
        ) {
          event.stopPropagation();
        }
      };
      document.addEventListener("keyup", handleDocumentKeyUp);

      return () => {
        window.clearTimeout(readyTimer);
        if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
        resizeObserver?.disconnect();
        document.removeEventListener("keyup", handleDocumentKeyUp);
        instance.off("data_change", handleDataChange);
        instance.off("node_text_edit_change", handleTextEditChange);
        instance.off("node_active", handleNodeActive);
        instance.off("back_forward", handleBackForward);
        instance.off("layout_change", handleLayoutChange);
        instance.off("hide_text_edit", handleHideTextEdit);
        instance.destroy();
        mindMapRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sync the canvas palette with the live EdgeEver theme tokens.
    useEffect(() => {
      const instance = mindMapRef.current;
      if (!instance) return;
      const palette = readMindMapPalette(isDark);
      const themeKey = mindMapThemeKey(isDark, palette);
      if (appliedThemeKeyRef.current === themeKey) return;
      appliedThemeKeyRef.current = themeKey;
      suppressDirtyRef.current = true;
      try {
        instance.setThemeConfig(buildMindMapThemeConfig(isDark, palette));
      } finally {
        suppressDirtyRef.current = false;
      }
    }, [isDark, paletteRevision]);

    // Sync read-only mode.
    useEffect(() => {
      const instance = mindMapRef.current;
      if (!instance) return;
      instance.setMode(readOnly ? "readonly" : "edit");
    }, [readOnly]);

    // Rehydrate when parent passes a new external scene JSON (e.g. async resource load).
    useEffect(() => {
      if (initialSceneJson === lastAppliedInitialJsonRef.current) return;
      lastAppliedInitialJsonRef.current = initialSceneJson;
      const instance = mindMapRef.current;
      if (!instance) return;
      const nextScene = parseSceneJson(initialSceneJson, titleRef.current || t("mindmap.rootPlaceholder"));
      suppressDirtyRef.current = true;
      try {
        instance.setFullData({
          root: nextScene.root,
          layout: nextScene.layout ?? "logicalStructure",
        });
        setLayout(nextScene.layout ?? "logicalStructure");
        window.requestAnimationFrame(() => {
          instance.view.fit();
        });
      } finally {
        window.setTimeout(() => {
          suppressDirtyRef.current = false;
        }, 100);
      }
    }, [initialSceneJson, t]);

    useImperativeHandle(
      ref,
      () => ({
        captureSnapshot,
        getSceneJson: () => JSON.stringify(getNormalizedScene()),
        importXmindFile: handleImportXmindFile,
        exportXmind: handleExportXmind,
        exportSvg: handleExportSvg,
        exportPng: handleExportPng,
        fitView: () => {
          mindMapRef.current?.view.fit();
        },
      }),
      [
        captureSnapshot,
        getNormalizedScene,
        handleExportPng,
        handleExportSvg,
        handleExportXmind,
        handleImportXmindFile,
      ],
    );

    const handleContainerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      const isTextControl =
        target?.tagName === "INPUT"
        || target?.tagName === "TEXTAREA"
        || target?.tagName === "SELECT";

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopPropagation();
        onSaveRequestedRef.current?.();
        return;
      }

      if (isTextControl) return;

      const instance = mindMapRef.current;
      const isEditingText = Boolean(instance?.renderer?.textEdit?.isShowTextEdit?.());

      if (event.key === "Tab" || event.key === "Enter") {
        if (!isEditingText && instance && !readOnlyRef.current) {
          event.preventDefault();
          event.stopPropagation();
          event.nativeEvent.stopPropagation();
          if (event.key === "Tab") {
            instance.execCommand(event.shiftKey ? "INSERT_PARENT_NODE" : "INSERT_CHILD_NODE");
          } else {
            instance.execCommand("INSERT_NODE");
          }
          return;
        }
        event.stopPropagation();
        return;
      }

      if (
        !isEditingText
        && instance
        && !readOnlyRef.current
        && !event.ctrlKey
        && !event.metaKey
        && !event.altKey
      ) {
        const activeNodes = instance.renderer?.activeNodeList;
        const activeNode = activeNodes && activeNodes.length === 1 ? activeNodes[0] : null;
        const isIme = event.key === "Process" || event.keyCode === 229;
        const isPrintableChar = event.key.length === 1 && event.key !== " ";
        if (activeNode && (isPrintableChar || isIme)) {
          event.stopPropagation();
          event.nativeEvent.stopPropagation();
          if (isIme) {
            event.preventDefault();
          }
          instance.renderer?.textEdit?.show?.({
            node: activeNode,
            isFromKeyDown: true,
          });
        }
      }
    };

    const handleContainerKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Tab" || event.key === "Enter") {
        event.stopPropagation();
        event.nativeEvent.stopPropagation();
      }
    };

    const handleLayoutSelect = (nextValue: string) => {
      if (!isSupportedLayout(nextValue) || readOnly) return;
      setLayout(nextValue);
      mindMapRef.current?.setLayout(nextValue);
      window.requestAnimationFrame(() => {
        mindMapRef.current?.view.fit();
      });
      onSceneChangeRef.current?.(JSON.stringify(getNormalizedSceneRef.current()));
      onDirtyChangeRef.current?.(true);
    };

    const runCommand = (command: string) => {
      if (readOnly) return;
      mindMapRef.current?.execCommand(command);
    };

    return (
      <div
        ref={wrapperRef}
        data-mindmap-canvas="true"
        tabIndex={0}
        className={cn(
          "relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[var(--workspace-editor)] outline-none",
          className,
        )}
        onKeyDown={handleContainerKeyDown}
        onKeyUp={handleContainerKeyUp}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".xmind"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void handleImportXmindFile(file);
          }}
        />

        {/* Compact, calm toolbar aligned with EdgeEver chrome */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-[#faf8f4]/95 px-3 py-1.5 backdrop-blur-sm dark:border-slate-800 dark:bg-[#222529]/95">
          <div className="flex flex-wrap items-center gap-1">
            {/* Structure layout selector */}
            <Select
              value={layout}
              disabled={readOnly}
              onValueChange={handleLayoutSelect}
            >
              <SelectTrigger
                aria-label={t("mindmap.layout")}
                className="h-7 w-auto min-w-[7.5rem] gap-1.5 border-slate-200/90 bg-white/80 px-2.5 text-xs text-slate-700 shadow-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-200"
              >
                <GitBranch className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MINDMAP_STRUCTURE_LAYOUTS.map((layoutId) => (
                  <SelectItem key={layoutId} value={layoutId} className="text-xs">
                    {t(LAYOUT_LABEL_KEYS[layoutId])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {!readOnly && (
              <>
                <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" />
                {[
                  { label: t("mindmap.addChild"), icon: CornerDownRight, disabled: !hasActiveNode, onClick: () => runCommand("INSERT_CHILD_NODE") },
                  { label: t("mindmap.addSibling"), icon: Plus, disabled: !hasActiveNode, onClick: () => runCommand("INSERT_NODE") },
                  { label: t("mindmap.deleteNode"), icon: Trash2, disabled: !hasActiveNode, danger: true, onClick: () => runCommand("REMOVE_NODE") },
                ].map(({ label, icon: Icon, disabled, danger, onClick }) => (
                  <IconTooltip key={label} label={label}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={cn(
                        "h-7 w-7 text-slate-600 dark:text-slate-300",
                        danger && "hover:text-rose-600 dark:hover:text-rose-400",
                      )}
                      aria-label={label}
                      disabled={disabled}
                      onClick={onClick}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </Button>
                  </IconTooltip>
                ))}
                <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" />
                {[
                  { label: t("mindmap.undo"), icon: Undo2, disabled: !canUndo, onClick: () => runCommand("BACK") },
                  { label: t("mindmap.redo"), icon: Redo2, disabled: !canRedo, onClick: () => runCommand("FORWARD") },
                ].map(({ label, icon: Icon, disabled, onClick }) => (
                  <IconTooltip key={label} label={label}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-slate-600 dark:text-slate-300"
                      aria-label={label}
                      disabled={disabled}
                      onClick={onClick}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </Button>
                  </IconTooltip>
                ))}
              </>
            )}

            <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" />
            {[
              { label: t("mindmap.zoomOut"), icon: ZoomOut, onClick: () => mindMapRef.current?.view.narrow() },
              { label: t("mindmap.zoomIn"), icon: ZoomIn, onClick: () => mindMapRef.current?.view.enlarge() },
              { label: t("mindmap.fitView"), icon: Maximize2, onClick: () => mindMapRef.current?.view.fit() },
            ].map(({ label, icon: Icon, onClick }) => (
              <IconTooltip key={label} label={label}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-600 dark:text-slate-300"
                  aria-label={label}
                  onClick={onClick}
                >
                  <Icon className="h-3.5 w-3.5" />
                </Button>
              </IconTooltip>
            ))}

            <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  className="h-7 gap-1 border-slate-200/90 bg-white/80 px-2 text-xs text-slate-700 shadow-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{t("mindmap.exportXmind")}</span>
                  <ChevronDown className="h-3 w-3 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                {!readOnly && (
                  <>
                    <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>
                      <Upload className="mr-2 h-3.5 w-3.5" />
                      {t("mindmap.importXmind")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuItem onSelect={() => void handleExportXmind()}>
                  <Download className="mr-2 h-3.5 w-3.5" />
                  {t("mindmap.exportXmind")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void handleExportSvg()}>
                  <Download className="mr-2 h-3.5 w-3.5" />
                  {t("mindmap.exportSvg")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void handleExportPng()}>
                  <Download className="mr-2 h-3.5 w-3.5" />
                  {t("mindmap.exportPng")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {!readOnly && (
            <span className="hidden text-[11px] text-slate-400 md:inline dark:text-slate-500">
              {t("mindmap.shortcutHint")}
            </span>
          )}
        </div>

        {/* Interactive mind map SVG surface */}
        <div
          ref={canvasHostRef}
          className="relative min-h-0 flex-1 w-full overflow-hidden"
          onMouseDown={() => {
            wrapperRef.current?.focus({ preventScroll: true });
          }}
        />
      </div>
    );
  },
);

SimpleMindMapCanvas.displayName = "SimpleMindMapCanvas";
