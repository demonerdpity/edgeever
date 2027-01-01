import { Suspense, useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { NodeViewContent, NodeViewWrapper, useEditorState, type NodeViewProps } from "@tiptap/react";
import { useTranslation } from "react-i18next";
import { Check, ChevronsDownUp, ChevronsUpDown, CircleAlert, Code2, Copy, Maximize2, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useAppearanceTheme, useMermaidTheme } from "./ThemeProvider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { AppConfirmDialog } from "@/components/dialogs/ConfirmDialogs";
import { FRONT_MATTER_LANGUAGE, normalizeCodeBlockTitle } from "@edgeever/shared";
import { CodeBlockHeading } from "./CodeBlockHeading";
import { isAppleShortcutPlatform } from "@/lib/app-helpers";
import { copyTextToClipboard } from "@/lib/clipboard";
import { useCodeBlockCollapsePreference } from "@/lib/code-block-collapse-preference";
import { AllCodeBlocksCollapseContext } from "@/lib/all-code-blocks-collapse";
import { CodeCollapseMinLinesContext } from "@/lib/code-collapse-min-lines";
import { deleteCodeBlockAt, getCodeBlockLanguageValue, insertBlankLineBetweenCodeBlocks, rememberCodeBlockLanguage, syncNoteCodeBlockLanguages } from "@/lib/code-block";
import {
  DIAGRAM_PRIORITY_BACKGROUND,
  DIAGRAM_PRIORITY_NEARBY,
  DIAGRAM_PRIORITY_VISIBLE,
  enqueueDiagramRenderTask,
  type DiagramRenderPriority,
  type DiagramRenderTaskHandle,
} from "@/lib/diagram-render-scheduler";
import { buildDiagramCacheKey, getCachedDiagramSvg, getCachedDiagramSvgSync, setCachedDiagramSvg } from "@/lib/diagram-svg-cache";
import { compensateScrollForHeightDelta } from "@/lib/editor-scroll-anchor";
import { mermaidDisplayScale, parseMermaidSvgViewBox } from "@/lib/mermaid-svg";
import { resolveMermaidThemePalette, resolveSemanticDiagramColors } from "@/lib/mermaid-theme";
import { getVerticalScrollContainer } from "@/lib/workspace-shell";
import { lazyWithRetry } from "@/lib/lazy-with-retry";

const MermaidViewer = lazyWithRetry(() =>
  import("./MermaidViewer").then((module) => ({ default: module.MermaidViewer })),
);

// The family the phone preview and WeChat copy render with, so a diagram keeps
// the same label metrics wherever it is shown.
const MERMAID_DIAGRAM_FONT = "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
const MERMAID_DIAGRAM_PADDING = 24;

// A diagram whose source is being edited waits for the typist to pause; a
// diagram the reader merely arrived at starts on the spot.
const DIAGRAM_SOURCE_EDIT_DEBOUNCE_MS = 250;

// Every diagram in a note shares the reading column width, so the width the
// last observed block saw lets a newly mounted diagram size its SVG on the
// first paint without reading layout.
let lastKnownDiagramAvailableWidth = 0;

const CodeBlockGapButton = ({ label, onInsert }: { label: string; onInsert: () => void }) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const onInsertRef = useRef(onInsert);
  onInsertRef.current = onInsert;

  useEffect(() => {
    const button = buttonRef.current;
    if (!button) return;
    // ProseMirror listens on the editor root and would turn Enter into a newline
    // inside the code block before the button receives its synthetic click.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        event.stopPropagation();
        return;
      }
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      onInsertRef.current();
    };
    button.addEventListener("keydown", handleKeyDown);
    return () => button.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div className="edgeever-code-block-gap" contentEditable={false}>
      <button
        ref={buttonRef}
        type="button"
        className="edgeever-code-block-gap-button"
        aria-label={label}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onInsert();
        }}
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <Plus aria-hidden="true" />
      </button>
    </div>
  );
};

