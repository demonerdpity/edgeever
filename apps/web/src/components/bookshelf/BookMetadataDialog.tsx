import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen, ImagePlus, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BOOK_READING_STATUSES, type BookReadingStatus, type BookRecord } from "@edgeever/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { AuthenticatedImage } from "./AuthenticatedImage";

export type BookMetadataDialogProps = {
  book: BookRecord | null;
  collections?: string[];
  onClose: () => void;
  onUpdated?: (book: BookRecord) => void;
};

const STATUS_I18N_KEY: Record<BookReadingStatus, string> = {
  reading: "bookshelf.statusReading",
  want: "bookshelf.statusWant",
  finished: "bookshelf.statusFinished",
};

const formatFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
};

const getErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message.trim() ? error.message : fallback;

/**
 * Edits catalog metadata and cover art for a shelf book without altering the
 * underlying imported EPUB/PDF/TXT file.
 */
export const BookMetadataDialog = ({
  book,
  collections = [],
  onClose,
  onUpdated,
}: BookMetadataDialogProps) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const collectionListId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [collectionName, setCollectionName] = useState("");
  const [status, setStatus] = useState<BookReadingStatus>("reading");
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!book) {
      setCoverFile(null);
      setError(null);
      setSaving(false);
      return;
    }
    setTitle(book.title);
    setAuthor(book.author);
    setCollectionName(book.collectionName);
    setStatus(book.status);
    setCoverFile(null);
    setCoverFailed(false);
    setError(null);
    setSaving(false);
  }, [book]);

  useEffect(() => {
    if (!coverFile) {
      setCoverPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(coverFile);
    setCoverPreviewUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [coverFile]);

  const existingCoverSrc =
    book && book.coverUrl && !coverFailed
      ? `${api.getBookCoverUrl(book.id)}?v=${encodeURIComponent(book.updatedAt)}`
      : null;
  const activeCoverSrc = coverPreviewUrl ?? existingCoverSrc;
  const trimmedTitle = title.trim();

  const handleCoverPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!file) return;
    setCoverFile(file);
    setCoverFailed(false);
    setError(null);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!book || saving || !trimmedTitle) return;

    setSaving(true);
    setError(null);
    try {
      let latestBook = book;
      if (coverFile) {
        const coverResult = await api.uploadBookCover(book.id, coverFile);
        latestBook = coverResult.book;
      }

      const updateResult = await api.updateBook(book.id, {
        title: trimmedTitle,
        author: author.trim(),
        collectionName: collectionName.trim(),
        status,
      });
      latestBook = updateResult.book;

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books"] }),
        queryClient.invalidateQueries({ queryKey: ["book", book.id] }),
      ]);
      onUpdated?.(latestBook);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, t("bookshelf.loadFailed")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(book)} onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-w-lg gap-0 overflow-hidden rounded-xl border border-[var(--workspace-divider)] bg-card p-0 shadow-lg">
        <form onSubmit={(event) => void handleSubmit(event)}>
          <DialogHeader className="border-b border-[var(--workspace-divider)] px-5 py-4 pr-10 text-left">
            <DialogTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <BookOpen className="h-4 w-4 text-[var(--brand-green)]" aria-hidden="true" />
              {t("bookshelf.editMetadata")}
            </DialogTitle>
            {book ? (
              <DialogDescription className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                <span className="inline-flex items-center rounded bg-[var(--workspace-sidebar-selection)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                  {book.format}
                </span>
                <span className="tabular-nums">{formatFileSize(book.fileSize)}</span>
              </DialogDescription>
            ) : null}
          </DialogHeader>

          <div className="grid gap-4 px-5 py-4 sm:grid-cols-[120px_1fr]">
            <div className="flex flex-col items-center gap-2.5">
              <span className="w-full text-left text-xs font-medium text-slate-600 sm:text-center">
                {t("bookshelf.coverLabel")}
              </span>
              <div className="relative aspect-[2/3] w-28 overflow-hidden rounded-lg border border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)] shadow-sm">
                {activeCoverSrc ? (
                  <AuthenticatedImage
                    src={activeCoverSrc}
                    alt={trimmedTitle || book?.title || ""}
                    className="h-full w-full object-cover"
                    onError={() => setCoverFailed(true)}
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center text-slate-400">
                    <ImagePlus className="h-5 w-5" aria-hidden="true" />
                    <span className="line-clamp-2 text-[10px] font-medium text-slate-500">
                      {trimmedTitle || book?.title || ""}
                    </span>
                  </div>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={handleCoverPick}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full border-[var(--workspace-divider)]"
                disabled={saving}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                {t("bookshelf.changeCover")}
              </Button>
            </div>

            <div className="space-y-3.5">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">{t("bookshelf.titleLabel")}</span>
                <Input
                  autoFocus
                  value={title}
                  maxLength={300}
                  disabled={saving}
                  onChange={(event) => setTitle(event.target.value)}
                  className="h-9 border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)] text-xs text-slate-900 focus-visible:border-[var(--brand-green-border)] focus-visible:ring-0"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">{t("bookshelf.authorLabel")}</span>
                <Input
                  value={author}
                  maxLength={200}
                  disabled={saving}
                  onChange={(event) => setAuthor(event.target.value)}
                  className="h-9 border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)] text-xs text-slate-900 focus-visible:border-[var(--brand-green-border)] focus-visible:ring-0"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">{t("bookshelf.collectionLabel")}</span>
                <Input
                  value={collectionName}
                  maxLength={200}
                  list={collectionListId}
                  disabled={saving}
                  onChange={(event) => setCollectionName(event.target.value)}
                  className="h-9 border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)] text-xs text-slate-900 focus-visible:border-[var(--brand-green-border)] focus-visible:ring-0"
                />
                <datalist id={collectionListId}>
                  {collections.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </label>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700">{t("bookshelf.statusLabel")}</span>
                <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={t("bookshelf.statusLabel")}>
                  {BOOK_READING_STATUSES.map((option) => {
                    const active = status === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={saving}
                        onClick={() => setStatus(option)}
                        className={cn(
                          "h-8 rounded-lg border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15",
                          active
                            ? "border-[var(--brand-green-border)] bg-[var(--workspace-sidebar-selection)] text-slate-900"
                            : "border-[var(--workspace-divider)] bg-transparent text-slate-600 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                        )}
                      >
                        {t(STATUS_I18N_KEY[option])}
                      </button>
                    );
                  })}
                </div>
              </div>

              {error ? (
                <p className="text-xs leading-5 text-rose-600" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
          </div>

          <DialogFooter className="gap-2 border-t border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)]/60 px-5 py-3">
            <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" size="sm" variant="solid" disabled={saving || !trimmedTitle}>
              {saving ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
