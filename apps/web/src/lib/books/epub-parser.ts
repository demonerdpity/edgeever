import DOMPurify from "dompurify";
import {
  BlobWriter,
  TextWriter,
  Uint8ArrayReader,
  ZipReader,
  type Entry,
  type FileEntry,
} from "@zip.js/zip.js";

export interface EpubTocItem {
  id: string;
  label: string;
  href: string;
  chapterIndex: number;
  fragment?: string;
  children: EpubTocItem[];
}

export interface EpubChapter {
  index: number;
  id: string;
  href: string;
  title: string;
  html: string;
  text: string;
  footnotes: Record<string, string>;
}

export interface EpubMetadata {
  title: string;
  author: string;
  description: string;
  coverBlob: Blob | null;
}

export interface ParsedEpub extends EpubMetadata {
  toc: EpubTocItem[];
  chapters: EpubChapter[];
  revokeUrls: () => void;
}

interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string[];
}

interface OpfPackage {
  opfPath: string;
  title: string;
  author: string;
  description: string;
  coverItem: ManifestItem | null;
  manifest: Map<string, ManifestItem>;
  spineIds: string[];
  ncxId: string | null;
}

const ALLOWED_CHAPTER_TAGS = [
  "h1", "h2", "h3", "h4", "h5", "h6",
  "p", "blockquote", "em", "strong", "a", "img",
  "figure", "figcaption", "ul", "ol", "li",
  "pre", "code", "table", "thead", "tbody", "tfoot", "tr", "td", "th",
  "hr", "br", "sup", "sub", "span", "div", "section", "aside",
];

const ALLOWED_CHAPTER_ATTRS = [
  "id", "href", "src", "alt", "title", "colspan", "rowspan",
  "data-epub-href", "data-footnote-ref",
];

// Allow safe web protocols plus blob: URLs generated from local EPUB zip entries.
const ALLOWED_URI_REGEXP =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i;

const EXTERNAL_SCHEME_PATTERN = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const FOOTNOTE_ID_PATTERN = /(?:^|[-_:.])(?:fn|note|footnote|endnote)(?:[-_:.]?\w*)?$/i;

