import type {
  BookCatalogEntry,
  BookFormat,
  BookSourceBrowseResult,
  BookSourceConfig,
  BookSourceKind,
  BookSourceRecord,
} from "@edgeever/shared";
import {
  WEBBOOK_MAX_CHAPTERS,
  buildLegadoSearchUrl,
  extractWebBookChapter,
  extractWebBookChapters,
  parseLegadoChapterText,
  parseLegadoChapters,
  parseLegadoSearchResults,
  parseLegadoSources,
  parseOpdsFeed,
  type LegadoSourceDraft,
} from "@edgeever/shared/book-source-parse";
import { validatePublicUrl } from "./public-network-policy";
import { AppError } from "./app-error";
import { createId, isoNow } from "./entity-utils";
import {
  BOOK_MAX_UPLOAD_BYTES,
  bookTitleFromFilename,
  resolveBookFormat,
  saveImportedBook,
  type BookStorageEnvironment,
} from "./book-service";
import type { DatabaseAdapter } from "./storage-contract";

export type BookSourceRow = {
  id: string;
  workspace_id: string;
  name: string;
  kind: BookSourceKind;
  url: string;
  enabled: number;
  allow_private_network: number;
  config_json: string;
  created_at: string;
  updated_at: string;
};

/** Read-only public catalogues every workspace can browse without configuring anything. */
export const BUILTIN_BOOK_SOURCES: readonly BookSourceRecord[] = [
  {
    id: "builtin-standard-ebooks",
    name: "Standard Ebooks",
    kind: "opds",
    url: "https://standardebooks.org/feeds/opds",
    enabled: true,
    allowPrivateNetwork: false,
    builtin: true,
    config: {},
    createdAt: null,
    updatedAt: null,
  },
  {
    id: "builtin-gutenberg",
    name: "Project Gutenberg",
    kind: "opds",
    url: "https://www.gutenberg.org/ebooks/search.opds/?sort_order=downloads",
    enabled: true,
    allowPrivateNetwork: false,
    builtin: true,
    config: {},
    createdAt: null,
    updatedAt: null,
  },
];

const SOURCE_COLUMNS = `SELECT id, workspace_id, name, kind, url, enabled, allow_private_network,
  config_json, created_at, updated_at FROM book_sources`;

const parseConfig = (json: string): BookSourceConfig => {
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as BookSourceConfig : {};
  } catch {
    return {};
  }
};

const mapSourceRow = (row: BookSourceRow): BookSourceRecord => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  url: row.url,
  enabled: Boolean(row.enabled),
  allowPrivateNetwork: Boolean(row.allow_private_network),
  builtin: false,
  config: parseConfig(row.config_json),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const getSourceRow = (db: DatabaseAdapter, workspaceId: string, sourceId: string) =>
  db.prepare(`${SOURCE_COLUMNS} WHERE workspace_id = ? AND id = ? LIMIT 1`)
    .bind(workspaceId, sourceId)
    .first<BookSourceRow>();

export const listBookSources = async (db: DatabaseAdapter, workspaceId: string) => {
  const result = await db.prepare(`${SOURCE_COLUMNS} WHERE workspace_id = ? ORDER BY created_at DESC`)
    .bind(workspaceId)
    .all<BookSourceRow>();
  return [...BUILTIN_BOOK_SOURCES, ...result.results.map(mapSourceRow)];
};

export const getBookSource = async (db: DatabaseAdapter, workspaceId: string, sourceId: string) => {
  const builtin = BUILTIN_BOOK_SOURCES.find((source) => source.id === sourceId);
  if (builtin) return builtin;
  const row = await getSourceRow(db, workspaceId, sourceId);
  return row ? mapSourceRow(row) : null;
};

export type BookSourceInput = {
  name: string;
  kind: BookSourceKind;
  url: string;
  enabled: boolean;
  allowPrivateNetwork: boolean;
  config: BookSourceConfig;
};

