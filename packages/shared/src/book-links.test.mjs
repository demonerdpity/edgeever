import { describe, expect, test } from "bun:test";
import {
  BOOK_LINK_SCHEME,
  createBookLinkHref,
  extractBookCitationsFromMarkdown,
  formatBookQuoteMarkdown,
  isBookLinkHref,
  parseBookLinkHref,
  removeBookCitationFromMarkdown,
} from "./book-links.ts";

describe("edgeever-book links", () => {
  test("builds hrefs with an encoded id and optional location", () => {
    expect(createBookLinkHref("book_1")).toBe("edgeever-book://book/book_1");
    expect(createBookLinkHref("book_1", "epubcfi(/6/4[chap01]!/4/2/2)"))
      .toBe(`edgeever-book://book/book_1?loc=${encodeURIComponent("epubcfi(/6/4[chap01]!/4/2/2)")}`);
    expect(createBookLinkHref(" book_2 ", "  ")).toBe("edgeever-book://book/book_2");
    expect(BOOK_LINK_SCHEME).toBe("edgeever-book://");
  });

  test("encodes every URL-significant character of an id", () => {
    const bookId = "book/a b?c#d&e";
    const href = createBookLinkHref(bookId, "page 12");

    expect(href.startsWith("edgeever-book://book/")).toBe(true);
    expect(href).not.toContain("#");
    expect(parseBookLinkHref(href)).toEqual({ bookId, loc: "page 12" });
  });

  test("parses locations that contain reserved characters", () => {
    const loc = "chapter=3&offset=120";
    expect(parseBookLinkHref(createBookLinkHref("book_3", loc))).toEqual({ bookId: "book_3", loc });
    expect(parseBookLinkHref("EDGEEVER-BOOK://BOOK/book_4")).toEqual({ bookId: "book_4", loc: null });
  });

  test("rejects links that do not target a book", () => {
    for (const href of [undefined, null, 42, "", "   ", "#memo=abc", "https://example.com/book/1", "edgeever-book://note/abc"]) {
      expect(parseBookLinkHref(href)).toBeNull();
      expect(isBookLinkHref(href)).toBe(false);
    }
    expect(isBookLinkHref("edgeever-book://book/book_1")).toBe(true);
    expect(isBookLinkHref("  EDGEEVER-BOOK://book/book_1  ")).toBe(true);
  });

  test("rejects book links without an id", () => {
    expect(parseBookLinkHref("edgeever-book://book/")).toBeNull();
    expect(parseBookLinkHref("edgeever-book://book/%20")).toBeNull();
    expect(parseBookLinkHref("edgeever-book://book/%E0%A4%A")).toBeNull();
  });
});

describe("book quote markdown", () => {
  test("formats a multi-line excerpt with a link back to the book", () => {
    expect(formatBookQuoteMarkdown({
      quote: "The first line.\nThe second line.",
      bookId: "book_1",
      bookTitle: "The Art of Reading",
      locationLabel: "Chapter 2",
      loc: "loc-42",
    })).toBe([
      "> The first line.",
      "> The second line.",
      "> — [《The Art of Reading》· Chapter 2](edgeever-book://book/book_1?loc=loc-42)",
    ].join("\n"));
  });

  test("normalizes Windows line endings and keeps blank lines quoted", () => {
    const markdown = formatBookQuoteMarkdown({
      quote: "First\r\n\r\nThird",
      bookId: "book_2",
      bookTitle: "Book",
      locationLabel: "",
      loc: null,
    });

    expect(markdown).toBe("> First\n>\n> Third\n> — [《Book》](edgeever-book://book/book_2)");
  });

  test("falls back to the book id and escapes markdown brackets", () => {
    const markdown = formatBookQuoteMarkdown({
      quote: "Quote",
      bookId: "book_3",
      bookTitle: "Notes [draft]",
      locationLabel: null,
      loc: "",
    });

    expect(markdown).toBe("> Quote\n> — [《Notes \\[draft\\]》](edgeever-book://book/book_3)");
  });

  test("extracts citations for one book and ignores other books", () => {
    const first = formatBookQuoteMarkdown({
      quote: "First passage",
      bookId: "book_1",
      bookTitle: "Book [One]",
      locationLabel: "Ch.1",
      loc: "chapter:0",
    });
    const other = formatBookQuoteMarkdown({
      quote: "Other book",
      bookId: "book_10",
      bookTitle: "Book Ten",
      locationLabel: "Ch.2",
      loc: "chapter:1",
    });
    const md = `${first}\n\nInline [jump](edgeever-book://book/book_1?loc=page%3A5)\n\n${other}`;

    expect(extractBookCitationsFromMarkdown(md, "book_1")).toEqual([
      { loc: "chapter:0", label: "《Book [One]》· Ch.1", quote: "First passage" },
      { loc: "page:5", label: "jump", quote: "" },
    ]);
    expect(extractBookCitationsFromMarkdown(md, "book_10")).toEqual([
      { loc: "chapter:1", label: "《Book Ten》· Ch.2", quote: "Other book" },
    ]);
  });
});