const normalizeZipPath = (rawPath: string): string => {
  const cleaned = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts: string[] = [];
  for (const segment of cleaned.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.join("/");
};

const safeDecodeUri = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const splitHref = (rawHref: string): { path: string; fragment?: string } => {
  const hashIndex = rawHref.indexOf("#");
  const withoutFragment = hashIndex >= 0 ? rawHref.slice(0, hashIndex) : rawHref;
  const fragment = hashIndex >= 0 ? rawHref.slice(hashIndex + 1) : undefined;
  const queryIndex = withoutFragment.indexOf("?");
  const path = queryIndex >= 0 ? withoutFragment.slice(0, queryIndex) : withoutFragment;
  return {
    path: safeDecodeUri(path),
    fragment: fragment ? safeDecodeUri(fragment) : undefined,
  };
};

const resolveRelativePath = (baseFilePath: string, relativePath: string): string => {
  if (!relativePath) return normalizeZipPath(baseFilePath);
  if (relativePath.startsWith("/")) return normalizeZipPath(relativePath);
  const normalizedBase = normalizeZipPath(baseFilePath);
  const slashIndex = normalizedBase.lastIndexOf("/");
  const baseDir = slashIndex >= 0 ? normalizedBase.slice(0, slashIndex + 1) : "";
  return normalizeZipPath(`${baseDir}${relativePath}`);
};

const isFileEntry = (entry: Entry): entry is FileEntry => !entry.directory;

const buildEntryLookup = (entries: Entry[]): Map<string, FileEntry> => {
  const lookup = new Map<string, FileEntry>();
  for (const entry of entries) {
    if (!isFileEntry(entry)) continue;
    const normalized = normalizeZipPath(entry.filename);
    const decoded = normalizeZipPath(safeDecodeUri(entry.filename));
    lookup.set(normalized, entry);
    lookup.set(normalized.toLowerCase(), entry);
    if (decoded !== normalized) {
      lookup.set(decoded, entry);
      lookup.set(decoded.toLowerCase(), entry);
    }
  }
  return lookup;
};

const findEntry = (lookup: Map<string, FileEntry>, path: string): FileEntry | null => {
  const normalized = normalizeZipPath(path);
  return lookup.get(normalized) ?? lookup.get(normalized.toLowerCase()) ?? null;
};

const readEntryText = async (entry: FileEntry): Promise<string> =>
  entry.getData(new TextWriter());

const readEntryBlob = async (entry: FileEntry, mimeType?: string): Promise<Blob> =>
  entry.getData(new BlobWriter(mimeType));

const parseXmlDocument = (source: string): Document => {
  if (typeof DOMParser === "undefined") {
    throw new Error("DOMParser is required to parse EPUB documents.");
  }
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(source, "application/xml");
  if (!xmlDoc.getElementsByTagName("parsererror").length) return xmlDoc;
  return parser.parseFromString(source, "text/html");
};

const parseChapterDocument = (source: string): Document => {
  if (typeof DOMParser === "undefined") {
    throw new Error("DOMParser is required to parse EPUB chapters.");
  }
  const parser = new DOMParser();
  const xhtmlDoc = parser.parseFromString(source, "application/xhtml+xml");
  if (!xhtmlDoc.getElementsByTagName("parsererror").length && xhtmlDoc.documentElement) {
    return xhtmlDoc;
  }
  return parser.parseFromString(source, "text/html");
};

const getLocalName = (element: Element): string => {
  const raw = element.localName || element.tagName;
  const colonIndex = raw.indexOf(":");
  return (colonIndex >= 0 ? raw.slice(colonIndex + 1) : raw).toLowerCase();
};

const findElementsByLocalName = (root: Document | Element, localName: string): Element[] => {
  const target = localName.toLowerCase();
  const matches: Element[] = [];
  const all = root.getElementsByTagName("*");
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if (target === "*" || getLocalName(el) === target) matches.push(el);
  }
  return matches;
};

const getDirectChildrenByLocalName = (parent: Element, localName: string): Element[] => {
  const target = localName.toLowerCase();
  const matches: Element[] = [];
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i];
    if (getLocalName(child) === target) matches.push(child);
  }
  return matches;
};

const getAttributeByLocalName = (element: Element, localName: string): string | null => {
  const direct = element.getAttribute(localName);
  if (direct !== null) return direct;
  const target = localName.toLowerCase();
  for (let i = 0; i < element.attributes.length; i += 1) {
    const attr = element.attributes[i];
    const name = attr.localName || attr.name;
    const colonIndex = name.indexOf(":");
    const attrLocal = (colonIndex >= 0 ? name.slice(colonIndex + 1) : name).toLowerCase();
    if (attrLocal === target) return attr.value;
  }
  return null;
};

const getEpubTypeTokens = (element: Element): string[] => {
  const raw =
    element.getAttribute("epub:type") ??
    element.getAttributeNS?.("http://www.idpf.org/2007/ops", "type") ??
    "";
  return raw.trim().toLowerCase().split(/\s+/).filter(Boolean);
};

const normalizeWhitespace = (text: string): string =>
  text.replace(/\s+/g, " ").trim();

const guessMimeType = (path: string): string => {
  const lower = path.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
};

const locateOpfPath = async (
  entries: Entry[],
  lookup: Map<string, FileEntry>,
): Promise<string> => {
  const containerEntry = findEntry(lookup, "META-INF/container.xml");
  if (containerEntry) {
    const xml = await readEntryText(containerEntry);
    const doc = parseXmlDocument(xml);
    const rootfiles = findElementsByLocalName(doc, "rootfile");
    const preferred =
      rootfiles.find((el) => el.getAttribute("media-type") === "application/oebps-package+xml") ??
      rootfiles[0];
    const fullPath = preferred?.getAttribute("full-path")?.trim();
    if (fullPath) return normalizeZipPath(safeDecodeUri(fullPath));
  }

  const fallbackOpf = entries.find(
    (entry) => isFileEntry(entry) && entry.filename.toLowerCase().endsWith(".opf"),
  );
  if (fallbackOpf) return normalizeZipPath(fallbackOpf.filename);
  throw new Error("Invalid EPUB archive: OPF package document not found.");
};

