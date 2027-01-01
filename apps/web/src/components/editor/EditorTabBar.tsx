import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useEditorTabs, useIsEditorTabActive } from "@/lib/editor-tabs-store";
import { cn } from "@/lib/utils";

type EditorTabBarProps = {
  activeMemoId: string | null;
  onSelectTab?: (memoId: string) => void;
  onCloseTab?: (memoId: string) => void;
};

/**
 * Only the currently visible kept-alive slot mounts the tablist, so the DOM
 * keeps a single `[role="tablist"]` and hidden slots do zero React work on switch.
 */
export const EditorTabBar = (props: EditorTabBarProps) => {
  const isSlotActive = useIsEditorTabActive(props.activeMemoId);
  if (!isSlotActive) return null;
  return <EditorTabBarContent {...props} />;
};

/**
 * Desktop-only note tabs shown on the right side of the editor toolbar row
 * (or on their own slim row when the toolbar is collapsed). Warm paper style:
 * the active tab lifts off the row, inactive tabs stay quiet until hover.
 */
const EditorTabBarContent = ({
  activeMemoId,
  onSelectTab,
  onCloseTab,
}: EditorTabBarProps) => {
  const { t } = useTranslation();
  const tabs = useEditorTabs();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  // Vertical wheel scrolls the strip sideways, like a code editor tab bar.
  useEffect(() => {
    if (!scroller) return;
    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || scroller.scrollWidth <= scroller.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      scroller.scrollLeft += event.deltaY;
    };
    scroller.addEventListener("wheel", handleWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", handleWheel);
  }, [scroller]);

  // Keep the active tab visible without forcing a synchronous layout during commit.
  useEffect(() => {
    if (!scroller) return;
    const frame = requestAnimationFrame(() => {
      const activeTab = scroller.querySelector<HTMLElement>('[data-editor-tab-active="true"]');
      if (!activeTab) return;
      const tabRect = activeTab.getBoundingClientRect();
      const stripRect = scroller.getBoundingClientRect();
      if (tabRect.left < stripRect.left) scroller.scrollLeft -= stripRect.left - tabRect.left + 4;
      else if (tabRect.right > stripRect.right) scroller.scrollLeft += tabRect.right - stripRect.right + 4;
    });
    return () => cancelAnimationFrame(frame);
  }, [scroller, activeMemoId, tabs]);

  if (tabs.length === 0) return null;

  return (
    <div
      ref={setScroller}
      role="tablist"
      aria-label={t("editor.tabsAria")}
      className="hidden h-[26px] min-w-0 flex-1 items-center gap-1 self-center overflow-x-auto [scrollbar-width:none] lg:flex [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((tab) => {
        const active = tab.memoId === activeMemoId;
        return (
          <div
            key={tab.memoId}
            className={cn(
              "group flex h-[26px] max-w-[168px] min-w-0 shrink-0 items-center rounded-[6px] text-[12px] transition-colors",
              active
                ? "border border-[var(--workspace-divider)] bg-[var(--workspace-editor)] font-medium text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                : "border border-transparent text-slate-500 hover:bg-slate-200/50 hover:text-slate-800",
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              data-editor-tab={tab.memoId}
              data-editor-tab-active={active ? "true" : undefined}
              title={tab.title || undefined}
              className="min-w-0 flex-1 truncate bg-transparent py-0 pl-2.5 pr-1 text-left outline-none focus-visible:underline"
              onClick={() => {
                if (!active) onSelectTab?.(tab.memoId);
              }}
              onMouseDown={(event) => {
                if (event.button !== 1) return;
                event.preventDefault();
                onCloseTab?.(tab.memoId);
              }}
            >
              {tab.title || t("common.untitledMemo")}
            </button>
            <button
              type="button"
              aria-label={t("editor.closeTab")}
              title={t("editor.closeTab")}
              className={cn(
                "mr-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-slate-400 transition-opacity hover:bg-slate-300/60 hover:text-slate-700 focus-visible:opacity-100",
                active ? "opacity-100" : "opacity-0 group-hover:opacity-100",
              )}
              onClick={(event) => {
                event.stopPropagation();
                onCloseTab?.(tab.memoId);
              }}
              onMouseDown={(event) => event.stopPropagation()}
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
