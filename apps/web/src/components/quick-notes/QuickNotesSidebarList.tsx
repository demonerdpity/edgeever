import { useMemo, useState } from "react";
import { LayoutGrid, PictureInPicture2, Pin, Plus, Search, Trash2, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DEFAULT_MEMO_TITLE, type MemoSummary } from "@edgeever/shared";
import { cn } from "@/lib/utils";

const ACTION_CLASS_NAME =
  "flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-slate-400 transition-colors hover:bg-[var(--workspace-hover)] hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300";

/** Strips the leading Markdown marks (#, >, *, `, list bullets) from one line. */
const stripMarkdown = (line: string) => line
  .replace(/^[\s>#*`~+-]+/, "")
  .replace(/[*`~]/g, "")
  .trim();

/** The first non-empty plain-text line: the title when it exists, else the excerpt. */
const firstPlainLine = (value: string | null | undefined) => {
  if (!value) return "";
  for (const line of value.split("\n")) {
    const plain = stripMarkdown(line);
    if (plain) return plain;
  }
  return "";
};

/**
 * The quick-notes column of the three-pane layout: one line per note in the
 * form `MM/DD HH:mm - first words`, so the list stays scannable beside the
 * board or an open quick note.
 */
export const QuickNotesSidebarList = ({
  memos,
  totalCount,
  isLoading,
  selectedMemoId,
  onOpenMemo,
  onShowBoard,
  onOpenQuickCapture,
  onFloat,
  onDelete,
}: {
  memos: MemoSummary[];
  totalCount: number;
  isLoading: boolean;
  selectedMemoId: string | null;
  onOpenMemo: (memoId: string) => void;
  onShowBoard: () => void;
  onOpenQuickCapture: () => void;
  onFloat: (memoId: string) => void;
  onDelete: (memo: MemoSummary) => void;
}) => {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const locale = i18n.resolvedLanguage ?? i18n.language;

  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }),
    [locale],
  );

  const orderedMemos = useMemo(() => {
    const byNewest = [...memos].sort((first, second) => second.createdAt.localeCompare(first.createdAt));
    const pinned = byNewest.filter((memo) => memo.isPinned);
    return pinned.length > 0 && pinned.length < byNewest.length
      ? [...pinned, ...byNewest.filter((memo) => !memo.isPinned)]
      : byNewest;
  }, [memos]);

  const visibleEntries = useMemo(() => {
    const entries = orderedMemos.map((memo) => {
      const title = memo.title?.trim() === DEFAULT_MEMO_TITLE ? "" : memo.title?.trim();
      const preview = firstPlainLine(title) || firstPlainLine(memo.excerpt) || t("quickNotes.untitledPreview");
      const created = new Date(memo.createdAt);
      return {
        memo,
        preview,
        stamp: Number.isNaN(created.getTime()) ? "" : timeFormat.format(created),
      };
    });
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return entries;
    return entries.filter((entry) => entry.preview.toLocaleLowerCase().includes(needle));
  }, [orderedMemos, query, t, timeFormat]);

  return (
    <div className="flex h-full min-h-0 flex-col" data-quick-notes-sidebar="true">
      <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-[var(--workspace-divider)] px-2.5">
        <Zap className="h-3.5 w-3.5 shrink-0 text-[var(--brand-green)]" aria-hidden="true" />
        <h2 className="min-w-0 truncate text-xs font-semibold text-slate-900">{t("quickNotes.title")}</h2>
        <span className="shrink-0 text-[11px] tabular-nums text-slate-400">{totalCount}</span>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            className={ACTION_CLASS_NAME}
            title={t("bookshelf.viewGrid")}
            aria-label={t("bookshelf.viewGrid")}
            onClick={onShowBoard}
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={ACTION_CLASS_NAME}
            title={t("quickNotes.newButton")}
            aria-label={t("quickNotes.newButton")}
            onClick={onOpenQuickCapture}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="shrink-0 px-2 pb-1.5 pt-2">
        <label className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("quickNotes.searchPlaceholder")}
            aria-label={t("quickNotes.searchPlaceholder")}
            className="h-7 w-full rounded-md border border-[var(--workspace-divider)] bg-card pl-7 pr-2 text-xs text-slate-800 outline-none transition-colors placeholder:text-slate-400 focus:border-[var(--brand-green-border)]"
          />
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {isLoading && memos.length === 0 ? (
          <p className="px-2 py-3 text-xs text-slate-500">{t("common.loading")}</p>
        ) : orderedMemos.length === 0 ? (
          <p className="px-2 py-3 text-xs text-slate-500">{t("quickNotes.emptyTitle")}</p>
        ) : visibleEntries.length === 0 ? (
          <p className="px-2 py-3 text-xs text-slate-500">{t("quickNotes.emptySearch")}</p>
        ) : (
          <div className="space-y-0.5">
            {visibleEntries.map(({ memo, preview, stamp }) => {
              const selected = memo.id === selectedMemoId;
              return (
                <div
                  key={memo.id}
                  data-quick-note-row={memo.id}
                  className={cn(
                    "group flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                    selected ? "edgeever-workspace-selection" : "hover:bg-[var(--workspace-hover)]",
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none"
                    onClick={() => onOpenMemo(memo.id)}
                  >
                    {memo.isPinned ? (
                      <Pin className="h-3 w-3 shrink-0 text-amber-500" aria-label={t("quickNotes.pin")} />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate text-xs leading-5">
                      {stamp ? <span className="tabular-nums text-slate-400">{stamp}</span> : null}
                      {stamp ? <span className="text-slate-400"> - </span> : null}
                      <span className={selected ? "font-medium text-slate-950" : "text-slate-800"}>{preview}</span>
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    <button
                      type="button"
                      className={ACTION_CLASS_NAME}
                      title={t("quickNotes.floatCard")}
                      aria-label={t("quickNotes.floatCard")}
                      onClick={() => onFloat(memo.id)}
                    >
                      <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={cn(ACTION_CLASS_NAME, "hover:text-rose-600")}
                      title={t("quickNotes.delete")}
                      aria-label={t("quickNotes.delete")}
                      onClick={() => onDelete(memo)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