const parseOpfPackage = async (
  opfPath: string,
  lookup: Map<string, FileEntry>,
): Promise<OpfPackage> => {
  const opfEntry = findEntry(lookup, opfPath);
  if (!opfEntry) {
    throw new Error(`Invalid EPUB archive: missing OPF file "${opfPath}".`);
  }

  const opfDoc = parseXmlDocument(await readEntryText(opfEntry));
  const metadataEl = findElementsByLocalName(opfDoc, "metadata")[0] ?? opfDoc;

  const title = normalizeWhitespace(
    findElementsByLocalName(metadataEl, "title")[0]?.textContent ?? "",
  );
  const authors = findElementsByLocalName(metadataEl, "creator")
    .map((el) => normalizeWhitespace(el.textContent ?? ""))
    .filter(Boolean);
  const description = normalizeWhitespace(
    findElementsByLocalName(metadataEl, "description")[0]?.textContent ?? "",
  );

  const manifest = new Map<string, ManifestItem>();
  for (const itemEl of findElementsByLocalName(opfDoc, "item")) {
    const id = itemEl.getAttribute("id")?.trim();
    const rawHref = itemEl.getAttribute("href")?.trim();
    if (!id || !rawHref) continue;
    const { path: decodedHref } = splitHref(rawHref);
    const href = resolveRelativePath(opfPath, decodedHref);
    const mediaType = itemEl.getAttribute("media-type")?.trim() ?? "";
    const properties = (itemEl.getAttribute("properties") ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    manifest.set(id, { id, href, mediaType, properties });
  }

  let coverItem: ManifestItem | null = null;
  for (const item of manifest.values()) {
    if (item.properties.includes("cover-image")) {
      coverItem = item;
      break;
    }
  }

  if (!coverItem) {
    const metaEls = findElementsByLocalName(metadataEl, "meta");
    const coverMeta = metaEls.find(
      (el) => el.getAttribute("name")?.trim().toLowerCase() === "cover",
    );
    const coverContent = coverMeta?.getAttribute("content")?.trim();
    if (coverContent) {
      coverItem = manifest.get(coverContent) ?? null;
      if (!coverItem) {
        const resolvedCoverPath = resolveRelativePath(opfPath, coverContent);
        for (const item of manifest.values()) {
          if (item.href.toLowerCase() === resolvedCoverPath.toLowerCase()) {
            coverItem = item;
            break;
          }
        }
      }
    }
  }

  if (!coverItem) {
    for (const item of manifest.values()) {
      if (
        item.mediaType.startsWith("image/") &&
        (item.id.toLowerCase().includes("cover") || item.href.toLowerCase().includes("cover"))
      ) {
        coverItem = item;
        break;
      }
    }
  }

  const spineEl = findElementsByLocalName(opfDoc, "spine")[0];
  const ncxId = spineEl?.getAttribute("toc")?.trim() || null;
  const spineIds = spineEl
    ? findElementsByLocalName(spineEl, "itemref")
        .map((el) => el.getAttribute("idref")?.trim() ?? "")
        .filter(Boolean)
    : [];

  return {
    opfPath,
    title,
    author: authors.join(", "),
    description,
    coverItem,
    manifest,
    spineIds,
    ncxId,
  };
};

const extractCoverBlob = async (
  coverItem: ManifestItem | null,
  lookup: Map<string, FileEntry>,
): Promise<Blob | null> => {
  if (!coverItem) return null;
  const coverEntry = findEntry(lookup, coverItem.href);
  if (!coverEntry) return null;
  return readEntryBlob(coverEntry, coverItem.mediaType || guessMimeType(coverItem.href));
};

const getPurifier = (): typeof DOMPurify | null => {
  if (typeof DOMPurify?.sanitize === "function") return DOMPurify;
  const createPurifier = DOMPurify as unknown as ((win: Window) => typeof DOMPurify) | undefined;
  if (typeof createPurifier === "function" && typeof globalThis.window !== "undefined") {
    const instance = createPurifier(globalThis.window);
    if (typeof instance?.sanitize === "function") return instance;
  }
  return null;
};

const sanitizeChapterHtml = (rawHtml: string): string => {
  const purifier = getPurifier();
  if (purifier) {
    return String(
      purifier.sanitize(rawHtml, {
        ALLOWED_TAGS: ALLOWED_CHAPTER_TAGS,
        ALLOWED_ATTR: ALLOWED_CHAPTER_ATTRS,
        ALLOWED_URI_REGEXP,
        ALLOW_DATA_ATTR: false,
      }),
    );
  }

  // Fallback for DOM-less test runtimes without jsdom/window.
  return rawHtml
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\bjavascript:/gi, "");
};