describe("removing one book citation", () => {
  const first = formatBookQuoteMarkdown({
    quote: "First passage",
    bookId: "book_1",
    bookTitle: "Book One",
    locationLabel: "Ch.1",
    loc: "chapter:0",
  });
  const second = formatBookQuoteMarkdown({
    quote: "Second passage",
    bookId: "book_1",
    bookTitle: "Book One",
    locationLabel: "Ch.2",
    loc: "chapter:1",
  });

  test("drops only the requested citation and keeps the rest of the note", () => {
    const markdown = `Intro paragraph.\n\n${first}\n\nMiddle paragraph.\n\n${second}\n\nOutro paragraph.`;
    const result = removeBookCitationFromMarkdown(markdown, {
      bookId: "book_1",
      loc: "chapter:0",
      quote: "First passage",
    });

    expect(result.removed).toBe(true);
    expect(result.markdown).toBe(`Intro paragraph.\n\nMiddle paragraph.\n\n${second}\n\nOutro paragraph.`);
    expect(extractBookCitationsFromMarkdown(result.markdown, "book_1")).toEqual([
      { loc: "chapter:1", label: "《Book One》· Ch.2", quote: "Second passage" },
    ]);
  });

  test("removes the whole quote block of a single blockquote citation", () => {
    const result = removeBookCitationFromMarkdown(`Before\n\n${first}\n\nAfter`, {
      bookId: "book_1",
      loc: "chapter:0",
    });

    expect(result).toEqual({ markdown: "Before\n\nAfter", removed: true });
  });

  test("matches the citation through the quote when the location drifted", () => {
    const result = removeBookCitationFromMarkdown(`${first}\n\n${second}`, {
      bookId: "book_1",
      loc: '{"format":"epub","chapterIndex":7}',
      quote: "Second   passage",
    });

    expect(result.removed).toBe(true);
    expect(result.markdown).toBe(first);
  });

  test("strips an inline link but keeps the surrounding sentence", () => {
    const markdown = `See [the passage](edgeever-book://book/book_1?loc=page%3A5) for details.`;
    const result = removeBookCitationFromMarkdown(markdown, { bookId: "book_1", loc: "page:5" });

    expect(result).toEqual({ markdown: "See the passage for details.", removed: true });
  });

  test("keeps the blockquote text when the caption shares the quote line", () => {
    const markdown = `> Shared line — [《Book One》· Ch.1](edgeever-book://book/book_1?loc=chapter%3A0)`;
    const result = removeBookCitationFromMarkdown(markdown, { bookId: "book_1", loc: "chapter:0" });

    expect(result).toEqual({ markdown: "> Shared line — 《Book One》· Ch.1", removed: true });
  });

  test("reports no removal when nothing matches", () => {
    const markdown = `${first}\n\nPlain tail.`;
    expect(removeBookCitationFromMarkdown(markdown, { bookId: "book_2" })).toEqual({
      markdown,
      removed: false,
    });
    expect(removeBookCitationFromMarkdown(markdown, {
      bookId: "book_1",
      loc: "chapter:9",
      quote: "Missing passage",
    })).toEqual({ markdown, removed: false });
  });
});