export const createBookSource = async (db: DatabaseAdapter, workspaceId: string, input: BookSourceInput) => {
  const id = createId("bsrc");
  const now = isoNow();
  await db.prepare(
    `INSERT INTO book_sources (id, workspace_id, name, kind, url, enabled, allow_private_network, config_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id,
    workspaceId,
    input.name,
    input.kind,
    input.url,
    input.enabled ? 1 : 0,
    input.allowPrivateNetwork ? 1 : 0,
    JSON.stringify(input.config ?? {}),
    now,
    now,
  ).run();

  return mapSourceRow({
    id,
    workspace_id: workspaceId,
    name: input.name,
    kind: input.kind,
    url: input.url,
    enabled: input.enabled ? 1 : 0,
    allow_private_network: input.allowPrivateNetwork ? 1 : 0,
    config_json: JSON.stringify(input.config ?? {}),
    created_at: now,
    updated_at: now,
  });
};

export type BookSourcePatch = Partial<BookSourceInput>;

export const updateBookSource = async (
  db: DatabaseAdapter,
  workspaceId: string,
  sourceId: string,
  patch: BookSourcePatch,
) => {
  const row = await getSourceRow(db, workspaceId, sourceId);
  if (!row) return null;

  const assignments: string[] = [];
  const params: unknown[] = [];
  const push = (column: string, value: unknown) => {
    assignments.push(`${column} = ?`);
    params.push(value);
  };
  if (patch.name !== undefined) push("name", patch.name);
  if (patch.kind !== undefined) push("kind", patch.kind);
  if (patch.url !== undefined) push("url", patch.url);
  if (patch.enabled !== undefined) push("enabled", patch.enabled ? 1 : 0);
  if (patch.allowPrivateNetwork !== undefined) push("allow_private_network", patch.allowPrivateNetwork ? 1 : 0);
  if (patch.config !== undefined) push("config_json", JSON.stringify(patch.config));
  if (!assignments.length) return mapSourceRow(row);

  push("updated_at", isoNow());
  await db.prepare(`UPDATE book_sources SET ${assignments.join(", ")} WHERE workspace_id = ? AND id = ?`)
    .bind(...params, workspaceId, sourceId)
    .run();
  const updated = await getSourceRow(db, workspaceId, sourceId);
  return updated ? mapSourceRow(updated) : null;
};

export const deleteBookSource = async (db: DatabaseAdapter, workspaceId: string, sourceId: string) => {
  const result = await db.prepare("DELETE FROM book_sources WHERE workspace_id = ? AND id = ?")
    .bind(workspaceId, sourceId)
    .run();
  return Number(result.meta.changes ?? 0) > 0;
};

// --- network policy -------------------------------------------------------

const SOURCE_TIMEOUT_MS = 20_000;
const MAX_REDIRECT_HOPS = 5;
const MAX_SOURCE_TEXT_BYTES = 20 * 1024 * 1024;
const MAX_SOURCE_IMAGE_BYTES = 5 * 1024 * 1024;

const SOURCE_ACCEPT_HEADER = "application/atom+xml,application/xml;q=0.9,text/xml;q=0.9,text/html;q=0.8,*/*;q=0.5";

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** Object storage plus the runtime's public-only egress transport. */
export type BookSourceEnvironment = BookStorageEnvironment & { publicNetworkFetch?: Fetcher };

/** Cloud instance metadata must never be reachable, even for private sources. */
const CLOUD_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "100.100.100.200",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

const decodeIpv4MappedIpv6 = (host: string): string | null => {
  const match = /^(?:::ffff:|0:0:0:0:0:ffff:)(.+)$/i.exec(host);
  if (!match) return null;
  const tail = match[1];
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(tail)) return tail;
  const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(tail);
  if (!hex) return null;
  const hi = Number.parseInt(hex[1], 16);
  const lo = Number.parseInt(hex[2], 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
};

export const isCloudMetadataHost = (hostname: string) => {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const mappedIpv4 = decodeIpv4MappedIpv6(host);
  if (mappedIpv4 && CLOUD_METADATA_HOSTS.has(mappedIpv4)) return true;
  return CLOUD_METADATA_HOSTS.has(host) || host === "fd00:ec2::254" || host.startsWith("fd00:ec2:");
};

const publicSourceUrl = (rawUrl: string) => {
  try {
    return validatePublicUrl(rawUrl.trim()).toString();
  } catch (error) {
    throw new AppError(
      "book_source_blocked_url",
      error instanceof Error ? error.message : "Only public HTTPS URLs are supported.",
      400,
    );
  }
};

const privateSourceUrl = (rawUrl: string) => {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new AppError("book_source_invalid_url", "Enter a valid source URL.", 400);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AppError("book_source_blocked_url", "Only HTTP and HTTPS source URLs are supported.", 400);
  }
  if (isCloudMetadataHost(url.hostname)) {
    throw new AppError("book_source_blocked_url", "Cloud metadata endpoints are not allowed as book sources.", 403);
  }
  return url.toString();
};

export type SourcePolicy = { allowPrivateNetwork: boolean };

const runWithTimeout = async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS);
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timer);
  }
};

const fetchSourceResponse = (env: BookSourceEnvironment, policy: SourcePolicy, rawUrl: string) => {
  const fetcher: Fetcher = policy.allowPrivateNetwork
    ? (input, init) => fetch(input, init)
    : env.publicNetworkFetch ?? ((input, init) => fetch(input, init));
  const authorize = policy.allowPrivateNetwork ? privateSourceUrl : publicSourceUrl;

  return runWithTimeout(async (signal) => {
    // Every hop is re-authorized so a redirect cannot land on a blocked host.
    let current = authorize(rawUrl);
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const response = await fetcher(current, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        signal,
        headers: { Accept: SOURCE_ACCEPT_HEADER },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) break;
        current = authorize(new URL(location, current).toString());
        continue;
      }
      if (!response.ok) {
        throw new AppError("book_source_unavailable", `The source responded with HTTP ${response.status}.`, 502);
      }
      return { url: current, response };
    }
    throw new AppError("book_source_unavailable", "The source redirected too many times.", 502);
  });
};

const assertContentLength = (response: Response, maxBytes: number) => {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AppError("book_source_too_large", "The source response is too large.", 413);
  }
};

export const fetchBookSourceText = async (env: BookSourceEnvironment, policy: SourcePolicy, url: string) => {
  const { url: finalUrl, response } = await fetchSourceResponse(env, policy, url);
  assertContentLength(response, MAX_SOURCE_TEXT_BYTES);
  return { url: finalUrl, text: await response.text() };
};

export const fetchBookSourceBytes = async (
  env: BookSourceEnvironment,
  policy: SourcePolicy,
  url: string,
  maxBytes: number,
) => {
  const { url: finalUrl, response } = await fetchSourceResponse(env, policy, url);
  assertContentLength(response, maxBytes);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    throw new AppError("book_source_too_large", "The source response is too large.", 413);
  }
  return { url: finalUrl, bytes, contentType: response.headers.get("content-type") ?? "" };
};

// --- browsing and importing ----------------------------------------------

export type BrowseOptions = { url?: string | null; q?: string | null };

const browseLegado = async (
  env: BookSourceEnvironment,
  source: BookSourceRecord,
  options: BrowseOptions,
): Promise<BookSourceBrowseResult> => {
  const key = options.q?.trim();
  const target = (key ? buildLegadoSearchUrl(source.config, key) : null) ?? options.url ?? null;
  if (!target) {
    throw new AppError("book_source_browse_unsupported", "This legado source has no search URL to browse.", 400);
  }
  const page = await fetchBookSourceText(env, source, target);
  return {
    title: source.name,
    entries: parseLegadoSearchResults(page.text, { pageUrl: page.url, rules: source.config }),
    nextPageUrl: null,
    searchTemplateUrl: source.config.searchUrl ?? null,
  };
};

const browseWebBook = async (
  env: BookSourceEnvironment,
  source: BookSourceRecord,
  options: BrowseOptions,
): Promise<BookSourceBrowseResult> => {
  const page = await fetchBookSourceText(env, source, options.url?.trim() || source.url);
  const document = extractWebBookChapter(page.text);
  const entries: BookCatalogEntry[] = extractWebBookChapters(page.text, page.url).map((chapter) => ({
    title: chapter.title,
    author: "",
    summary: "",
    coverUrl: null,
    downloadUrl: null,
    format: null,
    detailUrl: chapter.url,
    isNavigation: true,
  }));
  return { title: document.title || source.name, entries, nextPageUrl: null, searchTemplateUrl: null };
};

const browseOpds = async (
  env: BookSourceEnvironment,
  source: BookSourceRecord,
  options: BrowseOptions,
): Promise<BookSourceBrowseResult> => {
  const page = await fetchBookSourceText(env, source, options.url?.trim() || source.url);
  const feed = parseOpdsFeed(page.text, page.url);
  const key = options.q?.trim();
  if (key && feed.searchTemplateUrl) {
    const searchUrl = feed.searchTemplateUrl.replace("{searchTerms}", encodeURIComponent(key));
    const searched = await fetchBookSourceText(env, source, searchUrl);
    return parseOpdsFeed(searched.text, searched.url);
  }
  return feed;
};

export const browseBookSource = async (
  env: BookSourceEnvironment,
  source: BookSourceRecord,
  options: BrowseOptions = {},
): Promise<BookSourceBrowseResult> => {
  if (source.kind === "legado") return browseLegado(env, source, options);
  if (source.kind === "webbook") return browseWebBook(env, source, options);
  return browseOpds(env, source, options);
};

export const getBookSourceImage = async (env: BookSourceEnvironment, source: SourcePolicy, url: string) => {
  const image = await fetchBookSourceBytes(env, source, url, MAX_SOURCE_IMAGE_BYTES);
  const type = image.contentType.split(";")[0].trim().toLowerCase();
  if (!type.startsWith("image/")) {
    throw new AppError("book_source_invalid_image", "The source did not return an image.", 415);
  }
  return { bytes: image.bytes, contentType: type };
};

const CHAPTER_LIMIT = 300;
const WEBBOOK_CHAPTER_LIMIT = WEBBOOK_MAX_CHAPTERS;
const MAX_BOOK_TEXT_BYTES = 20 * 1024 * 1024;
const CHAPTER_HEADING_PATTERN =
  /^(?:第[零一二三四五六七八九十百千万两0-9]{1,8}[章节回卷集部篇][^\n]{0,40}|(?:Chapter|Part)\s+[0-9IVXLC]+[^\n]{0,50}|(?:序章|楔子|引子|前言|序言|后记|尾声|番外[^\n]{0,30}))$/i;

export const chapterBlock = (index: number, title: string, body: string) => {
  const trimmedTitle = title.trim();
  const heading = CHAPTER_HEADING_PATTERN.test(trimmedTitle)
    ? trimmedTitle
    : `${index + 1}. ${trimmedTitle}`;
  return `${heading}\n\n${body}`.trim();
};

const assembleBookText = (title: string, sourceUrl: string, chapters: string[]) =>
  `${title}\n\nSource: ${sourceUrl}\n\n${chapters.join("\n\n")}\n`;

const encodeBookText = (text: string) => new TextEncoder().encode(text);

const downloadLegadoBook = async (
  env: BookSourceEnvironment,
  source: BookSourceRecord,
  input: { workspaceId: string; url: string; title?: string; author?: string; collectionName?: string },
) => {
  const toc = await fetchBookSourceText(env, source, input.url);
  const chapters = parseLegadoChapters(toc.text, { pageUrl: toc.url, rules: source.config }).slice(0, CHAPTER_LIMIT);
  if (!chapters.length) {
    throw new AppError("book_source_empty_toc", "No chapters were found for this book.", 422);
  }

  const blocks: string[] = [];
  let size = 0;
  for (const [index, chapter] of chapters.entries()) {
    const page = await fetchBookSourceText(env, source, chapter.url);
    const text = parseLegadoChapterText(page.text, source.config);
    const block = chapterBlock(index, chapter.title, text);
    size += block.length;
    if (size > MAX_BOOK_TEXT_BYTES) break;
    blocks.push(block);
  }

  const title = input.title?.trim() || extractWebBookChapter(toc.text).title || source.name;
  return saveImportedBook(env, {
    workspaceId: input.workspaceId,
    title,
    author: input.author?.trim() ?? "",
    collectionName: input.collectionName,
    sourceUrl: input.url,
    format: "txt",
    bytes: encodeBookText(assembleBookText(title, toc.url, blocks)),
  });
};

const fileNameFromUrl = (url: string) => {
  const raw = new URL(url).pathname.split("/").pop() ?? "";
  try {
    return bookTitleFromFilename(decodeURIComponent(raw));
  } catch {
    return bookTitleFromFilename(raw);
  }
};

const downloadSourceFile = async (
  env: BookSourceEnvironment,
  source: BookSourceRecord,
  input: { workspaceId: string; url: string; title?: string; author?: string; collectionName?: string; format?: BookFormat },
) => {
  const download = await fetchBookSourceBytes(env, source, input.url, BOOK_MAX_UPLOAD_BYTES);
  const fromUrl = resolveBookFormat(new URL(download.url).pathname);
  const contentType = download.contentType.toLowerCase();
  const format = input.format ?? fromUrl
    ?? (contentType.includes("epub") ? "epub" : contentType.includes("pdf") ? "pdf" : contentType.includes("text/plain") ? "txt" : null);
  if (!format) {
    throw new AppError("book_source_unsupported_format", "Only EPUB, PDF, and TXT downloads are supported.", 415);
  }

  const title = input.title?.trim() || fileNameFromUrl(download.url);
  return saveImportedBook(env, {
    workspaceId: input.workspaceId,
    title: title || source.name,
    author: input.author?.trim() ?? "",
    collectionName: input.collectionName,
    sourceUrl: input.url,
    format,
    bytes: download.bytes,
  });
};

export const downloadFromBookSource = async (
  env: BookSourceEnvironment,
  source: BookSourceRecord,
  input: { workspaceId: string; url: string; title?: string; author?: string; collectionName?: string; format?: BookFormat },
) => {
  if (source.kind === "legado") return downloadLegadoBook(env, source, input);
  if (source.kind === "webbook") {
    return scrapeWebBook(env, { ...input, allowPrivateNetwork: source.allowPrivateNetwork });
  }
  return downloadSourceFile(env, source, input);
};

export const scrapeWebBook = async (
  env: BookSourceEnvironment,
  input: { workspaceId: string; url: string; title?: string; collectionName?: string; allowPrivateNetwork?: boolean },
) => {
  const policy: SourcePolicy = { allowPrivateNetwork: input.allowPrivateNetwork === true };
  const toc = await fetchBookSourceText(env, policy, input.url);
  const chapters = extractWebBookChapters(toc.text, toc.url, WEBBOOK_CHAPTER_LIMIT).slice(0, WEBBOOK_CHAPTER_LIMIT);
  if (!chapters.length) {
    throw new AppError("book_source_empty_toc", "No chapter links were found on that page.", 422);
  }

  const blocks: string[] = [];
  let size = 0;
  for (const [index, chapter] of chapters.entries()) {
    const page = await fetchBookSourceText(env, policy, chapter.url);
    const content = extractWebBookChapter(page.text);
    const block = chapterBlock(index, content.title || chapter.title, content.text);
    size += block.length;
    if (size > MAX_BOOK_TEXT_BYTES) break;
    blocks.push(block);
  }

  const title = input.title?.trim() || extractWebBookChapter(toc.text).title || "Web book";
  return saveImportedBook(env, {
    workspaceId: input.workspaceId,
    title,
    collectionName: input.collectionName,
    sourceUrl: input.url,
    format: "txt",
    bytes: encodeBookText(assembleBookText(title, toc.url, blocks)),
  });
};

/** Imports a pasted legado JSON export or a subscription URL serving that JSON. */
export const importLegadoSources = async (
  env: BookSourceEnvironment,
  workspaceId: string,
  input: string,
) => {
  const raw = input.trim();
  const payload = /^https?:\/\//i.test(raw)
    ? (await fetchBookSourceText(env, { allowPrivateNetwork: false }, raw)).text
    : raw;

  let drafts: LegadoSourceDraft[];
  try {
    drafts = parseLegadoSources(payload);
  } catch (error) {
    throw new AppError(
      "book_source_invalid_legado",
      error instanceof Error ? error.message : "The legado book source could not be read.",
      400,
    );
  }

  const { db } = env.storage;
  let imported = 0;
  for (const draft of drafts) {
    const existing = await db.prepare(
      "SELECT id FROM book_sources WHERE workspace_id = ? AND kind = 'legado' AND url = ? LIMIT 1",
    ).bind(workspaceId, draft.url).first<{ id: string }>();
    if (existing) continue;
    await createBookSource(db, workspaceId, {
      name: draft.name,
      kind: "legado",
      url: draft.url,
      enabled: true,
      allowPrivateNetwork: false,
      config: draft.config,
    });
    imported += 1;
  }
  return { imported };
};
