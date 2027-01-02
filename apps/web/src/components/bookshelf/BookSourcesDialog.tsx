import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, BookOpen, Check, ChevronRight, Download, FileJson,
  FolderOpen, Globe, Library, Loader2, Plus, RefreshCw, Search, Trash2, Upload,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  BOOK_SOURCE_KINDS,
  type BookCatalogEntry,
  type BookRecord,
  type BookSourceKind,
  type BookSourceRecord,
} from "@edgeever/shared";
import { AppConfirmDialog } from "@/components/dialogs/ConfirmDialogs";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { AuthenticatedImage } from "./AuthenticatedImage";

export type BookSourcesDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenBook?: (book: BookRecord) => void;
};

type DialogPaneMode = "browse" | "add-source" | "import-legado" | "scrape-webbook";
type NavBreadcrumb = { title: string; url: string | null };

const SOURCE_KIND_I18N: Record<BookSourceKind, string> = {
  opds: "bookshelf.sourceKindOpds",
  legado: "bookshelf.sourceKindLegado",
  webbook: "bookshelf.sourceKindWebbook",
};

const FIELD_INPUT_CLASS =
  "h-9 border-[var(--workspace-divider)] bg-card text-xs text-slate-900 focus-visible:border-[var(--brand-green-border)] focus-visible:ring-0";

const SIDEBAR_ACTION_CLASS =
  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors";

const getErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message.trim() ? error.message : fallback;

const getEntryKey = (entry: BookCatalogEntry, index: number): string =>
  `${entry.downloadUrl ?? entry.detailUrl ?? entry.title}:${index}`;

const SourceEntryCover = ({
  coverUrl,
  sourceId,
  title,
}: {
  coverUrl: string | null;
  sourceId: string;
  title: string;
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [coverUrl, sourceId]);

  if (!coverUrl || failed) {
    return (
      <div className="flex h-16 w-11 shrink-0 items-center justify-center rounded-md border border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)] text-slate-400">
        <BookOpen className="h-4 w-4" aria-hidden="true" />
      </div>
    );
  }

  return (
    <AuthenticatedImage
      src={api.getBookSourceProxyImageUrl(coverUrl, sourceId)}
      alt={title}
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-16 w-11 shrink-0 rounded-md border border-[var(--workspace-divider)] object-cover shadow-xs"
    />
  );
};

