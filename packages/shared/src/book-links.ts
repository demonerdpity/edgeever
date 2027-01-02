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
