import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Notebook } from "@edgeever/shared";
import {
  canToggleNotebookSidebar,
  createDoubleTapTracker,
  getDoubleTapShortcutAction,
  getSearchShortcutScope,
  getShortcutActionForEvent,
  handleDoubleTapKeyboardEvent,
  isCanvasTarget,
  isTextEntryTarget,
  normalizeShortcutKey,
  QUICK_CAPTURE_DOUBLE_TAP_INTERVAL_MS,
  QUICK_CAPTURE_UNDO_FIRST_TAB_EVENT,
  resetDoubleTapTracker,
  type AppNoticeDialogState,
  type MemoDeleteConfirmation,
  type MemoView,
  type NotebookNameDialogState,
  type Pane,
  type ShortcutAction,
  type ShortcutSettings,
  type WorkspaceQuickSwitcherMode,
} from "@/lib/app-helpers";
import { useBrowserBackLayer } from "@/lib/app-hooks";
import { createFocusFullscreen } from "@/lib/focus-fullscreen";
import { readQuickCaptureDoubleTabInEditorPreference } from "@/lib/quick-capture-preference";
import { isDesktopViewport, runWorkspaceViewTransition } from "@/lib/workspace-shell";
import type { WorkspaceRightView } from "./useWorkspaceRouteSync";

type UseWorkspaceShortcutsAndBackParams = {
  isDesktop: boolean;
  desktopFocusModeActive: boolean;
  setDesktopFocusMode: (enabled: boolean) => void;
  notebookSidebarCollapsed: boolean;
  setNotebookSidebarCollapsed: (collapsed: boolean) => void;
  shortcutSettings: ShortcutSettings;
  visibleActivePane: Pane;
  rightView: WorkspaceRightView;
  memoView: MemoView;
  selectedMemoId: string | null;
  previousMemoId: string | null;
  nextMemoId: string | null;
  canCreateMemo: boolean;
  workspaceBackTargetActive: boolean;
  memoSelectionModeActive: boolean;
  appNoticeDialog: AppNoticeDialogState | null;
  pendingCatalogTrustPluginIds: string[];
  notebookDeleteConfirmation: Notebook | null;
  notebookNameDialog: NotebookNameDialogState | null;
  memoDeleteConfirmation: MemoDeleteConfirmation | null;
  emptyTrashConfirmationOpen: boolean;
  mobileNotebookPickerOpen: boolean;
  mobileListActionsOpen: boolean;
  mobileMoveOpen: boolean;
  mobileMoreOpen: boolean;
  mobileSearchActive: boolean;
  templatesOpen: boolean;
  quickSwitcherOpen: boolean;
  quickCaptureOpen: boolean;
  isDeletingNotebook: boolean;
  isSavingNotebookName: boolean;
  isDeletingMemo: boolean;
  isEmptyingTrash: boolean;
  isCreatingNotebook: boolean;
  isCreatingMemo: boolean;
  setAppNoticeDialog: Dispatch<SetStateAction<AppNoticeDialogState | null>>;
  setPendingCatalogTrustPluginIds: Dispatch<SetStateAction<string[]>>;
  setNotebookDeleteConfirmation: Dispatch<SetStateAction<Notebook | null>>;
  setNotebookNameDialog: Dispatch<SetStateAction<NotebookNameDialogState | null>>;
  setMemoDeleteConfirmation: Dispatch<SetStateAction<MemoDeleteConfirmation | null>>;
  setEmptyTrashConfirmationOpen: Dispatch<SetStateAction<boolean>>;
  setMobileNotebookPickerOpen: Dispatch<SetStateAction<boolean>>;
  setMobileListActionsOpen: Dispatch<SetStateAction<boolean>>;
  setMobileMoveOpen: Dispatch<SetStateAction<boolean>>;
  setMobileMoreOpen: Dispatch<SetStateAction<boolean>>;
  setQuickSwitcherOpen: Dispatch<SetStateAction<boolean>>;
  setQuickSwitcherQuery: Dispatch<SetStateAction<string>>;
  setQuickSwitcherMode: Dispatch<SetStateAction<WorkspaceQuickSwitcherMode>>;
  setActivePane: Dispatch<SetStateAction<Pane>>;
  setSelectedMemoId: Dispatch<SetStateAction<string | null>>;
  setCreatedMemoEditId: Dispatch<SetStateAction<string | null>>;
  setNoteAiAssistantOpenToken: Dispatch<SetStateAction<number>>;
  setNoteSaveAndSyncToken: Dispatch<SetStateAction<number>>;
  setNoteReadingProtectionToggleToken: Dispatch<SetStateAction<number>>;
  setNoteEditorModeToggleToken: Dispatch<SetStateAction<number>>;
  setNoteOutlineToggleToken: Dispatch<SetStateAction<number>>;
  setNoteTitleFocusToken: Dispatch<SetStateAction<number>>;
  setNoteBodyFocusToken: Dispatch<SetStateAction<number>>;
  setNoteSearchFocusToken: Dispatch<SetStateAction<number>>;
  setNoteReplaceFocusToken: Dispatch<SetStateAction<number>>;
  clearMemoSelection: () => void;
  clearPendingCreatedMemo: () => void;
  handleOpenQuickNotes: () => void;
  handleCancelMobileSearch: () => void;
  handleCloseTemplates: () => void;
  handleCloseSettings: () => void;
  handleClosePluginMarketplace: () => void;
  handleCloseExecutionCenter: () => void;
  handleCloseAssets: () => void;
  handleMobileSearch: () => void;
  handleGlobalSearch: () => void;
  handleCreateNotebook: (parentId?: string | null) => void;
  handleCreateMemo: () => void;
  onOpenQuickCapture: () => void;
};

