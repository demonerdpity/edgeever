import type { ReactNode } from "react";
import type { BookUnciteRequest, MemoDetail, Notebook, ResolvedNoteProse } from "@edgeever/shared";
import type { DesktopFocusWidth, MemoDocumentActionRequest, ShortcutSettings } from "@/lib/app-helpers";
import type { EditorTab } from "@/lib/editor-tabs-store";
import type { EdgeEverPluginHost } from "@/lib/plugins/plugin-host";
import type { EdgeEverRepository } from "@/lib/repository";
import type { NoteLinkHintPosition } from "./EditorPaneChrome";

/** The floating actions shown while the pointer rests on an `edgeever-book://` link. */
export type BookLinkActionTarget = {
  position: NoteLinkHintPosition;
  bookId: string;
  loc: string | null;
  memoId: string;
  memoTitle?: string;
  quote: string;
};

export type EditorPaneProps = {
  onCreatePoster?: (memo: MemoDetail, text: string) => Promise<void>;
  memo: MemoDetail | null;
  repository: EdgeEverRepository;
  /** `instance|user` scope of this device's local data; keeps unapplied AI drafts (#652 PR B). */
  localDataScope: string;
  desktopFocusMode: boolean;
  onToggleDesktopFocusMode: () => void;
  desktopFocusWidth?: DesktopFocusWidth;
  onChangeDesktopFocusWidth?: (width: DesktopFocusWidth) => void;
  noteProse: ResolvedNoteProse;
  mobileDefaultEditMemoId: string | null;
  pendingInsertFiles?: { memoId: string; files: File[] } | null;
  onPendingInsertFilesConsumed?: () => void;
  preserveUnsavedContentFromMemoId?: string | null;
  saveBlocked?: boolean;
  isTrashView: boolean;
  notebooks: Notebook[];
  isLoading: boolean;
  contentSearchQuery?: string;
  imageCompressionEnabled: boolean;
  onBackToList: () => void;
  onSaved: (memo: MemoDetail) => Promise<void>;
  onDeleted: (memoId: string) => Promise<void>;
  onPermanentDeleted: (memoId: string) => Promise<void>;
  onRestored: (memoId: string) => Promise<void>;
  onMobileDefaultEditConsumed: () => void;
  onSaveAsTemplate: (memo: MemoDetail, name: string) => Promise<void>;
  onDuplicateMemo?: (memo: MemoDetail) => void;
  /** Desktop only: move this note to its own window. */
  onOpenInNewWindow?: (memoId: string) => void;
  /** Receives a function that saves pending edits and reports whether nothing is left unsaved. */
  onRegisterPendingSave?: (save: (() => Promise<boolean>) | null) => void;
  searchFocusToken: number;
  replaceFocusToken: number;
  aiAssistantOpenToken: number;
  saveAndSyncToken: number;
  readingProtectionToggleToken: number;
  editorModeToggleToken: number;
  outlineToggleToken: number;
  titleFocusToken?: number;
  bodyFocusToken?: number;
  shortcutSettings: ShortcutSettings;
  onSyncRequested: () => Promise<void>;
  documentActionRequest?: MemoDocumentActionRequest | null;
  onDocumentActionConsumed?: (requestId: number) => void;
  selectionActionBar?: ReactNode;
  rowTableLink?: { title: string; onOpen: () => void } | null;
  onOpenMemo?: (memoId: string, options?: { heading?: string | null }) => void;
  onOpenBookLink?: (bookId: string, loc: string | null) => void;
  /** Asks the workspace to open the book/note split and confirm dropping this citation. */
  onRequestUnciteBookLink?: (payload: BookUnciteRequest) => void;
  onOpenAiPrompts?: () => void;
  companionAvailable?: boolean;
  beforeCompanionApply?: () => Promise<void>;
  onCompanionNotesChanged?: () => Promise<void>;
  onOpenCompanionNote?: (id: string, notebookId: string, options?: { search?: string; heading?: string | null }) => void;
  pluginHost: EdgeEverPluginHost;
  pluginNavigationRequest?: { id: number; noteId: string; search?: string; heading?: string | null } | null;
  onOpenExecutionCenter: () => void;
  /** Quick notes only: open the "turn into a note" dialog. */
  onPromoteQuickNote?: (memoId: string) => void;
  /** Quick notes only: float the note as a sticky reference card. */
  onFloatQuickNote?: (memoId: string) => void;
  /** Switches the editor to a note that already has an open tab. */
  onSelectTabMemo?: (memoId: string) => void;
  /** Closes a note tab; the caller decides whether to switch to the next tab. */
  onCloseTabMemo?: (memoId: string) => void;
  /** Unified workspace tab handlers (note / bookshelf / book). */
  activeWorkspaceTabId?: string | null;
  onSelectWorkspaceTab?: (tab: EditorTab) => void;
  onCloseWorkspaceTab?: (tab: EditorTab) => void;
  demoMode?: boolean;
  /** `false` for a kept-alive tab slot that is hidden behind another tab. */
  isActiveTab?: boolean;
  /** When true (e.g. book split view), starts the outline collapsed in local state without writing global storage. */
  outlineDefaultCollapsed?: boolean;
  /** When true (e.g. right column of book split view), renders a compact single-row metadata bar without duplicate title/focus-mode chrome. */
  embeddedInSplit?: boolean;
  readOnly?: boolean;
  sharedOwnerLabel?: string | null;
  sharedNotebookName?: string | null;
};

export type RichEditorPaneProps = EditorPaneProps & {
  onRequestMobileNativeEdit?: () => void;
};