export const MermaidCodeBlock = ({ editor, getPos, node, updateAttributes }: NodeViewProps) => {
  const { t } = useTranslation();
  const { mermaidTheme, mermaidThemePreference } = useMermaidTheme();
  const { appPalette, resolvedTheme } = useAppearanceTheme();
  const themePalette = useMemo(
    () => resolveMermaidThemePalette({ mermaidThemePreference, mermaidTheme, appPalette, resolvedTheme }),
    [appPalette, mermaidTheme, mermaidThemePreference, resolvedTheme],
  );
  const semanticColors = useMemo(
    () => resolveSemanticDiagramColors({ mermaidThemePreference, mermaidTheme, appPalette, resolvedTheme }),
    [appPalette, mermaidTheme, mermaidThemePreference, resolvedTheme],
  );
  const rawLanguage = typeof node.attrs.language === "string" ? node.attrs.language : null;
  const language = getCodeBlockLanguageValue(rawLanguage);
  const title = normalizeCodeBlockTitle(node.attrs.title);
  const source = node.textContent.trim();
  const isMermaid = language === "mermaid";
  const isD2 = language === "d2";
  const isDiagram = isMermaid || isD2;
  const changeLanguage = (nextLanguage: string) => {
    rememberCodeBlockLanguage(nextLanguage);
    updateAttributes({ language: nextLanguage });
  };
  const changeTitle = (nextTitle: string | null) => updateAttributes({ title: nextTitle });
  const [deleteTarget, setDeleteTarget] = useState<{ position: number; node: NodeViewProps["node"] } | null>(null);
  const requestDeleteBlock = () => {
    if (typeof getPos !== "function") return;
    const position = getPos();
    if (typeof position !== "number") return;
    setDeleteTarget({ position, node });
  };
  const confirmDeleteBlock = () => {
    const target = deleteTarget;
    setDeleteTarget(null);
    if (!target) return;
    const position = typeof getPos === "function" ? getPos() : target.position;
    if (typeof position !== "number") return;
    const current = editor.state.doc.nodeAt(position);
    if (!current || current.type.name !== "codeBlock" || !current.eq(target.node)) return;
    deleteCodeBlockAt(editor, position);
  };
  // setEditable() does not re-render React node views, so reading editor.isEditable during
  // render leaves these controls stuck on the value captured when the view was created.
  const isEditable = useEditorState({
    editor,
    selector: ({ editor: activeEditor }) => activeEditor?.isEditable ?? false,
  });
  // Runs on every transaction of a long note, so it reads the neighbour
  // directly instead of resolving a position just to look at it.
  const canInsertBlankLineAfter = useEditorState({
    editor,
    selector: ({ editor: activeEditor }) => {
      if (!activeEditor?.isEditable) return false;
      const position = typeof getPos === "function" ? getPos() : null;
      if (typeof position !== "number") return false;
      const current = activeEditor.state.doc.nodeAt(position);
      if (current?.type.name !== "codeBlock" || current.attrs.language === FRONT_MATTER_LANGUAGE) return false;
      const following = activeEditor.state.doc.nodeAt(position + current.nodeSize);
      return following?.type.name === "codeBlock" && following.attrs.language !== FRONT_MATTER_LANGUAGE;
    },
    equalityFn: (previous, next) => previous === next,
  });
  const cacheKey = isDiagram && source
    ? buildDiagramCacheKey({ language, mermaidThemePreference, mermaidTheme, appPalette, resolvedTheme, source })
    : null;
  // A cache hit is read while the first render is still being built, so a
  // diagram that has been drawn once never flashes "rendering" again.
  const [svg, setSvg] = useState(() => (cacheKey ? getCachedDiagramSvgSync(cacheKey) ?? "" : ""));
  const viewBox = useMemo(() => parseMermaidSvgViewBox(svg), [svg]);
  // Size the SVG from the last column width observed, so a diagram that has
  // finished rendering paints at its final size without a layout read.
  const previewStyle = useMemo<CSSProperties>(() => {
    if (!viewBox || lastKnownDiagramAvailableWidth <= 0) {
      return { backgroundColor: semanticColors.canvas };
    }
    const scale = mermaidDisplayScale(viewBox.width, lastKnownDiagramAvailableWidth);
    return {
      backgroundColor: semanticColors.canvas,
      "--mermaid-display-width": `${Math.round(viewBox.width * scale)}px`,
      "--mermaid-display-height": `${Math.round(viewBox.height * scale)}px`,
    } as CSSProperties;
  }, [semanticColors.canvas, viewBox]);
  const [sourceVisible, setSourceVisible] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [renderState, setRenderState] = useState<"idle" | "loading" | "ready" | "error">(
    () => (svg ? "ready" : "idle"),
  );
  const [renderError, setRenderError] = useState("");
  // Bumped by the error-state retry button so the render effect runs again.
  const [retryNonce, setRetryNonce] = useState(0);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [copyTooltipOpen, setCopyTooltipOpen] = useState(false);
  const [caretInside, setCaretInside] = useState(false);
  const collapseByDefault = useCodeBlockCollapsePreference();
  // Readers can't change the setting, and a shared note should open with its code readable.
  const defaultCollapsed = isEditable && collapseByDefault;
  const allCodeBlocksCollapse = useContext(AllCodeBlocksCollapseContext);
  const collapseMinLines = useContext(CodeCollapseMinLinesContext);
  const [collapsed, setCollapsed] = useState(() => (allCodeBlocksCollapse ? allCodeBlocksCollapse.collapsed : defaultCollapsed));
  // shortcut: counts source lines, so a single very long wrapped line is not collapsible, upgrade to a scrollHeight probe if that matters.
  const collapsible = !isDiagram && node.textContent.split("\n").length > collapseMinLines;
  // The rendered state, not the stored intent: a caret inside a collapsed block shows it
  // expanded, and the button has to describe and toggle what the reader actually sees.
  const isCollapsed = collapsible && collapsed && !caretInside;
  const copyLabel = t(copyState === "copied" ? "editorToolbar.codeCopied" : copyState === "error" ? "editorToolbar.codeCopyFailed" : "editorToolbar.copyCode");
  const previewRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const renderedKeyRef = useRef<string | null>(null);
  const renderedSourceRef = useRef<string | null>(null);
  const taskHandleRef = useRef<DiagramRenderTaskHandle | null>(null);
  // Height the last ResizeObserver pass saw, kept across effect restarts so a
  // diagram that grows is still compensated for.
  const lastHeightRef = useRef<number | null>(null);
  // Visibility only ranks queued work, so it lives in refs: scrolling past a
  // block updates its priority without triggering a React render.
  const isStrictlyVisibleRef = useRef(typeof IntersectionObserver === "undefined");
  const isNearbyRef = useRef(typeof IntersectionObserver === "undefined");
  // Priority 0 = in the real viewport, 1 = within 2x of it, 2 = far off screen.
  const priorityRef = useRef<DiagramRenderPriority>(
    typeof IntersectionObserver === "undefined" ? DIAGRAM_PRIORITY_VISIBLE : DIAGRAM_PRIORITY_BACKGROUND,
  );
  const syncPriority = () => {
    const nextPriority: DiagramRenderPriority = isStrictlyVisibleRef.current
      ? DIAGRAM_PRIORITY_VISIBLE
      : isNearbyRef.current ? DIAGRAM_PRIORITY_NEARBY : DIAGRAM_PRIORITY_BACKGROUND;
    if (priorityRef.current === nextPriority) return;
    priorityRef.current = nextPriority;
    taskHandleRef.current?.updatePriority(nextPriority);
  };

  // One effect owns both inputs: the setting has to re-apply to blocks already on screen,
  // and a share page batch action has to reach them too. Reading both here keeps the
  // result independent of which effect happens to be declared first.
  useEffect(() => {
    setCollapsed(allCodeBlocksCollapse ? allCodeBlocksCollapse.collapsed : defaultCollapsed);
    if (allCodeBlocksCollapse) setCaretInside(false);
  }, [allCodeBlocksCollapse, defaultCollapsed]);

  // ProseMirror keeps DOM focus on its root, so :focus-within never matches inside
  // a node view; track the document selection instead or typing could land in
  // clipped lines. Only a caret strictly inside counts: a selection whose edge sits
  // on the node boundary (e.g. the paragraph right after the block) is not in it.
  useEffect(() => {
    if (!collapsible || !isEditable) return;
    const update = () => {
      const position = typeof getPos === "function" ? getPos() : null;
      if (typeof position !== "number") return;
      const { from, to } = editor.state.selection;
      setCaretInside(from > position && to < position + node.nodeSize);
    };
    update();
    editor.on("selectionUpdate", update);
    return () => {
      editor.off("selectionUpdate", update);
    };
  }, [collapsible, editor, getPos, isEditable, node.nodeSize]);

  // Two thresholds, two priorities: what the reader actually sees, and the 2x
  // band around it that is worth pre-rendering. Anything else waits its turn.
  // Once the SVG is painted both observers are disconnected, so scrolling the
  // note costs zero observer callbacks and zero re-renders per diagram.
  useEffect(() => {
    const usesFallback = typeof IntersectionObserver === "undefined";
    if (!isDiagram || usesFallback) {
      isStrictlyVisibleRef.current = usesFallback;
      isNearbyRef.current = usesFallback;
      syncPriority();
      return;
    }
    if (renderState === "ready") return;
    const preview = previewRef.current;
    if (!preview) return;

    const visibleObserver = new IntersectionObserver(
      (entries) => {
        const latest = entries.at(-1);
        if (!latest) return;
        isStrictlyVisibleRef.current = latest.isIntersecting;
        syncPriority();
      },
      { rootMargin: "0px" },
    );
    const nearbyObserver = new IntersectionObserver(
      (entries) => {
        const latest = entries.at(-1);
        if (!latest) return;
        isNearbyRef.current = latest.isIntersecting;
        syncPriority();
      },
      // A full viewport of margin on each side: a note that was just opened
      // renders every diagram within 2x the viewport first, not a 160px sliver.
      { rootMargin: "100% 0px" },
    );
    visibleObserver.observe(preview);
    nearbyObserver.observe(preview);
    return () => {
      visibleObserver.disconnect();
      nearbyObserver.disconnect();
    };
  }, [isDiagram, renderState]);

  // One observer owns both jobs: sizing the SVG to the reading column, and
  // handing the height change to the scroll anchor so a diagram that finishes
  // above the reader never moves the text underneath them. It reads only the
  // entry's geometry, so diagrams mounting never force a synchronous layout.
  useEffect(() => {
    const preview = previewRef.current;
    const block = wrapperRef.current;
    if (!isDiagram || !preview || !block || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries.at(-1);
      if (!entry) return;

      const availableWidth = entry.contentRect.width;
      if (availableWidth > 0) {
        lastKnownDiagramAvailableWidth = availableWidth;
        if (viewBox) {
          const scale = mermaidDisplayScale(viewBox.width, availableWidth);
          const displayWidth = `${Math.round(viewBox.width * scale)}px`;
          const displayHeight = `${Math.round(viewBox.height * scale)}px`;
          if (preview.style.getPropertyValue("--mermaid-display-width") !== displayWidth) {
            preview.style.setProperty("--mermaid-display-width", displayWidth);
          }
          if (preview.style.getPropertyValue("--mermaid-display-height") !== displayHeight) {
            preview.style.setProperty("--mermaid-display-height", displayHeight);
          }
        }
      }

      // The effect restarts whenever the SVG does, so the last height has to
      // survive it or the growth that just happened would be forgotten. The
      // first observation only records the baseline height.
      const nextHeight = Math.round(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
      const previousHeight = lastHeightRef.current;
      lastHeightRef.current = nextHeight;
      if (previousHeight === null) return;
      const deltaHeight = nextHeight - previousHeight;
      if (!deltaHeight) return;
      const scrollContainer = getVerticalScrollContainer(block);
      if (scrollContainer) compensateScrollForHeightDelta(scrollContainer, block, deltaHeight);
    });
    observer.observe(preview);
    return () => observer.disconnect();
  }, [isDiagram, viewBox]);

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const handleCopy = async () => {
    const copied = await copyTextToClipboard(node.textContent);
    setCopyState(copied ? "copied" : "error");
  };
  // The refs are what let a failed diagram be rendered again without a reload.
  const retryRender = () => {
    renderedKeyRef.current = null;
    renderedSourceRef.current = null;
    setRenderError("");
    setRenderState("idle");
    setRetryNonce((nonce) => nonce + 1);
  };
  const insertBlankLineAfterBlock = () => {
    if (typeof getPos !== "function") return;
    const position = getPos();
    if (typeof position !== "number") return;
    if (insertBlankLineBetweenCodeBlocks(editor, position)) {
      editor.view.focus();
    }
  };

  // The hidden style drops the source from the DOM, and ProseMirror can no longer map
  // a caret inside it to a DOM position, so the next keystroke falls back to the start
  // of the document and lands in unrelated content. Checked against the rendered
  // display rather than the style name, so peek (which keeps the source, merely
  // clipped) is untouched, and enforced here rather than in the button so every way a
  // block collapses — this button, the share-page batch action, the stored setting —
  // is covered.
  useEffect(() => {
    if (!isCollapsed || !isEditable) return;
    const source = wrapperRef.current?.querySelector(".edgeever-code-source");
    if (!source || getComputedStyle(source).display !== "none") return;
    const position = typeof getPos === "function" ? getPos() : null;
    if (typeof position !== "number") return;
    const { from, to } = editor.state.selection;
    if (from <= position || to >= position + node.nodeSize) return;
    const after = position + node.nodeSize;
    // A block that ends the document has no position after it that takes a caret,
    // so give it a paragraph to land in.
    if (after < editor.state.doc.content.size) {
      editor.commands.setTextSelection(after);
    } else {
      editor.chain().insertContentAt(after, { type: "paragraph" }, { updateSelection: true }).run();
    }
  }, [editor, getPos, isCollapsed, isEditable, node.nodeSize]);

  useEffect(() => {
    if (!cacheKey) {
      renderedKeyRef.current = null;
      renderedSourceRef.current = null;
      setSvg("");
      setRenderError("");
      setRenderState("idle");
      return;
    }

    // 0ms path: this exact diagram has already been painted.
    const cachedSvg = getCachedDiagramSvgSync(cacheKey);
    if (cachedSvg !== null) {
      renderedKeyRef.current = cacheKey;
      renderedSourceRef.current = source;
      setSvg(cachedSvg);
      setRenderError("");
      setRenderState("ready");
      return;
    }
    if (renderedKeyRef.current === cacheKey) return;

    let cancelled = false;

    const renderDiagram = async () => {
      if (isD2) {
        const { renderThemedD2Svg } = await import("@/lib/d2-renderer");
        return renderThemedD2Svg(source, { colors: semanticColors });
      }
      const { renderThemedMermaidSvg } = await import("@/lib/mermaid-renderer");
      return renderThemedMermaidSvg(source, {
        palette: themePalette,
        font: MERMAID_DIAGRAM_FONT,
        padding: MERMAID_DIAGRAM_PADDING,
        semanticColors,
        shouldStart: () => !cancelled,
        cacheKey,
        priority: priorityRef.current,
      });
    };

    const queueRender = () => {
      if (cancelled) return;
      taskHandleRef.current?.cancel();
      taskHandleRef.current = enqueueDiagramRenderTask({
        priority: priorityRef.current,
        run: async () => {
          if (cancelled) return;
          try {
            const nextSvg = await renderDiagram();
            // Cached even if the block was unmounted meanwhile: the work is
            // done, and a twin block must paint from L1 instead of redoing it.
            setCachedDiagramSvg(cacheKey, nextSvg);
            if (cancelled) return;
            renderedKeyRef.current = cacheKey;
            renderedSourceRef.current = source;
            setSvg(nextSvg);
            setRenderState("ready");
          } catch (error: unknown) {
            if (cancelled) return;
            if (error instanceof Error && error.name === "MermaidRenderSkippedError") {
              setRenderState((current) => (current === "loading" ? "idle" : current));
              return;
            }
            renderedKeyRef.current = cacheKey;
            renderedSourceRef.current = source;
            setSvg("");
            setRenderError(isD2 && error instanceof Error ? error.message : "");
            setRenderState("error");
          }
        },
      });
    };

    const start = () => {
      if (cancelled) return;
      setRenderState("loading");
      setRenderError("");
      // The persisted tier is checked outside the queue: a diagram kept from an
      // earlier visit never waits behind the diagrams in front of it.
      void getCachedDiagramSvg(cacheKey).then((persistedSvg) => {
        if (cancelled) return;
        if (persistedSvg !== null) {
          renderedKeyRef.current = cacheKey;
          renderedSourceRef.current = source;
          setSvg(persistedSvg);
          setRenderState("ready");
          return;
        }
        queueRender();
      });
    };

    // Only an edit waits for the typist to stop typing; a first mount, a note
    // switch and a theme change all start immediately.
    const isSourceEdit = renderedSourceRef.current !== null && renderedSourceRef.current !== source;
    const timer = isSourceEdit ? window.setTimeout(start, DIAGRAM_SOURCE_EDIT_DEBOUNCE_MS) : null;
    if (timer === null) start();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      taskHandleRef.current?.cancel();
      taskHandleRef.current = null;
    };
  }, [cacheKey, isD2, retryNonce, semanticColors, source, themePalette]);

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      className={isDiagram
        ? `edgeever-mermaid-code-block${sourceVisible ? " is-source-visible" : ""}`
        : `edgeever-code-block${isCollapsed ? " is-collapsed" : ""}`}
      data-language={language}
    >
      {isDiagram ? (
        <TooltipProvider delayDuration={0} skipDelayDuration={0}>
          <div className="edgeever-mermaid-header" contentEditable={false}>
            <CodeBlockHeading
              language={rawLanguage}
              description={title}
              editable={isEditable}
              onLanguageChange={changeLanguage}
              onTitleChange={changeTitle}
            />
            <div className="edgeever-mermaid-toolbar">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="edgeever-mermaid-tool-button"
                    data-state={copyState}
                    aria-label={t(copyState === "copied" ? "editorToolbar.codeCopied" : copyState === "error" ? "editorToolbar.codeCopyFailed" : "editorToolbar.copyCode")}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      void handleCopy();
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                  >
                    {copyState === "copied"
                      ? <Check aria-hidden="true" />
                      : copyState === "error"
                        ? <CircleAlert aria-hidden="true" />
                        : <Copy aria-hidden="true" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {t(copyState === "copied" ? "editorToolbar.codeCopied" : copyState === "error" ? "editorToolbar.codeCopyFailed" : "editorToolbar.copyCode")}
                </TooltipContent>
              </Tooltip>
              {isEditable && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="edgeever-mermaid-tool-button"
                      aria-label={t(sourceVisible ? "editorToolbar.mermaidHideSource" : "editorToolbar.mermaidShowSource")}
                      aria-pressed={sourceVisible}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setSourceVisible((visible) => !visible);
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                    >
                      <Code2 aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {t(sourceVisible ? "editorToolbar.mermaidHideSource" : "editorToolbar.mermaidShowSource")}
                  </TooltipContent>
                </Tooltip>
              )}
              {svg && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="edgeever-mermaid-tool-button"
                      aria-label={t("editorToolbar.mermaidOpenViewer")}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setViewerOpen(true);
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                    >
                      <Maximize2 aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{t("editorToolbar.mermaidOpenViewer")}</TooltipContent>
                </Tooltip>
              )}
              {isEditable && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="edgeever-mermaid-tool-button"
                      aria-label={t("editorToolbar.deleteCodeBlock")}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        requestDeleteBlock();
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                    >
                      <Trash2 aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {t("editorToolbar.deleteCodeBlock")}
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
          </div>
        </TooltipProvider>
      ) : (
        <TooltipProvider delayDuration={0} skipDelayDuration={0}>
          {/* Same bar the notebook site renders: the language plus the actions. It is
              what keeps a collapsed block on screen, so it never collapses itself. */}
          <div className="edgeever-code-header" contentEditable={false}>
            <CodeBlockHeading
              language={rawLanguage}
              description={title}
              editable={isEditable}
              onLanguageChange={changeLanguage}
              onTitleChange={changeTitle}
            />
            <div className="edgeever-code-actions">
              {collapsible && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="edgeever-code-menu-button"
                      aria-label={t(isCollapsed ? "notebookSite.expand" : "notebookSite.collapse")}
                      aria-expanded={!isCollapsed}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (isCollapsed) {
                          setCollapsed(false);
                          return;
                        }
                        // onMouseDown keeps focus in the editor, so a caret inside the block
                        // would re-expand it on the next selection change; clear it and toggle
                        // what is shown.
                        setCaretInside(false);
                        setCollapsed(true);
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                    >
                      {isCollapsed
                        ? <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                        : <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {t(isCollapsed ? "notebookSite.expand" : "notebookSite.collapse")}
                  </TooltipContent>
                </Tooltip>
              )}
              <Tooltip open={copyTooltipOpen} onOpenChange={setCopyTooltipOpen}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="edgeever-code-copy-button"
                    aria-label={copyLabel}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      void handleCopy();
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                  >
                    {copyLabel}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {copyState === "idle" && isEditable
                    ? t("editorToolbar.copyCodeLineHint", { shortcut: isAppleShortcutPlatform() ? "⌘C" : "Ctrl+C" })
                    : copyLabel}
                </TooltipContent>
              </Tooltip>
              {isEditable && (
                // Without modal={false} the menu's Radix layer blocks the next outside
                // click, so clicking collapse right after the menu does nothing.
                <DropdownMenu modal={false}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="edgeever-code-menu-button"
                          aria-label={t("editorToolbar.codeBlockActions")}
                          onMouseDown={(event) => event.preventDefault()}
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </DropdownMenuTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {t("editorToolbar.codeBlockActions")}
                    </TooltipContent>
                  </Tooltip>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => syncNoteCodeBlockLanguages(editor, language, "all")}>
                      {t("editorToolbar.syncCodeLanguageAll")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={language === "plaintext"}
                      onSelect={() => syncNoteCodeBlockLanguages(editor, language, "plaintext")}
                    >
                      {t("editorToolbar.syncCodeLanguagePlaintext")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="gap-2 text-destructive focus:text-destructive"
                      onSelect={requestDeleteBlock}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("editorToolbar.deleteCodeBlock")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
        </TooltipProvider>
      )}
      {isDiagram && (
        <div
          ref={previewRef}
          className="edgeever-mermaid-preview"
          contentEditable={false}
          aria-label={t("editorToolbar.mermaidPreview")}
          style={previewStyle}
        >
          {!source && <p className="edgeever-mermaid-message">{t("editorToolbar.mermaidEmpty")}</p>}
          {source && renderState !== "error" && !svg && (
            <p className="edgeever-mermaid-message">{t("editorToolbar.mermaidRendering")}</p>
          )}
          {renderState === "error" && (
            <div className="edgeever-mermaid-error" role="alert">
              <p>{t("editorToolbar.mermaidInvalid")}</p>
              {renderError && <pre>{renderError}</pre>}
              {/* Reuses the generic retry label so a failed diagram never needs a page reload. */}
              <button
                type="button"
                className="mt-2 rounded-md border border-current px-2 py-0.5 text-xs font-medium hover:opacity-70"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  retryRender();
                }}
                onMouseDown={(event) => event.preventDefault()}
              >
                {t("errorScreens.retry")}
              </button>
            </div>
          )}
          {svg && (
            <div
              className="edgeever-mermaid-svg"
              role="img"
              aria-label={t("editorToolbar.mermaidPreview")}
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          )}
        </div>
      )}
      <NodeViewContent
        className={isDiagram ? "edgeever-code-source edgeever-mermaid-source" : "edgeever-code-source"}
        role="textbox"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-label={isDiagram ? t("editorToolbar.mermaidSource") : undefined}
        aria-multiline="true"
        aria-readonly={!isEditable}
      />
      {isEditable && canInsertBlankLineAfter && (
        <CodeBlockGapButton
          label={t("editorToolbar.insertBlankLineBetweenCodeBlocks")}
          onInsert={insertBlankLineAfterBlock}
        />
      )}
      {isDiagram && svg && viewerOpen && (
        <Suspense fallback={null}>
          <MermaidViewer
            closeLabel={t("editorToolbar.mermaidCloseViewer")}
            fallbackBackgroundColor={semanticColors.canvas}
            open={viewerOpen}
            resetZoomLabel={t("editorToolbar.mermaidResetZoom")}
            svg={svg}
            viewerLabel={t("editorToolbar.mermaidViewer")}
            zoomInLabel={t("editorToolbar.mermaidZoomIn")}
            zoomOutLabel={t("editorToolbar.mermaidZoomOut")}
            onClose={() => setViewerOpen(false)}
          />
        </Suspense>
      )}
      {deleteTarget && (
        <AppConfirmDialog
          title={t("editorToolbar.deleteCodeBlockConfirmTitle")}
          description={t("editorToolbar.deleteCodeBlockConfirmDescription")}
          confirmLabel={t("common.delete")}
          tone="danger"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDeleteBlock}
        />
      )}
    </NodeViewWrapper>
  );
};