const isFootnoteElement = (element: Element): boolean => {
  const epubTypes = getEpubTypeTokens(element);
  if (epubTypes.some((t) => t === "footnote" || t === "endnote" || t === "rearnote" || t === "note")) {
    return true;
  }
  const role = element.getAttribute("role")?.trim().toLowerCase();
  if (role === "doc-footnote" || role === "doc-endnote") return true;

  const id = element.getAttribute("id")?.trim();
  if (!id) return false;
  if (getLocalName(element) === "aside") return true;
  return FOOTNOTE_ID_PATTERN.test(id);
};

const resolveImageObjectUrl = async (
  targetPath: string,
  lookup: Map<string, FileEntry>,
  manifestByHref: Map<string, ManifestItem>,
  urlCache: Map<string, string>,
  createdUrls: Set<string>,
): Promise<string | null> => {
  const normalized = normalizeZipPath(targetPath);
  const existing = urlCache.get(normalized);
  if (existing) return existing;

  const entry = findEntry(lookup, normalized);
  if (!entry) return null;
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;

  const manifestItem = manifestByHref.get(normalized.toLowerCase());
  const blob = await readEntryBlob(entry, manifestItem?.mediaType || guessMimeType(normalized));
  const objectUrl = URL.createObjectURL(blob);
  urlCache.set(normalized, objectUrl);
  createdUrls.add(objectUrl);
  return objectUrl;
};

const parseNavToc = async (
  navItem: ManifestItem,
  lookup: Map<string, FileEntry>,
  hrefToChapterIndex: Map<string, number>,
): Promise<EpubTocItem[]> => {
  const navEntry = findEntry(lookup, navItem.href);
  if (!navEntry) return [];
  const doc = parseChapterDocument(await readEntryText(navEntry));
  const navElements = findElementsByLocalName(doc, "nav");
  const tocNav =
    navElements.find((nav) => getEpubTypeTokens(nav).includes("toc")) ??
    navElements.find((nav) => nav.getAttribute("role")?.toLowerCase() === "doc-toc") ??
    navElements[0];
  if (!tocNav) return [];

  const rootList = getDirectChildrenByLocalName(tocNav, "ol")[0] ??
    findElementsByLocalName(tocNav, "ol")[0];
  if (!rootList) return [];

  let counter = 0;
  const walkList = (ol: Element): EpubTocItem[] => {
    const items: EpubTocItem[] = [];
    for (const li of getDirectChildrenByLocalName(ol, "li")) {
      const anchor = getDirectChildrenByLocalName(li, "a")[0];
      const span = getDirectChildrenByLocalName(li, "span")[0];
      const label = normalizeWhitespace((anchor ?? span)?.textContent ?? "");
      const rawHref = anchor?.getAttribute("href")?.trim() ?? "";

      const nestedOl = getDirectChildrenByLocalName(li, "ol")[0];
      const children = nestedOl ? walkList(nestedOl) : [];

      let resolvedHref = "";
      let fragment: string | undefined;
      let chapterIndex = -1;

      if (rawHref && !EXTERNAL_SCHEME_PATTERN.test(rawHref)) {
        const split = splitHref(rawHref);
        resolvedHref = resolveRelativePath(navItem.href, split.path);
        fragment = split.fragment;
        chapterIndex = hrefToChapterIndex.get(resolvedHref.toLowerCase()) ?? -1;
      }

      if (chapterIndex === -1 && children.length > 0) {
        chapterIndex = children[0].chapterIndex;
        if (!resolvedHref) resolvedHref = children[0].href;
      }

      if (!label && children.length === 0) continue;
      counter += 1;
      items.push({
        id: anchor?.getAttribute("id") || li.getAttribute("id") || `toc-${counter}`,
        label: label || `Section ${counter}`,
        href: resolvedHref,
        chapterIndex,
        ...(fragment ? { fragment } : {}),
        children,
      });
    }
    return items;
  };

  return walkList(rootList);
};

