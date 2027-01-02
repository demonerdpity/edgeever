import {
  defaultEmbeddedCanvasLabel,
  EmbeddedCanvas as BaseEmbeddedCanvas,
  EMBEDDED_CANVAS_PREVIEW_FILENAME,
  EMBEDDED_CANVAS_SCENE_FILENAME,
  EMBEDDED_DRAWIO_SVG_FILENAME,
  EMBEDDED_MINDMAP_PREVIEW_FILENAME,
  EMBEDDED_MINDMAP_SCENE_FILENAME,
  normalizeEmbeddedCanvasAttributes,
  resolveEmbeddedCanvasPreviewSrc,
  type EmbeddedCanvasAttributes,
  type EmbeddedCanvasKind,
} from "@edgeever/shared";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  BrainCircuit,
  Check,
  GitFork,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Network,
  Pencil,
  PenTool,
  Shapes,
  Sparkles,
  Trash2,
  Workflow,
  X,
  ZoomIn,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { isDesktopResourceRuntime, toDesktopResourceUrl } from "@/lib/desktop-resources";
import { isLocalMemoId } from "@/lib/local-mirror";
import type { EdgeEverRepository } from "@/lib/repository";
import { validateWhiteboardSceneBlob } from "@/lib/whiteboard-save";
import type { EmbeddedDrawioPanelHandle } from "./EmbeddedDrawioPanel";
import type { EmbeddedExcalidrawHandle } from "./EmbeddedExcalidrawPanel";
import type { EmbeddedMindMapPanelHandle } from "./EmbeddedMindMapPanel";

const EmbeddedExcalidrawPanel = lazy(() => import("./EmbeddedExcalidrawPanel"));
const EmbeddedDrawioPanel = lazy(() => import("./EmbeddedDrawioPanel"));
const EmbeddedMindMapPanel = lazy(() => import("./EmbeddedMindMapPanel"));

const DEFAULT_CANVAS_HEIGHT = 420;
const EXPANDED_CANVAS_HEIGHT = 600;

const isMobilePreviewViewport = () =>
  typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;

// Loadable as-is; anything else is a backend resource path Electron must resolve.
const EXTERNAL_PREVIEW_SRC_PATTERN = /^(?:https?:|data:|blob:|edgeever-resource:|edgeever-staged:)/i;

type PendingAutoOpenRequest = {
  kind: EmbeddedCanvasKind | null;
  expiresAt: number;
};

const AUTO_OPEN_REQUEST_TTL_MS = 2_000;
let pendingAutoOpenRequest: PendingAutoOpenRequest | null = null;

export const requestAutoEditNextEmbeddedCanvas = (kind?: EmbeddedCanvasKind) => {
  pendingAutoOpenRequest = {
    kind: kind ?? null,
    expiresAt: Date.now() + AUTO_OPEN_REQUEST_TTL_MS,
  };
};

const consumeAutoOpenRequest = (kind: EmbeddedCanvasKind): boolean => {
  if (!pendingAutoOpenRequest) return false;
  if (Date.now() > pendingAutoOpenRequest.expiresAt) {
    pendingAutoOpenRequest = null;
    return false;
  }
  if (pendingAutoOpenRequest.kind && pendingAutoOpenRequest.kind !== kind) {
    return false;
  }
  pendingAutoOpenRequest = null;
  return true;
};

const kindIcon = (kind: EmbeddedCanvasKind) => {
  switch (kind) {
    case "drawio":
      return Shapes;
    case "mindmap":
      return BrainCircuit;
    case "mind-map":
      return Network;
    case "flowchart":
      return Workflow;
    case "architecture":
      return GitFork;
    case "infographic":
      return Sparkles;
    case "whiteboard":
    default:
      return PenTool;
  }
};

export type EmbeddedCanvasExtensionOptions = {
  getMemoId?: () => string | null;
  repository?: Pick<EdgeEverRepository, "readResource" | "uploadMemoResource" | "deleteResource">;
};

