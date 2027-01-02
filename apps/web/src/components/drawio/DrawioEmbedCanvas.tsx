import {
  DEFAULT_DRAWIO_XML,
  extractDrawioTextsFromXml,
  extractDrawioTextsFromXmlAsync,
  extractDrawioXmlFromSvg,
} from "@edgeever/shared";
import { AlertCircle, LoaderCircle } from "lucide-react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useAppearanceTheme } from "@/components/ThemeProvider";
import { cn } from "@/lib/utils";

export type DrawioExportResult = {
  svgText: string;
  xml: string;
  texts: string[];
};

export type DrawioEmbedCanvasHandle = {
  exportXmlSvg: () => Promise<DrawioExportResult>;
  loadXml: (xml: string) => void;
  getLatestXml: () => string;
  isReady: () => boolean;
};

export type DrawioEmbedCanvasProps = {
  initialXml?: string | null;
  className?: string;
  onReadyChange?: (ready: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onXmlChange?: (xml: string) => void;
  onSaveRequested?: () => void;
};

type DrawioIncomingMessage = {
  event?: string;
  xml?: string;
  data?: string;
  message?: string;
};

type PendingExport = {
  resolve: (value: DrawioExportResult) => void;
  reject: (reason: Error) => void;
  timer: number;
};

const DRAWIO_EXPORT_TIMEOUT_MS = 15_000;
const DRAWIO_INIT_TIMEOUT_MS = 15_000;

type DrawioThemeVars = {
  canvas: string;
  editor: string;
  sidebar: string;
  surface: string;
  divider: string;
  hover: string;
  selection: string;
  brand: string;
  brandHover: string;
  fg: string;
};

/**
 * Resolves a CSS color expression to the concrete rgb() string the browser
 * computed. The iframe has no access to the host document's custom properties,
 * so every value has to be sent over as a literal color.
 */
const resolveColorExpression = (expression: string, fallback: string): string => {
  if (typeof document === "undefined" || !document.body || !expression.trim()) return fallback;
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.backgroundColor = expression;
  document.body.appendChild(probe);
  const resolved = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return resolved && resolved !== "rgba(0, 0, 0, 0)" ? resolved : fallback;
};

const resolveCssColor = (name: string, fallback: string): string =>
  resolveColorExpression(
    typeof document === "undefined"
      ? ""
      : getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
    fallback,
  );

/** Mirrors the live EdgeEver workspace palette for the draw.io workbench. */
const readDrawioThemeVars = (isDark: boolean): DrawioThemeVars => {
  const editorFallback = isDark ? "#1e1d1a" : "#f7f4ee";
  const editor = resolveCssColor("--workspace-editor", editorFallback);
  return {
    canvas: resolveCssColor("--workspace-canvas", isDark ? "#141311" : "#eae6de"),
    editor,
    sidebar: resolveCssColor("--workspace-sidebar", editorFallback),
    surface: resolveColorExpression("hsl(var(--card))", editor),
    divider: resolveCssColor("--workspace-divider", isDark ? "#2e2c27" : "#e2ddd3"),
    hover: resolveCssColor("--workspace-hover", editor),
    selection: resolveCssColor("--workspace-selection", isDark ? "#2d3542" : "#d6dde8"),
    brand: resolveCssColor("--brand-green", "#5b7285"),
    brandHover: resolveCssColor("--brand-green-hover", "#4b6072"),
    fg: resolveColorExpression(
      "hsl(var(--foreground))",
      typeof document === "undefined" || !document.body ? "#1f1f1f" : getComputedStyle(document.body).color || "#1f1f1f",
    ),
  };
};

const resolveDrawioLang = (language: string | undefined): string => {
  const normalized = (language ?? "en").toLowerCase();
  if (
    normalized === "zh-tw"
    || normalized === "zh-hk"
    || normalized.startsWith("zh-hant")
  ) {
    return "zh-tw";
  }
  if (normalized.startsWith("zh")) return "zh";
  if (normalized.startsWith("ja")) return "ja";
  return "en";
};

const decodeBase64Utf8 = (base64: string): string => {
  const binary = window.atob(base64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
};

const decodeSvgDataUrl = (data: string): string => {
  const trimmed = data.trim();
  if (trimmed.startsWith("<svg") || trimmed.startsWith("<?xml")) {
    return trimmed;
  }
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

export const DrawioEmbedCanvas = forwardRef<DrawioEmbedCanvasHandle, DrawioEmbedCanvasProps>(
  ({ initialXml, className, onReadyChange, onDirtyChange, onXmlChange, onSaveRequested }, ref) => {
    const { t, i18n } = useTranslation();
    const { resolvedTheme } = useAppearanceTheme();

    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const readyRef = useRef(false);
    const latestXmlRef = useRef<string>(initialXml?.trim() || DEFAULT_DRAWIO_XML);
    const baselineXmlRef = useRef<string>(initialXml?.trim() || DEFAULT_DRAWIO_XML);
    const pendingExportRef = useRef<PendingExport | null>(null);
    const onReadyChangeRef = useRef(onReadyChange);
    onReadyChangeRef.current = onReadyChange;
    const onDirtyChangeRef = useRef(onDirtyChange);
    onDirtyChangeRef.current = onDirtyChange;
    const onXmlChangeRef = useRef(onXmlChange);
    onXmlChangeRef.current = onXmlChange;
    const onSaveRequestedRef = useRef(onSaveRequested);
    onSaveRequestedRef.current = onSaveRequested;

    const [ready, setReady] = useState(false);
    const [unavailable, setUnavailable] = useState(false);

    const drawioLang = resolveDrawioLang(i18n.resolvedLanguage ?? i18n.language);
    const isDark = resolvedTheme === "dark";
    const initialIsDarkRef = useRef(isDark);

    const iframeUrl = useMemo(() => {
      const base = import.meta.env.BASE_URL || "/";
      const normalizedBase = base.endsWith("/") ? base : `${base}/`;
      const url = new URL(`${normalizedBase}drawio/index.html`, window.location.href);
      url.searchParams.set("embed", "1");
      url.searchParams.set("proto", "json");
      url.searchParams.set("spin", "1");
      url.searchParams.set("ui", "min");
      url.searchParams.set("offline", "1");
      url.searchParams.set("noExitBtn", "1");
      url.searchParams.set("libraries", "1");
      url.searchParams.set("stealth", "1");
      url.searchParams.set("sync", "manual");
      url.searchParams.set("configure", "1");
      url.searchParams.set("lang", drawioLang);
      url.searchParams.set("dark", initialIsDarkRef.current ? "1" : "0");
      return url.toString();
    }, [drawioLang]);

    const postToDrawio = useCallback((payload: Record<string, unknown>) => {
      const target = iframeRef.current?.contentWindow;
      if (!target) return false;
      target.postMessage(JSON.stringify(payload), "*");
      return true;
    }, []);

    const syncThemeToDrawio = useCallback(() => {
      if (typeof document === "undefined") return;
      const isDark = document.documentElement.classList.contains("dark");
      postToDrawio({
        action: "edgeever-theme",
        isDark,
        vars: readDrawioThemeVars(isDark),
      });
    }, [postToDrawio]);

    // Palette and surface switches recolor the root without changing
    // `resolvedTheme`, so watch the root attributes as well.
    useEffect(() => {
      if (typeof MutationObserver === "undefined") return;
      const observer = new MutationObserver(() => syncThemeToDrawio());
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-app-palette", "data-ui-surface"],
      });
      return () => observer.disconnect();
    }, [syncThemeToDrawio]);

    useEffect(() => {
      syncThemeToDrawio();
    }, [resolvedTheme, syncThemeToDrawio]);

    const clearPendingExport = useCallback((error?: Error) => {
      const pending = pendingExportRef.current;
      if (!pending) return;
      pendingExportRef.current = null;
      window.clearTimeout(pending.timer);
      if (error) pending.reject(error);
    }, []);

    const loadXmlIntoEditor = useCallback(
      (xml: string, options?: { markBaseline?: boolean }) => {
        const normalized = xml.trim() || DEFAULT_DRAWIO_XML;
        latestXmlRef.current = normalized;
        if (options?.markBaseline) {
          baselineXmlRef.current = normalized;
        }
        if (readyRef.current) {
          postToDrawio({ action: "load", xml: normalized, autosave: 1 });
        }
      },
      [postToDrawio],
    );

    useEffect(() => {
      const nextXml = initialXml?.trim() || DEFAULT_DRAWIO_XML;
      if (nextXml === baselineXmlRef.current) return;
      loadXmlIntoEditor(nextXml, { markBaseline: true });
    }, [initialXml, loadXmlIntoEditor]);

    useEffect(() => {
      readyRef.current = false;
      setReady(false);
      setUnavailable(false);
      onReadyChangeRef.current?.(false);
      clearPendingExport(new Error(t("drawio.saveFailed")));

      const initTimer = window.setTimeout(() => {
        if (!readyRef.current) {
          setUnavailable(true);
        }
      }, DRAWIO_INIT_TIMEOUT_MS);

      const handleMessage = (event: MessageEvent) => {
        if (event.source !== iframeRef.current?.contentWindow) return;
        if (typeof event.data !== "string" || !event.data.trim()) return;

        let msg: DrawioIncomingMessage;
        try {
          msg = JSON.parse(event.data) as DrawioIncomingMessage;
        } catch {
          return;
        }
        if (!msg || typeof msg !== "object" || typeof msg.event !== "string") return;

        switch (msg.event) {
          case "configure": {
            postToDrawio({
              action: "configure",
              config: {
                defaultFonts: ["Noto Sans SC", "Helvetica", "Arial"],
              },
            });
            break;
          }
          case "init": {
            window.clearTimeout(initTimer);
            readyRef.current = true;
            setUnavailable(false);
            setReady(true);
            onReadyChangeRef.current?.(true);
            postToDrawio({
              action: "load",
              xml: latestXmlRef.current || DEFAULT_DRAWIO_XML,
              autosave: 1,
            });
            syncThemeToDrawio();
            break;
          }
          case "autosave": {
            if (typeof msg.xml === "string" && msg.xml.trim()) {
              latestXmlRef.current = msg.xml;
              onXmlChangeRef.current?.(msg.xml);
              if (msg.xml !== baselineXmlRef.current) {
                onDirtyChangeRef.current?.(true);
              }
            }
            break;
          }
          case "save": {
            if (typeof msg.xml === "string" && msg.xml.trim()) {
              latestXmlRef.current = msg.xml;
              onXmlChangeRef.current?.(msg.xml);
            }
            onSaveRequestedRef.current?.();
            break;
          }
          case "export": {
            const pending = pendingExportRef.current;
            if (!pending) break;
            pendingExportRef.current = null;
            window.clearTimeout(pending.timer);
            if (typeof msg.data !== "string" || !msg.data.trim()) {
              pending.reject(new Error(t("drawio.saveFailed")));
              break;
            }
            const svgText = decodeSvgDataUrl(msg.data);
            const extractedXml = extractDrawioXmlFromSvg(svgText);
            const finalXml = extractedXml ?? latestXmlRef.current;
            if (extractedXml) {
              latestXmlRef.current = extractedXml;
            }
            baselineXmlRef.current = finalXml;
            void extractDrawioTextsFromXmlAsync(finalXml)
              .catch(() => extractDrawioTextsFromXml(finalXml))
              .then((texts) => {
                pending.resolve({
                  svgText,
                  xml: finalXml,
                  texts,
                });
              });
            break;
          }
          default:
            break;
        }
      };

      window.addEventListener("message", handleMessage);
      return () => {
        window.clearTimeout(initTimer);
        window.removeEventListener("message", handleMessage);
        clearPendingExport(new Error(t("drawio.saveFailed")));
      };
    }, [clearPendingExport, iframeUrl, postToDrawio, syncThemeToDrawio, t]);

    useImperativeHandle(
      ref,
      () => ({
        exportXmlSvg: () => {
          if (!readyRef.current || unavailable) {
            return Promise.reject(new Error(t("drawio.offlineUnavailable")));
          }
          clearPendingExport(new Error(t("drawio.saveFailed")));
          return new Promise<DrawioExportResult>((resolve, reject) => {
            const timer = window.setTimeout(() => {
              if (pendingExportRef.current?.timer === timer) {
                pendingExportRef.current = null;
              }
              reject(new Error(t("drawio.saveFailed")));
            }, DRAWIO_EXPORT_TIMEOUT_MS);

            pendingExportRef.current = { resolve, reject, timer };
            const sent = postToDrawio({
              action: "export",
              format: "xmlsvg",
              spinKey: "saving",
            });
            if (!sent) {
              clearPendingExport(new Error(t("drawio.offlineUnavailable")));
            }
          });
        },
        loadXml: (xml: string) => {
          const normalized = xml.trim() || DEFAULT_DRAWIO_XML;
          loadXmlIntoEditor(normalized, { markBaseline: false });
          onXmlChangeRef.current?.(normalized);
          onDirtyChangeRef.current?.(true);
        },
        getLatestXml: () => latestXmlRef.current || DEFAULT_DRAWIO_XML,
        isReady: () => readyRef.current,
      }),
      [clearPendingExport, loadXmlIntoEditor, postToDrawio, t, unavailable],
    );

    if (unavailable) {
      return (
        <div
          role="alert"
          className={cn(
            "flex h-full w-full flex-col items-center justify-center gap-3 bg-[var(--workspace-editor)] px-6 text-center text-sm text-slate-500",
            className,
          )}
        >
          <AlertCircle className="h-6 w-6 text-amber-600 dark:text-amber-400" />
          <p className="max-w-md leading-relaxed">{t("drawio.offlineUnavailable")}</p>
        </div>
      );
    }

    return (
      <div
        className={cn(
          "relative h-full w-full overflow-hidden bg-[var(--workspace-editor)]",
          className,
        )}
      >
        {!ready && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 bg-[var(--workspace-editor)]/90 text-sm text-slate-500">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            <span>{t("common.loading")}</span>
          </div>
        )}
        <iframe
          ref={iframeRef}
          src={iframeUrl}
          title={t("drawio.title")}
          className="block h-full w-full border-0"
          onLoad={() => syncThemeToDrawio()}
          onError={() => {
            setUnavailable(true);
            setReady(false);
            readyRef.current = false;
            onReadyChangeRef.current?.(false);
          }}
        />
      </div>
    );
  },
);

DrawioEmbedCanvas.displayName = "DrawioEmbedCanvas";