const parseNcxToc = async (
  ncxHref: string,
  lookup: Map<string, FileEntry>,
  hrefToChapterIndex: Map<string, number>,
): Promise<EpubTocItem[]> => {
  const ncxEntry = findEntry(lookup, ncxHref);
  if (!ncxEntry) return [];
  const doc = parseXmlDocument(await readEntryText(ncxEntry));
  const navMap = findElementsByLocalName(doc, "navmap")[0];
  if (!navMap) return [];

  let counter = 0;
  const walkPoints = (parent: Element): EpubTocItem[] => {
    const items: EpubTocItem[] = [];
    for (const point of getDirectChildrenByLocalName(parent, "navpoint")) {
      const navLabel = getDirectChildrenByLocalName(point, "navlabel")[0];
      const textEl = navLabel ? getDirectChildrenByLocalName(navLabel, "text")[0] : undefined;
      const contentEl = getDirectChildrenByLocalName(point, "content")[0];
      const label = normalizeWhitespace(textEl?.textContent ?? "");
      const rawSrc = contentEl?.getAttribute("src")?.trim() ?? "";

      const children = walkPoints(point);

      let resolvedHref = "";
      let fragment: string | undefined;
      let chapterIndex = -1;

      if (rawSrc && !EXTERNAL_SCHEME_PATTERN.test(rawSrc)) {
        const split = splitHref(rawSrc);
        resolvedHref = resolveRelativePath(ncxHref, split.path);
        fragment = split.fragment;
        chapterIndex = hrefToChapterIndex.get(resolvedHref.toLowerCase()) ?? -1;
      }

      if (chapterIndex === -1 && children.length > 0) {
        chapterIndex = children[0].chapterIndex;
        if (!resolvedHref) resolvedHref = children[0].href;
      }

      if (!label && children.length === 0) continue;
      counter += 1;
      items.push({
        id: point.getAttribute("id") || `ncx-${counter}`,
        label: label || `Section ${counter}`,
        href: resolvedHref,
        chapterIndex,
        ...(fragment ? { fragment } : {}),
        children,
      });
    }
    return items;
  };

  return walkPoints(navMap);
};

const buildFirstTocTitleByChapter = (toc: EpubTocItem[]): Map<number, string> => {
  const map = new Map<number, string>();
  const visit = (items: EpubTocItem[]) => {
    for (const item of items) {
      if (item.chapterIndex >= 0 && !map.has(item.chapterIndex) && item.label) {
        map.set(item.chapterIndex, item.label);
      }
      if (item.children.length > 0) visit(item.children);
    }
  };
  visit(toc);
  return map;
};

const extractHeadingTitle = (doc: Document, body: Element): string => {
  for (const tag of ["h1", "h2", "h3"]) {
    const heading = findElementsByLocalName(body, tag)[0];
    const text = normalizeWhitespace(heading?.textContent ?? "");
    if (text) return text;
  }
  const headTitle = normalizeWhitespace(findElementsByLocalName(doc, "title")[0]?.textContent ?? "");
  return headTitle;
};

