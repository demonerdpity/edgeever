import { useCallback, useState, useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  markdownToDoc,
  removeBookCitationFromMarkdown,
  type BookUnciteRequest,
} from "@edgeever/shared";
import { createLocalEditSession, requiresLocalEditSession } from "@/components/editor/editor-pane-helpers";
import { api } from "@/lib/api";
import { prefersChineseContent } from "@/lib/bilingual-content-locale";
import { getBookSplitState } from "@/lib/book-split-store";
import { putLocalMemo } from "@/lib/local-mirror";
import type { EdgeEverRepository } from "@/lib/repository";
import { MEMO_SYNC_ACKNOWLEDGED_EVENT } from "@/lib/sync-events";
import { memoDetailQueryKey } from "@/lib/workspace-memo-cache";

/**
 * The pending request outlives the pane that asked for it: confirming always
 * opens the book/note split first, which remounts the right column. Keeping it
 * in a tiny module store means the dialog survives that remount.
 */
let pendingUncite: BookUnciteRequest | null = null;
const pendingListeners = new Set<() => void>();

const updatePendingUncite = (next: BookUnciteRequest | null) => {
  pendingUncite = next;
  for (const listener of pendingListeners) listener();
};

const subscribePendingUncite = (listener: () => void) => {
  pendingListeners.add(listener);
  return () => {
    pendingListeners.delete(listener);
  };
};

const getPendingUncite = () => pendingUncite;
const getServerPendingUncite = () => null;

export interface UseBookUnciteFlowParams {
  repository: EdgeEverRepository;
  queryClient: QueryClient;
  localDataScope: string;
  /** Opens (or re-focuses) the book/note split on the cited passage. */
  openBookSplitForUncite: (bookId: string, memoId: string, loc: string | null) => void;
  onNotice?: (message: string) => void;
}

export function useBookUnciteFlow({
  repository,
  queryClient,
  localDataScope,
  openBookSplitForUncite,
  onNotice,
}: UseBookUnciteFlowParams) {
  const { i18n } = useTranslation();
  const preferZh = prefersChineseContent(i18n.resolvedLanguage ?? i18n.language);
  const pending = useSyncExternalStore(subscribePendingUncite, getPendingUncite, getServerPendingUncite);
  const [isUnciting, setIsUnciting] = useState(false);

  const requestUncite = useCallback((request: BookUnciteRequest) => {
    const split = getBookSplitState();
    const alreadyShowing = split.active
      && split.bookId === request.bookId
      && split.memoId === request.memoId;
    // Never remove a citation the user cannot see: the passage stays on the left
    // and the citing note on the right before anything changes.
    if (!alreadyShowing || request.loc) {
      openBookSplitForUncite(request.bookId, request.memoId, request.loc);
    }
    updatePendingUncite(request);
  }, [openBookSplitForUncite]);

  const cancelUncite = useCallback(() => {
    updatePendingUncite(null);
  }, []);

  const confirmUncite = useCallback(async () => {
    const request = pending;
    if (!request || isUnciting) return;
    setIsUnciting(true);
    try {
      const { memo } = await repository.getMemo(request.memoId, false);
      const { markdown, removed } = removeBookCitationFromMarkdown(memo.contentMarkdown, {
        bookId: request.bookId,
        loc: request.loc,
        quote: request.quote,
      });
      if (!removed) {
        onNotice?.(preferZh ? "没有找到这条引用，可能已被删除" : "That citation is no longer in the note");
        updatePendingUncite(null);
        return;
      }

      const editSession = requiresLocalEditSession(memo)
        ? createLocalEditSession(memo)
        : (await api.createMemoEditSession(memo.id)).editSession;
      const result = await repository.updateMemo(memo, {
        expectedRevision: memo.revision,
        expectedContentHash: memo.contentHash,
        editSessionId: editSession.id,
        title: memo.title ?? "",
        contentJson: markdownToDoc(markdown),
        contentMarkdown: markdown,
        tags: memo.tags,
      });
      await putLocalMemo(localDataScope, result.memo);
      queryClient.setQueryData(memoDetailQueryKey(request.memoId, "notebook"), { memo: result.memo });
      window.dispatchEvent(new CustomEvent(MEMO_SYNC_ACKNOWLEDGED_EVENT, { detail: result.memo }));
      await queryClient.invalidateQueries({ queryKey: ["book-backlinks", request.bookId] });
      await queryClient.invalidateQueries({ queryKey: ["memos"] });
      updatePendingUncite(null);
      onNotice?.(preferZh ? "已取消该条书籍引用" : "Citation removed from the note");
    } catch {
      onNotice?.(preferZh ? "取消引用失败，请稍后重试" : "Could not remove the citation, try again");
    } finally {
      setIsUnciting(false);
    }
  }, [isUnciting, localDataScope, onNotice, pending, preferZh, queryClient, repository]);

  return {
    pendingUncite: pending,
    isUnciting,
    requestUncite,
    cancelUncite,
    confirmUncite,
  };
}
