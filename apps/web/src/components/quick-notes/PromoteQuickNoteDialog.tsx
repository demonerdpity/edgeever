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
import { prefersChineseContent } from "@/lib/bilingual-content-locale";
import { updateMemoSummaryInLists } from "@/lib/memo-list-cache";
import { cacheMemoDetail, memoToSummary } from "@/lib/workspace-memo-cache";
import { updateEditorTabMeta } from "@/lib/editor-tabs-store";
import type { EdgeEverRepository } from "@/lib/repository";

const MAX_DEFAULT_TITLE_LENGTH = 40;
const STANDALONE_IMAGE_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/;
const BARE_URL_LINE_RE = /^<?https?:\/\/\S+>?$/i;
const HORIZONTAL_RULE_RE = /^([-*_])\1{2,}$/;

const cleanTitleLine = (line: string) =>
  line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^([-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/^>\s*/, "")
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/<?https?:\/\/\S+>?/gi, "")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** First meaningful line of the body, skipping bare images/links, capped at 40 characters. */
export const deriveQuickNoteTitle = (contentMarkdown: string | null | undefined): string => {
  let fallbackImageAlt = "";

  for (const rawLine of (contentMarkdown ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("```") || HORIZONTAL_RULE_RE.test(line)) {
      continue;
    }
    const imageMatch = line.match(STANDALONE_IMAGE_RE);
    if (imageMatch) {
      if (!fallbackImageAlt) {
        fallbackImageAlt = imageMatch[1].trim();
      }
      continue;
    }
    if (BARE_URL_LINE_RE.test(line)) {
      continue;
    }
    const cleaned = cleanTitleLine(line);
    if (cleaned) {
      return Array.from(cleaned).slice(0, MAX_DEFAULT_TITLE_LENGTH).join("");
    }
  }

  return Array.from(fallbackImageAlt).slice(0, MAX_DEFAULT_TITLE_LENGTH).join("");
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
  onFlushPendingSave,
  onClose,
  onPromoted,
}: {
  memoId: string | null;
  repository: EdgeEverRepository;
  notebooks: Notebook[];
  queryClient: QueryClient;
  onFlushPendingSave?: () => Promise<boolean>;
  onClose: () => void;
  onPromoted: (memoId: string, notebookId: string) => void;
}) => {
  const { t, i18n } = useTranslation();
  const preferZh = prefersChineseContent(i18n.resolvedLanguage ?? i18n.language);
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [targetNotebookId, setTargetNotebookId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
    setErrorMessage(null);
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
    if (!memoId || !targetNotebookId || submitting || !detailQuery.data) return;
    setErrorMessage(null);
    setSubmitting(true);
    try {
      if (onFlushPendingSave) {
        const flushed = await onFlushPendingSave();
        if (!flushed) {
          setErrorMessage(
            preferZh ? "当前未保存的修改尚未保存成功，请先重试。" : "Failed to save pending editor changes. Please retry.",
          );
          return;
        }
      }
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
      onPromoted(promoted.id, targetNotebookId);
      onClose();
    } catch (error) {
      console.error("Failed to promote quick note", error);
      setErrorMessage(
        error instanceof Error && error.message
          ? error.message
          : (preferZh ? "转为正式笔记失败，请稍后重试。" : "Failed to convert quick note. Please try again."),
      );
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

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleConfirm();
          }}
        >
          <div className="space-y-4 px-5 py-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">{t("quickNotes.promoteTitleLabel")}</span>
              <input
                value={title}
                onChange={(event) => {
                  setTitleTouched(true);
                  setErrorMessage(null);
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
                onValueChange={(value) => {
                  setErrorMessage(null);
                  setTargetNotebookId(value);
                }}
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

            {errorMessage ? (
              <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                {errorMessage}
              </p>
            ) : null}
          </div>

          <DialogFooter className="border-t border-[var(--workspace-divider)] px-5 py-3">
            <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={submitting}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting || !targetNotebookId || !detailQuery.data}
            >
              {t("quickNotes.promoteConfirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