/**
 * Lightweight metadata + cover extractor for instant bookshelf import without
 * decompressing or sanitizing all chapters.
 */
export const extractEpubMetadata = async (bytes: Uint8Array): Promise<EpubMetadata> => {
  const zipReader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  try {
    const entries = await zipReader.getEntries();
    const lookup = buildEntryLookup(entries);
    const opfPath = await locateOpfPath(entries, lookup);
    const pkg = await parseOpfPackage(opfPath, lookup);
    const coverBlob = await extractCoverBlob(pkg.coverItem, lookup);
    return {
      title: pkg.title,
      author: pkg.author,
      description: pkg.description,
      coverBlob,
    };
  } finally {
    await zipReader.close();
  }
};

/**
 * Parses an EPUB archive into sanitized chapters, TOC tree, metadata, cover Blob,
 * and a `revokeUrls` cleanup callback for all generated object URLs.
 */
export const parseEpubBytes = async (bytes: Uint8Array): Promise<ParsedEpub> => {
  const createdUrls = new Set<string>();
  const revokeUrls = () => {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      for (const url of createdUrls) {
        URL.revokeObjectURL(url);
      }
    }
    createdUrls.clear();
  };

  const zipReader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  try {
    const entries = await zipReader.getEntries();
    const lookup = buildEntryLookup(entries);
    const opfPath = await locateOpfPath(entries, lookup);
    const pkg = await parseOpfPackage(opfPath, lookup);
    const coverBlob = await extractCoverBlob(pkg.coverItem, lookup);

    const manifestByHref = new Map<string, ManifestItem>();
    for (const item of pkg.manifest.values()) {
      manifestByHref.set(item.href.toLowerCase(), item);
    }

    const spineItems = pkg.spineIds
      .map((id) => pkg.manifest.get(id))
      .filter((item): item is ManifestItem => item !== undefined);

    const hrefToChapterIndex = new Map<string, number>();
    spineItems.forEach((item, index) => {
      hrefToChapterIndex.set(item.href.toLowerCase(), index);
    });

    // Resolve TOC: EPUB3 nav first, then EPUB2 NCX, then fallback to spine chapters.
    let toc: EpubTocItem[] = [];
    const navItem = Array.from(pkg.manifest.values()).find((item) =>
      item.properties.includes("nav"),
    );
    if (navItem) {
      toc = await parseNavToc(navItem, lookup, hrefToChapterIndex);
    }

    if (toc.length === 0) {
      const ncxItem =
        (pkg.ncxId ? pkg.manifest.get(pkg.ncxId) : undefined) ??
        Array.from(pkg.manifest.values()).find(
          (item) =>
            item.mediaType === "application/x-dtbncx+xml" ||
            item.href.toLowerCase().endsWith(".ncx"),
        );
      if (ncxItem) {
        toc = await parseNcxToc(ncxItem.href, lookup, hrefToChapterIndex);
      }
    }

    const tocTitleByChapter = buildFirstTocTitleByChapter(toc);
    const urlCache = new Map<string, string>();
    const chapters: EpubChapter[] = [];

    for (let index = 0; index < spineItems.length; index += 1) {
      const item = spineItems[index];
      const entry = findEntry(lookup, item.href);
      if (!entry) continue;

      const rawSource = await readEntryText(entry);
      const doc = parseChapterDocument(rawSource);
      const body = findElementsByLocalName(doc, "body")[0] ?? doc.documentElement;
      if (!body) continue;

      // Replace <img src> with object URLs from zip entries.
      for (const img of findElementsByLocalName(body, "img")) {
        const rawSrc = img.getAttribute("src")?.trim();
        if (!rawSrc || EXTERNAL_SCHEME_PATTERN.test(rawSrc)) continue;
        const { path } = splitHref(rawSrc);
        const resolvedPath = resolveRelativePath(item.href, path);
        const objectUrl = await resolveImageObjectUrl(
          resolvedPath,
          lookup,
          manifestByHref,
          urlCache,
          createdUrls,
        );
        if (objectUrl) {
          img.setAttribute("src", objectUrl);
        }
      }

      // Convert SVG <image xlink:href="..."> wrappers into standard <img> tags
      // so illustrations and SVG cover wrappers survive HTML sanitization.
      for (const svgImage of findElementsByLocalName(body, "image")) {
        const rawHref = getAttributeByLocalName(svgImage, "href")?.trim();
        if (!rawHref || EXTERNAL_SCHEME_PATTERN.test(rawHref)) continue;
        const { path } = splitHref(rawHref);
        const resolvedPath = resolveRelativePath(item.href, path);
        const objectUrl = await resolveImageObjectUrl(
          resolvedPath,
          lookup,
          manifestByHref,
          urlCache,
          createdUrls,
        );
        if (!objectUrl) continue;

        const imgEl = doc.createElement("img");
        imgEl.setAttribute("src", objectUrl);
        const alt = svgImage.getAttribute("alt") ?? svgImage.getAttribute("title") ?? "";
        if (alt) imgEl.setAttribute("alt", alt);

        const parentSvg = svgImage.parentElement && getLocalName(svgImage.parentElement) === "svg"
          ? svgImage.parentElement
          : null;
        if (parentSvg && parentSvg.parentNode) {
          parentSvg.parentNode.replaceChild(imgEl, parentSvg);
        } else if (svgImage.parentNode) {
          svgImage.parentNode.replaceChild(imgEl, svgImage);
        }
      }

      // Extract footnote nodes for inline popover preview.
      const footnotes: Record<string, string> = {};
      for (const el of findElementsByLocalName(body, "*")) {
        if (!isFootnoteElement(el)) continue;
        const id = el.getAttribute("id")?.trim();
        if (!id) continue;
        const noteText = normalizeWhitespace(el.textContent ?? "");
        if (noteText) {
          footnotes[id] = noteText;
        }
      }

      // Rewrite internal chapter links and annotate footnote references.
      for (const anchor of findElementsByLocalName(body, "a")) {
        const rawHref = anchor.getAttribute("href")?.trim();
        if (!rawHref || EXTERNAL_SCHEME_PATTERN.test(rawHref)) continue;

        const { path, fragment } = splitHref(rawHref);
        const resolvedPath = path ? resolveRelativePath(item.href, path) : item.href;
        const epubHref = fragment ? `${resolvedPath}#${fragment}` : resolvedPath;
        anchor.setAttribute("data-epub-href", epubHref);

        const isNoteref =
          getEpubTypeTokens(anchor).includes("noteref") ||
          anchor.getAttribute("role")?.toLowerCase() === "doc-noteref" ||
          (fragment !== undefined && Object.prototype.hasOwnProperty.call(footnotes, fragment));

        if (isNoteref && fragment) {
          anchor.setAttribute("data-footnote-ref", fragment);
        }

        anchor.setAttribute("href", fragment ? `#${fragment}` : "#");
      }

      const headingTitle = extractHeadingTitle(doc, body);
      const chapterTitle =
        tocTitleByChapter.get(index) || headingTitle || `Chapter ${index + 1}`;
      const text = normalizeWhitespace(body.textContent ?? "");
      const html = sanitizeChapterHtml(body.innerHTML);

      chapters.push({
        index: chapters.length,
        id: item.id,
        href: item.href,
        title: chapterTitle,
        html,
        text,
        footnotes,
      });
    }

    if (toc.length === 0) {
      toc = chapters.map((chapter) => ({
        id: `spine-${chapter.index + 1}`,
        label: chapter.title,
        href: chapter.href,
        chapterIndex: chapter.index,
        children: [],
      }));
    }

    return {
      title: pkg.title || chapters[0]?.title || "",
      author: pkg.author,
      description: pkg.description,
      coverBlob,
      toc,
      chapters,
      revokeUrls,
    };
  } catch (error) {
    revokeUrls();
    throw error;
  } finally {
    await zipReader.close();
  }
};
