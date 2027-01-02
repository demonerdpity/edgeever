import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { JSDOM } from "jsdom";

const GLOBAL_KEYS = ["window", "document", "DOMParser"];
const originalDescriptors = new Map(
  GLOBAL_KEYS.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

const jsdom = new JSDOM("<!DOCTYPE html><html><body></body></html>");
globalThis.window = jsdom.window;
globalThis.document = jsdom.window.document;
globalThis.DOMParser = jsdom.window.DOMParser;

let createdBlobUrls = [];
let revokedBlobUrls = [];

URL.createObjectURL = (blob) => {
  const url = `blob:test-epub/${createdBlobUrls.length + 1}?type=${encodeURIComponent(blob.type)}`;
  createdBlobUrls.push(url);
  return url;
};

URL.revokeObjectURL = (url) => {
  revokedBlobUrls.push(url);
};

let parseEpubBytes;
let extractEpubMetadata;

beforeAll(async () => {
  const mod = await import("./epub-parser.ts");
  parseEpubBytes = mod.parseEpubBytes;
  extractEpubMetadata = mod.extractEpubMetadata;
});

beforeEach(() => {
  createdBlobUrls = [];
  revokedBlobUrls = [];
});

afterAll(() => {
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  jsdom.window.close();
  for (const [key, descriptor] of originalDescriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

const buildEpubArchive = async (files) => {
  const writer = new Uint8ArrayWriter();
  const zipWriter = new ZipWriter(writer, { useWebWorkers: false });
  for (const [path, content] of Object.entries(files)) {
    const reader =
      content instanceof Uint8Array ? new Uint8ArrayReader(content) : new TextReader(content);
    await zipWriter.add(path, reader);
  }
  await zipWriter.close();
  return writer.getData();
};

const TINY_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("epub-parser", () => {
  test("parses EPUB3 metadata, cover, nested nav TOC, images, footnotes, links and sanitizes XSS", async () => {
    const epubBytes = await buildEpubArchive({
      mimetype: "application/epub+zip",
      "META-INF/container.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
          </rootfiles>
        </container>`,
      "OEBPS/content.opf": `<?xml version="1.0" encoding="UTF-8"?>
        <package version="3.0" xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">
          <metadata>
            <dc:title>  EdgeEver Reader Guide  </dc:title>
            <dc:creator>Alice</dc:creator>
            <dc:creator>Bob</dc:creator>
            <dc:description>A compact EPUB3 test book.</dc:description>
          </metadata>
          <manifest>
            <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
            <item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image" />
            <item id="fig1" href="images/fig1.png" media-type="image/png" />
            <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml" />
            <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml" />
          </manifest>
          <spine>
            <itemref idref="ch1" />
            <itemref idref="ch2" />
          </spine>
        </package>`,
      "OEBPS/nav.xhtml": `<?xml version="1.0" encoding="UTF-8"?>
        <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
          <body>
            <nav epub:type="toc">
              <ol>
                <li>
                  <a href="text/ch1.xhtml">Chapter One</a>
                  <ol>
                    <li><a href="text/ch1.xhtml#sec1">Section 1.1</a></li>
                  </ol>
                </li>
                <li><a href="text/ch2.xhtml">Chapter Two</a></li>
              </ol>
            </nav>
          </body>
        </html>`,
      "OEBPS/images/cover.png": TINY_PNG,
      "OEBPS/images/fig1.png": TINY_PNG,
      "OEBPS/text/ch1.xhtml": `<?xml version="1.0" encoding="UTF-8"?>
        <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:xlink="http://www.w3.org/1999/xlink">
          <body>
            <h1>Chapter One</h1>
            <p id="sec1">Hello reader<a epub:type="noteref" href="#fn1"><sup>1</sup></a> and see <a href="ch2.xhtml#part2">next</a>.</p>
            <figure>
              <img src="../images/fig1.png" alt="Diagram" onerror="alert(1)" />
              <figcaption>Figure 1</figcaption>
            </figure>
            <svg xmlns="http://www.w3.org/2000/svg"><image xlink:href="../images/cover.png" /></svg>
            <script>window.__xss = true;</script>
            <a href="javascript:alert(2)">Bad link</a>
            <aside epub:type="footnote" id="fn1">Footnote body for inline preview.</aside>
            <p id="note-2">Second note text.</p>
          </body>
        </html>`,
      "OEBPS/text/ch2.xhtml": `<?xml version="1.0" encoding="UTF-8"?>
        <html xmlns="http://www.w3.org/1999/xhtml">
          <body>
            <h2 id="part2">Chapter Two</h2>
            <p>Final words.</p>
          </body>
        </html>`,
    });

    const parsed = await parseEpubBytes(epubBytes);

    expect(parsed.title).toBe("EdgeEver Reader Guide");
    expect(parsed.author).toBe("Alice, Bob");
    expect(parsed.description).toBe("A compact EPUB3 test book.");
    expect(parsed.coverBlob).not.toBeNull();
    expect(parsed.coverBlob.size).toBe(TINY_PNG.byteLength);

    // Nested EPUB3 TOC
    expect(parsed.toc).toHaveLength(2);
    expect(parsed.toc[0].label).toBe("Chapter One");
    expect(parsed.toc[0].chapterIndex).toBe(0);
    expect(parsed.toc[0].children).toHaveLength(1);
    expect(parsed.toc[0].children[0].label).toBe("Section 1.1");
    expect(parsed.toc[0].children[0].fragment).toBe("sec1");
    expect(parsed.toc[0].children[0].chapterIndex).toBe(0);
    expect(parsed.toc[1].chapterIndex).toBe(1);

    // Chapters, rewritten media, footnotes, internal hrefs, and XSS sanitization
    expect(parsed.chapters).toHaveLength(2);
    const ch1 = parsed.chapters[0];
    expect(ch1.title).toBe("Chapter One");
    expect(ch1.footnotes.fn1).toBe("Footnote body for inline preview.");
    expect(ch1.footnotes["note-2"]).toBe("Second note text.");
    expect(ch1.html).toContain('data-footnote-ref="fn1"');
    expect(ch1.html).toContain('data-epub-href="OEBPS/text/ch2.xhtml#part2"');
    expect(ch1.html).toContain('src="blob:test-epub/1');
    expect(ch1.html).toContain('src="blob:test-epub/2');
    expect(ch1.html).not.toContain("<script");
    expect(ch1.html).not.toContain("onerror");
    expect(ch1.html).not.toContain("javascript:");
    expect(createdBlobUrls).toHaveLength(2);

    parsed.revokeUrls();
    expect(revokedBlobUrls).toEqual(createdBlobUrls);
  });

  test("falls back to EPUB2 NCX TOC and meta cover extraction", async () => {
    const epubBytes = await buildEpubArchive({
      "META-INF/container.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="package.opf" media-type="application/oebps-package+xml" />
          </rootfiles>
        </container>`,
      "package.opf": `<?xml version="1.0" encoding="UTF-8"?>
        <package version="2.0" xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">
          <metadata>
            <dc:title>EPUB2 Classic</dc:title>
            <dc:creator>Classic Author</dc:creator>
            <meta name="cover" content="cover-img" />
          </metadata>
          <manifest>
            <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />
            <item id="cover-img" href="cover.jpg" media-type="image/jpeg" />
            <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml" />
          </manifest>
          <spine toc="ncx">
            <itemref idref="c1" />
          </spine>
        </package>`,
      "toc.ncx": `<?xml version="1.0" encoding="UTF-8"?>
        <ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
          <navMap>
            <navPoint id="np-1" playOrder="1">
              <navLabel><text>Opening</text></navLabel>
              <content src="c1.xhtml#start" />
            </navPoint>
          </navMap>
        </ncx>`,
      "cover.jpg": new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      "c1.xhtml": `<html><body><h1 id="start">Opening</h1><p>Body text.</p></body></html>`,
    });

    const parsed = await parseEpubBytes(epubBytes);
    expect(parsed.title).toBe("EPUB2 Classic");
    expect(parsed.coverBlob?.type).toBe("image/jpeg");
    expect(parsed.toc).toHaveLength(1);
    expect(parsed.toc[0].label).toBe("Opening");
    expect(parsed.toc[0].fragment).toBe("start");
    expect(parsed.toc[0].chapterIndex).toBe(0);
    parsed.revokeUrls();
  });

  test("extractEpubMetadata skips chapters and reads only metadata + cover", async () => {
    const epubBytes = await buildEpubArchive({
      "META-INF/container.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="content.opf" media-type="application/oebps-package+xml" />
          </rootfiles>
        </container>`,
      "content.opf": `<?xml version="1.0" encoding="UTF-8"?>
        <package version="3.0" xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">
          <metadata>
            <dc:title>Quick Import</dc:title>
            <dc:creator>Fast Author</dc:creator>
            <dc:description>Metadata only</dc:description>
          </metadata>
          <manifest>
            <item id="cover" href="cover.png" media-type="image/png" properties="cover-image" />
            <item id="missing-chapter" href="missing.xhtml" media-type="application/xhtml+xml" />
          </manifest>
          <spine>
            <itemref idref="missing-chapter" />
          </spine>
        </package>`,
      "cover.png": TINY_PNG,
    });

    const meta = await extractEpubMetadata(epubBytes);
    expect(meta.title).toBe("Quick Import");
    expect(meta.author).toBe("Fast Author");
    expect(meta.description).toBe("Metadata only");
    expect(meta.coverBlob?.size).toBe(TINY_PNG.byteLength);
  });

  test("generates spine fallback TOC when neither nav nor NCX exists", async () => {
    const epubBytes = await buildEpubArchive({
      "META-INF/container.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="content.opf" media-type="application/oebps-package+xml" />
          </rootfiles>
        </container>`,
      "content.opf": `<?xml version="1.0" encoding="UTF-8"?>
        <package version="3.0" xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">
          <metadata><dc:title>No TOC Book</dc:title></metadata>
          <manifest>
            <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml" />
            <item id="c2" href="c2.xhtml" media-type="application/xhtml+xml" />
          </manifest>
          <spine>
            <itemref idref="c1" />
            <itemref idref="c2" />
          </spine>
        </package>`,
      "c1.xhtml": `<html><body><h1>First Heading</h1><p>One</p></body></html>`,
      "c2.xhtml": `<html><body><h1>Second Heading</h1><p>Two</p></body></html>`,
    });

    const parsed = await parseEpubBytes(epubBytes);
    expect(parsed.toc.map((item) => item.label)).toEqual(["First Heading", "Second Heading"]);
    expect(parsed.toc.map((item) => item.chapterIndex)).toEqual([0, 1]);
    parsed.revokeUrls();
  });
});
