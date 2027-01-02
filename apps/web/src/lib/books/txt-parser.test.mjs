import { describe, expect, test } from "bun:test";
import { decodeTxtBytes, parseTxtBook } from "./txt-parser.ts";

const encodeUtf8 = (text) => new TextEncoder().encode(text);

const encodeUtf16LeWithBom = (text) => {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xff;
  bytes[1] = 0xfe;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    bytes[2 + i * 2] = code & 0xff;
    bytes[2 + i * 2 + 1] = code >> 8;
  }
  return bytes;
};

const encodeUtf16BeWithBom = (text) => {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xfe;
  bytes[1] = 0xff;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    bytes[2 + i * 2] = code >> 8;
    bytes[2 + i * 2 + 1] = code & 0xff;
  }
  return bytes;
};

describe("decodeTxtBytes", () => {
  test("detects UTF-8 BOM, UTF-16LE BOM, UTF-16BE BOM and plain UTF-8", () => {
    const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...encodeUtf8("你好 UTF-8")]);
    expect(decodeTxtBytes(utf8Bom)).toEqual({ text: "你好 UTF-8", encoding: "utf-8" });

    expect(decodeTxtBytes(encodeUtf16LeWithBom("测试LE"))).toEqual({
      text: "测试LE",
      encoding: "utf-16le",
    });

    expect(decodeTxtBytes(encodeUtf16BeWithBom("测试BE"))).toEqual({
      text: "测试BE",
      encoding: "utf-16be",
    });

    expect(decodeTxtBytes(encodeUtf8("纯文本内容"))).toEqual({
      text: "纯文本内容",
      encoding: "utf-8",
    });
  });

  test("falls back to gb18030 for legacy Chinese TXT bytes without mojibake", () => {
    // GB18030 / GBK bytes for "第一章 江湖\n你好世界"
    const gbBytes = new Uint8Array([
      0xb5, 0xda, // 第
      0xd2, 0xbb, // 一
      0xd5, 0xc2, // 章
      0x20,       // space
      0xbd, 0xad, // 江
      0xba, 0xfe, // 湖
      0x0a,       // \n
      0xc4, 0xe3, // 你
      0xba, 0xc3, // 好
      0xca, 0xc0, // 世
      0xbd, 0xe7, // 界
    ]);

    const decoded = decodeTxtBytes(gbBytes);
    expect(decoded.encoding).toBe("gb18030");
    expect(decoded.text).toBe("第一章 江湖\n你好世界");
  });
});

describe("parseTxtBook", () => {
  test("splits Chinese chapters cleanly and extracts title from preamble", () => {
    const content = [
      "雪中行",
      "",
      "序章",
      "　　风雪初起。",
      "",
      "第一章 初入江湖",
      "　　少年背剑南行。",
      "　　客栈里灯火通明。",
      "",
      "第二章 风云再起",
      "　　夜雨敲窗。",
      "",
      "尾声",
      "　　一切归于平静。",
    ].join("\r\n");

    const parsed = parseTxtBook(encodeUtf8(content));
    expect(parsed.title).toBe("雪中行");
    expect(parsed.encoding).toBe("utf-8");
    expect(parsed.chapters.map((c) => c.title)).toEqual([
      "序章",
      "第一章 初入江湖",
      "第二章 风云再起",
      "尾声",
    ]);
    expect(parsed.chapters[1].paragraphs).toEqual(["少年背剑南行。", "客栈里灯火通明。"]);
    expect(parsed.chapters[0].startOffset).toBeLessThan(parsed.chapters[1].startOffset);
  });

  test("splits English Chapter/Part headings", () => {
    const content = [
      "Chapter 1 The Arrival",
      "It was a bright cold day.",
      "",
      "Chapter II The Journey",
      "They left before dawn.",
    ].join("\n");

    const parsed = parseTxtBook(encodeUtf8(content), "Novel");
    expect(parsed.title).toBe("Novel");
    expect(parsed.chapters).toHaveLength(2);
    expect(parsed.chapters[0].title).toBe("Chapter 1 The Arrival");
    expect(parsed.chapters[1].title).toBe("Chapter II The Journey");
  });

  test("slices chapterless long text along paragraph boundaries (~8000 chars per section)", () => {
    const para = "这是一个自然段内容。".repeat(250); // 2500 chars per paragraph
    const content = Array.from({ length: 10 }, (_, i) => `${i + 1}:${para}`).join("\n");

    const parsed = parseTxtBook(encodeUtf8(content), "长篇无章节");
    expect(parsed.chapters.length).toBeGreaterThanOrEqual(3);
    expect(parsed.chapters[0].title).toBe("第 1 节");
    expect(parsed.chapters[1].title).toBe("第 2 节");
    const totalParagraphs = parsed.chapters.reduce((sum, c) => sum + c.paragraphs.length, 0);
    expect(totalParagraphs).toBe(10);
  });

  test("sub-slices oversized single chapters (> 25000 chars)", () => {
    const bigPara = "文字内容测试段落。".repeat(300); // 2700 chars
    const hugeBody = Array.from({ length: 12 }, () => bigPara).join("\n"); // 32400 chars
    const content = `第一章 超长章节\n${hugeBody}\n第二章 短章\n简短结尾。`;

    const parsed = parseTxtBook(encodeUtf8(content), "测试书");
    expect(parsed.chapters.length).toBeGreaterThanOrEqual(5);
    expect(parsed.chapters[0].title).toContain("第一章 超长章节");
    expect(parsed.chapters.at(-1)?.title).toBe("第二章 短章");
  });

  test("returns empty chapters for blank files", () => {
    const parsed = parseTxtBook(encodeUtf8("   \n\n  "), "空白书");
    expect(parsed.title).toBe("空白书");
    expect(parsed.chapters).toEqual([]);
  });
});
