import { lazy, Suspense, useState, useEffect, useRef, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import * as m from "motion/react-m";
import {
  BrainCircuit,
  ChevronDown,
  Component,
  Copy,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  FileUp,
  GitFork,
  Globe,
  Image as ImageIcon,
  MoreHorizontal,
  Palette,
  PenTool,
  PieChart,
  PinOff,
  Plus,
  Pencil,
  Shapes,
  Share2,
  Star,
  Table2,
  Trash2,
  Workflow,
} from "lucide-react";
import type { NotebookNode, NotebookDropPosition } from "@/lib/app-helpers";
import {
  hasMemoDragData,
  hasNotebookDragData,
  getMemoDragIds,
  getNotebookDropPosition,
  focusNotebookTreeButton,
  MEMO_DRAG_MIME,
  NOTEBOOK_DRAG_MIME,
  setMemoDragPreview,
} from "@/lib/app-helpers";
import { useNotebookMarkdownExport } from "./useNotebookMarkdownExport";
import { NotebookAppearanceContent, notebookRowStyle } from "./NotebookAppearanceContent";
import { cn } from "@/lib/utils";
import { formatNotebookMemoCount, type MemoSummary, type Notebook, type NoteCreateKind } from "@edgeever/shared";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { CreateMemoTypeContextMenuItems } from "./CreateMemoTypeItems";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";
import { treeEnterMotion } from "@/lib/motion";

const ShareNotebookDialog = lazy(() => import("./dialogs/ShareNotebookDialog").then(module => ({ default: module.ShareNotebookDialog })));

const NOTEBOOK_DRAG_EXPAND_DELAY_MS = 520;

const countLiveMemos = (node: NotebookNode, memosByNotebook: ReadonlyMap<string, MemoSummary[]>): number => {
  const own = (memosByNotebook.get(node.id) ?? []).filter((memo) => !memo.rowPage).length;
  return own + node.children.reduce((sum, child) => sum + countLiveMemos(child, memosByNotebook), 0);
};

export const MemoTypeIcon = ({ memo, className }: { memo: MemoSummary; className?: string }) => {
  const Icon = memo.mindmap
    ? BrainCircuit
    : memo.drawio
      ? Shapes
      : memo.diagramKind === "mind-map"
        ? GitFork
        : memo.diagramKind === "architecture"
          ? Component
          : memo.diagramKind
            ? Workflow
            : memo.structuredTable
              ? Table2
              : memo.poster
                ? ImageIcon
                : memo.whiteboard
                  ? PenTool
                  : memo.infographic
                    ? PieChart
                    : FileText;

  return <Icon className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true" />;
};

const NotebookMemoItem = ({
  memo,
  depth,
  selected,
  onOpenMemo,
  onToggleMemoPin,
  onTrashMemo,
}: {
  memo: MemoSummary;
  depth: number;
  selected: boolean;
  onOpenMemo: (memo: MemoSummary) => void;
  onToggleMemoPin: (memo: MemoSummary) => void;
  onTrashMemo: (memoId: string) => void;
}) => {
  const { t } = useTranslation();
  const label = memo.title?.trim() || t("memoCard.emptyMemo");

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {/* The indent stays on a transparent wrapper so the selection bar starts at the note icon. */}
        <div
          data-notebook-memo-id={memo.id}
          data-notebook-depth={depth}
          className="relative"
          style={{ paddingLeft: `${8 + depth * 14 + 20}px`, paddingRight: "6px" }}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <div
            className={cn(
              "group flex h-7 w-full cursor-pointer select-none items-center gap-1.5 rounded-[6px] px-2 text-xs transition-colors duration-150",
              selected ? "edgeever-workspace-selection font-medium text-slate-950" : "text-slate-700 hover:bg-workspace-hover",
            )}
            draggable
            role="button"
            tabIndex={0}
            aria-current={selected ? "page" : undefined}
            onClick={() => onOpenMemo(memo)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onOpenMemo(memo);
              }
            }}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData(MEMO_DRAG_MIME, JSON.stringify([memo.id]));
              event.dataTransfer.setData("text/plain", label);
              setMemoDragPreview(event.dataTransfer, label);
            }}
          >
            <MemoTypeIcon memo={memo} className={selected ? "text-slate-700" : "text-slate-400"} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {memo.isPinned ? <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-500" aria-hidden="true" /> : null}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44 rounded-md border border-slate-200 bg-card py-1 shadow-md">
        <ContextMenuItem
          className="flex h-9 items-center gap-2 px-3 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer outline-none"
          onSelect={() => onToggleMemoPin(memo)}
        >
          {memo.isPinned ? <PinOff className="h-4 w-4" /> : <Star className="h-4 w-4" />}
          {t(memo.isPinned ? "memoList.unpin" : "memoList.pinMemo")}
        </ContextMenuItem>
        <ContextMenuSeparator className="my-1 h-px bg-slate-100" />
        <ContextMenuItem
          className="flex h-9 items-center gap-2 px-3 text-xs text-rose-700 hover:bg-rose-50 cursor-pointer outline-none"
          onSelect={() => onTrashMemo(memo.id)}
        >
          <Trash2 className="h-4 w-4" />
          {t("memoList.deleteMemo")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
};

export const NotebookTreeItem = ({
  node,
  depth,
  selectedNotebookId,
  onSelect,
  onCreateNotebook,
  onRenameNotebook,
  onCopyNotebookId,
  onImportMarkdown,
  onEditNotebookAppearance,
  onToggleAllNotes,
  onDeleteNotebook,
  onMoveNotebook,
  onMoveMemos,
  onDragScroll,
  collapsedNotebookIds,
  onOpenChange,
  expandSiblingsRequest,
  onExpandSiblings,
  showDescendantNotes,
  sharedNotebookIds,
  inheritedPublic = false,
  memosByNotebook,
  selectedMemoId = null,
  onOpenMemo,
  onToggleMemoPin,
  onTrashMemo,
  onCreateMemo,
}: {
  node: NotebookNode;
  depth: number;
  selectedNotebookId: string | null;
  onSelect: (notebookId: string) => void;
  onCreateNotebook: (parentId?: string | null) => void;
  onRenameNotebook: (notebook: Notebook) => void;
  onCopyNotebookId: (id: string) => void;
  onImportMarkdown: (notebookId: string) => void;
  onEditNotebookAppearance: (notebook: Notebook) => void;
  onToggleAllNotes: (notebook: Notebook) => void;
  onDeleteNotebook: (notebook: Notebook) => void;
  onMoveNotebook: (notebookId: string, targetNotebookId: string, position: NotebookDropPosition) => void;
  onMoveMemos: (memoIds: string[], targetNotebookId: string) => void;
  onDragScroll: (event: DragEvent<HTMLDivElement>) => void;
  collapsedNotebookIds: ReadonlySet<string>;
  onOpenChange: (notebookId: string, open: boolean) => void;
  expandSiblingsRequest: { parentId: string | null; token: number } | null;
  onExpandSiblings: (parentId: string | null) => void;
  showDescendantNotes: boolean;
  sharedNotebookIds?: ReadonlySet<string>;
  inheritedPublic?: boolean;
  memosByNotebook?: ReadonlyMap<string, MemoSummary[]>;
  selectedMemoId?: string | null;
  onOpenMemo?: (memo: MemoSummary) => void;
  onToggleMemoPin?: (memo: MemoSummary) => void;
  onTrashMemo?: (memoId: string) => void;
  onCreateMemo?: (kind?: NoteCreateKind, targetNotebookId?: string | null) => void;
}) => {
  const { t } = useTranslation();
  const markdownExport = useNotebookMarkdownExport(node.id);
  const [shareOpen, setShareOpen] = useState(false);
  const directlyShared = Boolean(sharedNotebookIds?.has(node.id));
  const publicNotebook = inheritedPublic || directlyShared;
  const shareActionLabel = t("sharing.notebookTitle");
  const open = !collapsedNotebookIds.has(node.id);
  const hasChildren = node.children.length > 0;
  const notes = (memosByNotebook?.get(node.id) ?? []).filter((memo) => !memo.rowPage);
  const useLiveCounts = Boolean(memosByNotebook && memosByNotebook.size > 0);
  const directMemoCount = useLiveCounts ? notes.length : node.directMemoCount;
  const totalMemoCount = useLiveCounts ? countLiveMemos(node, memosByNotebook!) : node.memoCount;
  const canExpand = hasChildren || (notes.length > 0 && Boolean(onOpenMemo));
  const showsSplitCount = !showDescendantNotes && hasChildren;
  const selected = node.id === selectedNotebookId;
  // A unified tree shows every note inline, so the folder is only a container
  // that expands/collapses; the open note is the one selection.
  const unifiedTreeMode = Boolean(onOpenMemo);
  const folderSelected = selected && !unifiedTreeMode;
  const isInbox = node.slug === "inbox";
  const VisibilityIcon = node.hiddenFromAllNotes ? Eye : EyeOff;
  const visibilityAction = <>
    <VisibilityIcon className="h-4 w-4 shrink-0" />
    {t(node.hiddenFromAllNotes ? "notebookTree.showInAllNotes" : "notebookTree.hideFromAllNotes")}
  </>;
  const copyIdLabel = t(node.pendingCreation ? "notebookTree.copyIdAfterSync" : "notebookTree.copyId");
  const [dropPosition, setDropPosition] = useState<NotebookDropPosition | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const expandTimerRef = useRef<number | null>(null);

  const clearExpandTimer = () => {
    if (expandTimerRef.current === null) {
      return;
    }

    window.clearTimeout(expandTimerRef.current);
    expandTimerRef.current = null;
  };

  useEffect(() => () => clearExpandTimer(), []);

  useEffect(() => {
    if (!expandSiblingsRequest || expandSiblingsRequest.parentId !== node.parentId || !canExpand) {
      return;
    }

    onOpenChange(node.id, true);
  }, [expandSiblingsRequest, canExpand, node.id, node.parentId, onOpenChange]);

  const scheduleDragExpand = (position: NotebookDropPosition) => {
    if (!canExpand || open || position !== "inside") {
      clearExpandTimer();
      return;
    }

    if (expandTimerRef.current !== null) {
      return;
    }

    expandTimerRef.current = window.setTimeout(() => {
      expandTimerRef.current = null;
      onOpenChange(node.id, true);
    }, NOTEBOOK_DRAG_EXPAND_DELAY_MS);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    onDragScroll(event);

    if (hasMemoDragData(event.dataTransfer)) {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setDropPosition("inside");
      scheduleDragExpand("inside");
      return;
    }

    if (!hasNotebookDragData(event.dataTransfer)) {
      return;
    }

    const position = getNotebookDropPosition(event);

    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropPosition(position);
    scheduleDragExpand(position);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const memoIds = getMemoDragIds(event.dataTransfer);
    const notebookId = event.dataTransfer.getData(NOTEBOOK_DRAG_MIME);
    const position = getNotebookDropPosition(event);
    setDropPosition(null);
    clearExpandTimer();

    if (memoIds.length > 0) {
      onMoveMemos(memoIds, node.id);
      onOpenChange(node.id, true);
      return;
    }

    if (!notebookId || notebookId === node.id) {
      return;
    }

    onMoveNotebook(notebookId, node.id, position);
    onOpenChange(node.id, true);
  };

  return (
    <div>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            data-notebook-id={node.id}
            data-notebook-depth={depth}
            data-notebook-row-inverted={node.rowInverted || undefined}
            className={cn(
              "group relative flex h-9 cursor-pointer items-center gap-1 rounded-md px-2 text-xs transition-all duration-200 select-none",
              node.rowInverted
                ? cn("notebook-inverted-row text-white", folderSelected && "notebook-inverted-row-selected")
                : folderSelected
                ? "edgeever-workspace-selection font-medium text-slate-950"
                : "text-slate-700 hover:bg-workspace-hover",
              dropPosition === "inside" && "ring-2 ring-slate-300",
              dropPosition === "inside" && canExpand && !open && "bg-slate-100"
            )}
            draggable
            onClick={(event) => {
              if ((event.target as Element).closest("button")) {
                return;
              }

              if (unifiedTreeMode) {
                if (canExpand) {
                  onOpenChange(node.id, !open);
                }
                return;
              }

              onSelect(node.id);
            }}
            onContextMenu={(event) => event.stopPropagation()}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData(NOTEBOOK_DRAG_MIME, node.id);
              event.dataTransfer.setData("text/plain", node.id);
              setMemoDragPreview(event.dataTransfer, t("notebookTree.dragNotebook", { name: node.name }));
            }}
            onDragOver={handleDragOver}
            onDragLeave={() => {
              setDropPosition(null);
              clearExpandTimer();
            }}
            onDragEnd={clearExpandTimer}
            onDrop={handleDrop}
            style={{ ...notebookRowStyle(node), paddingLeft: `${8 + depth * 14}px` }}
          >
            {canExpand ? (
              <TooltipProvider><Tooltip><TooltipTrigger asChild>
                <button
                  className="flex h-6 w-5 items-center justify-center rounded hover:bg-slate-100/50 transition-colors"
                  type="button"
                  onClick={() => onOpenChange(node.id, !open)}
                  aria-label={open ? t("notebookTree.collapse", { name: node.name }) : t("notebookTree.expand", { name: node.name })}
                  aria-expanded={open}
                >
                  <ChevronDown
                    className={cn(
                      "h-4 w-4 transition-transform duration-150 ease-out",
                      open ? "rotate-0" : "-rotate-90"
                    )}
                    aria-hidden="true"
                  />
                </button>
              </TooltipTrigger><TooltipContent>{t("notebookTree.expandCollapse")}</TooltipContent></Tooltip></TooltipProvider>
            ) : (
              <span className="h-6 w-5 shrink-0" aria-hidden="true" />
            )}
              <button
                data-notebook-tree-button
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                type="button"
                aria-label={showsSplitCount
                  ? t(folderSelected ? "notebookTree.currentWithSplitCount" : "notebookTree.switchToWithSplitCount", { name: node.name, direct: directMemoCount, total: totalMemoCount })
                  : t(folderSelected ? "notebookTree.currentWithCount" : "notebookTree.switchToWithCount", { name: node.name, count: showDescendantNotes ? totalMemoCount : directMemoCount })}
                aria-current={folderSelected ? "page" : undefined}
                aria-expanded={canExpand ? open : undefined}
                onClick={() => {
                  if (unifiedTreeMode) {
                    if (canExpand) {
                      onOpenChange(node.id, !open);
                    }
                    return;
                  }

                  onSelect(node.id);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
                    event.preventDefault();
                    event.stopPropagation();
                    focusNotebookTreeButton(
                      event.currentTarget,
                      event.key === "Home" ? "first" : event.key === "End" ? "last" : event.key === "ArrowDown" ? "next" : "previous"
                    );
                    return;
                  }

                  if (event.key === "*" || event.key === "Multiply") {
                    event.preventDefault();
                    event.stopPropagation();
                    onExpandSiblings(node.parentId);
                    return;
                  }

                  if (event.key === "ArrowRight" && canExpand && !open) {
                    event.preventDefault();
                    event.stopPropagation();
                    onOpenChange(node.id, true);
                    return;
                  }

                  if (event.key === "ArrowLeft" && canExpand && open) {
                    event.preventDefault();
                    event.stopPropagation();
                    onOpenChange(node.id, false);
                    return;
                  }
                }}
              >
                <NotebookAppearanceContent notebook={node} selected={folderSelected} />
                {publicNotebook ? (
                  <Globe
                    className={cn("h-3.5 w-3.5 shrink-0", node.rowInverted ? "text-white/80" : folderSelected ? "text-slate-700" : "text-slate-500")}
                    role="img"
                    aria-label={t("sharing.notebookPublic")}
                  />
                ) : null}
                <span
                  className={cn(
                    "shrink-0 tabular-nums text-xs font-normal transition-colors duration-200",
                    node.rowInverted ? "text-white/80" : folderSelected ? "text-slate-900 font-medium" : "text-slate-400 group-hover:text-slate-500"
                  )}
                  aria-hidden="true"
                >
                  {formatNotebookMemoCount({ directCount: directMemoCount, totalCount: totalMemoCount, hasChildren }, showDescendantNotes)}
                </span>
              </button>
            <div className="relative shrink-0">
              <Popover open={actionsOpen} onOpenChange={setActionsOpen}>
                <TooltipProvider><Tooltip><TooltipTrigger asChild><PopoverTrigger asChild>
                  <button
                    ref={actionsTriggerRef}
                    className={cn(
                      "edgeever-reveal-on-touch h-6 w-6 items-center justify-center rounded-md transition-colors duration-150",
                      directlyShared || actionsOpen ? "flex" : "hidden group-focus-within:flex group-hover:flex",
                      folderSelected ? "hover:bg-slate-200" : "hover:bg-slate-100"
                    )}
                    type="button"
                    aria-label={t("notebookTree.actionsAria", { name: node.name })}
                    aria-expanded={actionsOpen}
                    onClick={(event) => {
                      event.stopPropagation();
                    }}
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </PopoverTrigger></TooltipTrigger><TooltipContent>{t("notebookTree.actions")}</TooltipContent></Tooltip></TooltipProvider>
                <PopoverContent align="end" onEscapeKeyDown={() => actionsTriggerRef.current?.focus()} className="w-44 border-slate-200 p-1 text-slate-950 shadow-lg">
                  <button
                    className="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-xs outline-none hover:bg-slate-100"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setActionsOpen(false);
                      onCreateNotebook(node.id);
                    }}
                  >
                    <Plus className="h-4 w-4" />
                    {t("notebookTree.newChild")}
                  </button>
                  <button
                    className="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-xs outline-none hover:bg-slate-100"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setActionsOpen(false);
                      onImportMarkdown(node.id);
                    }}
                  >
                    <FileUp className="h-4 w-4" />
                    {t("noteImport.markdownImport")}
                  </button>
                  <button
                    className="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-xs outline-none hover:bg-slate-100"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setActionsOpen(false);
                      void markdownExport.start();
                    }}
                  >
                    <FileDown className="h-4 w-4" />
                    {t("editor.exportMarkdown")}
                  </button>
                  <button
                    className="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-xs outline-none hover:bg-slate-100"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setActionsOpen(false);
                      onRenameNotebook(node);
                    }}
                  >
                    <Pencil className="h-4 w-4" />
                    {t("notebookTree.rename")}
                  </button>
                  <button
                    className="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-xs hover:bg-slate-100 focus-visible:ring-2 disabled:opacity-50"
                    type="button"
                    disabled={node.pendingCreation}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActionsOpen(false);
                      onCopyNotebookId(node.id);
                    }}
                  >
                    <Copy className="h-4 w-4 shrink-0" />
                    {copyIdLabel}
                  </button>
                  <button className="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-xs outline-none hover:bg-slate-100"
                    type="button" onClick={event => { event.stopPropagation(); setActionsOpen(false); onEditNotebookAppearance(node); }}>
                    <Palette className="h-4 w-4" />{t("notebookAppearance.title")}
                  </button>
                  <button
                    className="flex min-h-9 w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-xs hover:bg-slate-100 focus-visible:ring-2"
                    type="button"
                    onClick={event => {
                      event.stopPropagation();
                      setActionsOpen(false);
                      onToggleAllNotes(node);
                    }}
                  >
                    {visibilityAction}
                  </button>
                  <button
                    className="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-xs outline-none hover:bg-slate-100"
                    type="button"
                    onClick={event => { event.stopPropagation(); setActionsOpen(false); setShareOpen(true); }}
                  >
                    <Share2 className="h-4 w-4" />{shareActionLabel}
                  </button>
                {isInbox ? (
                  <>
                    <div className="-mx-1 my-1 h-px bg-slate-100" />
                    <div
                      className="flex w-full cursor-not-allowed flex-col gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs text-slate-400"
                      aria-disabled="true"
                      onClick={(event) => {
                        event.stopPropagation();
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <Trash2 className="h-4 w-4" />
                        {t("notebookTree.deleteNotebook")}
                      </span>
                      <span className="pl-6 text-[11px] leading-4">
                        {t("notebookTree.inboxDeleteHint")}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="-mx-1 my-1 h-px bg-slate-100" />
                    <button
                      className="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-xs text-rose-700 outline-none hover:bg-rose-50"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setActionsOpen(false);
                        onDeleteNotebook(node);
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                      {t("notebookTree.deleteNotebook")}
                    </button>
                  </>
                )}
                </PopoverContent>
              </Popover>
            </div>
            {dropPosition === "before" && (
              <div className="absolute top-0 right-2 h-[3px] bg-slate-400 rounded-full z-30 animate-pulse" style={{ left: `${20 + depth * 14}px` }} />
            )}
            {dropPosition === "after" && (
              <div className="absolute bottom-0 right-2 h-[3px] bg-slate-400 rounded-full z-30 animate-pulse" style={{ left: `${20 + depth * 14}px` }} />
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-48 bg-card border border-slate-200 rounded-md py-1 shadow-md">
          {onCreateMemo ? (
            <>
              <ContextMenuSub>
                <ContextMenuSubTrigger className="flex h-9 items-center gap-2 px-3 text-xs text-slate-700">
                  <Plus className="h-4 w-4" />
                  {t("notebookPane.newMemo")}
                </ContextMenuSubTrigger>
                <ContextMenuSubContent className="w-60">
                  <CreateMemoTypeContextMenuItems
                    onCreateMemo={(kind) => {
                      onOpenChange(node.id, true);
                      onCreateMemo(kind, node.id);
                    }}
                  />
                </ContextMenuSubContent>
              </ContextMenuSub>
              <ContextMenuSeparator className="my-1 h-px bg-slate-100" />
            </>
          ) : null}
          <ContextMenuItem
            className="flex h-9 items-center gap-2 px-3 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer outline-none"
            onClick={() => onCreateNotebook(node.id)}
          >
            <Plus className="h-4 w-4" />
            {t("notebookTree.newChild")}
          </ContextMenuItem>
          <ContextMenuItem
            className="flex h-9 items-center gap-2 px-3 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer outline-none"
            onSelect={() => onImportMarkdown(node.id)}
          >
            <FileUp className="h-4 w-4" />
            {t("noteImport.markdownImport")}
          </ContextMenuItem>
          <ContextMenuItem
            className="flex h-9 items-center gap-2 px-3 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer outline-none"
            onSelect={() => void markdownExport.start()}
          >
            <FileDown className="h-4 w-4" />
            {t("editor.exportMarkdown")}
          </ContextMenuItem>
          <ContextMenuItem
            className="flex h-9 items-center gap-2 px-3 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer outline-none"
            onClick={() => onRenameNotebook(node)}
          >
            <Pencil className="h-4 w-4" />
            {t("notebookTree.rename")}
          </ContextMenuItem>
          <ContextMenuItem
            className="flex h-9 items-center gap-2 px-3 text-xs cursor-pointer"
            disabled={node.pendingCreation}
            onSelect={() => onCopyNotebookId(node.id)}
          >
            <Copy className="h-4 w-4 shrink-0" />
            {copyIdLabel}
          </ContextMenuItem>
          <ContextMenuItem className="flex h-9 items-center gap-2 px-3 text-xs cursor-pointer" onClick={() => onEditNotebookAppearance(node)}>
            <Palette className="h-4 w-4" />{t("notebookAppearance.title")}
          </ContextMenuItem>
          <ContextMenuItem className="flex min-h-9 items-center gap-2 px-3 text-xs cursor-pointer" onSelect={() => onToggleAllNotes(node)}>
            {visibilityAction}
          </ContextMenuItem>
          <ContextMenuItem className="flex h-9 items-center gap-2 px-3 text-xs cursor-pointer" onClick={() => setShareOpen(true)}>
            <Share2 className="h-4 w-4" />{shareActionLabel}
          </ContextMenuItem>
          {isInbox ? (
            <>
              <ContextMenuSeparator className="my-1 h-px bg-slate-100" />
              <div
                className="flex cursor-not-allowed flex-col gap-0.5 px-3 py-1.5 text-xs text-slate-400"
                aria-disabled="true"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="h-4 w-4" />
                  {t("notebookTree.deleteNotebook")}
                </span>
                <span className="pl-6 text-[11px] leading-4">
                  {t("notebookTree.inboxDeleteHint")}
                </span>
              </div>
            </>
          ) : (
            <>
              <ContextMenuSeparator className="my-1 h-px bg-slate-100" />
              <ContextMenuItem
                className="flex h-9 items-center gap-2 px-3 text-xs text-rose-700 hover:bg-rose-50 cursor-pointer outline-none"
                onClick={() => onDeleteNotebook(node)}
              >
                <Trash2 className="h-4 w-4" />
                {t("notebookTree.deleteNotebook")}
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>

      {markdownExport.dialog}
      {shareOpen ? (
        <Suspense fallback={null}>
          <ShareNotebookDialog notebookId={node.id} notebookName={node.name} inherited={inheritedPublic} open onOpenChange={setShareOpen} />
        </Suspense>
      ) : null}

      {open ? (
        <>
          {hasChildren ? (
            <m.div className="mt-1 space-y-1" {...treeEnterMotion}>
              {node.children.map((child) => (
                <NotebookTreeItem
                  key={child.id}
                  node={child}
                  depth={depth + 1}
                  selectedNotebookId={selectedNotebookId}
                  onSelect={onSelect}
                  onCreateNotebook={onCreateNotebook}
                  onRenameNotebook={onRenameNotebook}
                  onCopyNotebookId={onCopyNotebookId}
                  onImportMarkdown={onImportMarkdown}
                  onEditNotebookAppearance={onEditNotebookAppearance}
                  onToggleAllNotes={onToggleAllNotes}
                  onDeleteNotebook={onDeleteNotebook}
                  onMoveNotebook={onMoveNotebook}
                  onMoveMemos={onMoveMemos}
                  onDragScroll={onDragScroll}
                  collapsedNotebookIds={collapsedNotebookIds}
                  onOpenChange={onOpenChange}
                  expandSiblingsRequest={expandSiblingsRequest}
                  onExpandSiblings={onExpandSiblings}
                  sharedNotebookIds={sharedNotebookIds}
                  inheritedPublic={publicNotebook}
                  showDescendantNotes={showDescendantNotes}
                  memosByNotebook={memosByNotebook}
                  selectedMemoId={selectedMemoId}
                  onOpenMemo={onOpenMemo}
                  onToggleMemoPin={onToggleMemoPin}
                  onTrashMemo={onTrashMemo}
                  onCreateMemo={onCreateMemo}
                />
              ))}
            </m.div>
          ) : null}
          {notes.length > 0 && onOpenMemo ? (
            <div className="mt-0.5 space-y-0.5" data-notebook-memos>
              {notes.map((memo) => (
                <NotebookMemoItem
                  key={memo.id}
                  memo={memo}
                  depth={depth + 1}
                  selected={memo.id === selectedMemoId}
                  onOpenMemo={onOpenMemo}
                  onToggleMemoPin={onToggleMemoPin ?? (() => undefined)}
                  onTrashMemo={onTrashMemo ?? (() => undefined)}
                />
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
};