export const BookSourcesDialog = ({ open, onOpenChange, onOpenBook }: BookSourcesDialogProps) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const legadoFileInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<DialogPaneMode>("browse");
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);

  const [currentUrl, setCurrentUrl] = useState<string | null>(null);
  const [navStack, setNavStack] = useState<NavBreadcrumb[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [activeQuery, setActiveQuery] = useState<string | null>(null);
  const [downloadingKeys, setDownloadingKeys] = useState<Record<string, boolean>>({});
  const [downloadedBooks, setDownloadedBooks] = useState<Record<string, BookRecord>>({});
  const [browseNotice, setBrowseNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const [newSourceName, setNewSourceName] = useState("");
  const [newSourceUrl, setNewSourceUrl] = useState("");
  const [newSourceKind, setNewSourceKind] = useState<BookSourceKind>("opds");
  const [allowPrivateNetwork, setAllowPrivateNetwork] = useState(false);
  const [addingSource, setAddingSource] = useState(false);
  const [addSourceError, setAddSourceError] = useState<string | null>(null);

  const [legadoInput, setLegadoInput] = useState("");
  const [importingLegado, setImportingLegado] = useState(false);
  const [legadoResult, setLegadoResult] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const [webBookUrl, setWebBookUrl] = useState("");
  const [webBookTitle, setWebBookTitle] = useState("");
  const [webBookCollection, setWebBookCollection] = useState("");
  const [scrapingWebBook, setScrapingWebBook] = useState(false);
  const [scrapeResult, setScrapeResult] = useState<{
    tone: "success" | "error";
    text: string;
    book?: BookRecord;
  } | null>(null);

  const [deletingSourceId, setDeletingSourceId] = useState<string | null>(null);
  const [pendingDeleteSource, setPendingDeleteSource] = useState<BookSourceRecord | null>(null);

  const sourcesQuery = useQuery({
    queryKey: ["book-sources"],
    queryFn: () => api.listBookSources(),
    enabled: open,
  });

  const sources = sourcesQuery.data?.sources ?? [];
  const builtinSources = useMemo(() => sources.filter((item) => item.builtin), [sources]);
  const userSources = useMemo(() => sources.filter((item) => !item.builtin), [sources]);

  useEffect(() => {
    if (!open || sources.length === 0) return;
    if (!selectedSourceId || !sources.some((item) => item.id === selectedSourceId)) {
      setSelectedSourceId(sources[0].id);
    }
  }, [open, sources, selectedSourceId]);

  const selectedSource: BookSourceRecord | null = useMemo(
    () => sources.find((item) => item.id === selectedSourceId) ?? null,
    [sources, selectedSourceId],
  );

  const browseQuery = useQuery({
    queryKey: ["book-source-browse", selectedSource?.id ?? null, currentUrl, activeQuery],
    queryFn: () => api.browseBookSource(selectedSource!.id, { url: currentUrl, q: activeQuery }),
    enabled: open && mode === "browse" && Boolean(selectedSource),
    retry: false,
  });

  const selectSource = (sourceId: string) => {
    setSelectedSourceId(sourceId);
    setMode("browse");
    setCurrentUrl(null);
    setNavStack([]);
    setSearchInput("");
    setActiveQuery(null);
    setBrowseNotice(null);
  };

  const pushNavigation = (nextUrl: string) => {
    const currentTitle = browseQuery.data?.title || selectedSource?.name || "";
    setNavStack((prev) => [...prev, { title: currentTitle, url: currentUrl }]);
    setActiveQuery(null);
    setCurrentUrl(nextUrl);
    setBrowseNotice(null);
  };

  const handleNavigateBack = () => {
    setNavStack((prev) => {
      if (prev.length === 0) return prev;
      setCurrentUrl(prev[prev.length - 1].url);
      setActiveQuery(null);
      return prev.slice(0, -1);
    });
    setBrowseNotice(null);
  };

  const handleBreadcrumbJump = (index: number) => {
    const target = navStack[index];
    if (!target) return;
    setCurrentUrl(target.url);
    setActiveQuery(null);
    setNavStack((prev) => prev.slice(0, index));
    setBrowseNotice(null);
  };

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setNavStack([]);
    setCurrentUrl(null);
    setActiveQuery(searchInput.trim() || null);
    setBrowseNotice(null);
  };

  const handleDownloadEntry = async (entry: BookCatalogEntry, key: string) => {
    if (!selectedSource) return;
    const targetUrl = entry.downloadUrl ?? entry.detailUrl;
    if (!targetUrl || downloadingKeys[key]) return;

    setDownloadingKeys((prev) => ({ ...prev, [key]: true }));
    setBrowseNotice(null);
    try {
      const result = await api.downloadFromBookSource(selectedSource.id, {
        url: targetUrl,
        ...(entry.title.trim() ? { title: entry.title.trim() } : {}),
        ...(entry.author.trim() ? { author: entry.author.trim() } : {}),
        ...(entry.format ? { format: entry.format } : {}),
      });
      setDownloadedBooks((prev) => ({ ...prev, [key]: result.book }));
      await queryClient.invalidateQueries({ queryKey: ["books"] });
      setBrowseNotice({
        tone: "success",
        text: result.deduplicated ? t("bookshelf.importDuplicate") : t("bookshelf.importSuccess"),
      });
    } catch (error) {
      setBrowseNotice({ tone: "error", text: getErrorMessage(error, t("bookshelf.loadFailed")) });
    } finally {
      setDownloadingKeys((prev) => ({ ...prev, [key]: false }));
    }
  };

  const handleDeleteSource = async (source: BookSourceRecord) => {
    if (source.builtin || deletingSourceId) return;
    setDeletingSourceId(source.id);
    try {
      await api.deleteBookSource(source.id);
      await queryClient.invalidateQueries({ queryKey: ["book-sources"] });
      if (selectedSourceId === source.id) {
        setSelectedSourceId(null);
        setCurrentUrl(null);
        setNavStack([]);
      }
    } catch (error) {
      setBrowseNotice({ tone: "error", text: getErrorMessage(error, t("bookshelf.loadFailed")) });
    } finally {
      setDeletingSourceId(null);
    }
  };

  const handleCreateSource = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newSourceName.trim();
    const url = newSourceUrl.trim();
    if (!name || !url || addingSource) return;

    setAddingSource(true);
    setAddSourceError(null);
    try {
      const created = await api.createBookSource({ name, kind: newSourceKind, url, allowPrivateNetwork });
      await queryClient.invalidateQueries({ queryKey: ["book-sources"] });
      setNewSourceName("");
      setNewSourceUrl("");
      setNewSourceKind("opds");
      setAllowPrivateNetwork(false);
      selectSource(created.source.id);
    } catch (error) {
      setAddSourceError(getErrorMessage(error, t("bookshelf.loadFailed")));
    } finally {
      setAddingSource(false);
    }
  };

  const handleLegadoFilePick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setLegadoInput(await file.text());
      setLegadoResult(null);
    } catch (error) {
      setLegadoResult({ tone: "error", text: getErrorMessage(error, t("bookshelf.loadFailed")) });
    }
  };

  const handleImportLegado = async (event: React.FormEvent) => {
    event.preventDefault();
    const raw = legadoInput.trim();
    if (!raw || importingLegado) return;

    setImportingLegado(true);
    setLegadoResult(null);
    try {
      const result = await api.importLegadoSources(raw);
      await queryClient.invalidateQueries({ queryKey: ["book-sources"] });
      setLegadoInput("");
      setLegadoResult({ tone: "success", text: t("bookshelf.legadoImported", { count: result.imported }) });
    } catch (error) {
      setLegadoResult({ tone: "error", text: getErrorMessage(error, t("bookshelf.loadFailed")) });
    } finally {
      setImportingLegado(false);
    }
  };

  const handleScrapeWebBook = async (event: React.FormEvent) => {
    event.preventDefault();
    const url = webBookUrl.trim();
    if (!url || scrapingWebBook) return;

    setScrapingWebBook(true);
    setScrapeResult(null);
    try {
      const result = await api.scrapeWebBook({
        url,
        ...(webBookTitle.trim() ? { title: webBookTitle.trim() } : {}),
        ...(webBookCollection.trim() ? { collectionName: webBookCollection.trim() } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: ["books"] });
      setWebBookUrl("");
      setWebBookTitle("");
      setWebBookCollection("");
      setScrapeResult({
        tone: "success",
        text: result.deduplicated ? t("bookshelf.importDuplicate") : t("bookshelf.importSuccess"),
        book: result.book,
      });
    } catch (error) {
      setScrapeResult({ tone: "error", text: getErrorMessage(error, t("bookshelf.loadFailed")) });
    } finally {
      setScrapingWebBook(false);
    }
  };

  const handleOpenDownloadedBook = (book: BookRecord) => {
    if (!onOpenBook) return;
    onOpenChange(false);
    onOpenBook(book);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(84vh,680px)] w-[min(94vw,56rem)] max-w-4xl flex-col gap-0 overflow-hidden rounded-xl border border-[var(--workspace-divider)] bg-card p-0 shadow-xl">
        <DialogHeader className="shrink-0 border-b border-[var(--workspace-divider)] px-5 py-3.5 pr-12 text-left">
          <DialogTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Library className="h-4 w-4 text-[var(--brand-green)]" aria-hidden="true" />
            {t("bookshelf.sourcesTitle")}
          </DialogTitle>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[248px_1fr]">
          <aside className="flex min-h-0 flex-col border-b border-[var(--workspace-divider)] bg-[var(--workspace-sidebar)] md:border-b-0 md:border-r">
            <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
              {sourcesQuery.isLoading ? (
                <p className="px-2 py-3 text-xs text-slate-400">{t("common.loading")}</p>
              ) : (
                <div className="space-y-4">
                  <section className="space-y-1">
                    <h3 className="px-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      {t("bookshelf.builtInOpds")}
                    </h3>
                    {builtinSources.map((source) => {
                      const active = mode === "browse" && selectedSourceId === source.id;
                      return (
                        <button
                          key={source.id}
                          type="button"
                          onClick={() => selectSource(source.id)}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                            active
                              ? "bg-[var(--workspace-sidebar-selection)] font-semibold text-slate-900"
                              : "text-slate-700 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                          )}
                        >
                          <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--brand-green)]" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate">{source.name}</span>
                        </button>
                      );
                    })}
                  </section>

                  <section className="space-y-1">
                    <h3 className="px-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      {t("bookshelf.mySources")}
                    </h3>
                    {userSources.length === 0 ? (
                      <p className="px-2 py-1 text-[11px] text-slate-400">{t("bookshelf.noMatches")}</p>
                    ) : (
                      userSources.map((source) => {
                        const active = mode === "browse" && selectedSourceId === source.id;
                        return (
                          <div
                            key={source.id}
                            className={cn(
                              "group flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors",
                              active
                                ? "bg-[var(--workspace-sidebar-selection)] text-slate-900"
                                : "text-slate-700 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => selectSource(source.id)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs"
                            >
                              <Library className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                              <span className={cn("min-w-0 flex-1 truncate", active && "font-semibold")}>
                                {source.name}
                              </span>
                              <span className="shrink-0 rounded bg-card/80 px-1 py-0.5 text-[10px] font-medium text-slate-500">
                                {t(SOURCE_KIND_I18N[source.kind])}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={deletingSourceId === source.id}
                              aria-label={t("common.delete")}
                              title={t("common.delete")}
                              onClick={() => setPendingDeleteSource(source)}
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-0 transition-opacity hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </section>
                </div>
              )}
            </div>

            <div className="shrink-0 space-y-1 border-t border-[var(--workspace-divider)] p-2.5">
              <button
                type="button"
                onClick={() => { setMode("add-source"); setAddSourceError(null); }}
                className={cn(
                  SIDEBAR_ACTION_CLASS,
                  mode === "add-source"
                    ? "bg-[var(--workspace-sidebar-selection)] text-slate-900"
                    : "text-slate-700 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                )}
              >
                <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--brand-green)]" aria-hidden="true" />
                <span className="truncate">{t("bookshelf.addSource")}</span>
              </button>
              <button
                type="button"
                onClick={() => { setMode("import-legado"); setLegadoResult(null); }}
                className={cn(
                  SIDEBAR_ACTION_CLASS,
                  mode === "import-legado"
                    ? "bg-[var(--workspace-sidebar-selection)] text-slate-900"
                    : "text-slate-700 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                )}
              >
                <FileJson className="h-3.5 w-3.5 shrink-0 text-[var(--brand-green)]" aria-hidden="true" />
                <span className="truncate">{t("bookshelf.importLegado")}</span>
              </button>
              <button
                type="button"
                onClick={() => { setMode("scrape-webbook"); setScrapeResult(null); }}
                className={cn(
                  SIDEBAR_ACTION_CLASS,
                  mode === "scrape-webbook"
                    ? "bg-[var(--workspace-sidebar-selection)] text-slate-900"
                    : "text-slate-700 hover:bg-[var(--workspace-hover)] hover:text-slate-900",
                )}
              >
                <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--brand-green)]" aria-hidden="true" />
                <span className="truncate">{t("bookshelf.importWebBook")}</span>
              </button>
            </div>
          </aside>

          <div className="flex min-h-0 flex-col bg-[var(--workspace-editor)]">
            {mode === "browse" ? (
              <>
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--workspace-divider)] px-4 py-3">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {navStack.length > 0 ? (
                      <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2" onClick={handleNavigateBack}>
                        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("bookshelf.back")}
                      </Button>
                    ) : null}
                    <nav className="flex min-w-0 items-center gap-1 overflow-hidden text-xs">
                      {navStack.map((crumb, index) => (
                        <span key={`${crumb.url ?? "root"}-${index}`} className="flex min-w-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleBreadcrumbJump(index)}
                            className="max-w-28 truncate text-slate-500 hover:text-slate-900"
                          >
                            {crumb.title}
                          </button>
                          <ChevronRight className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                        </span>
                      ))}
                      <span className="truncate font-semibold text-slate-900">
                        {browseQuery.data?.title || selectedSource?.name || t("bookshelf.browseSource")}
                      </span>
                    </nav>
                  </div>

                  {selectedSource ? (
                    <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5">
                      <label className="relative flex items-center">
                        <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        <input
                          type="search"
                          value={searchInput}
                          onChange={(event) => {
                            const next = event.target.value;
                            setSearchInput(next);
                            if (!next.trim() && activeQuery) setActiveQuery(null);
                          }}
                          placeholder={t("bookshelf.searchSourcePlaceholder")}
                          aria-label={t("bookshelf.searchSourcePlaceholder")}
                          className="h-8 w-44 rounded-lg border border-[var(--workspace-divider)] bg-card pl-8 pr-2.5 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-[var(--brand-green-border)] sm:w-52"
                        />
                      </label>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        title={t("common.refresh")}
                        aria-label={t("common.refresh")}
                        disabled={browseQuery.isFetching}
                        onClick={() => void browseQuery.refetch()}
                      >
                        <RefreshCw className={cn("h-3.5 w-3.5", browseQuery.isFetching && "animate-spin")} aria-hidden="true" />
                      </Button>
                    </form>
                  ) : null}
                </div>

                {browseNotice ? (
                  <div
                    role="status"
                    className={cn(
                      "shrink-0 border-b border-[var(--workspace-divider)] px-4 py-2 text-xs",
                      browseNotice.tone === "error" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700",
                    )}
                  >
                    {browseNotice.text}
                  </div>
                ) : null}

                <div className="min-h-0 flex-1 overflow-y-auto p-4">
                  {!selectedSource ? (
                    <p className="py-12 text-center text-xs text-slate-400">{t("bookshelf.emptyHint")}</p>
                  ) : browseQuery.isLoading ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      {t("common.loading")}
                    </div>
                  ) : browseQuery.isError ? (
                    <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-xs text-rose-700">
                      <p>{getErrorMessage(browseQuery.error, t("bookshelf.loadFailed"))}</p>
                      <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => void browseQuery.refetch()}>
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("common.refresh")}
                      </Button>
                    </div>
                  ) : (browseQuery.data?.entries.length ?? 0) === 0 ? (
                    <p className="py-12 text-center text-xs text-slate-400">{t("bookshelf.noMatches")}</p>
                  ) : (
                    <div className="space-y-2.5">
                      {browseQuery.data?.entries.map((entry, index) => {
                        const key = getEntryKey(entry, index);
                        if (entry.isNavigation) {
                          const navTarget = entry.detailUrl ?? entry.downloadUrl;
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={!navTarget}
                              onClick={() => navTarget && pushNavigation(navTarget)}
                              className="flex w-full items-center gap-3 rounded-xl border border-[var(--workspace-divider)] bg-card px-3.5 py-3 text-left transition-colors hover:border-[var(--brand-green-border)] hover:bg-[var(--workspace-hover)] disabled:opacity-50"
                            >
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--workspace-sidebar)] text-[var(--brand-green)]">
                                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-semibold text-slate-900">{entry.title}</p>
                                {entry.summary ? <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">{entry.summary}</p> : null}
                              </div>
                              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-slate-500">
                                {t("bookshelf.openSection")}
                                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </span>
                            </button>
                          );
                        }

                        const downloading = Boolean(downloadingKeys[key]);
                        const downloadedBook = downloadedBooks[key];
                        const canDownload = Boolean(entry.downloadUrl ?? entry.detailUrl);

                        return (
                          <div
                            key={key}
                            className="flex items-start gap-3 rounded-xl border border-[var(--workspace-divider)] bg-card p-3 transition-colors hover:border-[var(--brand-green-border)]"
                          >
                            <SourceEntryCover coverUrl={entry.coverUrl} sourceId={selectedSource.id} title={entry.title} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <h4 className="line-clamp-1 text-xs font-semibold text-slate-900">{entry.title}</h4>
                                  {entry.author ? <p className="mt-0.5 truncate text-[11px] text-slate-500">{entry.author}</p> : null}
                                </div>
                                {entry.format ? (
                                  <span className="shrink-0 rounded bg-[var(--workspace-sidebar-selection)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-600">
                                    {entry.format}
                                  </span>
                                ) : null}
                              </div>
                              {entry.summary ? (
                                <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-500">{entry.summary}</p>
                              ) : null}
                              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                {downloadedBook ? (
                                  <>
                                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700">
                                      <Check className="h-3 w-3" aria-hidden="true" />
                                      {t("bookshelf.downloaded")}
                                    </span>
                                    {onOpenBook ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 border-[var(--workspace-divider)] px-2.5 text-[11px]"
                                        onClick={() => handleOpenDownloadedBook(downloadedBook)}
                                      >
                                        <BookOpen className="h-3 w-3" aria-hidden="true" />
                                        {t("bookshelf.openSection")}
                                      </Button>
                                    ) : null}
                                  </>
                                ) : (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="soft"
                                    disabled={!canDownload || downloading}
                                    className="h-7 border-[var(--workspace-divider)] px-2.5 text-[11px]"
                                    onClick={() => void handleDownloadEntry(entry, key)}
                                  >
                                    {downloading ? (
                                      <>
                                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                        {t("bookshelf.downloading")}
                                      </>
                                    ) : (
                                      <>
                                        <Download className="h-3 w-3" aria-hidden="true" />
                                        {t("bookshelf.downloadToShelf")}
                                      </>
                                    )}
                                  </Button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {browseQuery.data?.nextPageUrl ? (
                        <div className="flex justify-center pt-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="border-[var(--workspace-divider)]"
                            onClick={() => browseQuery.data?.nextPageUrl && pushNavigation(browseQuery.data.nextPageUrl)}
                          >
                            {t("bookshelf.nextPage")}
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              </>
            ) : mode === "add-source" ? (
              <form onSubmit={(event) => void handleCreateSource(event)} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
                <h3 className="text-sm font-semibold text-slate-900">{t("bookshelf.addSource")}</h3>
                <div className="mt-4 max-w-lg space-y-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-700">{t("bookshelf.sourceName")}</span>
                    <Input
                      autoFocus
                      value={newSourceName}
                      maxLength={120}
                      disabled={addingSource}
                      onChange={(event) => setNewSourceName(event.target.value)}
                      className={FIELD_INPUT_CLASS}
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-700">{t("bookshelf.sourceUrl")}</span>
                    <Input
                      type="url"
                      value={newSourceUrl}
                      maxLength={2000}
                      disabled={addingSource}
                      placeholder="https://opds.example.com/opds"
                      onChange={(event) => setNewSourceUrl(event.target.value)}
                      className={FIELD_INPUT_CLASS}
                    />
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {BOOK_SOURCE_KINDS.map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        disabled={addingSource}
                        onClick={() => setNewSourceKind(kind)}
                        className={cn(
                          "h-8 rounded-lg border text-xs font-medium transition-colors",
                          newSourceKind === kind
                            ? "border-[var(--brand-green-border)] bg-[var(--workspace-sidebar-selection)] text-slate-900"
                            : "border-[var(--workspace-divider)] bg-card text-slate-600 hover:bg-[var(--workspace-hover)]",
                        )}
                      >
                        {t(SOURCE_KIND_I18N[kind])}
                      </button>
                    ))}
                  </div>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--workspace-divider)] bg-card p-3">
                    <Checkbox
                      checked={allowPrivateNetwork}
                      disabled={addingSource}
                      onCheckedChange={(checked) => setAllowPrivateNetwork(checked === true)}
                      className="mt-0.5"
                    />
                    <span className="text-xs leading-relaxed text-slate-700">{t("bookshelf.allowPrivateNetwork")}</span>
                  </label>
                  {addSourceError ? <p className="text-xs text-rose-600" role="alert">{addSourceError}</p> : null}
                  <Button type="submit" size="sm" variant="solid" disabled={addingSource || !newSourceName.trim() || !newSourceUrl.trim()}>
                    {addingSource ? t("common.saving") : t("bookshelf.addSource")}
                  </Button>
                </div>
              </form>
            ) : mode === "import-legado" ? (
              <form onSubmit={(event) => void handleImportLegado(event)} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">{t("bookshelf.importLegado")}</h3>
                  <input
                    ref={legadoFileInputRef}
                    type="file"
                    accept=".json,application/json,text/plain"
                    className="hidden"
                    onChange={(event) => void handleLegadoFilePick(event)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="border-[var(--workspace-divider)]"
                    disabled={importingLegado}
                    onClick={() => legadoFileInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    .json
                  </Button>
                </div>
                <div className="mt-4 flex min-h-0 flex-1 flex-col gap-3">
                  <Textarea
                    value={legadoInput}
                    disabled={importingLegado}
                    onChange={(event) => setLegadoInput(event.target.value)}
                    placeholder={t("bookshelf.legadoInputPlaceholder")}
                    className="min-h-56 flex-1 resize-none border-[var(--workspace-divider)] bg-card font-mono text-xs text-slate-900 focus-visible:ring-[var(--brand-green-border)]"
                  />
                  {legadoResult ? (
                    <p
                      role={legadoResult.tone === "error" ? "alert" : "status"}
                      className={cn("text-xs", legadoResult.tone === "error" ? "text-rose-600" : "text-emerald-700")}
                    >
                      {legadoResult.text}
                    </p>
                  ) : null}
                  <div>
                    <Button type="submit" size="sm" variant="solid" disabled={importingLegado || !legadoInput.trim()}>
                      {importingLegado ? t("common.processing") : t("bookshelf.importLegado")}
                    </Button>
                  </div>
                </div>
              </form>
            ) : (
              <form onSubmit={(event) => void handleScrapeWebBook(event)} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
                <h3 className="text-sm font-semibold text-slate-900">{t("bookshelf.importWebBook")}</h3>
                <div className="mt-4 max-w-lg space-y-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-700">{t("bookshelf.sourceUrl")}</span>
                    <Input
                      autoFocus
                      type="url"
                      value={webBookUrl}
                      maxLength={2000}
                      disabled={scrapingWebBook}
                      placeholder={t("bookshelf.webBookUrlPlaceholder")}
                      onChange={(event) => setWebBookUrl(event.target.value)}
                      className={FIELD_INPUT_CLASS}
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-700">{t("bookshelf.titleLabel")}</span>
                    <Input
                      value={webBookTitle}
                      maxLength={300}
                      disabled={scrapingWebBook}
                      onChange={(event) => setWebBookTitle(event.target.value)}
                      className={FIELD_INPUT_CLASS}
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-700">{t("bookshelf.collectionLabel")}</span>
                    <Input
                      value={webBookCollection}
                      maxLength={200}
                      disabled={scrapingWebBook}
                      onChange={(event) => setWebBookCollection(event.target.value)}
                      className={FIELD_INPUT_CLASS}
                    />
                  </label>
                  {scrapeResult ? (
                    <div
                      role={scrapeResult.tone === "error" ? "alert" : "status"}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs",
                        scrapeResult.tone === "error"
                          ? "border-rose-200 bg-rose-50 text-rose-700"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700",
                      )}
                    >
                      <span>{scrapeResult.text}</span>
                      {scrapeResult.book && onOpenBook ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-[11px]"
                          onClick={() => handleOpenDownloadedBook(scrapeResult.book!)}
                        >
                          <BookOpen className="h-3 w-3" aria-hidden="true" />
                          {t("bookshelf.openSection")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  <Button type="submit" size="sm" variant="solid" disabled={scrapingWebBook || !webBookUrl.trim()}>
                    {scrapingWebBook ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        {t("bookshelf.downloading")}
                      </>
                    ) : (
                      t("bookshelf.scrapeToShelf")
                    )}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      </DialogContent>

      {pendingDeleteSource ? (
        <AppConfirmDialog
          title={t("common.delete")}
          description={`${pendingDeleteSource.name} (${pendingDeleteSource.url})`}
          confirmLabel={t("common.delete")}
          tone="danger"
          isWorking={deletingSourceId === pendingDeleteSource.id}
          onCancel={() => {
            if (!deletingSourceId) setPendingDeleteSource(null);
          }}
          onConfirm={() => {
            const target = pendingDeleteSource;
            void handleDeleteSource(target).finally(() => setPendingDeleteSource(null));
          }}
        />
      ) : null}
    </Dialog>
  );
};
