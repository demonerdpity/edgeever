import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createSelfHostedStorageAdapter } from "./self-hosted-storage-adapter.ts";
import {
  chapterBlock,
  fetchBookSourceText,
  importLegadoSources,
  isCloudMetadataHost,
  listBookSources,
} from "./book-source-service.ts";
import {
  buildLegadoSearchUrl,
  extractWebBookChapter,
  extractWebBookChapters,
  parseLegadoChapterText,
  parseLegadoChapters,
  parseLegadoSearchResults,
  parseLegadoSources,
  parseOpdsFeed,
} from "@edgeever/shared/book-source-parse";

const OPDS_FEED = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>urn:uuid:feed</id>
  <title>Standard Ebooks</title>
  <link rel="search" type="application/atom+xml" href="/ebooks?query={searchTerms}"/>
  <link rel="next" type="application/atom+xml" href="/feeds/opds?page=2"/>
  <entry>
    <title>Moby Dick</title>
    <author><name>Herman Melville</name></author>
    <summary>A whale of a tale.</summary>
    <link rel="http://opds-spec.org/image/thumbnail" type="image/jpeg" href="/images/moby.jpg"/>
    <link rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" href="/ebooks/moby-dick.epub"/>
  </entry>
  <entry>
    <title>Science Fiction</title>
    <link rel="subsection" type="application/atom+xml;profile=opds-catalog" href="/feeds/opds/science-fiction"/>
  </entry>
  <entry>
    <title>Unsupported format</title>
    <link rel="http://opds-spec.org/acquisition" type="application/x-mobipocket-ebook" href="/books/unknown.mobi"/>
  </entry>
</feed>`;

const LEGADO_EXPORT = JSON.stringify([
  {
    bookSourceName: "Example Novels",
    bookSourceUrl: "https://example.com",
    searchUrl: "https://example.com/search?q={{key}}&page={{page}}",
    ruleSearch: {
      bookList: ".book-item",
      name: ".title@text",
      author: ".author@text",
      bookUrl: "a@href",
      coverUrl: "img@src",
      intro: ".intro@text",
    },
    ruleToc: { chapterList: "#toc li", chapterName: "a@text", chapterUrl: "a@href" },
    ruleContent: { content: "#content" },
  },
  { bookSourceName: "Broken source" },
]);

const SEARCH_HTML = `<html><body>
  <div class="book-item">
    <a href="/book/1"><img src="/covers/1.jpg"/><span class="title">Dune</span></a>
    <span class="author">Frank Herbert</span>
    <p class="intro">A desert planet.</p>
  </div>
  <div class="book-item">
    <a href="/book/2"><span class="title">Neuromancer</span></a>
    <span class="author">William Gibson</span>
  </div>
</body></html>`;

const TOC_HTML = `<html><body><ul id="toc">
  <li><a href="/chapter/1">Chapter One</a></li>
  <li><a href="/chapter/2">Chapter Two</a></li>
  <li><a href="/chapter/2">Chapter Two</a></li>
</ul></body></html>`;

const CONTENT_HTML = `<html><body><div id="content">
  <p>First paragraph.</p>
  <p>Second paragraph.</p>
  <script>advertise()</script>
</div></body></html>`;

const DOCS_TOC_HTML = `<html><body><nav>
  <a href="/">Home</a>
  <a href="/docs/intro">Introduction</a>
  <a href="/docs/setup">Setup</a>
  <a href="/docs/intro#top">Introduction</a>
  <a href="https://elsewhere.example/docs/external">Elsewhere</a>
