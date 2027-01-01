import { useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useEditorTabs } from "@/lib/editor-tabs-store";
import { cn } from "@/lib/utils";

type EditorOpenTabsRailProps = {
  activeMemoId: string | null;
  onSelectTab: (memoId: string) => void;
  onCloseTab: (memoId: string) => void;
};

/**
 * Persistent list of open notes at the article's bottom-left, mirroring the
 * document outline on the right. Mounted once by the workspace surface and never
 * inside a kept-alive slot, so switching tabs keeps a single `[role="tablist"]`
 * and re-renders no `EditorPane`.
 */
export const EditorOpenTabsRail = ({ activeMemoId, onSelectTab, onCloseTab }: EditorOpenTabsRailProps) => {
  const { t } = useTranslation();
  const tabs = useEditorTabs();
  const [collapsed, setCollapsed] = useState(false);

  if (tabs.length === 0) return null;

  return (
    <div
      data-editor-open-tabs-rail=""
      className="pointer-events-auto absolute bottom-4 left-4 z-20 hidden flex-col lg:flex"
      style={{ width: "clamp(160px, 14.5%, 184px)" }}
    >
      <div className="rounded-lg border border-[var(--workspace-divider)] bg-[var(--workspace-editor)]/92 p-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] backdrop-blur-[2px]">
        <button
          type="button"
          className="flex w-full items-center gap-1 rounded-[6px] px-1 py-0.5 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 transition-colors hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((current) => !current)}
        >
          <span className="min-w-0 flex-1 truncate">{t("editor.tabsAria")}</span>
          <span className="shrink-0 tabular-nums text-slate-400">{tabs.length}</span>
          {collapsed ? (
            <ChevronUp className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
          )}
        </button>
        {collapsed ? null : (
          <div
            role="tablist"
            aria-orientation="vertical"
            aria-label={t("editor.tabsAria")}
            className="mt-1 max-h-[38vh] space-y-0.5 overflow-y-auto [scrollbar-width:thin]"
          >
            {tabs.map((tab) => {
              const active = tab.memoId === activeMemoId;
              return (
                <div key={tab.memoId} className="group relative">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-editor-tab={tab.memoId}
                    data-editor-tab-active={active ? "true" : undefined}
                    title={tab.title || undefined}
                    className={cn(
                      "relative flex min-h-7 w-full items-center rounded-[6px] py-1 pl-2 pr-1 text-left text-[12px] leading-5 transition-colors",
                      active
                        ? "bg-[var(--workspace-sidebar-selection)] font-medium text-slate-900 dark:text-slate-100"
                        : "text-slate-500 hover:bg-slate-200/45 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200",
                    )}
                    onClick={() => {
                      if (!active) onSelectTab(tab.memoId);
                    }}
                    onMouseDown={(event) => {
                      if (event.button !== 1) return;
                      event.preventDefault();
                      onCloseTab(tab.memoId);
                    }}
                  >
                    {active ? (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-1.5 left-0 top-1.5 w-[2px] rounded-full bg-slate-900 dark:bg-slate-100"
                      />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate pr-4">{tab.title || t("common.untitledMemo")}</span>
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
                      onCloseTab(tab.memoId);
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