export const EmbeddedCanvasCard = ({
  node,
  editor,
  updateAttributes,
  deleteNode,
  selected,
  getMemoId,
  repository,
}: NodeViewProps & EmbeddedCanvasExtensionOptions) => {
  const { t } = useTranslation();
  const attributes = useMemo(
    () =>
      normalizeEmbeddedCanvasAttributes(node.attrs) ?? {
        kind: "whiteboard" as const,
        resourceId: "",
        previewResourceId: "",
        previewUrl: "",
        title: "",
        width: null,
        height: null,
        aspectRatio: null,
        texts: [],
      },
    [node.attrs],
  );
  const editable = Boolean(editor?.isEditable);
  const isWhiteboard = attributes.kind === "whiteboard";
  const isDrawio = attributes.kind === "drawio";
  const isMindMap = attributes.kind === "mindmap";
  const isModalDiagram = isDrawio || isMindMap;
  const canEditWhiteboard = editable && isWhiteboard && Boolean(repository);
  const canEditModalDiagram = editable && isModalDiagram && Boolean(repository);
  const canEditCurrent = canEditWhiteboard || canEditModalDiagram;

  const hasCheckedAutoOpenRef = useRef(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (hasCheckedAutoOpenRef.current) return;
    hasCheckedAutoOpenRef.current = true;
    if (
      canEditCurrent
      && !attributes.resourceId
      && !attributes.previewResourceId
      && consumeAutoOpenRequest(attributes.kind)
    ) {
      setEditing(true);
    }
    // Intentionally evaluated once per mounted embedded canvas node instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState(attributes.title);
  const [canvasHeight, setCanvasHeight] = useState<number>(attributes.height ?? DEFAULT_CANVAS_HEIGHT);
  const [loadingScene, setLoadingScene] = useState(false);
  const [sceneLoaded, setSceneLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const sceneDirtyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedSceneBlob, setLoadedSceneBlob] = useState<Blob | null>(null);
  const [loadedSvgText, setLoadedSvgText] = useState<string | null>(null);
  const [loadedSceneJson, setLoadedSceneJson] = useState<string | null>(null);
  const [localPreviewObjectUrl, setLocalPreviewObjectUrl] = useState<string | null>(null);
  const [fallbackPreviewObjectUrl, setFallbackPreviewObjectUrl] = useState<string | null>(null);
  const [previewLoadFailedForSrc, setPreviewLoadFailedForSrc] = useState<string | null>(null);
  const excalidrawHandleRef = useRef<EmbeddedExcalidrawHandle | null>(null);
  const drawioHandleRef = useRef<EmbeddedDrawioPanelHandle | null>(null);
  const mindMapHandleRef = useRef<EmbeddedMindMapPanelHandle | null>(null);
  const handleSaveRef = useRef<() => Promise<void>>(async () => undefined);

  useEffect(() => {
    if (!editing) {
      setDraftTitle(attributes.title);
      setCanvasHeight(attributes.height ?? DEFAULT_CANVAS_HEIGHT);
    }
  }, [attributes.height, attributes.title, editing]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setLightboxOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen]);

  const effectivePreviewResourceId = attributes.previewResourceId || (isDrawio ? attributes.resourceId : "");

  const directPreviewSrc = useMemo(() => {
    const resolved = resolveEmbeddedCanvasPreviewSrc({
      previewUrl: attributes.previewUrl,
      previewResourceId: effectivePreviewResourceId,
    });
    // Packaged Electron cannot authenticate renderer-origin fetches, so every
    // non-external source (including `previewUrl`) needs the desktop protocol.
    return resolved && isDesktopResourceRuntime() && !EXTERNAL_PREVIEW_SRC_PATTERN.test(resolved)
      ? toDesktopResourceUrl(resolved)
      : resolved;
  }, [attributes.previewUrl, effectivePreviewResourceId]);

  useEffect(() => {
    const resourceId = effectivePreviewResourceId;
    if (!resourceId || attributes.previewUrl || !repository || !resourceId.startsWith("local_resource_")) {
      setLocalPreviewObjectUrl(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    void repository
      .readResource(resourceId)
      .then((blob) => {
        if (!active) return;
        const previewBlob =
          isModalDiagram && (!blob.type || blob.type === "application/octet-stream")
            ? new Blob([blob], { type: "image/svg+xml" })
            : blob;
        objectUrl = URL.createObjectURL(previewBlob);
        setLocalPreviewObjectUrl(objectUrl);
      })
      .catch(() => {
        if (active) setLocalPreviewObjectUrl(null);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attributes.previewUrl, effectivePreviewResourceId, isModalDiagram, repository]);

  const effectivePreviewSrc = localPreviewObjectUrl || fallbackPreviewObjectUrl || directPreviewSrc;

  // Last resort: show the repository copy as a local object URL, so a failing
  // proxy or desktop protocol handler can never leave the preview broken.
  useEffect(() => {
    if (previewLoadFailedForSrc !== directPreviewSrc || !effectivePreviewResourceId || !repository) {
      setPreviewLoadFailedForSrc(null);
      setFallbackPreviewObjectUrl(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    void repository
      .readResource(effectivePreviewResourceId)
      .then((blob) => {
        if (!active) return;
        const type = blob.type.startsWith("image/") ? blob.type : "image/svg+xml";
        objectUrl = URL.createObjectURL(blob.type === type ? blob : new Blob([blob], { type }));
        setFallbackPreviewObjectUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [directPreviewSrc, effectivePreviewResourceId, previewLoadFailedForSrc, repository]);

  const handlePreviewError = () => {
    if (effectivePreviewSrc && !fallbackPreviewObjectUrl) {
      setPreviewLoadFailedForSrc(effectivePreviewSrc);
    }
  };

  const updateSceneDirty = useCallback((nextDirty: boolean) => {
    sceneDirtyRef.current = nextDirty;
  }, []);

  const beginEdit = useCallback(async () => {
    if (!canEditCurrent || !repository) return;
    setError(null);
    updateSceneDirty(false);
    setDraftTitle(attributes.title);
    setCanvasHeight(attributes.height ?? DEFAULT_CANVAS_HEIGHT);
    if (!attributes.resourceId) {
      setLoadedSceneBlob(null);
      setLoadedSvgText(null);
      setLoadedSceneJson(null);
      setSceneLoaded(true);
      setEditing(true);
      return;
    }
    setLoadingScene(true);
    try {
      if (isWhiteboard) {
        const blob = await validateWhiteboardSceneBlob(
          await repository.readResource(attributes.resourceId),
          t("whiteboard.loadError"),
        );
        setLoadedSceneBlob(blob);
      } else if (isDrawio) {
        const blob = await repository.readResource(attributes.resourceId);
        setLoadedSvgText(await blob.text());
      } else if (isMindMap) {
        const blob = await repository.readResource(attributes.resourceId);
        setLoadedSceneJson(await blob.text());
      }
      setSceneLoaded(true);
      setEditing(true);
    } catch (caught) {
      const fallbackMessage = isDrawio
        ? t("drawio.offlineUnavailable")
        : isMindMap
          ? t("mindmap.saveFailed")
          : t("whiteboard.loadError");
      setError(caught instanceof Error ? caught.message : fallbackMessage);
    } finally {
      setLoadingScene(false);
    }
  }, [
    attributes.height,
    attributes.resourceId,
    attributes.title,
    canEditCurrent,
    isDrawio,
    isMindMap,
    isWhiteboard,
    repository,
    t,
    updateSceneDirty,
  ]);

  useEffect(() => {
    if (editing && attributes.resourceId && !sceneLoaded && !loadingScene) {
      void beginEdit();
    }
  }, [attributes.resourceId, beginEdit, editing, loadingScene, sceneLoaded]);

  const resetEditState = () => {
    setEditing(false);
    updateSceneDirty(false);
    setSceneLoaded(false);
    setLoadedSceneBlob(null);
    setLoadedSvgText(null);
    setLoadedSceneJson(null);
  };

  const handleSave = async () => {
    if (!repository || saving) return;

    const memoId = getMemoId?.() ?? null;
    const trimmedTitle = draftTitle.trim().slice(0, 500);
    setSaving(true);
    setError(null);
    let uploadedSceneId = "";
    let uploadedPreviewId = "";
    let committed = false;

    try {
      if (isDrawio) {
        const handle = drawioHandleRef.current;
        if (!handle) {
          resetEditState();
          return;
        }
        const snapshot = await handle.captureSnapshot();
        if (snapshot.isEmpty) {
          updateAttributes({
            resourceId: "",
            previewResourceId: "",
            previewUrl: "",
            title: trimmedTitle,
            texts: [],
          } satisfies Partial<EmbeddedCanvasAttributes>);
          committed = true;
          resetEditState();
          return;
        }
        if (!sceneDirtyRef.current && attributes.resourceId) {
          updateAttributes({
            title: trimmedTitle,
          } satisfies Partial<EmbeddedCanvasAttributes>);
          committed = true;
          resetEditState();
          return;
        }
        if (!memoId) {
          throw new Error(t("embeddedCanvas.missingNote"));
        }
        if ((typeof navigator !== "undefined" && navigator.onLine === false) || isLocalMemoId(memoId)) {
          throw new Error(t("whiteboard.offline"));
        }
        const svgFile = new File([snapshot.svgText], EMBEDDED_DRAWIO_SVG_FILENAME, {
          type: "image/svg+xml",
        });
        const uploaded = await repository.uploadMemoResource(memoId, svgFile);
        uploadedSceneId = uploaded.resource.id;
        updateAttributes({
          resourceId: uploadedSceneId,
          previewResourceId: uploadedSceneId,
          previewUrl: "",
          title: trimmedTitle,
          texts: snapshot.texts,
        } satisfies Partial<EmbeddedCanvasAttributes>);
        committed = true;
        resetEditState();
        return;
      }

      if (isMindMap) {
        const handle = mindMapHandleRef.current;
        if (!handle) {
          resetEditState();
          return;
        }
        if (!sceneDirtyRef.current) {
          if (trimmedTitle !== attributes.title) {
            updateAttributes({
              title: trimmedTitle,
            } satisfies Partial<EmbeddedCanvasAttributes>);
          }
          committed = true;
          resetEditState();
          return;
        }
        const snapshot = await handle.captureSnapshot();
        if (snapshot.isEmpty) {
          updateAttributes({
            resourceId: "",
            previewResourceId: "",
            previewUrl: "",
            title: trimmedTitle,
            texts: [],
          } satisfies Partial<EmbeddedCanvasAttributes>);
          committed = true;
          resetEditState();
          return;
        }
        if (!memoId) {
          throw new Error(t("embeddedCanvas.missingNote"));
        }
        if ((typeof navigator !== "undefined" && navigator.onLine === false) || isLocalMemoId(memoId)) {
          throw new Error(t("whiteboard.offline"));
        }
        const sceneFile = new File([snapshot.sceneJson], EMBEDDED_MINDMAP_SCENE_FILENAME, {
          type: "application/json",
        });
        const sceneUpload = await repository.uploadMemoResource(memoId, sceneFile);
        uploadedSceneId = sceneUpload.resource.id;

        if (snapshot.svgText) {
          const previewFile = new File([snapshot.svgText], EMBEDDED_MINDMAP_PREVIEW_FILENAME, {
            type: "image/svg+xml",
          });
          const previewUpload = await repository.uploadMemoResource(memoId, previewFile);
          uploadedPreviewId = previewUpload.resource.id;
        }

        updateAttributes({
          resourceId: uploadedSceneId,
          previewResourceId: uploadedPreviewId,
          previewUrl: "",
          title: trimmedTitle,
          texts: snapshot.texts,
        } satisfies Partial<EmbeddedCanvasAttributes>);
        committed = true;
        resetEditState();
        return;
      }

      const handle = excalidrawHandleRef.current;
      if (!handle) {
        resetEditState();
        return;
      }

      const snapshot = await handle.captureSnapshot();
      if (snapshot.isEmpty) {
        updateAttributes({
          resourceId: "",
          previewResourceId: "",
          previewUrl: "",
          title: trimmedTitle,
          height: canvasHeight,
          texts: [],
        } satisfies Partial<EmbeddedCanvasAttributes>);
        committed = true;
        resetEditState();
        return;
      }

      if (!sceneDirtyRef.current && attributes.resourceId) {
        updateAttributes({
          title: trimmedTitle,
          height: canvasHeight,
        } satisfies Partial<EmbeddedCanvasAttributes>);
        committed = true;
        resetEditState();
        return;
      }

      if (!memoId) {
        throw new Error(t("embeddedCanvas.missingNote"));
      }
      if ((typeof navigator !== "undefined" && navigator.onLine === false) || isLocalMemoId(memoId)) {
        throw new Error(t("whiteboard.offline"));
      }

      const sceneFile = new File([snapshot.sceneJson], EMBEDDED_CANVAS_SCENE_FILENAME, {
        type: "application/vnd.excalidraw+json",
      });
      const sceneUpload = await repository.uploadMemoResource(memoId, sceneFile);
      uploadedSceneId = sceneUpload.resource.id;

      if (snapshot.previewPng) {
        const previewFile = new File([snapshot.previewPng], EMBEDDED_CANVAS_PREVIEW_FILENAME, {
          type: "image/png",
        });
        const previewUpload = await repository.uploadMemoResource(memoId, previewFile);
        uploadedPreviewId = previewUpload.resource.id;
      }

      updateAttributes({
        resourceId: uploadedSceneId,
        previewResourceId: uploadedPreviewId,
        previewUrl: "",
        title: trimmedTitle,
        height: canvasHeight,
        texts: snapshot.texts,
      } satisfies Partial<EmbeddedCanvasAttributes>);
      committed = true;
      resetEditState();
    } catch (caught) {
      const fallbackError = isDrawio
        ? t("drawio.saveFailed")
        : isMindMap
          ? t("mindmap.saveFailed")
          : t("whiteboard.error");
      setError(caught instanceof Error ? caught.message : fallbackError);
    } finally {
      if (!committed) {
        if (uploadedSceneId) await repository.deleteResource(uploadedSceneId).catch(() => undefined);
        if (uploadedPreviewId && uploadedPreviewId !== uploadedSceneId) {
          await repository.deleteResource(uploadedPreviewId).catch(() => undefined);
        }
      }
      setSaving(false);
    }
  };
  handleSaveRef.current = handleSave;

  const handleCancel = () => {
    setError(null);
    resetEditState();
  };

  const handleModalSaveRequested = useCallback(() => {
    void handleSaveRef.current();
  }, []);

  const stopBubble = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
  };

  const KindIcon = kindIcon(attributes.kind);
  const kindLabel = t(`embeddedCanvas.kinds.${attributes.kind}`, {
    defaultValue: defaultEmbeddedCanvasLabel(attributes.kind),
  });
  const displayTitle = attributes.title || kindLabel;
  const inlineWhiteboardEditing = editing && isWhiteboard;
  const modalDiagramEditing = editing && isModalDiagram;

  const handlePreviewClick = () => {
    if (isWhiteboard) {
      if (canEditWhiteboard) void beginEdit();
      return;
    }
    if (isModalDiagram && (!canEditModalDiagram || isMobilePreviewViewport())) {
      setLightboxOpen(true);
    }
  };

  const handlePreviewDoubleClick = () => {
    if (isModalDiagram && canEditModalDiagram) {
      void beginEdit();
    }
  };

  const editButtonLabel = isModalDiagram
    ? t(isDrawio ? "drawio.edit" : "mindmap.edit")
    : attributes.resourceId
      ? t("embeddedCanvas.edit")
      : t("embeddedCanvas.startDrawing");

  const emptyHintText = isWhiteboard
    ? canEditWhiteboard
      ? t("embeddedCanvas.emptyPrompt")
      : t("embeddedCanvas.emptyReadOnly")
    : isDrawio
      ? canEditModalDiagram
        ? t("drawio.emptyHint")
        : t("embeddedCanvas.emptyReadOnly")
      : isMindMap
        ? canEditModalDiagram
          ? t("mindmap.emptyHint")
          : t("embeddedCanvas.emptyReadOnly")
        : t("embeddedCanvas.unsupportedKindPlaceholder", { kind: kindLabel });

  const modalPortal =
    modalDiagramEditing && typeof document !== "undefined"
      ? createPortal(
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            aria-label={displayTitle}
            onKeyDown={stopBubble}
            onKeyUp={stopBubble}
            onPaste={stopBubble}
            onCopy={stopBubble}
            onCut={stopBubble}
          >
            <div className="fixed inset-4 z-50 flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-card shadow-2xl dark:border-slate-700 sm:inset-6">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <KindIcon className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  <input
                    type="text"
                    value={draftTitle}
                    onChange={(event) => setDraftTitle(event.target.value)}
                    onKeyDown={stopBubble}
                    placeholder={t("embeddedCanvas.titlePlaceholder")}
                    aria-label={t("embeddedCanvas.titleLabel")}
                    className="min-w-0 flex-1 max-w-md rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 gap-1.5 px-3 text-xs"
                    disabled={saving}
                    onClick={() => void handleSave()}
                  >
                    {saving ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    {saving
                      ? t(isDrawio ? "drawio.saving" : "mindmap.saving")
                      : t(isDrawio ? "drawio.save" : "mindmap.save")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 gap-1 px-2.5 text-xs"
                    disabled={saving}
                    aria-label={t(isDrawio ? "drawio.closeEditor" : "mindmap.closeEditor")}
                    onClick={handleCancel}
                  >
                    <X className="h-4 w-4" />
                    {t(isDrawio ? "drawio.closeEditor" : "mindmap.closeEditor")}
                  </Button>
                </div>
              </div>

              {error ? (
                <div
                  role="alert"
                  className="shrink-0 border-b border-rose-100 bg-rose-50 px-4 py-1.5 text-xs text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-300"
                >
                  {error}
                </div>
              ) : null}

              <div className="relative min-h-0 flex-1 overflow-hidden bg-card">
                <Suspense
                  fallback={
                    <div className="flex h-full w-full items-center justify-center gap-2 text-xs text-slate-500">
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                      <span>{kindLabel}</span>
                    </div>
                  }
                >
                  {isDrawio ? (
                    <EmbeddedDrawioPanel
                      ref={drawioHandleRef}
                      initialSvgText={loadedSvgText}
                      onDirtyChange={updateSceneDirty}
                      onSaveRequested={handleModalSaveRequested}
                    />
                  ) : (
                    <EmbeddedMindMapPanel
                      ref={mindMapHandleRef}
                      initialSceneJson={loadedSceneJson}
                      onDirtyChange={updateSceneDirty}
                      onSaveRequested={handleModalSaveRequested}
                    />
                  )}
                </Suspense>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  const lightboxPortal =
    lightboxOpen && effectivePreviewSrc && typeof document !== "undefined"
      ? createPortal(
          <div
            className="fixed inset-0 z-50 flex flex-col bg-black/75 p-4 backdrop-blur-sm sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-label={displayTitle}
            onClick={() => setLightboxOpen(false)}
          >
            <div
              className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 pb-3 text-white"
              onClick={stopBubble}
            >
              <div className="flex min-w-0 items-center gap-2">
                <KindIcon className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                <span className="truncate text-sm font-medium">{displayTitle}</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-white hover:bg-white/15 hover:text-white"
                aria-label={t("common.close")}
                onClick={() => setLightboxOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto">
              <img
                src={effectivePreviewSrc}
                alt={displayTitle}
                className="max-h-full max-w-full rounded-xl bg-[var(--workspace-editor)] p-4 object-contain shadow-2xl"
                onClick={stopBubble}
              />
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <NodeViewWrapper
      className="edgeever-embedded-canvas-node my-4"
      contentEditable={false}
      data-embedded-canvas-kind={attributes.kind}
    >
      <div
        className={`overflow-hidden rounded-xl border bg-card transition-shadow ${
          selected
            ? "border-emerald-500/70 ring-2 ring-emerald-500/20"
            : "border-[var(--workspace-divider)]"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <KindIcon className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            {inlineWhiteboardEditing ? (
              <input
                type="text"
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.target.value)}
                onKeyDown={(event) => event.stopPropagation()}
                placeholder={t("embeddedCanvas.titlePlaceholder")}
                aria-label={t("embeddedCanvas.titleLabel")}
                className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            ) : (
              <span className="truncate text-xs font-medium text-slate-700 dark:text-slate-200">
                {displayTitle}
              </span>
            )}
            {!inlineWhiteboardEditing && !isWhiteboard && !isModalDiagram ? (
              <span className="shrink-0 rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {t("embeddedCanvas.previewOnlyBadge")}
              </span>
            ) : null}
          </div>

          <TooltipProvider delayDuration={0} skipDelayDuration={0}>
            <div className="flex shrink-0 items-center gap-1">
              {inlineWhiteboardEditing ? (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={
                          canvasHeight >= EXPANDED_CANVAS_HEIGHT
                            ? t("embeddedCanvas.compactHeight")
                            : t("embeddedCanvas.expandHeight")
                        }
                        onClick={() =>
                          setCanvasHeight((current) =>
                            current >= EXPANDED_CANVAS_HEIGHT ? DEFAULT_CANVAS_HEIGHT : EXPANDED_CANVAS_HEIGHT,
                          )
                        }
                      >
                        {canvasHeight >= EXPANDED_CANVAS_HEIGHT ? (
                          <Minimize2 className="h-3.5 w-3.5" />
                        ) : (
                          <Maximize2 className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {canvasHeight >= EXPANDED_CANVAS_HEIGHT
                        ? t("embeddedCanvas.compactHeight")
                        : t("embeddedCanvas.expandHeight")}
                    </TooltipContent>
                  </Tooltip>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    disabled={saving}
                    onClick={handleCancel}
                  >
                    <X className="h-3.5 w-3.5" />
                    {t("embeddedCanvas.cancel")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 gap-1 px-2.5 text-xs"
                    disabled={saving}
                    onClick={() => void handleSave()}
                  >
                    {saving ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    {saving ? t("whiteboard.saving") : t("embeddedCanvas.done")}
                  </Button>
                </>
              ) : (
                <>
                  {isModalDiagram && effectivePreviewSrc ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                          aria-label={t("drawio.zoomPreview")}
                          onClick={() => setLightboxOpen(true)}
                        >
                          <ZoomIn className="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">{t("drawio.zoomPreview")}</TooltipContent>
                    </Tooltip>
                  ) : null}
                  {canEditCurrent ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 px-2.5 text-xs"
                      disabled={loadingScene}
                      onClick={() => void beginEdit()}
                    >
                      {loadingScene ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Pencil className="h-3.5 w-3.5" />
                      )}
                      {editButtonLabel}
                    </Button>
                  ) : null}
                  {editable ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-slate-500 hover:text-rose-600"
                          aria-label={t("embeddedCanvas.remove")}
                          onClick={() => deleteNode()}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">{t("embeddedCanvas.remove")}</TooltipContent>
                    </Tooltip>
                  ) : null}
                </>
              )}
            </div>
          </TooltipProvider>
        </div>

        {error && !modalDiagramEditing ? (
          <div role="alert" className="border-b border-rose-100 bg-rose-50 px-3 py-1.5 text-xs text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-300">
            {error}
          </div>
        ) : null}

        {inlineWhiteboardEditing ? (
          <Suspense
            fallback={
              <div
                className="flex items-center justify-center gap-2 bg-white text-xs text-slate-500"
                style={{ height: canvasHeight }}
              >
                <LoaderCircle className="h-4 w-4 animate-spin" />
                <span>{t("whiteboard.loading")}</span>
              </div>
            }
          >
            <EmbeddedExcalidrawPanel
              initialSceneBlob={loadedSceneBlob}
              height={canvasHeight}
              onReady={(handle) => {
                excalidrawHandleRef.current = handle;
              }}
              onSceneDirty={() => updateSceneDirty(true)}
            />
          </Suspense>
        ) : effectivePreviewSrc ? (
          <div
            className={`relative flex items-center justify-center border-t border-[var(--workspace-divider)] bg-[var(--workspace-editor)] ${
              isModalDiagram ? "p-4" : "p-3"
            } ${canEditCurrent || isModalDiagram ? "cursor-pointer" : ""}`}
            onClick={handlePreviewClick}
            onDoubleClick={handlePreviewDoubleClick}
          >
            <img
              src={effectivePreviewSrc}
              alt={displayTitle}
              className="max-h-[460px] w-full rounded object-contain"
              loading="lazy"
              onError={handlePreviewError}
            />
          </div>
        ) : (
          <div
            className={`flex min-h-40 flex-col items-center justify-center gap-2 bg-slate-50/50 px-4 py-8 text-center dark:bg-slate-900/20 ${canEditCurrent ? "cursor-pointer" : ""}`}
            onClick={canEditCurrent ? () => void beginEdit() : undefined}
          >
            <KindIcon className="h-7 w-7 text-slate-400" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
              {emptyHintText}
            </p>
            {canEditCurrent ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-1 h-8 gap-1.5 text-xs"
                disabled={loadingScene}
                onClick={(event) => {
                  event.stopPropagation();
                  void beginEdit();
                }}
              >
                {isWhiteboard ? <PenTool className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                {editButtonLabel}
              </Button>
            ) : null}
          </div>
        )}
      </div>
      {modalPortal}
      {lightboxPortal}
    </NodeViewWrapper>
  );
};

export const createEmbeddedCanvasExtension = (
  options: EmbeddedCanvasExtensionOptions = {},
) =>
  BaseEmbeddedCanvas.extend({
    addNodeView() {
      return ReactNodeViewRenderer((props) => (
        <EmbeddedCanvasCard
          {...props}
          getMemoId={options.getMemoId}
          repository={options.repository}
        />
      ));
    },
  });
