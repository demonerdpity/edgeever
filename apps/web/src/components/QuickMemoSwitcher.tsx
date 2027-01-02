import { useDeferredValue, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Hash, LoaderCircle, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MemoSummary, Notebook, TagSummary } from "@edgeever/shared";
import type { WorkspaceQuickSwitcherMode } from "@/lib/app-helpers";
import type { EdgeEverRepository } from "@/lib/repository";
import {
  filterQuickSwitcherMemos,
  matchTags,
  parseQuickSwitcherQuery,
  type QuickSwitcherLogicMode,
} from "@/lib/quick-switcher-search";
import { cn } from "@/lib/utils";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  COMMAND_ITEM_STRONG_SELECTED_CLASS_NAME,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

type QuickMemoSwitcherProps = {
  open: boolean;
  query: string;
  mode: WorkspaceQuickSwitcherMode;
  repository: EdgeEverRepository;
  shortcuts?: { title: string; content: string };
  onOpenChange: (open: boolean) => void;
  onQueryChange: (query: string) => void;
  onModeChange?: (mode: WorkspaceQuickSwitcherMode) => void;
  onOpenMemo: (memo: MemoSummary) => void;
};

const EMPTY_MEMOS: MemoSummary[] = [];
const EMPTY_TAGS: TagSummary[] = [];
const MODES: WorkspaceQuickSwitcherMode[] = ["title", "content"];
const LOGIC_MODES: QuickSwitcherLogicMode[] = ["and", "or"];

const buildNotebookPaths = (notebooks: Notebook[]) => {
  const byId = new Map(notebooks.map((notebook) => [notebook.id, notebook]));
  const paths = new Map<string, string>();
  const resolve = (notebook: Notebook, ancestors: Set<string>): string => {
    const cached = paths.get(notebook.id);
    if (cached) return cached;
    const parent = notebook.parentId && !ancestors.has(notebook.id) ? byId.get(notebook.parentId) : undefined;
    const path = parent
      ? `${resolve(parent, new Set(ancestors).add(notebook.id))} / ${notebook.name}`
      : notebook.name;
    paths.set(notebook.id, path);
    return path;
  };
  for (const notebook of notebooks) resolve(notebook, new Set());
  return paths;
};