</nav><main>Contents</main></body></html>`;

let database;
let resourcesDirectory;
const temporaryDirectories = [];

beforeEach(async () => {
  database = new Database(":memory:");
  database.exec(await readFile(new URL("../../../migrations/0132_bookshelf.sql", import.meta.url), "utf8"));
  resourcesDirectory = await mkdtemp(`${tmpdir()}/edgeever-book-sources-`);
  temporaryDirectories.push(resourcesDirectory);
});

afterEach(async () => {
  database?.close();
  database = undefined;
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const storageEnvironment = () => ({ storage: createSelfHostedStorageAdapter(database, resourcesDirectory) });

const storageDatabase = () => createSelfHostedStorageAdapter(database, resourcesDirectory).db;

describe("OPDS catalogue parsing", () => {
  test("reads feed metadata, acquisitions, cover art, and navigation entries", () => {
    const feed = parseOpdsFeed(OPDS_FEED, "https://standardebooks.org/feeds/opds");

    expect(feed).toEqual({
      title: "Standard Ebooks",
      searchTemplateUrl: "https://standardebooks.org/ebooks?query={searchTerms}",
      nextPageUrl: "https://standardebooks.org/feeds/opds?page=2",
      entries: [
        {
          title: "Moby Dick",
          author: "Herman Melville",
          summary: "A whale of a tale.",
          coverUrl: "https://standardebooks.org/images/moby.jpg",
          downloadUrl: "https://standardebooks.org/ebooks/moby-dick.epub",
          format: "epub",
          detailUrl: null,
          isNavigation: false,
        },
        {
          title: "Science Fiction",
          author: "",
          summary: "",
          coverUrl: null,
          downloadUrl: null,
          format: null,
          detailUrl: "https://standardebooks.org/feeds/opds/science-fiction",
          isNavigation: true,
        },
      ],
    });
  });

  test("returns an empty catalogue for markup that is not an Atom feed", () => {
    expect(parseOpdsFeed("<html><body>Not a feed</body></html>", "https://example.com/feed")).toEqual({
      title: "",
      entries: [],
      nextPageUrl: null,
      searchTemplateUrl: null,
    });
  });
});

describe("legado sources", () => {
  test("extracts usable sources from a pasted export", () => {
    expect(parseLegadoSources(LEGADO_EXPORT)).toEqual([{
      name: "Example Novels",
      url: "https://example.com",
      config: {
        searchUrl: "https://example.com/search?q={{key}}&page={{page}}",
        ruleSearch: {
          bookList: ".book-item",
          name: ".title@text",
          author: ".author@text",
          bookUrl: "a@href",
          coverUrl: "img@src",
          intro: ".intro@text",
        },
        ruleToc: { chapterList: "#toc li", chapterName: "a@text", chapterUrl: "a@href" },
        ruleContent: { content: "#content" },
      },
    }]);

    expect(() => parseLegadoSources("{")).toThrow("not valid JSON");
    expect(() => parseLegadoSources(JSON.stringify([{ bookSourceName: "No URL" }])))
      .toThrow("no book source with a name and a URL");
  });

  test("stores imported sources once and keeps their rules", async () => {
    const imported = await importLegadoSources(storageEnvironment(), "ws_1", LEGADO_EXPORT);
    expect(imported).toEqual({ imported: 1 });

    expect(await importLegadoSources(storageEnvironment(), "ws_1", LEGADO_EXPORT)).toEqual({ imported: 0 });

    const sources = await listBookSources(storageDatabase(), "ws_1");
    expect(sources.filter((source) => source.builtin).map((source) => source.id))
      .toEqual(["builtin-standard-ebooks", "builtin-gutenberg"]);
    expect(sources.filter((source) => !source.builtin)).toEqual([expect.objectContaining({
      name: "Example Novels",
      kind: "legado",
      url: "https://example.com",
      enabled: true,
      allowPrivateNetwork: false,
      config: expect.objectContaining({ searchUrl: "https://example.com/search?q={{key}}&page={{page}}" }),
    })]);
  });

  test("builds search URLs and parses results, chapters, and content", () => {
    const config = parseLegadoSources(LEGADO_EXPORT)[0].config;
    expect(buildLegadoSearchUrl(config, "dune & sons", 2))
      .toBe("https://example.com/search?q=dune%20%26%20sons&page=2");

    const entries = parseLegadoSearchResults(SEARCH_HTML, { pageUrl: "https://example.com/search", rules: config });
    expect(entries).toEqual([
      expect.objectContaining({
        title: "Dune",
        author: "Frank Herbert",
        summary: "A desert planet.",
        detailUrl: "https://example.com/book/1",
        coverUrl: "https://example.com/covers/1.jpg",
        downloadUrl: null,
        format: null,
        isNavigation: false,
      }),
      expect.objectContaining({ title: "Neuromancer", author: "William Gibson", coverUrl: null }),
    ]);

    expect(parseLegadoChapters(TOC_HTML, { pageUrl: "https://example.com/book/1", rules: config })).toEqual([
      { title: "Chapter One", url: "https://example.com/chapter/1" },
      { title: "Chapter Two", url: "https://example.com/chapter/2" },
    ]);

    expect(parseLegadoChapterText(CONTENT_HTML, config)).toBe("First paragraph.\n\nSecond paragraph.");
  });
});

describe("book source network policy", () => {
  test("blocks cloud metadata endpoints even for private sources", async () => {
    const environment = {
      ...storageEnvironment(),
      publicNetworkFetch: async () => {
        throw new Error("Blocked hosts must never be fetched.");
      },
    };

    for (const url of [
      "http://169.254.169.254/latest/meta-data/",
      "http://100.100.100.200/latest/meta-data/",
      "http://[::ffff:169.254.169.254]/latest/meta-data/",
      "http://[::ffff:100.100.100.200]/latest/meta-data/",
      "http://[fd00:ec2::254]/latest/meta-data/",
    ]) {
      await expect(fetchBookSourceText(environment, { allowPrivateNetwork: true }, url))
        .rejects.toMatchObject({ code: "book_source_blocked_url", status: 403 });
    }

    expect(isCloudMetadataHost("169.254.169.254")).toBe(true);
    expect(isCloudMetadataHost("100.100.100.200")).toBe(true);
    expect(isCloudMetadataHost("::ffff:169.254.169.254")).toBe(true);
    expect(isCloudMetadataHost("[::ffff:a9fe:a9fe]")).toBe(true);
    expect(isCloudMetadataHost("[fd00:ec2::254]")).toBe(true);
    expect(isCloudMetadataHost("library.example.com")).toBe(false);
  });

  test("rejects unsupported protocols for private sources", async () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi"]) {
      await expect(fetchBookSourceText(storageEnvironment(), { allowPrivateNetwork: true }, url))
        .rejects.toMatchObject({ code: "book_source_blocked_url", status: 400 });
    }
  });

  test("keeps public sources on HTTPS only and re-checks every redirect hop", async () => {
    const requested = [];
    const environment = {
      ...storageEnvironment(),
      publicNetworkFetch: async (url) => {
        requested.push(url);
        return new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/latest/meta-data/" } });
      },
    };

    await expect(fetchBookSourceText(environment, { allowPrivateNetwork: false }, "https://example.com/feed"))
      .rejects.toMatchObject({ code: "book_source_blocked_url" });
    expect(requested).toEqual(["https://example.com/feed"]);

    for (const url of ["http://example.com/feed", "https://127.0.0.1/feed", "https://localhost/feed"]) {
      await expect(fetchBookSourceText(environment, { allowPrivateNetwork: false }, url))
        .rejects.toMatchObject({ code: "book_source_blocked_url", status: 400 });
    }
    expect(requested).toHaveLength(1);
  });

  test("follows a public redirect and returns the final body", async () => {
    const environment = {
      ...storageEnvironment(),
      publicNetworkFetch: async (url) => (url.endsWith("/feed")
        ? new Response(null, { status: 302, headers: { Location: "https://example.com/feed-v2" } })
        : new Response(OPDS_FEED, { status: 200 })),
    };

    const page = await fetchBookSourceText(environment, { allowPrivateNetwork: false }, "https://example.com/feed");
    expect(page.url).toBe("https://example.com/feed-v2");
    expect(page.text).toContain("<title>Standard Ebooks</title>");
  });
});

describe("web book extraction", () => {
  test("collects same-origin chapter links once and respects the limit", () => {
    const chapters = extractWebBookChapters(DOCS_TOC_HTML, "https://docs.example/");
    expect(chapters).toEqual([
      { title: "Introduction", url: "https://docs.example/docs/intro" },
      { title: "Setup", url: "https://docs.example/docs/setup" },
    ]);
    expect(extractWebBookChapters(DOCS_TOC_HTML, "https://docs.example/", 1)).toHaveLength(1);
  });

  test("reads the chapter heading and body text without scripts", () => {
    const chapter = extractWebBookChapter(`<html><head><title>Site</title></head><body>
      <h1>Getting Started</h1>
      <main><p>Hello <strong>world</strong>.</p><p>Second <a href="/x">paragraph</a>.</p><script>track()</script></main>
    </body></html>`);

    expect(chapter).toEqual({
      title: "Getting Started",
      text: "Hello world.\n\nSecond paragraph.",
    });
  });

  test("preserves chapter headings matching txt-parser format without numeric prefix", () => {
    expect(chapterBlock(0, "第一章 初遇", "正文内容")).toBe("第一章 初遇\n\n正文内容");
    expect(chapterBlock(1, "Chapter 2 Arrival", "Body text")).toBe("Chapter 2 Arrival\n\nBody text");
    expect(chapterBlock(2, "序章", "引子正文")).toBe("序章\n\n引子正文");
    expect(chapterBlock(0, "Getting Started", "Hello")).toBe("1. Getting Started\n\nHello");
  });
});
