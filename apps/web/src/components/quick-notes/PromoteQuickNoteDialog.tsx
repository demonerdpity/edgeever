import { useEffect, useMemo, useState } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { FolderInput } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DEFAULT_MEMO_TITLE, type Notebook } from "@edgeever/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { buildNotebookTree, type NotebookNode } from "@/lib/utils";
import { updateMemoSummaryInLists } from "@/lib/memo-list-cache";
import { cacheMemoDetail, memoToSummary } from "@/lib/workspace-memo-cache";
import { updateEditorTabMeta } from "@/lib/editor-tabs-store";
import type { EdgeEverRepository } from "@/lib/repository";

const MAX_DEFAULT_TITLE_LENGTH = 40;

/** First meaningful line of the body, without Markdown markers, capped at 40 characters. */
export const deriveQuickNoteTitle = (contentMarkdown: string | null | undefined): string => {
  const line = (contentMarkdown ?? "")
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item.length > 0) ?? "";
  const cleaned = line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^([-*+]|\d+\.)\s+/, "")
    .replace(/[*_`>#]/g, "")
    .trim();
  return Array.from(cleaned).slice(0, MAX_DEFAULT_TITLE_LENGTH).join("");
};

const flattenNotebooks = (nodes: NotebookNode[], depth = 0): Array<{ notebook: NotebookNode; depth: number }> =>
  nodes.flatMap((node) => [{ notebook: node, depth }, ...flattenNotebooks(node.children, depth + 1)]);

const findInboxNotebookId = (notebooks: Notebook[]) =>
  notebooks.find((notebook) => notebook.id === "nb_inbox" || notebook.slug === "inbox" || notebook.name === "等待分类")?.id
  ?? null;

const notebookLabel = (notebook: NotebookNode, depth: number) => `${"　".repeat(depth)}${notebook.name}`;

export const PromoteQuickNoteDialog = ({
  memoId,
  repository,
  notebooks,
  queryClient,
  onClose,
  onPromoted,
}: {
  memoId: string | null;
  repository: EdgeEverRepository;
  notebooks: Notebook[];
  queryClient: QueryClient;
  onClose: () => void;
  onPromoted: (memoId: string) => void;
}) => {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [targetNotebookId, setTargetNotebookId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const detailQuery = useQuery({
    queryKey: ["quick-note-promote", memoId],
    queryFn: () => repository.getMemo(memoId as string),
    enabled: Boolean(memoId),
    networkMode: "offlineFirst",
  });

  const notebookOptions = useMemo(() => flattenNotebooks(buildNotebookTree(notebooks)), [notebooks]);

  // The dialog stays mounted between uses, so every quick note starts clean.
  useEffect(() => {
    setTitle("");
    setTitleTouched(false);
    setTargetNotebookId(null);
    setSubmitting(false);
  }, [memoId]);

  useEffect(() => {
    if (targetNotebookId || notebookOptions.length === 0) return;
    const inboxNotebookId = findInboxNotebookId(notebooks);
    const firstNonInbox = notebookOptions.find(({ notebook }) => notebook.id !== inboxNotebookId)?.notebook.id;
    setTargetNotebookId(firstNonInbox ?? inboxNotebookId ?? notebookOptions[0].notebook.id);
  }, [notebooks, notebookOptions, targetNotebookId]);

  useEffect(() => {
    if (titleTouched) return;
    const memo = detailQuery.data?.memo;
    if (!memo) return;
    const customTitle = memo.title?.trim();
    setTitle(
      customTitle && customTitle !== DEFAULT_MEMO_TITLE
        ? customTitle
        : deriveQuickNoteTitle(memo.contentMarkdown),
    );
  }, [detailQuery.data, titleTouched]);

  const handleConfirm = async () => {
    if (!memoId || !targetNotebookId || submitting) return;
    setSubmitting(true);
    try {
      // Promote what the server/local mirror holds now, not a stale board snapshot.
      const { memo } = await repository.getMemo(memoId);
      const nextTitle = title.trim() || DEFAULT_MEMO_TITLE;
      const { memo: promoted } = await repository.updateMemo(memo, {
        expectedRevision: memo.revision,
        expectedContentHash: memo.contentHash,
        editSessionId: `quick-promote:${memo.id}:${Date.now()}`,
        title: nextTitle,
        contentJson: memo.contentJson,
        contentMarkdown: memo.contentMarkdown,
        tags: memo.tags,
        notebookId: targetNotebookId,
        isQuickNote: false,
      });
      cacheMemoDetail(queryClient, promoted, "quick");
      cacheMemoDetail(queryClient, promoted, "notebook");
      updateMemoSummaryInLists(queryClient, memoToSummary(promoted));
      updateEditorTabMeta(promoted.id, {
        title: nextTitle,
        notebookId: targetNotebookId,
        isQuickNote: false,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["memos"] }),
        queryClient.invalidateQueries({ queryKey: ["notebooks"] }),
      ]);
      onPromoted(promoted.id);
      onClose();
    } catch (error) {
      console.error("Failed to promote quick note", error);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={Boolean(memoId)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md gap-0 border border-[var(--workspace-divider)] bg-card p-0">
        <DialogHeader className="border-b border-[var(--workspace-divider)] px-5 py-4 pr-10 text-left">
          <DialogTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FolderInput className="h-4 w-4 text-slate-500" aria-hidden="true" />
            {t("quickNotes.promoteTitle")}
          </DialogTitle>
          <DialogDescription className="mt-1 text-xs leading-relaxed text-slate-500">
            {t("quickNotes.promoteDescription")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 px-5 py-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">{t("quickNotes.promoteTitleLabel")}</span>
            <input
              value={title}
              onChange={(event) => {
                setTitleTouched(true);
                setTitle(event.target.value);
              }}
              placeholder={t("common.untitledMemo")}
              className="h-9 w-full rounded-lg border border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)] px-2.5 text-xs text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-[var(--brand-green-border)]"
              aria-label={t("quickNotes.promoteTitleLabel")}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">{t("quickNotes.promoteNotebookLabel")}</span>
            <Select
              value={targetNotebookId ?? undefined}
              onValueChange={(value) => setTargetNotebookId(value)}
            >
              <SelectTrigger className="h-9 bg-card text-xs" aria-label={t("quickNotes.promoteNotebookLabel")}>
                <SelectValue placeholder={t("notebookPane.notebooks")} />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {notebookOptions.map(({ notebook, depth }) => (
                  <SelectItem key={notebook.id} value={notebook.id} className="text-xs">
                    {notebookLabel(notebook, depth)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </div>

        <DialogFooter className="border-t border-[var(--workspace-divider)] px-5 py-3">
          <Button size="sm" variant="ghost" onClick={onClose} disabled={submitting}>
            {t("common.cancel")}
          </Button>
          <Button
            size="sm"
            onClick={() => void handleConfirm()}
            disabled={submitting || !targetNotebookId || !detailQuery.data}
          >
            {t("quickNotes.promoteConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
