import { useEffect, useState, type ReactNode } from "react";
import { BookOpen, BookText, Trash2, UserRound, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AuthUser } from "@edgeever/shared";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarRailButton } from "@/components/notebook-pane/SidebarPrimitives";
import type { MemoView } from "@/lib/app-helpers";
import { resolveAvatarInitials, resolveSafeAvatarUrl } from "@/lib/avatar";

export const WORKSPACE_ACTIVITY_RAIL_WIDTH_PX = 44;

/**
 * Desktop-only 44px rail at the far left: one quiet strip for the three primary
 * destinations (notes, bookshelf, quick notes) and the two system ones (profile, trash).
 */
export const WorkspaceActivityRail = ({
  memoView,
  splitActive = false,
  user,
  updateNotice = false,
  onOpenNotes,
  onOpenBookshelf,
  onOpenQuickNotes,
  onOpenSettings,
  onOpenTrash,
}: {
  memoView: MemoView;
  splitActive?: boolean;
  user: AuthUser | null;
  updateNotice?: boolean;
  onOpenNotes: () => void;
  onOpenBookshelf: () => void;
  onOpenQuickNotes: () => void;
  onOpenSettings: () => void;
  onOpenTrash: () => void;
}) => {
  const { t } = useTranslation();
  const avatarUrl = resolveSafeAvatarUrl(user?.avatarUrl);
  const initials = resolveAvatarInitials(user, 1);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarUrl]);

  let profileIcon: ReactNode;
  if (avatarUrl && !avatarFailed) {
    profileIcon = (
      <img
        src={avatarUrl}
        alt={user?.displayName || user?.username || t("notebookPane.profile")}
        referrerPolicy="no-referrer"
        className="h-[18px] w-[18px] max-w-none shrink-0 rounded-full object-cover ring-1 ring-slate-900/10 dark:ring-white/15"
        onError={() => setAvatarFailed(true)}
      />
    );
  } else if (initials) {
    profileIcon = (
      <span
        aria-hidden="true"
        className="flex h-[18px] w-[18px] shrink-0 select-none items-center justify-center rounded-full bg-gradient-to-b from-[#f1f3f6] to-[#e4e8ee] text-[10px] font-semibold leading-none text-[#2a3037] ring-1 ring-slate-900/10 dark:from-[#3d444d] dark:to-[#2a3037] dark:text-slate-100 dark:ring-white/15"
      >
        {initials}
      </span>
    );
  } else {
    profileIcon = <UserRound className="h-4 w-4" />;
  }

  const notesActive = !splitActive && (memoView === "notebook" || memoView === "shared");
  const bookshelfActive = memoView === "bookshelf" && !splitActive;

  return (
    <aside
      data-workspace-activity-rail="true"
      className="hidden w-[44px] shrink-0 flex-col items-center border-r border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)] py-3 lg:flex"
    >
      <TooltipProvider delayDuration={0} skipDelayDuration={0}>
        <nav className="flex flex-col items-center gap-1" aria-label={t("notebookPane.entries")}>
          <SidebarRailButton
            active={notesActive}
            icon={<BookText className="h-4 w-4" />}
            label={t("quickNotes.notesNavLabel")}
            onClick={onOpenNotes}
          />
          <SidebarRailButton
            active={bookshelfActive}
            icon={<BookOpen className="h-4 w-4" />}
            label={t("bookshelf.navLabel")}
            onClick={onOpenBookshelf}
          />
          <SidebarRailButton
            active={!splitActive && memoView === "quick"}
            icon={<Zap className="h-4 w-4" />}
            label={t("quickNotes.navLabel")}
            onClick={onOpenQuickNotes}
          />
        </nav>

        <div className="mt-auto flex flex-col items-center gap-1 border-t border-[var(--workspace-divider)] pt-2">
          <SidebarRailButton
            icon={profileIcon}
            label={t("notebookPane.profile")}
            notice={updateNotice}
            onClick={onOpenSettings}
          />
          <SidebarRailButton
            active={memoView === "trash"}
            icon={<Trash2 className="h-4 w-4" />}
            label={t("notebookPane.trash")}
            onClick={onOpenTrash}
          />
        </div>
      </TooltipProvider>
    </aside>
  );
};
