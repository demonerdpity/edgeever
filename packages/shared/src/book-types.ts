/** Book formats the shelf can store and stream back to a reader. */
export type BookFormat = "epub" | "pdf" | "txt";

export type BookReadingStatus = "reading" | "want" | "finished";

export type BookAnnotationKind = "highlight" | "underline" | "wavy" | "bookmark";

export type BookAnnotationColor = "amber" | "sage" | "sky" | "rose" | "lavender";

export type BookSourceKind = "opds" | "legado" | "webbook";

export const BOOK_FORMATS: readonly BookFormat[] = ["epub", "pdf", "txt"];

export const BOOK_READING_STATUSES: readonly BookReadingStatus[] = ["reading", "want", "finished"];

export const BOOK_ANNOTATION_KINDS: readonly BookAnnotationKind[] = ["highlight", "underline", "wavy", "bookmark"];

export const BOOK_ANNOTATION_COLORS: readonly BookAnnotationColor[] = ["amber", "sage", "sky", "rose", "lavender"];

export const BOOK_SOURCE_KINDS: readonly BookSourceKind[] = ["opds", "legado", "webbook"];

/** A book on the shelf. `fileUrl` and `coverUrl` are paths on the API host. */
export type BookRecord = {
  id: string;
  title: string;
  author: string;
  description: string;
  format: BookFormat;
  status: BookReadingStatus;
  collectionName: string;
  fileHash: string;
  fileSize: number;
  sourceUrl: string | null;
  progressPercent: number;
  currentLocation: string | null;
  totalUnits: number;
  lastReadAt: string | null;
  createdAt: string;
  updatedAt: string;
  fileUrl: string;
  coverUrl: string | null;
};

export type BookAnnotation = {
  id: string;
  bookId: string;
  kind: BookAnnotationKind;
  color: BookAnnotationColor;
  quote: string;
  note: string;
  anchor: string;
  locationLabel: string;
  createdAt: string;
  updatedAt: string;
};

/** Rule selectors of one gedoor/legado book source section. */
export type LegadoRuleBlock = Record<string, string>;

/** The legado subset the server can execute; anything else is kept but unused. */
export type BookSourceConfig = {
  /** Search template with `{{key}}` and `{{page}}` placeholders. */
  searchUrl?: string;
  ruleSearch?: LegadoRuleBlock;
  ruleBookInfo?: LegadoRuleBlock;
  ruleToc?: LegadoRuleBlock;
  ruleContent?: LegadoRuleBlock;
  headers?: Record<string, string>;
};

export type BookSourceRecord = {
  id: string;
  name: string;
  kind: BookSourceKind;
  url: string;
  enabled: boolean;
  allowPrivateNetwork: boolean;
  /** Built-in catalogues are served from code and are read-only. */
  builtin: boolean;
  config: BookSourceConfig;
  createdAt: string | null;
  updatedAt: string | null;
};

/** One catalogue row: either a downloadable book or a navigation folder. */
export type BookCatalogEntry = {
  title: string;
  author: string;
  summary: string;
  coverUrl: string | null;
  downloadUrl: string | null;
  format: BookFormat | null;
  detailUrl: string | null;
  isNavigation: boolean;
};

export type BookSourceBrowseResult = {
  title: string;
  entries: BookCatalogEntry[];
  nextPageUrl: string | null;
  /** OPDS/legado search template; `{searchTerms}` or `{{key}}` per source kind. */
  searchTemplateUrl: string | null;
};

export type BookChapter = {
  title: string;
  url: string;
};

/** Result of an upload, a source download, or a web scrape. */
export type BookImportResult = {
  book: BookRecord;
  deduplicated: boolean;
};

export type BookListResult = {
  books: BookRecord[];
  collections: string[];
};

export type BookDetailResult = {
  book: BookRecord;
  annotations: BookAnnotation[];
};

export type BookBacklinkCitation = {
  loc: string | null;
  label: string;
  quote: string;
};

export type BookBacklinkMemo = {
  memoId: string;
  title: string;
  notebookId: string;
  updatedAt: string;
  excerpt: string;
  citations: BookBacklinkCitation[];
};

export type BookBacklinksResult = {
  memos: BookBacklinkMemo[];
};

export type BookSourceListResult = {
  sources: BookSourceRecord[];
};

export type BookSourceDownloadInput = {
  /** OPDS acquisition URL, legado book detail URL, or web book directory URL. */
  url: string;
  title?: string;
  author?: string;
  collectionName?: string;
  format?: BookFormat;
};

export type BookWebScrapeInput = {
  url: string;
  title?: string;
  collectionName?: string;
};
