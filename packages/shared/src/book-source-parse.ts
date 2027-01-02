import { parseDocument } from "htmlparser2";
import type {
  BookCatalogEntry,
  BookChapter,
  BookFormat,
  BookSourceBrowseResult,
  BookSourceConfig,
  LegadoRuleBlock,
} from "./book-types";

/** Structural view of a htmlparser2 node; keeps this module free of domhandler types. */
export type MarkupNode = {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: MarkupNode[];
};

const parseMarkup = (source: string, xmlMode: boolean): MarkupNode =>
  parseDocument(source, { xmlMode, decodeEntities: true }) as unknown as MarkupNode;

const childNodes = (node: MarkupNode): MarkupNode[] => node.children ?? [];

const isElement = (node: MarkupNode) => node.type === "tag" || node.type === "script" || node.type === "style";

/** Atom feeds may be namespace-prefixed (`dc:title`), so compare local names. */
const localName = (node: MarkupNode): string => {
  if (!isElement(node) || !node.name) return "";
  const name = node.name.toLowerCase();
  const separator = name.indexOf(":");
  return separator === -1 ? name : name.slice(separator + 1);
};

const childElements = (node: MarkupNode): MarkupNode[] => childNodes(node).filter(isElement);

const firstChild = (node: MarkupNode, name: string): MarkupNode | null =>
  childElements(node).find((child) => localName(child) === name) ?? null;

const attribute = (node: MarkupNode, name: string): string => node.attribs?.[name]?.trim() ?? "";

const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

export const markupText = (node: MarkupNode): string => {
  if (node.type === "text") return node.data ?? "";
  if (node.type === "comment" || node.type === "directive") return "";
  return childNodes(node).map(markupText).join("");
};

const textOf = (node: MarkupNode | null): string => (node ? collapse(markupText(node)) : "");

const descendants = (node: MarkupNode, found: MarkupNode[] = []): MarkupNode[] => {
  for (const child of childNodes(node)) {
    if (isElement(child)) found.push(child);
    descendants(child, found);
  }
  return found;
};

const findFirstElement = (node: MarkupNode, match: (element: MarkupNode) => boolean): MarkupNode | null =>
  descendants(node).find(match) ?? null;

const SKIP_TEXT_TAGS = new Set(["script", "style", "noscript", "template", "svg", "iframe", "form", "button"]);

const BLOCK_TEXT_TAGS = new Set([
  "p", "div", "section", "article", "li", "br", "tr", "pre", "blockquote", "table",
  "ul", "ol", "header", "footer", "nav", "main", "figure", "figcaption", "h1", "h2",
  "h3", "h4", "h5", "h6",
]);

const blockText = (node: MarkupNode): string => {
  if (node.type === "text") return node.data ?? "";
  const name = localName(node);
  if (SKIP_TEXT_TAGS.has(name)) return "";
  const inner = childNodes(node).map(blockText).join("");
  return BLOCK_TEXT_TAGS.has(name) ? `\n${inner}\n` : inner;
};

/** Readable plain text with block boundaries kept as paragraph breaks. */
export const htmlToPlainText = (node: MarkupNode): string => blockText(node)
  .split("\n")
  .map((line) => line.replace(/[\t\u00a0\u200b]+/g, " ").replace(/ {2,}/g, " ").trim())
  .join("\n")
  .replace(/\n{3,}/g, "\n\n")
  .trim();

const absoluteUrl = (href: string, baseUrl: string): string | null => {
  const value = href.trim();
  if (!value || value.startsWith("#")) return null;
  try {
    const resolved = new URL(value, baseUrl);
    return resolved.protocol === "http:" || resolved.protocol === "https:" ? resolved.toString() : null;
  } catch {
    return null;
  }
};

// --- OPDS 1.2 Atom ---------------------------------------------------------

