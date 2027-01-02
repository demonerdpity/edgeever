/**
 * `edgeever-book://` links point a note quote at a passage inside a book on the
 * shelf. The reader resolves the id and restores the saved location.
 */
export const BOOK_LINK_SCHEME = "edgeever-book://";

const BOOK_LINK_PATH_PREFIX = "book/";

const LOCATION_PARAM = "loc";

export type BookLinkTarget = {
  bookId: string;
  loc: string | null;
};

export const createBookLinkHref = (bookId: string, loc?: string | null): string => {
  const normalizedId = encodeURIComponent(bookId.trim());
  const normalizedLoc = typeof loc === "string" ? loc.trim() : "";
  return normalizedLoc
    ? `${BOOK_LINK_SCHEME}${BOOK_LINK_PATH_PREFIX}${normalizedId}?${LOCATION_PARAM}=${encodeURIComponent(normalizedLoc)}`
    : `${BOOK_LINK_SCHEME}${BOOK_LINK_PATH_PREFIX}${normalizedId}`;
};

const decodePart = (value: string): string | null => {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
};

/** The link body after the scheme, or null when the href uses another scheme. */
const linkBody = (href: unknown): string | null =>
  typeof href === "string" && href.trim().toLowerCase().startsWith(BOOK_LINK_SCHEME)
    ? href.trim().slice(BOOK_LINK_SCHEME.length).split("#")[0]
    : null;

export const isBookLinkHref = (href: unknown): boolean => {
  const body = linkBody(href);
  return Boolean(body && body.toLowerCase().startsWith(BOOK_LINK_PATH_PREFIX) && body.length > BOOK_LINK_PATH_PREFIX.length);
};

export const parseBookLinkHref = (href: unknown): BookLinkTarget | null => {
  if (!isBookLinkHref(href)) return null;

  const rest = linkBody(href) as string;
  const queryIndex = rest.indexOf("?");
  const path = queryIndex === -1 ? rest : rest.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : rest.slice(queryIndex + 1);

  const bookId = decodePart(path.slice(BOOK_LINK_PATH_PREFIX.length));
  if (!bookId?.trim()) return null;

  let loc: string | null = null;
  for (const part of query.split("&")) {
    const separator = part.indexOf("=");
    if (separator === -1 || part.slice(0, separator) !== LOCATION_PARAM) continue;
    const decoded = decodePart(part.slice(separator + 1))?.trim();
    if (decoded) loc = decoded;
    break;
  }

  return { bookId: bookId.trim(), loc };
};

export type BookQuoteMarkdownInput = {
  quote: string;
  bookId: string;
  bookTitle?: string | null;
  locationLabel?: string | null;
  loc?: string | null;
};

/** Renders an excerpt as a Markdown quote whose caption links back to the book. */
export const formatBookQuoteMarkdown = (input: BookQuoteMarkdownInput): string => {
  const quoteBlock = input.quote
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => `> ${line}`.trimEnd())
    .join("\n");

  const title = input.bookTitle?.trim() || input.bookId.trim();
  const locationLabel = input.locationLabel?.trim();
  const caption = locationLabel ? `《${title}》· ${locationLabel}` : `《${title}》`;
  const href = createBookLinkHref(input.bookId, input.loc);

  return `${quoteBlock}\n> — [${caption.replaceAll("[", "\\[").replaceAll("]", "\\]")}](${href})`;
};

const MARKDOWN_BOOK_LINK_RE = /\[((?:\\.|[^\]])+)\]\((edgeever-book:\/\/[^)\s]+)\)/gi;

/** Extracts all citations targeting `bookId` from a note's Markdown content. */
export const extractBookCitationsFromMarkdown = (
  markdown: string,
  bookId: string,
): Array<{ loc: string | null; label: string; quote: string }> => {
  const normalizedBookId = bookId.trim();
  if (!markdown || !normalizedBookId) return [];

  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const citations: Array<{ loc: string | null; label: string; quote: string }> = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    if (!line.toLowerCase().includes(BOOK_LINK_SCHEME)) continue;

    MARKDOWN_BOOK_LINK_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = MARKDOWN_BOOK_LINK_RE.exec(line)) !== null) {
      const target = parseBookLinkHref(match[2]);
      if (!target || target.bookId !== normalizedBookId) continue;

      const label = match[1].replace(/\\([[\]])/g, "$1").trim();
      const quoteLines: string[] = [];
      if (line.trimStart().startsWith(">")) {
        for (let prev = lineIndex - 1; prev >= 0 && quoteLines.length < 4; prev--) {
          const trimmed = lines[prev].trimStart();
          if (!trimmed.startsWith(">")) break;
          const body = trimmed.replace(/^>\s?/, "").trim();
          if (!body) continue;
          if (body.toLowerCase().includes(BOOK_LINK_SCHEME)) break;
          quoteLines.unshift(body);
        }
      }

      citations.push({
        loc: target.loc,
        label,
        quote: quoteLines.join(" ").slice(0, 220),
      });
    }
  }

  return citations;
};
