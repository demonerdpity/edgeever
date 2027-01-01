import type { ReactNode } from "react";

/** Windows desktop paints its own caption, so the app owns the top 32px. */
export const hasCustomDesktopTitleBar = () =>
  typeof window !== "undefined"
  && Boolean(window.edgeeverDesktop?.isAvailable && window.edgeeverDesktop.hasCustomTitleBar);

// Mark the document before the first paint so the workspace can drop the
// frame padding the native title bar used to provide.
if (typeof document !== "undefined" && hasCustomDesktopTitleBar()) {
  document.documentElement.dataset.edgeeverCustomTitlebar = "true";
}

/** A draggable 32px bar that blends into the workspace canvas below it. */
export const DesktopWindowTitleBar = ({ label = "EdgeEver" }: { label?: string }) => {
  if (!hasCustomDesktopTitleBar()) return null;
  return (
    <div
      data-desktop-titlebar=""
      className="edgeever-desktop-titlebar flex h-8 w-full shrink-0 select-none items-center bg-[var(--workspace-canvas)] pl-3.5 pr-[144px] text-[11px] font-medium tracking-[0.01em] text-slate-500/85 dark:text-slate-400/85"
    >
      <span className="truncate">{label}</span>
    </div>
  );
};

/** The title bar above the app content, or the bare content elsewhere. */
export const DesktopWindowFrame = ({ label, children }: { label?: string; children: ReactNode }) => {
  if (!hasCustomDesktopTitleBar()) return <>{children}</>;
  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-canvas)]">
      <DesktopWindowTitleBar label={label} />
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">{children}</div>
    </div>
  );
};
