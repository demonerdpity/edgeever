import { useTranslation } from "react-i18next";
import { AppConfirmDialog } from "@/components/dialogs/ConfirmDialogs";
import type { BookUnciteRequest } from "@/lib/books/book-annotation-styles";
import { prefersChineseContent } from "@/lib/bilingual-content-locale";

const EXCERPT_LENGTH = 120;

const toExcerpt = (quote: string): string => {
  const text = quote.replace(/\s+/g, " ").trim();
  return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH)}…` : text;
};

export interface BookUnciteConfirmDialogProps {
  request: BookUnciteRequest | null;
  isPending?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const BookUnciteConfirmDialog = ({
  request,
  isPending = false,
  onCancel,
  onConfirm,
}: BookUnciteConfirmDialogProps) => {
  const { i18n } = useTranslation();
  const preferZh = prefersChineseContent(i18n.resolvedLanguage ?? i18n.language);
  if (!request) return null;

  const noteTitle = request.memoTitle?.trim() || (preferZh ? "当前笔记" : "this note");
  const quote = toExcerpt(request.quote);
  const description = [
    quote ? `“${quote}”` : "",
    preferZh
      ? `取消后将从右侧笔记《${noteTitle}》中移除这条书籍引用，左侧书内的引用下划线也会一并去掉。`
      : `This removes the citation from “${noteTitle}” and clears the citation underline in the book.`,
  ].filter(Boolean).join(" ");

  return (
    <AppConfirmDialog
      title={preferZh ? "取消这条引用？" : "Remove this citation?"}
      description={description}
      confirmLabel={preferZh ? "取消引用" : "Remove citation"}
      tone="danger"
      isWorking={isPending}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
};
