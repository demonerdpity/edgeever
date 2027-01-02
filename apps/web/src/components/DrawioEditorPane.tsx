import {
  createEmptyDrawioDocument,
  DEFAULT_DRAWIO_XML,
  DRAWIO_SCHEMA_VERSION,
  DRAWIO_SVG_FILENAME,
  drawioFallbackMarkdown,
  extractDrawioTextsFromXmlAsync,
  extractDrawioXmlFromSvg,
  markdownToDoc,
  parseDrawioDocument,
  serializeDrawioDocument,
  type DrawioDocument,
  type MemoDetail,
  type MemoEditSession,
  type Notebook,
} from "@edgeever/shared";
import {
  ArrowLeft,
  Download,
  LoaderCircle,
  Maximize2,
  RefreshCw,
  RotateCcw,
  Save,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  DrawioEmbedCanvas,
  type DrawioEmbedCanvasHandle,
} from "@/components/drawio/DrawioEmbedCanvas";
import {
  createEditorInstanceMemoIdentity,
  reconcileEditorInstanceMemoIdentity,
  remapEditorInstanceMemoIdentity,
} from "@/components/editor/editor-instance-identity";
import { IconTooltip } from "@/components/editor/EditorPaneChrome";
import {
  createLocalEditSession,
  requiresLocalEditSession,
} from "@/components/editor/editor-pane-helpers";
import {
  MEMO_EDITOR_METADATA_ROW_CLASS_NAME,
  MEMO_EDITOR_TOP_ROW_CLASS_NAME,
} from "@/components/MemoEditorChromeDensity";
import { MemoEditorHeaderActions } from "@/components/MemoEditorHeaderActions";
import { MemoEditorMetadataRow } from "@/components/MemoEditorMetadataRow";
import {
  MemoEditorFocusModeButton,
  MemoEditorTopRowLeading,
} from "@/components/MemoEditorTopRowLeading";
import { MemoTitleInput } from "@/components/MemoTitleInput";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { api } from "@/lib/api";
import { getNotebookMoveOptions } from "@/lib/app-helpers";
import { downloadBlob } from "@/lib/infographic-image-export";
import { isLocalMemoId } from "@/lib/local-mirror";
import type { EdgeEverRepository } from "@/lib/repository";
import {
  advanceStructuredMemoSyncBase,
  retainNewerStructuredMemoSyncBase,
} from "@/lib/structured-memo-sync";
import {
  MEMO_ID_REMAPPED_EVENT,
  MEMO_SYNC_ACKNOWLEDGED_EVENT,
  notifySyncQueueChanged,
} from "@/lib/sync-events";
import { parseTagsText } from "@/lib/utils";

export type DrawioEditorPaneProps = {
  memo: MemoDetail;
  repository: EdgeEverRepository;
  localDataScope?: string;
  notebooks?: Notebook[];
  readOnly?: boolean;
  desktopFocusMode?: boolean;
  onBackToList: () => void;
  onSaved: (memo: MemoDetail) => Promise<void> | void;
  onDeleted?: (memoId: string) => void;
  onPermanentDeleted?: (memoId: string) => void;
  onRestored?: (memo: MemoDetail) => void;
  onDuplicateMemo?: (memo: { id: string; title: string | null }) => void;
  onSyncRequested?: () => void;
  onRegisterPendingSave?: (save: (() => Promise<boolean>) | null) => void;
  onOpenExecutionCenter?: () => void;
  onToggleDesktopFocusMode?: () => void;
};

type DrawioLocalDraft = {
  xml: string;
  title: string;
  tagsText: string;
  baseSvgResourceId?: string;
  updatedAt: string;
};

const DRAWIO_DRAFT_PREFIX = "edgeever:drawio-draft:";
const MOBILE_VIEWPORT_QUERY = "(max-width: 767px)";

const getSafeStorage = () => {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
};