const OPDS_ACQUISITION_FORMATS: Record<string, BookFormat> = {
  "application/epub+zip": "epub",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

const linksOf = (node: MarkupNode): MarkupNode[] =>
  childElements(node).filter((child) => localName(child) === "link");

const relOf = (link: MarkupNode) => attribute(link, "rel").toLowerCase();

const isAcquisitionLink = (link: MarkupNode) =>
  relOf(link).includes("acquisition") || relOf(link).includes("open-access");

const isNavigationLink = (link: MarkupNode) =>
  relOf(link).includes("subsection") || attribute(link, "type").toLowerCase().includes("profile=opds-catalog");

const entryCoverLink = (entry: MarkupNode): MarkupNode | null => {
  const links = linksOf(entry);
  return links.find((link) => relOf(link).includes("image/thumbnail"))
    ?? links.find((link) => relOf(link).includes("/image"))
    ?? links.find((link) => attribute(link, "type").toLowerCase().startsWith("image/"))
    ?? null;
};

const parseOpdsEntry = (entry: MarkupNode, baseUrl: string): BookCatalogEntry | null => {
  let downloadUrl: string | null = null;
  let format: BookFormat | null = null;
  let detailUrl: string | null = null;

  for (const link of linksOf(entry)) {
    const href = absoluteUrl(attribute(link, "href"), baseUrl);
    if (!href) continue;
    if (isAcquisitionLink(link)) {
      const candidate = OPDS_ACQUISITION_FORMATS[attribute(link, "type").toLowerCase()];
      if (!candidate) continue;
      downloadUrl ??= href;
      format ??= candidate;
    } else if (isNavigationLink(link)) {
      detailUrl ??= href;
    }
  }

  if (!downloadUrl && !detailUrl) return null;

  const authorNode = firstChild(entry, "author");
  const cover = entryCoverLink(entry);
  return {
    title: textOf(firstChild(entry, "title")),
    author: textOf(authorNode ? firstChild(authorNode, "name") : null),
    summary: textOf(firstChild(entry, "summary")) || textOf(firstChild(entry, "content")),
    coverUrl: cover ? absoluteUrl(attribute(cover, "href"), baseUrl) : null,
    downloadUrl,
    format,
    detailUrl,
    isNavigation: !downloadUrl,
  };
};

/** Parses one OPDS 1.2 Atom feed into catalogue rows. */
export const parseOpdsFeed = (xml: string, feedUrl: string): BookSourceBrowseResult => {
  const document = parseMarkup(xml, true);
  const feed = childElements(document).find((node) => localName(node) === "feed") ?? document;
  const feedLinks = linksOf(feed);

  const searchLink = feedLinks.find((link) => relOf(link) === "search");
  const nextLink = feedLinks.find((link) => relOf(link) === "next");

  const entries = childElements(feed)
    .filter((node) => localName(node) === "entry")
    .map((entry) => parseOpdsEntry(entry, feedUrl))
    .filter((entry): entry is BookCatalogEntry => entry !== null);

  return {
    title: textOf(firstChild(feed, "title")),
    entries,
    nextPageUrl: nextLink ? absoluteUrl(attribute(nextLink, "href"), feedUrl) : null,
    searchTemplateUrl: searchLink ? absoluteUrl(attribute(searchLink, "href"), feedUrl) : null,
  };
};

// --- legado selectors -----------------------------------------------------

type SelectorStep = { tag: string | null; id: string | null; classes: string[] };

export type CompiledLegadoRule = {
  steps: SelectorStep[];
  attribute: string | null;
  pattern: RegExp | null;
  replacement: string;
};

const TEXT_ATTRIBUTES = new Set(["text", "owntext", "all"]);

const parseSelectorStep = (token: string): SelectorStep | null => {
  const match = /^([a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)$/.exec(token);
  if (!match) return null;
  const step: SelectorStep = { tag: match[1]?.toLowerCase() ?? null, id: null, classes: [] };
  for (const marker of match[2].match(/[.#][\w-]+/g) ?? []) {
    if (marker.startsWith("#")) step.id = marker.slice(1);
    else step.classes.push(marker.slice(1));
  }
  return step;
};

/**
 * Compiles the legado selector subset this server executes: an optional
 * `@css:` prefix, descendant steps, `@attr` extraction, and a trailing
 * `##pattern##replacement` regex extracted from the first match.
 */
export const compileLegadoRule = (rule: string): CompiledLegadoRule | null => {
  let rest = rule.trim();
  if (!rest) return null;
  if (rest.toLowerCase().startsWith("@css:")) rest = rest.slice("@css:".length).trim();

  let pattern: RegExp | null = null;
  let replacement = "";
  const regexIndex = rest.indexOf("##");
  if (regexIndex !== -1) {
    const [rawPattern, rawReplacement] = rest.slice(regexIndex + 2).split("##");
    rest = rest.slice(0, regexIndex).trim();
    if (rawPattern) {
      try {
        pattern = new RegExp(rawPattern);
        replacement = rawReplacement ?? "";
      } catch {
        pattern = null;
      }
    }
  }

  let attr: string | null = null;
  const attributeIndex = rest.lastIndexOf("@");
  if (attributeIndex > 0) {
    attr = rest.slice(attributeIndex + 1).trim() || null;
    if (attr) rest = rest.slice(0, attributeIndex).trim();
  }

  const steps = rest.split(/\s+/).map(parseSelectorStep);
  if (!steps.length || steps.includes(null)) return null;
  return { steps: steps as SelectorStep[], attribute: attr, pattern, replacement };
};

const matchesStep = (node: MarkupNode, step: SelectorStep): boolean => {
  if (step.tag && localName(node) !== step.tag) return false;
  if (step.id && attribute(node, "id") !== step.id) return false;
  if (!step.classes.length) return true;
  const classes = attribute(node, "class").split(/\s+/);
  return step.classes.every((name) => classes.includes(name));
};

export const selectLegadoNodes = (root: MarkupNode, rule: CompiledLegadoRule): MarkupNode[] => {
  let current = [root];
  for (const step of rule.steps) {
    const next: MarkupNode[] = [];
    const matched = new Set<MarkupNode>();
    for (const node of current) {
      for (const candidate of descendants(node)) {
        if (matched.has(candidate) || !matchesStep(candidate, step)) continue;
        matched.add(candidate);
        next.push(candidate);
      }
    }
    current = next;
    if (!current.length) break;
  }
  return current;
};

const ruleValue = (node: MarkupNode, rule: CompiledLegadoRule): string => {
  const name = rule.attribute;
  let value = !name || TEXT_ATTRIBUTES.has(name.toLowerCase())
    ? collapse(markupText(node))
    : attribute(node, name);
  if (rule.pattern) value = value.replace(rule.pattern, rule.replacement);
  return value.trim();
};

const firstRuleValue = (root: MarkupNode, rule: CompiledLegadoRule | null): string => {
  if (!rule) return "";
  const [node] = selectLegadoNodes(root, rule);
  return node ? ruleValue(node, rule) : "";
};

const compileBlocks = (rules: LegadoRuleBlock | undefined): Record<string, CompiledLegadoRule | null> => {
  const compiled: Record<string, CompiledLegadoRule | null> = {};
  for (const [key, rule] of Object.entries(rules ?? {})) compiled[key] = compileLegadoRule(rule);
  return compiled;
};

/** Rules are authored as strings; anything else is ignored on import. */
const toRuleBlock = (value: unknown): LegadoRuleBlock | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const block: LegadoRuleBlock = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw === "string" && raw.trim()) block[key] = raw.trim();
  }
  return Object.keys(block).length ? block : undefined;
};

// --- legado execution -----------------------------------------------------

export const parseLegadoSearchResults = (
  html: string,
  options: { pageUrl: string; rules: BookSourceConfig },
): BookCatalogEntry[] => {
  const document = parseMarkup(html, false);
  const searchRules = compileBlocks(options.rules.ruleSearch);
  const items = searchRules.bookList ? selectLegadoNodes(document, searchRules.bookList) : [];

  const entries: BookCatalogEntry[] = [];
  for (const item of items) {
    const title = firstRuleValue(item, searchRules.name ?? null);
    if (!title) continue;
    const bookUrl = firstRuleValue(item, searchRules.bookUrl ?? null);
    const coverUrl = firstRuleValue(item, searchRules.coverUrl ?? null);
    entries.push({
      title,
      author: firstRuleValue(item, searchRules.author ?? null),
      summary: firstRuleValue(item, searchRules.intro ?? null),
      coverUrl: coverUrl ? absoluteUrl(coverUrl, options.pageUrl) : null,
      downloadUrl: null,
      format: null,
      detailUrl: bookUrl ? absoluteUrl(bookUrl, options.pageUrl) : null,
      isNavigation: false,
    });
  }
  return entries;
};

export const parseLegadoChapters = (
  html: string,
  options: { pageUrl: string; rules: BookSourceConfig },
): BookChapter[] => {
  const document = parseMarkup(html, false);
  const tocRules = compileBlocks(options.rules.ruleToc);
  const items = tocRules.chapterList ? selectLegadoNodes(document, tocRules.chapterList) : [];

  const chapters: BookChapter[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const url = absoluteUrl(firstRuleValue(item, tocRules.chapterUrl ?? null), options.pageUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    chapters.push({ title: firstRuleValue(item, tocRules.chapterName ?? null) || `Chapter ${chapters.length + 1}`, url });
  }
  return chapters;
};

export const parseLegadoChapterText = (html: string, rules: BookSourceConfig): string => {
  const contentRule = compileLegadoRule(rules.ruleContent?.content ?? "");
  if (!contentRule) return "";
  const document = parseMarkup(html, false);
  return selectLegadoNodes(document, contentRule).map(htmlToPlainText).join("\n\n").trim();
};

export type LegadoSourceDraft = {
  name: string;
  url: string;
  config: BookSourceConfig;
};

const toSourceDraft = (item: unknown): LegadoSourceDraft | null => {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const record = item as Record<string, unknown>;
  const name = typeof record.bookSourceName === "string" ? record.bookSourceName.trim() : "";
  const url = typeof record.bookSourceUrl === "string" ? record.bookSourceUrl.trim() : "";
  if (!name || !url) return null;

  const config: BookSourceConfig = {};
  if (typeof record.searchUrl === "string" && record.searchUrl.trim()) config.searchUrl = record.searchUrl.trim();
  const ruleSearch = toRuleBlock(record.ruleSearch);
  if (ruleSearch) config.ruleSearch = ruleSearch;
  const ruleToc = toRuleBlock(record.ruleToc);
  if (ruleToc) config.ruleToc = ruleToc;
  const ruleContent = toRuleBlock(record.ruleContent);
  if (ruleContent) config.ruleContent = ruleContent;
  const headers = toRuleBlock(record.headers ?? record.header);
  if (headers) config.headers = headers;

  return { name: name.slice(0, 120), url: url.slice(0, 2000), config };
};

const SOURCE_LIST_KEYS = ["bookSources", "sources", "data"];

/** Parses a legado JSON export (one source, an array, or `{ bookSources: [] }`). */
export const parseLegadoSources = (jsonText: string): LegadoSourceDraft[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("The pasted legado book source is not valid JSON.");
  }

  let items: unknown[] = [];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const listKey = SOURCE_LIST_KEYS.find((key) => Array.isArray(record[key]));
    items = listKey ? record[listKey] as unknown[] : [parsed];
  }

  const drafts = items.map(toSourceDraft).filter((draft): draft is LegadoSourceDraft => draft !== null);
  if (!drafts.length) throw new Error("The legado JSON contains no book source with a name and a URL.");
  return drafts;
};

