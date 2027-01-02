import { useMemo, useState } from "react";
import { Plus, Search, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MemoSummary } from "@edgeever/shared";
import { cn } from "@/lib/utils";
import { QuickNoteCard } from "./QuickNoteCard";

type QuickNotesBoardProps = {
  memos: MemoSummary[];
  totalCount: number;
  isLoading: boolean;
  onOpenFull: (memo: MemoSummary) => void;
  onFloat: (memoId: string) => void;
  onPromote: (memo: MemoSummary) => void;
  onTogglePin: (memo: MemoSummary) => void;
  onCopy: (memo: MemoSummary) => void;
  onDelete: (memo: MemoSummary) => void;
  /** Stage three replaces this with the capture dialog; it already creates a note today. */
  onOpenQuickCapture: () => void;
};

/**
 * The quick-notes time stream: every quick note as a warm paper card, pinned
 * first, then newest first, with an in-place filter that never touches the
 * workspace search box.
 */
export const QuickNotesBoard = ({
  memos,
  totalCount,
  isLoading,
  onOpenFull,
  onFloat,
  onPromote,
  onTogglePin,
  onCopy,
  onDelete,
  onOpenQuickCapture,
}: QuickNotesBoardProps) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(60);

  const orderedMemos = useMemo(() => {
    const byNewest = [...memos].sort((first, second) => second.createdAt.localeCompare(first.createdAt));
    const pinned = byNewest.filter((memo) => memo.isPinned);
    return pinned.length > 0 && pinned.length < byNewest.length
      ? [...pinned, ...byNewest.filter((memo) => !memo.isPinned)]
      : byNewest;
  }, [memos]);

  const visibleMemos = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return orderedMemos;
    return orderedMemos.filter((memo) =>
      (memo.title ?? "").toLocaleLowerCase().includes(needle)
      || memo.excerpt.toLocaleLowerCase().includes(needle)
      || memo.tags.some((tag) => tag.toLocaleLowerCase().includes(needle)),
    );
  }, [orderedMemos, query]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-editor)]" data-quick-notes-board="true">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--workspace-divider)] px-5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Zap className="h-4 w-4 shrink-0 text-[var(--brand-green)]" aria-hidden="true" />
          <h1 className="truncate text-sm font-semibold text-slate-900">{t("quickNotes.title")}</h1>
          <span className="shrink-0 text-xs tabular-nums text-slate-400">
            {t("quickNotes.count", { count: totalCount })}
          </span>
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
          <label className="relative flex min-w-0 flex-1 items-center sm:max-w-64">
            <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setShown(60);
              }}
              placeholder={t("quickNotes.searchPlaceholder")}
              aria-label={t("quickNotes.searchPlaceholder")}
              className="h-8 w-full rounded-lg border border-[var(--workspace-divider)] bg-card pl-7 pr-2 text-xs text-slate-800 outline-none transition-colors placeholder:text-slate-400 focus:border-[var(--brand-green-border)]"
            />
          </label>
          <button
            type="button"
            onClick={onOpenQuickCapture}
            className="edgeever-create-memo-icon flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold shadow-[0_4px_10px_rgb(var(--edgeever-theme-create-memo-button-rgb,var(--brand-green-rgb))/0.22)] transition-transform duration-150 hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {t("quickNotes.newButton")}
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {isLoading && memos.length === 0 ? (
          <p className="px-1 py-6 text-xs text-slate-400">{t("common.loading")}</p>
        ) : orderedMemos.length === 0 ? (
          <div className="mx-auto mt-10 max-w-sm rounded-xl border border-dashed border-[var(--workspace-divider)] px-6 py-10 text-center">
            <Zap className="mx-auto h-5 w-5 text-[var(--brand-green)]" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-slate-800">{t("quickNotes.emptyTitle")}</p>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{t("quickNotes.emptyHint")}</p>
          </div>
        ) : visibleMemos.length === 0 ? (
          <p className="px-1 py-6 text-xs text-slate-400">{t("quickNotes.emptySearch")}</p>
        ) : (
          <div className={cn("grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3")}>
            {visibleMemos.slice(0, shown).map((memo) => (
              <QuickNoteCard
                key={memo.id}
                memo={memo}
                onOpenFull={onOpenFull}
                onFloat={onFloat}
                onPromote={onPromote}
                onTogglePin={onTogglePin}
                onCopy={onCopy}
                onDelete={onDelete}
              />
            ))}
            {visibleMemos.length > shown && (
              <button type="button" className="col-span-full py-3 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => setShown((count) => count + 60)}>
                {t("sharing.loadMore")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