const findHighlightRanges = (text: string, terms: string[]) => {
  const lower = text.toLocaleLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const term of terms) {
    const needle = term.toLocaleLowerCase();
    if (!needle) continue;
    let from = 0;
    while (from <= lower.length - needle.length) {
      const index = lower.indexOf(needle, from);
      if (index < 0) break;
      ranges.push([index, index + needle.length]);
      from = index + needle.length;
    }
  }
  ranges.sort((first, second) => first[0] - second[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
};

/** Highlights query terms with plain React nodes so no HTML is ever injected. */
const renderHighlightedText = (text: string, terms: string[]) => {
  const ranges = findHighlightRanges(text, terms);
  if (!ranges.length) return text;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(([start, end], index) => {
    if (start > cursor) nodes.push(text.slice(cursor, start));
    nodes.push(
      <mark key={index} className="edgeever-search-highlight px-0.5 text-inherit">
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  });
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
};

export const QuickMemoSwitcher = ({
  open,
  query,
  mode,
  repository,
  shortcuts,
  onOpenChange,
  onQueryChange,
  onModeChange,
  onOpenMemo,
}: QuickMemoSwitcherProps) => {
  const { t } = useTranslation();
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [logicMode, setLogicMode] = useState<QuickSwitcherLogicMode>("and");
  const [selectedValue, setSelectedValue] = useState("");
  const parsedQuery = useMemo(() => parseQuickSwitcherQuery(query), [query]);
  const deferredTextQuery = useDeferredValue(parsedQuery.textQuery);
  const hasTextQuery = deferredTextQuery.length > 0;
  // Tag-only browsing skips the keyword request, so the empty query is never searched.
  const searchesText = hasTextQuery || selectedTags.length === 0;
  const memoQuery = useQuery({
    queryKey: ["quick-memo-switcher", mode, deferredTextQuery, selectedTags.length > 0],
    queryFn: () => repository.listMemos({
      notebookId: null,
      q: deferredTextQuery,
      searchScope: mode,
      trash: false,
      filter: "all",
      sort: "updated-desc",
      offset: 0,
      limit: selectedTags.length > 0 ? 500 : 50,
    }),
    enabled: open && searchesText,
    staleTime: 15_000,
  });
  const memoQueryNotebooks = useQuery({
    queryKey: ["quick-memo-switcher-notebooks"],
    queryFn: async () => (await repository.listNotebooks()).notebooks,
    enabled: open && mode === "title",
    staleTime: 60_000,
  });
  const tagsQuery = useQuery({
    queryKey: ["quick-switcher-tags"],
    queryFn: async () => (await repository.listTags()).tags,
    enabled: open,
    staleTime: 60_000,
  });
  const tagMemosQuery = useQuery({
    queryKey: ["quick-memo-switcher-tags", selectedTags],
    queryFn: async () => {
      const pages = await Promise.all(selectedTags.map((tag) => repository.listMemos({
        notebookId: null,
        tag,
        searchScope: "all",
        trash: false,
        filter: "all",
        sort: "updated-desc",
        offset: 0,
        limit: 500,
      })));
      return pages.flatMap((page) => page.memos);
    },
    enabled: open && selectedTags.length > 0,
    staleTime: 15_000,
  });
  const memos = useMemo(() => filterQuickSwitcherMemos({
    textMemos: memoQuery.data?.memos ?? EMPTY_MEMOS,
    tagMemos: tagMemosQuery.data ?? EMPTY_MEMOS,
    selectedTags,
    textQuery: deferredTextQuery,
    logicMode,
  }), [memoQuery.data, tagMemosQuery.data, selectedTags, deferredTextQuery, logicMode]);
  const tagMatches = useMemo(
    () => matchTags(tagsQuery.data ?? EMPTY_TAGS, parsedQuery.tagQuery, selectedTags),
    [tagsQuery.data, parsedQuery.tagQuery, selectedTags],
  );
  const loading = parsedQuery.isTagMode
    ? tagsQuery.isPending
    : (selectedTags.length > 0 && tagMemosQuery.isPending)
      || (searchesText && (memoQuery.isPending || memoQuery.isFetching));
  const notebookPaths = useMemo(
    () => buildNotebookPaths(memoQueryNotebooks.data ?? []),
    [memoQueryNotebooks.data],
  );
  const highlightTerms = useMemo(
    () => [...new Set([deferredTextQuery, ...deferredTextQuery.split(/\s+/).filter(Boolean)])],
    [deferredTextQuery],
  );
  const optionValues = useMemo(
    () => (parsedQuery.isTagMode
      ? tagMatches.map((entry) => `tag:${entry.name}`)
      : memos.map((memo) => memo.id)),
    [parsedQuery.isTagMode, tagMatches, memos],
  );

  useEffect(() => {
    setSelectedValue((current) => (optionValues.includes(current) ? current : optionValues[0] ?? ""));
  }, [optionValues]);

  useEffect(() => {
    if (open) return;
    setSelectedTags([]);
    setLogicMode("and");
  }, [open]);

  const handleSelectTag = (tagName: string) => {
    setSelectedTags((current) => (current.includes(tagName) ? current : [...current, tagName]));
    // Drop the `#…` fragment so the input keeps only the keyword part and stays focused.
    onQueryChange(parsedQuery.textQuery);
  };

  const handleRemoveTag = (tagName: string) => {
    setSelectedTags((current) => current.filter((tag) => tag !== tagName));
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Backspace" || query.length > 0 || selectedTags.length === 0) return;
    event.preventDefault();
    setSelectedTags((current) => current.slice(0, -1));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[18%] block max-w-xl translate-y-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">{t("quickSwitcher.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("quickSwitcher.description")}</DialogDescription>
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-2">
          <div className="flex items-center gap-1">
            {MODES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={mode === option}
                onClick={() => onModeChange?.(option)}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  mode === option ? "bg-workspace-selection text-slate-950" : "text-slate-500 hover:bg-slate-100 hover:text-slate-700",
                )}
              >
                <span>{t(option === "title" ? "quickSwitcher.modeTitle" : "quickSwitcher.modeContent")}</span>
                {shortcuts?.[option] ? (
                  <span className={cn("font-mono text-[10px]", mode === option ? "text-slate-600" : "text-slate-400")}>
                    {shortcuts[option]}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-slate-200/90 p-0.5">
            {LOGIC_MODES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={logicMode === option}
                aria-label={t(option === "and" ? "quickSwitcher.matchAllTags" : "quickSwitcher.matchAnyTag")}
                onClick={() => setLogicMode(option)}
                className={cn(
                  "rounded px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide transition-colors",
                  logicMode === option
                    ? "bg-workspace-selection text-slate-950"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-700",
                )}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
        <Command shouldFilter={false} value={selectedValue} onValueChange={setSelectedValue}>
          <CommandInput
            autoFocus
            className="pr-9"
            placeholder={t(mode === "title" ? "quickSwitcher.placeholderTitle" : "quickSwitcher.placeholderContent")}
            value={query}
            onValueChange={onQueryChange}
            onKeyDown={handleInputKeyDown}
          />
          {selectedTags.length > 0 ? (
            <div
              role="group"
              aria-label={t("quickSwitcher.selectedTags")}
              className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-3 py-1.5"
            >
              {selectedTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  aria-label={t("quickSwitcher.removeTag", { tag })}
                  onClick={() => handleRemoveTag(tag)}
                  className="group inline-flex items-center gap-1 rounded-full border border-slate-200 bg-workspace-selection px-2 py-0.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/70"
                >
                  <span className="max-w-[10rem] truncate">#{tag}</span>
                  <X className="h-3 w-3 shrink-0 text-slate-400 group-hover:text-slate-700" aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : null}
          <CommandList className="max-h-[min(26rem,60dvh)] p-1.5">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500" role="status">
                <LoaderCircle className="h-4 w-4 animate-spin" />
                {t("quickSwitcher.loading")}
              </div>
            ) : parsedQuery.isTagMode ? (
              <>
                <CommandEmpty>{t("quickSwitcher.tagEmpty")}</CommandEmpty>
                <CommandGroup heading={t("quickSwitcher.tagSuggestions")}>
                  {tagMatches.map((entry) => (
                    <CommandItem
                      key={entry.name}
                      className={COMMAND_ITEM_STRONG_SELECTED_CLASS_NAME}
                      value={`tag:${entry.name}`}
                      onSelect={() => handleSelectTag(entry.name)}
                    >
                      <Hash className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate font-medium text-slate-900">
                        {renderHighlightedText(entry.name, [parsedQuery.tagQuery])}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-slate-400">{entry.memoCount}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            ) : (
              <>
                <CommandEmpty>{t("quickSwitcher.empty")}</CommandEmpty>
                <CommandGroup heading={hasTextQuery || selectedTags.length > 0 ? t("quickSwitcher.results") : t("quickSwitcher.recent")}>
                  {memos.map((memo) => {
                    const notebookPath = mode === "title" ? notebookPaths.get(memo.notebookId) : undefined;
                    const snippet = mode === "content" ? memo.searchSnippet || memo.excerpt : "";
                    return (
                      <CommandItem
                        key={memo.id}
                        className={COMMAND_ITEM_STRONG_SELECTED_CLASS_NAME}
                        value={memo.id}
                        onSelect={() => onOpenMemo(memo)}
                      >
                        <FileText className="h-4 w-4 shrink-0 text-slate-500" />
                        <div className="min-w-0 flex-1 py-0.5">
                          <div className="truncate font-medium text-slate-900">{memo.title}</div>
                          {notebookPath ? (
                            <div className="mt-0.5 truncate text-xs text-slate-500">{notebookPath}</div>
                          ) : null}
                          {snippet ? (
                            <div className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                              {renderHighlightedText(snippet, highlightTerms)}
                            </div>
                          ) : null}
                        </div>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </>
            )}
          </CommandList>
          <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-xs text-slate-400">
            <span className="shrink-0">{t("quickSwitcher.openHint")}</span>
            <span className="min-w-0 truncate">{t("quickSwitcher.tagHint")}</span>
            <span className="shrink-0">{t("quickSwitcher.closeHint")}</span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
};