const readDrawioDraft = (memoId: string): DrawioLocalDraft | null => {
  const storage = getSafeStorage();
  if (!storage || !memoId) return null;
  try {
    const raw = storage.getItem(`${DRAWIO_DRAFT_PREFIX}${memoId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DrawioLocalDraft> | null;
    if (!parsed || typeof parsed.xml !== "string" || !parsed.xml.trim()) return null;
    return {
      xml: parsed.xml,
      title: typeof parsed.title === "string" ? parsed.title : "",
      tagsText: typeof parsed.tagsText === "string" ? parsed.tagsText : "",
      ...(typeof parsed.baseSvgResourceId === "string" && parsed.baseSvgResourceId
        ? { baseSvgResourceId: parsed.baseSvgResourceId }
        : {}),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return null;
  }
};

const writeDrawioDraft = (memoId: string, draft: DrawioLocalDraft) => {
  const storage = getSafeStorage();
  if (!storage || !memoId) return;
  try {
    storage.setItem(`${DRAWIO_DRAFT_PREFIX}${memoId}`, JSON.stringify(draft));
  } catch {
    // Ignore storage quota / private mode failures.
  }
};

const clearDrawioDraft = (memoId: string) => {
  const storage = getSafeStorage();
  if (!storage || !memoId) return;
  try {
    storage.removeItem(`${DRAWIO_DRAFT_PREFIX}${memoId}`);
  } catch {
    // Ignore storage failures.
  }
};

const migrateDrawioDraft = (previousId: string, nextId: string) => {
  if (!previousId || !nextId || previousId === nextId) return;
  const draft = readDrawioDraft(previousId);
  if (!draft) return;
  writeDrawioDraft(nextId, draft);
  clearDrawioDraft(previousId);
};

const useIsMobileViewport = () => {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(MOBILE_VIEWPORT_QUERY).matches : false,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia(MOBILE_VIEWPORT_QUERY);
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return isMobile;
};

const sanitizeDownloadBasename = (title: string, fallback: string) =>
  (title.trim() || fallback).replace(/[\\/:*?"<>|]/g, "-").slice(0, 80);

export const DrawioEditorPane = (props: DrawioEditorPaneProps) => {
  const identity = useRef(createEditorInstanceMemoIdentity(props.memo.id));
  identity.current = reconcileEditorInstanceMemoIdentity(identity.current, props.memo.id);

  useLayoutEffect(() => {
    const remap = (event: Event) => {
      identity.current = remapEditorInstanceMemoIdentity(
        identity.current,
        (event as CustomEvent<ReadonlyMap<string, string>>).detail,
      );
    };
    window.addEventListener(MEMO_ID_REMAPPED_EVENT, remap);
    return () => window.removeEventListener(MEMO_ID_REMAPPED_EVENT, remap);
  }, []);

  return <DrawioEditorSession key={identity.current.instanceKey} {...props} />;
};

function DrawioEditorSession({
  memo,
  repository,
  notebooks = [],
  readOnly = false,
  desktopFocusMode = false,
  onBackToList,
  onSaved,
  onSyncRequested,
  onRegisterPendingSave,
  onOpenExecutionCenter,
  onToggleDesktopFocusMode,
}: DrawioEditorPaneProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobileViewport();
  const initialDoc = useMemo(
    () => parseDrawioDocument(memo.contentMarkdown),
    [memo.contentMarkdown],
  );
  const editable = !readOnly && Boolean(initialDoc);

  const [document, setDocument] = useState<DrawioDocument>(
    () => initialDoc ?? createEmptyDrawioDocument(),
  );
  const [title, setTitle] = useState(memo.title ?? "");
  const [tagsText, setTagsText] = useState(memo.tags.join(", "));
  const [initialXml, setInitialXml] = useState<string>(DEFAULT_DRAWIO_XML);
  const [previewSvgText, setPreviewSvgText] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => Boolean(initialDoc?.svgResourceId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sceneDirty, setSceneDirty] = useState(false);
  const [sceneChangeSeq, setSceneChangeSeq] = useState(0);
  const [memoIdVersion, setMemoIdVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mobileNotebookPickerOpen, setMobileNotebookPickerOpen] = useState(false);
  const [notebookUpdatePending, setNotebookUpdatePending] = useState(false);
  const [previewDialogOpen, setPreviewDialogOpen] = useState(false);
  const [previewScale, setPreviewScale] = useState(1);

  const canvasRef = useRef<DrawioEmbedCanvasHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const latestXmlRef = useRef<string | null>(null);
  const sceneChangeSeqRef = useRef(sceneChangeSeq);
  sceneChangeSeqRef.current = sceneChangeSeq;
  const currentMemoRef = useRef(memo);
  const documentRef = useRef(document);
  documentRef.current = document;
  const editSessionRef = useRef<MemoEditSession | null>(null);
  const mountedRef = useRef(true);
  const savingRef = useRef(false);
  const titleRef = useRef(title);
  titleRef.current = title;
  const tagsTextRef = useRef(tagsText);
  tagsTextRef.current = tagsText;
  const sceneDirtyRef = useRef(sceneDirty);
  sceneDirtyRef.current = sceneDirty;
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const onSyncRequestedRef = useRef(onSyncRequested);
  onSyncRequestedRef.current = onSyncRequested;

  const metadataDirty =
    title !== (currentMemoRef.current.title ?? "")
    || tagsText !== currentMemoRef.current.tags.join(", ");
  const dirty = sceneDirty || metadataDirty;
  const showStaticPreview = readOnly || (isMobile && !sceneDirty);
  // Refresh the next mount's seed only while the editor is absent, preserving live undo.
  useEffect(() => {
    if (showStaticPreview && latestXmlRef.current) setInitialXml(latestXmlRef.current);
  }, [showStaticPreview]);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const notebookOptions = useMemo(() => getNotebookMoveOptions(notebooks), [notebooks]);

  // Safe object URL for static SVG preview (mobile / read-only / zoom modal).
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!previewSvgText) {
      setPreviewObjectUrl(null);
      return;
    }
    const blob = new Blob([previewSvgText], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    setPreviewObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [previewSvgText]);

  const flushDraft = useCallback(() => {
    if (!editableRef.current || !dirtyRef.current) return;
    const xml = (mountedRef.current ? canvasRef.current?.getLatestXml() : null) ?? latestXmlRef.current;
    if (!xml) return;
    writeDrawioDraft(currentMemoRef.current.id, {
      xml,
      title: titleRef.current,
      tagsText: tagsTextRef.current,
      baseSvgResourceId: documentRef.current.svgResourceId,
      updatedAt: new Date().toISOString(),
    });
  }, []);

  const loadResource = useCallback(
    async (svgResourceId: string | undefined) => {
      setLoadError(null);
      const draft = editableRef.current ? readDrawioDraft(currentMemoRef.current.id) : null;
      const matchingDraft =
        draft && (draft.baseSvgResourceId ?? "") === (svgResourceId ?? "")
          ? draft
          : null;

      if (!svgResourceId) {
        if (matchingDraft) {
          latestXmlRef.current = matchingDraft.xml;
          setInitialXml(matchingDraft.xml);
          setTitle(matchingDraft.title);
          setTagsText(matchingDraft.tagsText);
          setSceneDirty(true);
        } else {
          latestXmlRef.current = DEFAULT_DRAWIO_XML;
          setInitialXml(DEFAULT_DRAWIO_XML);
          setPreviewSvgText(null);
        }
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const blob = await repository.readResource(svgResourceId);
        const svgText = await blob.text();
        if (!mountedRef.current) return;
        setPreviewSvgText(svgText);
        const extracted = extractDrawioXmlFromSvg(svgText) ?? DEFAULT_DRAWIO_XML;
        if (matchingDraft) {
          latestXmlRef.current = matchingDraft.xml;
          setInitialXml(matchingDraft.xml);
          setTitle(matchingDraft.title);
          setTagsText(matchingDraft.tagsText);
          setSceneDirty(true);
        } else {
          if (draft) clearDrawioDraft(currentMemoRef.current.id);
          latestXmlRef.current = extracted;
          setInitialXml(extracted);
        }
      } catch (caught) {
        if (!mountedRef.current) return;
        if (matchingDraft) {
          latestXmlRef.current = matchingDraft.xml;
          setInitialXml(matchingDraft.xml);
          setTitle(matchingDraft.title);
          setTagsText(matchingDraft.tagsText);
          setSceneDirty(true);
          setError(caught instanceof Error ? caught.message : t("drawio.offlineUnavailable"));
        } else {
          setLoadError(caught instanceof Error ? caught.message : t("drawio.offlineUnavailable"));
        }
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    },
    [repository, t],
  );

  useEffect(() => {
    mountedRef.current = true;
    void loadResource(initialDoc?.svgResourceId);
    return () => {
      mountedRef.current = false;
      flushDraft();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleSyncAck = (event: Event) => {
      const receipt = (event as CustomEvent<MemoDetail>).detail;
      if (!receipt || receipt.id !== currentMemoRef.current.id) return;
      currentMemoRef.current = advanceStructuredMemoSyncBase(currentMemoRef.current, receipt);
    };
    const handleIdRemap = (event: Event) => {
      const mappings = (event as CustomEvent<ReadonlyMap<string, string>>).detail;
      if (!(mappings instanceof Map)) return;
      const nextId = mappings.get(currentMemoRef.current.id);
      if (!nextId) return;
      migrateDrawioDraft(currentMemoRef.current.id, nextId);
      currentMemoRef.current = { ...currentMemoRef.current, id: nextId };
      if (editSessionRef.current?.memoId && mappings.has(editSessionRef.current.memoId)) {
        editSessionRef.current = null;
      }
      if (mountedRef.current) {
        setMemoIdVersion((value) => value + 1);
      }
    };
    window.addEventListener(MEMO_SYNC_ACKNOWLEDGED_EVENT, handleSyncAck);
    window.addEventListener(MEMO_ID_REMAPPED_EVENT, handleIdRemap);
    return () => {
      window.removeEventListener(MEMO_SYNC_ACKNOWLEDGED_EVENT, handleSyncAck);
      window.removeEventListener(MEMO_ID_REMAPPED_EVENT, handleIdRemap);
    };
  }, []);

  const ensureEditSession = useCallback(async (targetMemo: MemoDetail) => {
    const existing = editSessionRef.current;
    if (
      existing
      && existing.memoId === targetMemo.id
      && existing.baseRevision === targetMemo.revision
      && existing.baseContentHash === targetMemo.contentHash
    ) {
      return existing.id;
    }
    if (requiresLocalEditSession(targetMemo)) {
      const local = createLocalEditSession(targetMemo);
      editSessionRef.current = local;
      return local.id;
    }
    try {
      const { editSession } = await api.createMemoEditSession(targetMemo.id);
      editSessionRef.current = editSession;
      return editSession.id;
    } catch {
      const fallback = createLocalEditSession(targetMemo);
      editSessionRef.current = fallback;
      return fallback.id;
    }
  }, []);

  const save = useCallback(async (): Promise<boolean> => {
    if (!editableRef.current || savingRef.current) return false;
    const baseMemo = currentMemoRef.current;
    const rawTitle = titleRef.current;
    const rawTags = tagsTextRef.current;
    const currentTitle = rawTitle.trim() || t("drawio.title");
    const currentTags = parseTagsText(rawTags);
    const hasMetaChange =
      rawTitle !== (baseMemo.title ?? "") || rawTags !== baseMemo.tags.join(", ");
    const hasSceneChange = sceneDirtyRef.current;
    const saveSeq = sceneChangeSeqRef.current;

    if (!hasMetaChange && !hasSceneChange) return true;
    if (hasSceneChange && !canvasRef.current) {
      flushDraft();
      return false;
    }

    if (
      hasSceneChange
      && canvasRef.current
      && ((typeof navigator !== "undefined" && navigator.onLine === false) || isLocalMemoId(baseMemo.id))
    ) {
      flushDraft();
      if (isLocalMemoId(baseMemo.id) && (typeof navigator === "undefined" || navigator.onLine !== false)) {
        notifySyncQueueChanged();
      }
      if (mountedRef.current) {
        setError(t("whiteboard.offline"));
      }
      return false;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);

    try {
      let nextSvgResourceId = documentRef.current.svgResourceId;
      let nextTexts = documentRef.current.texts ?? [];

      if (hasSceneChange && canvasRef.current) {
        const exported = await canvasRef.current.exportXmlSvg();
        latestXmlRef.current = exported.xml;
        const svgFile = new File([exported.svgText], DRAWIO_SVG_FILENAME, {
          type: "image/svg+xml",
        });
        const { resource } = await repository.uploadMemoResource(baseMemo.id, svgFile);
        nextSvgResourceId = resource.id;
        nextTexts = exported.texts;
        if (mountedRef.current) {
          setPreviewSvgText(exported.svgText);
        }
      }

      const nextDoc: DrawioDocument = {
        schemaVersion: DRAWIO_SCHEMA_VERSION,
        engine: "drawio",
        ...(nextSvgResourceId ? { svgResourceId: nextSvgResourceId } : {}),
        texts: nextTexts,
      };

      const commitBase = currentMemoRef.current;
      const editSessionId = await ensureEditSession(commitBase);
      const result = await repository.updateMemo(commitBase, {
        expectedRevision: commitBase.revision,
        expectedContentHash: commitBase.contentHash,
        editSessionId,
        title: currentTitle,
        contentMarkdown: serializeDrawioDocument(nextDoc),
        contentJson: markdownToDoc(drawioFallbackMarkdown(nextDoc)),
        tags: currentTags,
      });

      const merged = retainNewerStructuredMemoSyncBase(result.memo, currentMemoRef.current);
      currentMemoRef.current = merged;
      documentRef.current = nextDoc;
      const nextNormalizedTitle = merged.title ?? "";
      const nextNormalizedTags = merged.tags.join(", ");
      if (titleRef.current === rawTitle && titleRef.current !== nextNormalizedTitle) {
        titleRef.current = nextNormalizedTitle;
        if (mountedRef.current) setTitle(nextNormalizedTitle);
      }
      if (tagsTextRef.current === rawTags && tagsTextRef.current !== nextNormalizedTags) {
        tagsTextRef.current = nextNormalizedTags;
        if (mountedRef.current) setTagsText(nextNormalizedTags);
      }
      const sceneStillMatches = sceneChangeSeqRef.current === saveSeq;
      const metaStillMatches =
        titleRef.current === nextNormalizedTitle && tagsTextRef.current === nextNormalizedTags;
      if (sceneStillMatches && metaStillMatches) {
        clearDrawioDraft(merged.id);
      }
      if (sceneStillMatches) {
        sceneDirtyRef.current = false;
      }
      if (mountedRef.current) {
        setDocument(nextDoc);
        if (sceneStillMatches) {
          setSceneDirty(false);
        }
      }
      await onSavedRef.current(merged);
      onSyncRequestedRef.current?.();
      notifySyncQueueChanged();
      return true;
    } catch (caught) {
      if (mountedRef.current) {
        setError(caught instanceof Error ? caught.message : t("drawio.saveFailed"));
      }
      return false;
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }, [ensureEditSession, flushDraft, repository, t]);

  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    if (!onRegisterPendingSave) return;
    onRegisterPendingSave(() => saveRef.current());
    return () => onRegisterPendingSave(null);
  }, [onRegisterPendingSave]);

  useEffect(() => {
    if (!editable || !dirty) return;
    const timer = window.setTimeout(flushDraft, 400);
    return () => window.clearTimeout(timer);
  }, [editable, dirty, sceneDirty, sceneChangeSeq, title, tagsText, flushDraft]);

  useEffect(() => {
    if (!editable || !dirty || saving || error || loading || loadError) return;
    if (isLocalMemoId(currentMemoRef.current.id)) return;
    const timer = window.setTimeout(() => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (isLocalMemoId(currentMemoRef.current.id)) return;
      void saveRef.current();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [editable, dirty, saving, error, loading, loadError, sceneDirty, sceneChangeSeq, title, tagsText, memoIdVersion]);

  useEffect(() => {
    if (!dirty && !saving) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      flushDraft();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("pagehide", flushDraft);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("pagehide", flushDraft);
    };
  }, [dirty, saving, flushDraft]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleExportDrawioSvg = useCallback(async () => {
    setError(null);
    try {
      let svgText = previewSvgText ?? "";
      if (!showStaticPreview && canvasRef.current?.isReady()) {
        const exported = await canvasRef.current.exportXmlSvg();
        svgText = exported.svgText;
      }
      if (!svgText) {
        setError(t("drawio.emptyHint"));
        return;
      }
      const baseName = sanitizeDownloadBasename(titleRef.current, t("drawio.title"));
      downloadBlob(
        new Blob([svgText], { type: "image/svg+xml;charset=utf-8" }),
        `${baseName}.drawio.svg`,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("drawio.saveFailed"));
    }
  }, [previewSvgText, showStaticPreview, t]);

  const handleImportFile = useCallback(
    async (file: File) => {
      if (!editableRef.current) return;
      setError(null);
      try {
        const text = await file.text();
        let xml = extractDrawioXmlFromSvg(text);
        if (!xml && /<(?:mxfile|mxGraphModel)\b/i.test(text)) {
          xml = text.trim();
        }
        if (!xml) {
          throw new Error(t("drawio.saveFailed"));
        }
        latestXmlRef.current = xml;
        if (canvasRef.current) {
          canvasRef.current.loadXml(xml);
        } else {
          setInitialXml(xml);
        }
        if (/<svg\b/i.test(text)) {
          setPreviewSvgText(text);
        }
        setSceneDirty(true);
        sceneDirtyRef.current = true;
        setSceneChangeSeq((seq) => seq + 1);
        // Also warm search texts eagerly in case user saves metadata immediately.
        const extractedTexts = await extractDrawioTextsFromXmlAsync(xml);
        if (extractedTexts.length > 0) {
          documentRef.current = { ...documentRef.current, texts: extractedTexts };
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : t("drawio.saveFailed"));
      }
    },
    [t],
  );

  const handleNotebookChange = (notebookId: string) => {
    if (!editable || notebookUpdatePending || notebookId === currentMemoRef.current.notebookId) {
      return;
    }
    setNotebookUpdatePending(true);
    void (async () => {
      if (!(await saveRef.current())) return;
      const targetId = currentMemoRef.current.id;
      await repository.moveMemos({ memoIds: [targetId], notebookId });
      const result = await repository.getMemo(targetId);
      currentMemoRef.current = result.memo;
      await onSavedRef.current(result.memo);
    })()
      .catch((caught) => setError(caught instanceof Error ? caught.message : t("drawio.saveFailed")))
      .finally(() => {
        setNotebookUpdatePending(false);
        setMobileNotebookPickerOpen(false);
      });
  };

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-card" data-drawio-workbench>
      <header className="shrink-0 border-b border-slate-200 bg-card dark:border-slate-800">
        <div className={MEMO_EDITOR_TOP_ROW_CLASS_NAME}>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 px-4 sm:flex-nowrap">
            <MemoEditorTopRowLeading
              mobileBackButton={
                <IconTooltip label={t("common.back")}>
                  <Button
                    className="lg:hidden"
                    variant="ghost"
                    size="icon"
                    aria-label={t("common.back")}
                    onClick={() => {
                      void (async () => {
                        if (!dirty || (await saveRef.current())) onBackToList();
                      })();
                    }}
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Button>
                </IconTooltip>
              }
              titleInput={
                <MemoTitleInput
                  value={title}
                  onValueChange={(value) => {
                    setError(null);
                    setTitle(value);
                  }}
                  readOnly={!editable}
                  placeholder={t("drawio.title")}
                  ariaLabel={t("drawio.title")}
                />
              }
            />
            <MemoEditorMetadataRow
              rowClassName={MEMO_EDITOR_METADATA_ROW_CLASS_NAME}
              contentMarkdown={memo.contentMarkdown}
              disabled={!editable}
              mobileNotebookPickerOpen={mobileNotebookPickerOpen}
              notebookOptions={notebookOptions}
              notebookUpdatePending={notebookUpdatePending || saving}
              repository={repository}
              selectedNotebookId={currentMemoRef.current.notebookId}
              tagsText={tagsText}
              title={title}
              onMobileNotebookPickerOpenChange={setMobileNotebookPickerOpen}
              onTagsChange={(value) => {
                setError(null);
                setTagsText(value);
              }}
              onNotebookChange={handleNotebookChange}
            />
          </div>

          <div className="flex shrink-0 items-center gap-1 pr-2">
            <span role="status" className="hidden text-xs text-slate-500 sm:inline-flex">
              {t(
                readOnly
                  ? "whiteboard.readOnly"
                  : saving
                    ? "drawio.saving"
                    : dirty
                      ? "whiteboard.unsaved"
                      : "drawio.saved",
              )}
            </span>

            {editable && !showStaticPreview && (
              <IconTooltip label={t("drawio.importFile")}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label={t("drawio.importFile")}
                  disabled={loading || saving}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-4 w-4" />
                </Button>
              </IconTooltip>
            )}

            <IconTooltip label={t("drawio.exportSvg")}>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label={t("drawio.exportSvg")}
                disabled={loading}
                onClick={() => void handleExportDrawioSvg()}
              >
                <Download className="h-4 w-4" />
              </Button>
            </IconTooltip>

            {editable && (
              <IconTooltip label={t("drawio.save")}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label={t("drawio.save")}
                  disabled={saving || !dirty}
                  onClick={() => void saveRef.current()}
                >
                  {saving ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                </Button>
              </IconTooltip>
            )}

            {onToggleDesktopFocusMode && (
              <MemoEditorFocusModeButton
                desktopFocusMode={desktopFocusMode}
                onToggleDesktopFocusMode={onToggleDesktopFocusMode}
              />
            )}

            {onOpenExecutionCenter && (
              <MemoEditorHeaderActions
                onOpenExecutionCenter={onOpenExecutionCenter}
                moreMenuItems={
                  <>
                    <DropdownMenuItem onSelect={() => void handleExportDrawioSvg()}>
                      {t("drawio.exportSvg")}
                    </DropdownMenuItem>
                    {editable && !showStaticPreview && (
                      <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>
                        {t("drawio.importFile")}
                      </DropdownMenuItem>
                    )}
                  </>
                }
              />
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border-t border-slate-200 bg-amber-50/70 px-4 py-1.5 text-xs text-amber-900 dark:border-slate-800 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <span>{error}</span>
          </div>
        )}
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept=".drawio,.svg,.xml,image/svg+xml,application/xml,text/xml"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void handleImportFile(file);
        }}
      />

      <div className="relative min-h-0 flex-1 overflow-hidden bg-[#f7f4ee] dark:bg-[#1c1e21]">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            <span>{t("common.loading")}</span>
          </div>
        ) : loadError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="max-w-md text-sm text-slate-600 dark:text-slate-300">{loadError}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void loadResource(document.svgResourceId)}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              {t("common.refresh")}
            </Button>
          </div>
        ) : showStaticPreview ? (
          <div className="flex h-full w-full flex-col items-center justify-center overflow-auto p-4">
            {previewObjectUrl ? (
              <button
                type="button"
                className="group relative flex max-h-full max-w-full cursor-zoom-in items-center justify-center rounded-lg border border-slate-200/80 bg-white p-3 shadow-sm transition hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900"
                aria-label={t("drawio.zoomPreview")}
                onClick={() => {
                  setPreviewScale(1);
                  setPreviewDialogOpen(true);
                }}
              >
                <img
                  src={previewObjectUrl}
                  alt={title || t("drawio.title")}
                  className="max-h-[75vh] max-w-full object-contain"
                />
                <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-slate-900/70 px-2 py-1 text-[11px] text-white opacity-85 transition group-hover:opacity-100">
                  <Maximize2 className="h-3 w-3" />
                  {t("drawio.zoomPreview")}
                </span>
              </button>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t("drawio.emptyHint")}
              </p>
            )}
          </div>
        ) : (
          <DrawioEmbedCanvas
            ref={canvasRef}
            initialXml={initialXml}
            onXmlChange={(xml) => {
              latestXmlRef.current = xml;
              setSceneChangeSeq((seq) => seq + 1);
            }}
            onDirtyChange={(nextDirty) => {
              if (nextDirty) {
                setError(null);
                setSceneDirty(true);
              }
            }}
            onSaveRequested={() => void saveRef.current()}
          />
        )}
      </div>

      <Dialog open={previewDialogOpen} onOpenChange={setPreviewDialogOpen}>
        <DialogContent className="flex h-[85vh] max-w-[92vw] flex-col gap-3 p-4">
          <DialogHeader className="flex flex-row items-center justify-between pr-8">
            <DialogTitle>{title || t("drawio.title")}</DialogTitle>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-7 w-7"
                aria-label={t("mindmap.zoomOut")}
                onClick={() => setPreviewScale((value) => Math.max(0.4, Number((value - 0.25).toFixed(2))))}
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-7 w-7"
                aria-label={t("mindmap.fitView")}
                onClick={() => setPreviewScale(1)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-7 w-7"
                aria-label={t("mindmap.zoomIn")}
                onClick={() => setPreviewScale((value) => Math.min(4, Number((value + 0.25).toFixed(2))))}
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
            </div>
          </DialogHeader>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-md border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
            {previewObjectUrl && (
              <img
                src={previewObjectUrl}
                alt={title || t("drawio.title")}
                style={{ transform: `scale(${previewScale})`, transformOrigin: "center center" }}
                className="max-h-full max-w-full object-contain transition-transform"
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default DrawioEditorPane;