export const buildLegadoSearchUrl = (config: BookSourceConfig, key: string, page = 1): string | null => {
  const template = config.searchUrl?.trim();
  if (!template) return null;
  const url = template
    .replaceAll("{{key}}", encodeURIComponent(key))
    .replaceAll("{{page}}", String(page));
  return absoluteUrl(url, template);
};

// --- web documentation books ----------------------------------------------

export const WEBBOOK_MAX_CHAPTERS = 120;

const normalizedPageUrl = (value: string) => {
  const url = new URL(value);
  url.hash = "";
  return url.toString();
};

/** Same-origin navigation links of a documentation table of contents. */
export const extractWebBookChapters = (
  html: string,
  pageUrl: string,
  limit = WEBBOOK_MAX_CHAPTERS,
): BookChapter[] => {
  const document = parseMarkup(html, false);
  const nav = findFirstElement(document, (node) => localName(node) === "nav");
  const scope = nav ?? document;
  const origin = new URL(pageUrl).origin;
  const self = normalizedPageUrl(pageUrl);

  const chapters: BookChapter[] = [];
  const seen = new Set<string>([self]);
  for (const node of descendants(scope)) {
    if (localName(node) !== "a") continue;
    const url = absoluteUrl(attribute(node, "href"), pageUrl);
    if (!url) continue;
    const target = new URL(url);
    if (target.origin !== origin) continue;
    const key = normalizedPageUrl(url);
    const title = textOf(node);
    if (!title || seen.has(key)) continue;
    seen.add(key);
    chapters.push({ title, url: key });
    if (chapters.length >= limit) break;
  }
  return chapters;
};

/** Chapter heading and readable text from `main`, `article`, or the whole page. */
export const extractWebBookChapter = (html: string): { title: string; text: string } => {
  const document = parseMarkup(html, false);
  const heading = findFirstElement(document, (node) => localName(node) === "h1")
    ?? findFirstElement(document, (node) => localName(node) === "title");
  const main = findFirstElement(document, (node) => localName(node) === "main")
    ?? findFirstElement(document, (node) => localName(node) === "article")
    ?? findFirstElement(document, (node) => localName(node) === "body")
    ?? document;
  return { title: textOf(heading), text: htmlToPlainText(main) };
};