export function useWorkspaceShortcutsAndBack({
  isDesktop,
  desktopFocusModeActive,
  setDesktopFocusMode,
  notebookSidebarCollapsed,
  setNotebookSidebarCollapsed,
  shortcutSettings,
  visibleActivePane,
  rightView,
  memoView,
  selectedMemoId,
  previousMemoId,
  nextMemoId,
  canCreateMemo,
  workspaceBackTargetActive,
  memoSelectionModeActive,
  appNoticeDialog,
  pendingCatalogTrustPluginIds,
  notebookDeleteConfirmation,
  notebookNameDialog,
  memoDeleteConfirmation,
  emptyTrashConfirmationOpen,
  mobileNotebookPickerOpen,
  mobileListActionsOpen,
  mobileMoveOpen,
  mobileMoreOpen,
  mobileSearchActive,
  templatesOpen,
  quickSwitcherOpen,
  quickCaptureOpen,
  isDeletingNotebook,
  isSavingNotebookName,
  isDeletingMemo,
  isEmptyingTrash,
  isCreatingNotebook,
  isCreatingMemo,
  setAppNoticeDialog,
  setPendingCatalogTrustPluginIds,
  setNotebookDeleteConfirmation,
  setNotebookNameDialog,
  setMemoDeleteConfirmation,
  setEmptyTrashConfirmationOpen,
  setMobileNotebookPickerOpen,
  setMobileListActionsOpen,
  setMobileMoveOpen,
  setMobileMoreOpen,
  setQuickSwitcherOpen,
  setQuickSwitcherQuery,
  setQuickSwitcherMode,
  setActivePane,
  setSelectedMemoId,
  setCreatedMemoEditId,
  setNoteAiAssistantOpenToken,
  setNoteSaveAndSyncToken,
  setNoteReadingProtectionToggleToken,
  setNoteEditorModeToggleToken,
  setNoteOutlineToggleToken,
  setNoteTitleFocusToken,
  setNoteBodyFocusToken,
  setNoteSearchFocusToken,
  setNoteReplaceFocusToken,
  clearMemoSelection,
  clearPendingCreatedMemo,
  handleOpenQuickNotes,
  handleCancelMobileSearch,
  handleCloseTemplates,
  handleCloseSettings,
  handleClosePluginMarketplace,
  handleCloseExecutionCenter,
  handleCloseAssets,
  handleMobileSearch,
  handleCreateNotebook,
  handleCreateMemo,
  onOpenQuickCapture,
}: UseWorkspaceShortcutsAndBackParams) {
  const [multiSelectKeyDown, setMultiSelectKeyDown] = useState(false);
  const doubleTapTrackerRef = useRef(createDoubleTapTracker());
  // Tab keeps its own counter so Double Shift and Double Tab never share a tap.
  const doubleTabTrackerRef = useRef(createDoubleTapTracker());
  const preTabActiveElementRef = useRef<Element | null>(null);

  useEffect(() => {
    const syncModifierFromPointer = (event: MouseEvent | PointerEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        setMultiSelectKeyDown((current) => (current ? false : current));
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMultiSelectKeyDown(false);
        return;
      }

      if (isTextEntryTarget(event.target) || isCanvasTarget(event.target)) {
        setMultiSelectKeyDown(false);
        return;
      }

      if (event.ctrlKey || event.metaKey || event.key === "Control" || event.key === "Meta") {
        setMultiSelectKeyDown(true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (isTextEntryTarget(event.target) || isCanvasTarget(event.target)) {
        setMultiSelectKeyDown(false);
        return;
      }
      setMultiSelectKeyDown(event.ctrlKey || event.metaKey);
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (isTextEntryTarget(event.target) || isCanvasTarget(event.target)) {
        setMultiSelectKeyDown(false);
      }
    };

    const handleBlur = () => {
      setMultiSelectKeyDown(false);
      resetDoubleTapTracker(doubleTapTrackerRef.current);
      resetDoubleTapTracker(doubleTabTrackerRef.current);
      preTabActiveElementRef.current = null;
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        setMultiSelectKeyDown(false);
        resetDoubleTapTracker(doubleTapTrackerRef.current);
        resetDoubleTapTracker(doubleTabTrackerRef.current);
        preTabActiveElementRef.current = null;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("mousedown", syncModifierFromPointer, true);
    window.addEventListener("pointerdown", syncModifierFromPointer, true);
    window.addEventListener("focusin", handleFocusIn, true);
    window.addEventListener("focus", handleBlur);
    window.addEventListener("blur", handleBlur);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("mousedown", syncModifierFromPointer, true);
      window.removeEventListener("pointerdown", syncModifierFromPointer, true);
      window.removeEventListener("focusin", handleFocusIn, true);
      window.removeEventListener("focus", handleBlur);
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const focusFullscreenRef = useRef<ReturnType<typeof createFocusFullscreen> | null>(null);
  useEffect(() => {
    if (window.edgeeverDesktop?.isAvailable) return;
    const fullscreen = createFocusFullscreen(document, () => {
      runWorkspaceViewTransition(() => setDesktopFocusMode(false));
    });
    focusFullscreenRef.current = fullscreen;
    return () => {
      focusFullscreenRef.current = null;
      fullscreen.dispose();
    };
  }, [setDesktopFocusMode]);

  useEffect(() => {
    if (!desktopFocusModeActive) focusFullscreenRef.current?.setEnabled(false);
  }, [desktopFocusModeActive]);

  const updateDesktopFocusMode = useCallback((enabled: boolean) => {
    focusFullscreenRef.current?.setEnabled(enabled);
    runWorkspaceViewTransition(() => {
      setDesktopFocusMode(enabled);
    });
  }, [setDesktopFocusMode]);

  const toggleDesktopFocusMode = useCallback(() => {
    updateDesktopFocusMode(!desktopFocusModeActive);
  }, [desktopFocusModeActive, updateDesktopFocusMode]);

  const handleWorkspaceBackRequest = useCallback(() => {
    if (appNoticeDialog) {
      setAppNoticeDialog(null);
      return true;
    }

    if (pendingCatalogTrustPluginIds.length > 0) {
      setPendingCatalogTrustPluginIds([]);
      return true;
    }

    if (notebookDeleteConfirmation) {
      if (!isDeletingNotebook) {
        setNotebookDeleteConfirmation(null);
      }
      return true;
    }

    if (notebookNameDialog) {
      if (!isSavingNotebookName) {
        setNotebookNameDialog(null);
      }
      return true;
    }

    if (memoDeleteConfirmation) {
      if (!isDeletingMemo) {
        setMemoDeleteConfirmation(null);
      }
      return true;
    }

    if (emptyTrashConfirmationOpen) {
      if (!isEmptyingTrash) {
        setEmptyTrashConfirmationOpen(false);
      }
      return true;
    }

    if (mobileNotebookPickerOpen) {
      setMobileNotebookPickerOpen(false);
      return true;
    }

    if (mobileListActionsOpen) {
      setMobileListActionsOpen(false);
      return true;
    }

    if (mobileMoveOpen) {
      setMobileMoveOpen(false);
      return true;
    }

    if (mobileMoreOpen) {
      setMobileMoreOpen(false);
      return true;
    }

    if (mobileSearchActive) {
      handleCancelMobileSearch();
      return true;
    }

    if (templatesOpen) {
      handleCloseTemplates();
      return true;
    }

    if (desktopFocusModeActive) {
      updateDesktopFocusMode(false);
      return true;
    }

    if (rightView === "settings") {
      handleCloseSettings();
      return true;
    }

    if (rightView === "plugins") {
      handleClosePluginMarketplace();
      return true;
    }

    if (rightView === "execution-center") {
      handleCloseExecutionCenter();
      return true;
    }

    if (rightView === "tags") {
      handleCloseAssets();
      return true;
    }

    if (rightView === "assets" || rightView === "plugin-panel") {
      handleCloseAssets();
      return true;
    }

    if (memoSelectionModeActive) {
      clearMemoSelection();
      return true;
    }

    if (visibleActivePane === "editor" && memoView === "quick" && selectedMemoId) {
      handleOpenQuickNotes();
      return true;
    }
    if (visibleActivePane === "editor" || visibleActivePane === "notebooks") {
      clearPendingCreatedMemo();
      setActivePane("memos");
      return true;
    }

    return false;
  }, [
    visibleActivePane,
    memoView,
    selectedMemoId,
    handleOpenQuickNotes,
    desktopFocusModeActive,
    appNoticeDialog,
    pendingCatalogTrustPluginIds,
    rightView,
    clearMemoSelection,
    clearPendingCreatedMemo,
    isSavingNotebookName,
    isDeletingMemo,
    isDeletingNotebook,
    emptyTrashConfirmationOpen,
    isEmptyingTrash,
    handleCloseAssets,
    handleCloseSettings,
    handleClosePluginMarketplace,
    handleCloseExecutionCenter,
    handleCloseTemplates,
    handleCancelMobileSearch,
    memoDeleteConfirmation,
    memoSelectionModeActive,
    mobileListActionsOpen,
    mobileNotebookPickerOpen,
    mobileMoveOpen,
    mobileMoreOpen,
    mobileSearchActive,
    notebookDeleteConfirmation,
    notebookNameDialog,
    setActivePane,
    setAppNoticeDialog,
    setEmptyTrashConfirmationOpen,
    setMemoDeleteConfirmation,
    setMobileListActionsOpen,
    setMobileMoreOpen,
    setMobileMoveOpen,
    setMobileNotebookPickerOpen,
    setNotebookDeleteConfirmation,
    setNotebookNameDialog,
    setPendingCatalogTrustPluginIds,
    templatesOpen,
    updateDesktopFocusMode,
  ]);

  useBrowserBackLayer(workspaceBackTargetActive, handleWorkspaceBackRequest);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isBackShortcut =
        event.key === "Escape" ||
        event.key === "BrowserBack" ||
        (!event.ctrlKey && !event.metaKey && event.altKey && event.key === "ArrowLeft");

      if (!isBackShortcut || event.defaultPrevented || isTextEntryTarget(event.target)) {
        return;
      }

      if (!handleWorkspaceBackRequest()) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleWorkspaceBackRequest]);

  useEffect(() => {
    const handleWorkspaceAction = (action: ShortcutAction, event: KeyboardEvent) => {
      if (action === "openQuickSwitcher") {
        event.preventDefault();
        if (event.repeat || event.isComposing) {
          return;
        }
        setQuickSwitcherMode("title");
        setQuickSwitcherQuery("");
        setQuickSwitcherOpen(true);
        return;
      }

      const targetElement = event.target instanceof Element ? event.target : null;
      const isEditorTextTarget = Boolean(targetElement?.closest(".ProseMirror, .edgeever-markdown-source-editor"));

      const modalDialogOpen = Boolean(
        appNoticeDialog ||
          pendingCatalogTrustPluginIds.length > 0 ||
          memoDeleteConfirmation ||
          emptyTrashConfirmationOpen ||
          mobileNotebookPickerOpen ||
          notebookDeleteConfirmation ||
          notebookNameDialog ||
          templatesOpen ||
          quickSwitcherOpen ||
          quickCaptureOpen,
      );

      const transientLayerOpen = Boolean(modalDialogOpen || rightView !== "editor");

      if (action === "openQuickCapture") {
        event.preventDefault();
        if (event.repeat || event.isComposing || modalDialogOpen) {
          return;
        }
        onOpenQuickCapture();
        return;
      }

      if (
        action === "openAiAssistant"
        || action === "saveAndSync"
        || action === "toggleReadingProtection"
        || action === "toggleEditorMode"
        || action === "toggleOutline"
        || action === "focusTitle"
        || action === "focusBody"
        || action === "openPreviousMemo"
        || action === "openNextMemo"
      ) {
        // These replace browser-level commands, so consume them throughout the
        // workspace even when the current editor cannot perform the action.
        event.preventDefault();

        if (event.repeat || event.isComposing || transientLayerOpen || !selectedMemoId || memoView === "trash") {
          return;
        }

        if (action === "openAiAssistant") {
          setNoteAiAssistantOpenToken((value) => value + 1);
        } else if (action === "saveAndSync") {
          setNoteSaveAndSyncToken((value) => value + 1);
        } else if (action === "toggleReadingProtection") {
          setNoteReadingProtectionToggleToken((value) => value + 1);
        } else if (action === "toggleEditorMode") {
          setNoteEditorModeToggleToken((value) => value + 1);
        } else if (action === "toggleOutline") {
          setNoteOutlineToggleToken((value) => value + 1);
        } else if (action === "focusTitle") {
          setNoteTitleFocusToken((value) => value + 1);
        } else if (action === "focusBody") {
          setNoteBodyFocusToken((value) => value + 1);
        } else {
          const targetMemoId = action === "openPreviousMemo" ? previousMemoId : nextMemoId;
          if (targetMemoId) {
            clearPendingCreatedMemo();
            setCreatedMemoEditId(null);
            setSelectedMemoId(targetMemoId);
          }
        }
        return;
      }

      if ((action === "focusSearch" || action === "focusReplace") && isTextEntryTarget(event.target) && !isEditorTextTarget
        && !(action === "focusSearch" && targetElement?.closest("[data-table-workspace]"))) {
        return;
      }

      if (transientLayerOpen) {
        return;
      }

      if (action === "toggleSidebar") {
        event.preventDefault();
        if (
          event.repeat
          || event.isComposing
          || !canToggleNotebookSidebar({ isDesktop, focusModeActive: desktopFocusModeActive })
        ) {
          return;
        }
        setNotebookSidebarCollapsed(!notebookSidebarCollapsed);
        return;
      }

      if (action === "focusSearch") {
        event.preventDefault();
        if (getSearchShortcutScope(selectedMemoId) === "memo-list") {
          clearMemoSelection();
          handleMobileSearch();
          return;
        }

        setNoteSearchFocusToken((value) => value + 1);
        return;
      }

      if (action === "focusGlobalSearch") {
        event.preventDefault();
        setQuickSwitcherMode("content");
        setQuickSwitcherQuery("");
        setQuickSwitcherOpen(true);
        return;
      }

      if (action === "focusReplace") {
        if (!selectedMemoId || memoView === "trash" || !isDesktopViewport()) {
          return;
        }

        event.preventDefault();
        setNoteReplaceFocusToken((value) => value + 1);
        return;
      }

      event.preventDefault();

      if (action === "createNotebook") {
        if (!isCreatingNotebook) {
          handleCreateNotebook(null);
        }
        return;
      }

      if (action === "createMemo" && canCreateMemo && !isCreatingMemo) {
        handleCreateMemo();
      }
    };

    const handleWorkspaceShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }

      const action = getShortcutActionForEvent(event, shortcutSettings);
      if (!action) {
        return;
      }

      handleWorkspaceAction(action, event);
    };

    const toDoubleTapEvent = (event: KeyboardEvent, type: "keydown" | "keyup") => ({
      type,
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      repeat: event.repeat,
      isComposing: event.isComposing,
      keyCode: event.keyCode,
      timeStamp: event.timeStamp,
    });

    const handleDoubleTapKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        resetDoubleTapTracker(doubleTapTrackerRef.current);
        return;
      }
      if (!getDoubleTapShortcutAction(shortcutSettings)) return;
      if (handleDoubleTapKeyboardEvent(doubleTapTrackerRef.current, toDoubleTapEvent(event, "keydown"))) {
        const action = getDoubleTapShortcutAction(shortcutSettings);
        if (action) handleWorkspaceAction(action, event);
      }
    };

    const handleDoubleTapKeyUp = (event: KeyboardEvent) => {
      handleDoubleTapKeyboardEvent(doubleTapTrackerRef.current, toDoubleTapEvent(event, "keyup"));
      handleDoubleTapKeyboardEvent(doubleTabTrackerRef.current, toDoubleTapEvent(event, "keyup"), {
        key: "Tab",
        intervalMs: QUICK_CAPTURE_DOUBLE_TAP_INTERVAL_MS,
      });
    };

    // Inputs, menus and the Markdown source editor all use Tab themselves, so a
    // Double Tab there would fight the control the user is typing in.
    const isIgnoredTabTarget = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest(
        "input, textarea, select, [role='menu'], [role='listbox'], [role='dialog'], .edgeever-markdown-source-editor, [data-mindmap-canvas], .smm-node-edit-wrap",
      ));

    // Code blocks, lists and tables indent or jump on Tab; the caret's block decides.
    const isSelectionInIndentedBlock = () => {
      const anchor = window.getSelection()?.focusNode ?? null;
      const element = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
      return Boolean(element?.closest("pre, code, li, td, th, table"));
    };

    const handleDoubleTabKeyDown = (event: KeyboardEvent) => {
      const tracker = doubleTabTrackerRef.current;
      if (event.key !== "Tab") {
        // Any other key restarts the count, exactly like Double Shift.
        preTabActiveElementRef.current = null;
        handleDoubleTapKeyboardEvent(tracker, toDoubleTapEvent(event, "keydown"), {
          key: "Tab",
          intervalMs: QUICK_CAPTURE_DOUBLE_TAP_INTERVAL_MS,
        });
        return;
      }

      if (getDoubleTapShortcutAction(shortcutSettings, normalizeShortcutKey(event.key)) !== "openQuickCapture") {
        return;
      }

      const blocked = quickCaptureOpen
        || appNoticeDialog
        || pendingCatalogTrustPluginIds.length > 0
        || memoDeleteConfirmation
        || emptyTrashConfirmationOpen
        || mobileNotebookPickerOpen
        || notebookDeleteConfirmation
        || notebookNameDialog
        || templatesOpen
        || quickSwitcherOpen;

      if (blocked || event.repeat || event.isComposing || event.keyCode === 229
        || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
        resetDoubleTapTracker(tracker);
        preTabActiveElementRef.current = null;
        return;
      }

      const hasPendingFirstTap = tracker.lastTapAt !== null
        && event.timeStamp - tracker.lastTapAt <= QUICK_CAPTURE_DOUBLE_TAP_INTERVAL_MS;
      const escapedFocusFromFirstTab = hasPendingFirstTap
        && event.target !== preTabActiveElementRef.current;
      const targetIgnored = isIgnoredTabTarget(event.target);

      if (targetIgnored && !escapedFocusFromFirstTab) {
        resetDoubleTapTracker(tracker);
        preTabActiveElementRef.current = null;
        return;
      }

      const editorElement = event.target instanceof Element ? event.target.closest(".ProseMirror") : null;
      if (editorElement && !escapedFocusFromFirstTab) {
        // The body only opens capture when the preference allows it.
        if (!readQuickCaptureDoubleTabInEditorPreference() || isSelectionInIndentedBlock()) {
          resetDoubleTapTracker(tracker);
          preTabActiveElementRef.current = null;
          return;
        }
      }

      if (!handleDoubleTapKeyboardEvent(tracker, toDoubleTapEvent(event, "keydown"), {
        key: "Tab",
        intervalMs: QUICK_CAPTURE_DOUBLE_TAP_INTERVAL_MS,
      })) {
        preTabActiveElementRef.current = event.target instanceof Element
          ? event.target
          : document.activeElement;
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      const previousActiveElement = preTabActiveElementRef.current;
      preTabActiveElementRef.current = null;
      if (escapedFocusFromFirstTab) {
        if (event.target instanceof HTMLElement) {
          event.target.blur();
        }
        if (
          previousActiveElement instanceof HTMLElement
          && previousActiveElement.isConnected
          && previousActiveElement !== event.target
        ) {
          previousActiveElement.focus({ preventScroll: true });
        }
      }
      if (editorElement && !escapedFocusFromFirstTab) {
        window.dispatchEvent(new Event(QUICK_CAPTURE_UNDO_FIRST_TAB_EVENT));
      }
      onOpenQuickCapture();
    };

    const handleEditorModeShortcutCapture = (event: KeyboardEvent) => {
      if (event.defaultPrevented || getShortcutActionForEvent(event, shortcutSettings) !== "toggleEditorMode") return;
      // Consume the configured mode shortcut before either editor handles it
      // (CodeMirror otherwise uses Mod-/ to comment out the current line).
      handleWorkspaceShortcut(event);
      if (event.defaultPrevented) event.stopPropagation();
    };

    window.addEventListener("keydown", handleEditorModeShortcutCapture, true);
    // Double Tab must win over the editor's own Tab before it inserts anything.
    window.addEventListener("keydown", handleDoubleTabKeyDown, true);
    window.addEventListener("keydown", handleWorkspaceShortcut);
    window.addEventListener("keydown", handleDoubleTapKeyDown);
    window.addEventListener("keyup", handleDoubleTapKeyUp);
    return () => {
      window.removeEventListener("keydown", handleEditorModeShortcutCapture, true);
      window.removeEventListener("keydown", handleDoubleTabKeyDown, true);
      window.removeEventListener("keydown", handleWorkspaceShortcut);
      window.removeEventListener("keydown", handleDoubleTapKeyDown);
      window.removeEventListener("keyup", handleDoubleTapKeyUp);
    };
  }, [
    rightView,
    appNoticeDialog,
    pendingCatalogTrustPluginIds,
    canCreateMemo,
    clearPendingCreatedMemo,
    clearMemoSelection,
    isCreatingNotebook,
    isCreatingMemo,
    handleCreateNotebook,
    handleCreateMemo,
    handleMobileSearch,
    shortcutSettings,
    isDesktop,
    desktopFocusModeActive,
    notebookSidebarCollapsed,
    setNotebookSidebarCollapsed,
    emptyTrashConfirmationOpen,
    memoDeleteConfirmation,
    memoView,
    mobileNotebookPickerOpen,
    notebookDeleteConfirmation,
    notebookNameDialog,
    nextMemoId,
    onOpenQuickCapture,
    previousMemoId,
    quickCaptureOpen,
    quickSwitcherOpen,
    selectedMemoId,
    setCreatedMemoEditId,
    setNoteAiAssistantOpenToken,
    setNoteBodyFocusToken,
    setNoteEditorModeToggleToken,
    setNoteOutlineToggleToken,
    setNoteReadingProtectionToggleToken,
    setNoteReplaceFocusToken,
    setNoteSaveAndSyncToken,
    setNoteSearchFocusToken,
    setNoteTitleFocusToken,
    setQuickSwitcherOpen,
    setQuickSwitcherQuery,
    setQuickSwitcherMode,
    setSelectedMemoId,
    templatesOpen,
  ]);

  return {
    multiSelectKeyDown,
    toggleDesktopFocusMode,
  };
}
