import { Copy, FolderInput, PictureInPicture2, Pin, PinOff, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DEFAULT_MEMO_TITLE, type MemoSummary } from "@edgeever/shared";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";

const isSameDay = (first: Date, second: Date) =>
  first.getFullYear() === second.getFullYear()
  && first.getMonth() === second.getMonth()
  && first.getDate() === second.getDate();

/** Today shows the hour only; anything older stays unambiguous. */
const formatQuickNoteTime = (value: string, yesterdayLabel: string, locale: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  if (isSameDay(date, now)) return time;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(date, yesterday)) return `${yesterdayLabel} ${time}`;
  return new Intl.DateTimeFormat(locale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
};

const CARD_ACTION_CLASS_NAME =
  "flex h-6 w-6 items-center justify-center rounded-[6px] text-slate-400 transition-colors hover:bg-[var(--workspace-hover)] hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300";
const MENU_ITEM_CLASS_NAME = "gap-2";
const MENU_ICON_CLASS_NAME = "h-3.5 w-3.5 shrink-0 text-slate-400";

export const QuickNoteCard = ({
  memo,
  onOpenFull,
  onFloat,
  onPromote,
  onTogglePin,
  onCopy,
  onDelete,
}: {
  memo: MemoSummary;
  onOpenFull: (memo: MemoSummary) => void;
  onFloat: (memoId: string) => void;
  onPromote: (memo: MemoSummary) => void;
  onTogglePin: (memo: MemoSummary) => void;
  onCopy: (memo: MemoSummary) => void;
  onDelete: (memo: MemoSummary) => void;
}) => {
  const { t, i18n } = useTranslation();
  const customTitle = memo.title?.trim();
  const showTitle = Boolean(customTitle) && customTitle !== DEFAULT_MEMO_TITLE;
  const body = memo.excerpt?.trim();

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <article
          role="button"
          tabIndex={0}
          data-quick-note-card={memo.id}
          aria-label={showTitle ? customTitle : t("quickNotes.untitledPreview")}
          onClick={() => onOpenFull(memo)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            onOpenFull(memo);
          }}
          className="group flex cursor-pointer flex-col gap-2 rounded-xl border border-[var(--workspace-divider)] bg-card p-3.5 text-left transition-colors hover:border-[var(--brand-green-border)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 dark:bg-[var(--workspace-memo-list)]"
        >
          <div className="flex min-h-6 items-center gap-1.5">
            {memo.isPinned ? (
              <Pin className="h-3 w-3 shrink-0 rotate-45 text-amber-500" aria-label={t("quickNotes.pin")} />
            ) : null}
            <span className="min-w-0 flex-1 truncate text-[11px] font-medium tabular-nums text-slate-400">
              {formatQuickNoteTime(memo.createdAt, t("memoCard.yesterday"), i18n.resolvedLanguage ?? i18n.language)}
            </span>
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
              <button
                type="button"
                className={CARD_ACTION_CLASS_NAME}
                title={t("quickNotes.floatCard")}
                aria-label={t("quickNotes.floatCard")}
                onClick={(event) => {
                  event.stopPropagation();
                  onFloat(memo.id);
                }}
              >
                <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                className={cn(CARD_ACTION_CLASS_NAME, "hover:text-rose-600")}
                title={t("quickNotes.delete")}
                aria-label={t("quickNotes.delete")}
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete(memo);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {showTitle ? (
            <h3 className="line-clamp-1 text-[13px] font-semibold leading-5 text-slate-900">{customTitle}</h3>
          ) : null}

          {body ? (
            <p className="line-clamp-6 whitespace-pre-wrap break-words text-[13px] leading-[1.65] text-slate-700">
              {body}
            </p>
          ) : !showTitle ? (
            <p className="text-[13px] leading-[1.65] text-slate-400">{t("quickNotes.untitledPreview")}</p>
          ) : null}

          {memo.tags.length > 0 ? (
            <div className="mt-auto flex flex-wrap gap-1 pt-1">
              {memo.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex max-w-full items-center rounded-full bg-[var(--workspace-sidebar-selection)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-slate-500"
                >
                  <span className="truncate">#{tag}</span>
                </span>
              ))}
            </div>
          ) : null}
        </article>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-60">
        <ContextMenuItem className={MENU_ITEM_CLASS_NAME} onSelect={() => onFloat(memo.id)}>
          <PictureInPicture2 className={MENU_ICON_CLASS_NAME} aria-hidden="true" />
          {t("quickNotes.floatCard")}
        </ContextMenuItem>
        <ContextMenuItem className={MENU_ITEM_CLASS_NAME} onSelect={() => onPromote(memo)}>
          <FolderInput className={MENU_ICON_CLASS_NAME} aria-hidden="true" />
          {t("quickNotes.promoteToNote")}
        </ContextMenuItem>
        <ContextMenuItem className={MENU_ITEM_CLASS_NAME} onSelect={() => onTogglePin(memo)}>
          {memo.isPinned
            ? <PinOff className={MENU_ICON_CLASS_NAME} aria-hidden="true" />
            : <Pin className={MENU_ICON_CLASS_NAME} aria-hidden="true" />}
          {t(memo.isPinned ? "quickNotes.unpin" : "quickNotes.pin")}
        </ContextMenuItem>
        <ContextMenuItem className={MENU_ITEM_CLASS_NAME} onSelect={() => onCopy(memo)}>
          <Copy className={MENU_ICON_CLASS_NAME} aria-hidden="true" />
          {t("quickNotes.copyMarkdown")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          className={cn(MENU_ITEM_CLASS_NAME, "text-rose-600 focus:text-rose-700")}
          onSelect={() => onDelete(memo)}
        >
          <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {t("quickNotes.delete")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
};
