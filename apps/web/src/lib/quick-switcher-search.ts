import type { MemoSummary, TagSummary } from "@edgeever/shared";

export type QuickSwitcherLogicMode = "and" | "or";

export type QuickSwitcherQuery = {
  /** True while the query ends with a `#` tag fragment being typed. */
  isTagMode: boolean;
  /** Text after the `#`, used to fuzzy match tag names. */
  tagQuery: string;
  /** The plain keyword part that still belongs to the note search. */
  textQuery: string;
};

const TAG_FRAGMENT_PATTERN = /(?:^|\s)#([^#]*)$/;

/** Splits a raw switcher query into an optional tag fragment and the keyword part. */
export const parseQuickSwitcherQuery = (rawQuery: string): QuickSwitcherQuery => {
  const trimmed = rawQuery.trim();
  if (!trimmed) return { isTagMode: false, tagQuery: "", textQuery: "" };
  // A leading `#` keeps the whole remainder as the tag query, so tag names with spaces still match.
  if (trimmed.startsWith("#")) {
    return { isTagMode: true, tagQuery: trimmed.slice(1).trim(), textQuery: "" };
  }
  const fragment = TAG_FRAGMENT_PATTERN.exec(trimmed);
  if (fragment) {
    return { isTagMode: true, tagQuery: fragment[1].trim(), textQuery: trimmed.slice(0, fragment.index).trim() };
  }
  return { isTagMode: false, tagQuery: "", textQuery: trimmed };
};

/** Empty queries match every tag; otherwise substring matches beat in-order subsequence matches. */
export const fuzzyMatchTag = (tagName: string, query: string): boolean => {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  const haystack = tagName.toLocaleLowerCase();
  if (haystack.includes(needle)) return true;
  let cursor = 0;
  for (const char of needle) {
    cursor = haystack.indexOf(char, cursor);
    if (cursor < 0) return false;
    cursor += 1;
  }
  return true;
};

/** Tags to offer under the `#` fragment: already selected ones are hidden, best matches first. */
export const matchTags = (
  tags: TagSummary[],
  query: string,
  selectedTags: string[],
): TagSummary[] => {
  const needle = query.trim().toLocaleLowerCase();
  const selected = new Set(selectedTags.map((tag) => tag.toLocaleLowerCase()));
  return tags
    .filter((tag) => !selected.has(tag.name.toLocaleLowerCase()) && fuzzyMatchTag(tag.name, needle))
    .sort((left, right) => (
      Number(!left.name.toLocaleLowerCase().includes(needle))
      - Number(!right.name.toLocaleLowerCase().includes(needle))
      || right.memoCount - left.memoCount
      || left.name.localeCompare(right.name)
    ));
};

const uniqueById = (memos: MemoSummary[]) => {
  const seen = new Set<string>();
  return memos.filter((memo) => {
    if (seen.has(memo.id)) return false;
    seen.add(memo.id);
    return true;
  });
};

export type QuickSwitcherMemoFilter = {
  /** Notes already matched by the keyword search in the current `mode`. */
  textMemos: MemoSummary[];
  /** Notes returned for each selected tag; may repeat a note once per tag. */
  tagMemos?: MemoSummary[];
  selectedTags: string[];
  textQuery: string;
  logicMode: QuickSwitcherLogicMode;
};

/**
 * Combines keyword hits and tag hits. Without tags the keyword list passes through,
 * `and` requires every selected tag, `or` keeps keyword hits first and appends tag hits.
 */
export const filterQuickSwitcherMemos = ({
  textMemos,
  tagMemos = [],
  selectedTags,
  textQuery,
  logicMode,
}: QuickSwitcherMemoFilter): MemoSummary[] => {
  if (selectedTags.length === 0) return textMemos;

  const selected = selectedTags.map((tag) => tag.toLocaleLowerCase());
  const tagPool = uniqueById(tagMemos);
  const ownsTag = (memo: MemoSummary, tag: string) => memo.tags.some((own) => own.toLocaleLowerCase() === tag);
  const hasEveryTag = (memo: MemoSummary) => selected.every((tag) => ownsTag(memo, tag));
  const hasAnyTag = (memo: MemoSummary) => selected.some((tag) => ownsTag(memo, tag));

  if (logicMode === "and") {
    return (textQuery.trim() ? textMemos : tagPool).filter(hasEveryTag);
  }
  if (!textQuery.trim()) return tagPool.filter(hasAnyTag);

  const textMatched = new Set(textMemos.map((memo) => memo.id));
  return [...textMemos, ...tagPool.filter((memo) => hasAnyTag(memo) && !textMatched.has(memo.id))];
};
