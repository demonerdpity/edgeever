import type { WheelEvent } from "react";
import { BookMarked, BookOpen, FileCode2, FileText, Palette, X, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { EditorViewMode } from "@/components/EditorToolbar";
import { MARKDOWN_THEME_PREFERENCES, useMarkdownTheme } from "@/components/ThemeProvider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatShortcutBinding, type ShortcutBinding } from "@/lib/app-helpers";
import { useEditorTabs, type EditorTab } from "@/lib/editor-tabs-store";
import { cn } from "@/lib/utils";
import { IconTooltip } from "./EditorPaneChrome";

export type EditorOpenTabsBarProps = {
  activeMemoId: string | null;
  activeTabId?: string | null;
  isActiveTab?: boolean;
  onSelectTab?: (memoId: string) => void;
  onCloseTab?: (memoId: string) => void;
  onSelectWorkspaceTab?: (tab: EditorTab) => void;
  onCloseWorkspaceTab?: (tab: EditorTab) => void;
  showModeControls?: boolean;
  borderPosition?: "top" | "bottom";
  markdownMode?: boolean;
  viewSwitchDisabled?: boolean;
  editorView?: EditorViewMode;
  onEditorViewChange?: (mode: EditorViewMode) => void;
  onMarkdownModeChange?: (markdown: boolean) => void;
  markdownModeShortcut?: ShortcutBinding;
};

const MODE_BUTTON_CLASS_NAME =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-slate-500 transition-colors hover:bg-[var(--workspace-hover)] hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 disabled:cursor-not-allowed disabled:opacity-40";

/**
 * Desktop row 2: the open notes as a Zed-style horizontal tab strip, with the
 * rich-text ⇄ Markdown switch pinned to its right edge.
 *
 * Kept-alive slots that are not on screen render an equal-height placeholder, so the
 * DOM keeps a single `[role="tablist"]` and switching tabs re-renders no strip.
 */
export const EditorOpenTabsBar = (props: EditorOpenTabsBarProps) => {
  if (props.isActiveTab === false) {
    return <div aria-hidden="true" className="h-9 shrink-0 border-t border-[var(--workspace-divider)]" />;
  }
  return <EditorOpenTabsBarContent {...props} />;
};

const EditorOpenTabsBarContent = ({
  activeMemoId,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onSelectWorkspaceTab,
  onCloseWorkspaceTab,
  showModeControls = true,
  borderPosition = "top",
  markdownMode = false,
  viewSwitchDisabled = false,
  editorView = "rich",
  onEditorViewChange,
  onMarkdownModeChange,
  markdownModeShortcut,
}: EditorOpenTabsBarProps) => {
  const { t } = useTranslation();
  const tabs = useEditorTabs();
  // The bookshelf home lives on the activity rail, so it never owns a strip tab.
  const visibleTabs = tabs.filter((tab) => tab.kind !== "bookshelf");
  const { markdownThemePreference, setMarkdownTheme } = useMarkdownTheme();

  const currentView: EditorViewMode = onEditorViewChange ? editorView : markdownMode ? "markdown" : "rich";
  const nextView: EditorViewMode = currentView === "rich" ? "markdown" : "rich";
  const nextViewLabel = t(nextView === "markdown" ? "editorToolbar.markdown" : "editorToolbar.richText");
  const shortcutLabel = markdownModeShortcut ? formatShortcutBinding(markdownModeShortcut) : null;
  const NextViewIcon = nextView === "markdown" ? FileCode2 : FileText;

  const modeControls = (
    <>
      {markdownMode ? (
        <DropdownMenu>
          <IconTooltip label={t("editorToolbar.markdownTheme")}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t("editorToolbar.markdownTheme")}
                onMouseDown={(event) => event.preventDefault()}
                className={MODE_BUTTON_CLASS_NAME}
              >
                <Palette className="h-4 w-4" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align="end" className="max-h-80 w-52 overflow-y-auto border border-slate-200 bg-card py-1 shadow-md">
            <DropdownMenuLabel className="text-xs text-slate-500">{t("editorToolbar.markdownTheme")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={markdownThemePreference}
              onValueChange={(value) => setMarkdownTheme(value as typeof markdownThemePreference)}
            >
              {MARKDOWN_THEME_PREFERENCES.map((theme) => (
                <DropdownMenuRadioItem key={theme} value={theme} className="text-xs leading-5">
                  {t(`settings.markdownThemes.${theme}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <IconTooltip label={shortcutLabel ? `${nextViewLabel} (${shortcutLabel})` : nextViewLabel}>
        <button
          type="button"
          aria-label={nextViewLabel}
          disabled={viewSwitchDisabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (onEditorViewChange) {
              onEditorViewChange(nextView);
              return;
            }
            onMarkdownModeChange?.(nextView === "markdown");
          }}
          className={MODE_BUTTON_CLASS_NAME}
        >
          <NextViewIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      </IconTooltip>
    </>
  );

  const borderClass = borderPosition === "bottom" ? "border-b" : "border-t";
  const hasTabHandlers = Boolean((onSelectWorkspaceTab && onCloseWorkspaceTab) || (onSelectTab && onCloseTab));

  // Standalone windows (note window, trash, shared read-only) have no tab list. Keep
  // row 2 empty there, but never trap Markdown source mode without a way back.
  if (!hasTabHandlers || visibleTabs.length === 0) {
    if (!markdownMode || !showModeControls) return null;
    return (
      <div className={cn("flex h-9 shrink-0 items-center justify-end border-[var(--workspace-divider)] bg-transparent px-3", borderClass)}>
        <div className="flex shrink-0 items-center gap-1">{modeControls}</div>
      </div>
    );
  }

  const resolvedActiveId = activeTabId !== undefined ? activeTabId : activeMemoId;

  const scrollTabsSideways = (event: WheelEvent<HTMLDivElement>) => {
    const strip = event.currentTarget;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    if (strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft += event.deltaY;
  };

  return (
    <div className={cn("flex h-9 shrink-0 items-center gap-2 border-[var(--workspace-divider)] bg-transparent px-3", borderClass)}>
      <div
        role="tablist"
        aria-orientation="horizontal"
        aria-label={t("editor.tabsAria")}
        onWheel={scrollTabsSideways}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {visibleTabs.map((tab) => {
          const tabKey = tab.tabId ?? tab.memoId;
          const active = tabKey === resolvedActiveId;
          const tabLabel = tab.title || (tab.kind === "bookshelf" ? t("bookshelf.navLabel") : t("common.untitledMemo"));
          const selectTab = () => {
            if (active) return;
            if (onSelectWorkspaceTab) {
              onSelectWorkspaceTab(tab);
              return;
            }
            onSelectTab?.(tab.memoId);
          };
          const closeTab = () => {
            if (onCloseWorkspaceTab) {
              onCloseWorkspaceTab(tab);
              return;
            }
            onCloseTab?.(tab.memoId);
          };
          return (
            <div
              key={tabKey}
              className={cn(
                "group relative flex h-7 shrink-0 items-center rounded-[6px] transition-colors",
                active
                  ? "bg-[var(--workspace-sidebar-selection)] font-medium text-slate-900"
                  : "text-slate-500 hover:bg-[var(--workspace-hover)] hover:text-slate-800",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                data-editor-tab={tabKey}
                data-editor-tab-active={active ? "true" : undefined}
                title={tabLabel || undefined}
                className="flex h-7 min-w-[84px] max-w-[190px] items-center gap-1 rounded-[6px] pl-2.5 pr-6 text-left text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
                onClick={selectTab}
                onMouseDown={(event) => {
                  if (event.button !== 1) return;
                  event.preventDefault();
                  closeTab();
                }}
              >
                {tab.kind === "bookshelf" ? (
                  <BookOpen
                    data-bookshelf-tab="true"
                    className="h-3 w-3 shrink-0 text-[var(--brand-green)]"
                    aria-hidden="true"
                  />
                ) : tab.kind === "book" ? (
                  <BookMarked
                    data-book-tab="true"
                    className="h-3 w-3 shrink-0 text-amber-700 dark:text-amber-400"
                    aria-hidden="true"
                  />
                ) : tab.isQuickNote ? (
                  <Zap
                    data-quick-note-tab="true"
                    className="h-3 w-3 shrink-0 text-[var(--brand-green)]"
                    aria-hidden="true"
                  />
                ) : null}
                <span className="min-w-0 truncate">{tabLabel}</span>
              </button>
              <button
                type="button"
                aria-label={t("editor.closeTab")}
                title={t("editor.closeTab")}
                className={cn(
                  "absolute right-1 top-1/2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-[4px] text-slate-400 transition-opacity hover:bg-slate-300/60 hover:text-slate-700 focus-visible:opacity-100",
                  active ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  closeTab();
                }}
                onMouseDown={(event) => event.stopPropagation()}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      {showModeControls ? (
        <div className="flex shrink-0 items-center gap-1 border-l border-[var(--workspace-divider)] pl-2">{modeControls}</div>
      ) : null}
    </div>
  );
};
