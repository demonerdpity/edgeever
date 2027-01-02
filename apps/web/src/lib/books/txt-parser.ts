export interface TxtChapter {
  index: number;
  title: string;
  startOffset: number;
  endOffset: number;
  paragraphs: string[];
}

export interface ParsedTxtBook {
  title: string;
  encoding: string;
  totalChars: number;
  chapters: TxtChapter[];
}

const MAX_SINGLE_CHAPTER_CHARS = 25_000;
const TARGET_SLICE_CHARS = 8_000;

const CHAPTER_HEADING_PATTERN =
  /^\s*(第[零一二三四五六七八九十百千万两0-9]{1,8}[章节回卷集部篇][^\n]{0,40}|(?:Chapter|CHAPTER|Part|PART)\s+[0-9IVXLC]+[^\n]{0,50}|(?:序章|楔子|引子|前言|序言|后记|尾声|番外[^\n]{0,30}))\s*$/;

interface LineSpan {
  text: string;
  trimmed: string;
  startOffset: number;
  endOffset: number;
}

/**
 * Decodes TXT bytes with BOM detection (UTF-8 / UTF-16LE / UTF-16BE), strict
 * UTF-8 validation, and automatic GB18030 fallback for Chinese TXT files.
 */
export const decodeTxtBytes = (bytes: Uint8Array): { text: string; encoding: string } => {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder("utf-8").decode(bytes.subarray(3)),
      encoding: "utf-8",
    };
  }

  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder("utf-16le").decode(bytes.subarray(2)),
      encoding: "utf-16le",
    };
  }

  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder("utf-16be").decode(bytes.subarray(2)),
      encoding: "utf-16be",
    };
  }

  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      encoding: "utf-8",
    };
  } catch {
    try {
      return {
        text: new TextDecoder("gb18030").decode(bytes),
        encoding: "gb18030",
      };
    } catch {
      return {
        text: new TextDecoder("utf-8").decode(bytes),
        encoding: "utf-8",
      };
    }
  }
};

const scanLines = (normalizedText: string): LineSpan[] => {
  const lines: LineSpan[] = [];
  let cursor = 0;

  while (cursor <= normalizedText.length) {
    const newlineIndex = normalizedText.indexOf("\n", cursor);
    const endOffset = newlineIndex === -1 ? normalizedText.length : newlineIndex;
    const text = normalizedText.slice(cursor, endOffset);
    lines.push({
      text,
      trimmed: text.trim(),
      startOffset: cursor,
      endOffset,
    });
    if (newlineIndex === -1) break;
    cursor = newlineIndex + 1;
  }

  return lines;
};

const sliceLinesIntoChapters = (
  lines: LineSpan[],
  titleForPart: (partNumber: number, totalParts: number) => string,
): Array<Omit<TxtChapter, "index">> => {
  const nonEmptyLines = lines.filter((line) => line.trimmed.length > 0);
  if (nonEmptyLines.length === 0) return [];

  const buckets: LineSpan[][] = [];
  let current: LineSpan[] = [];
  let currentChars = 0;

  for (const line of nonEmptyLines) {
    const lineLen = line.trimmed.length;
    if (current.length > 0 && currentChars + lineLen > TARGET_SLICE_CHARS) {
      buckets.push(current);
      current = [line];
      currentChars = lineLen;
    } else {
      current.push(line);
      currentChars += lineLen;
    }
  }
  if (current.length > 0) buckets.push(current);

  return buckets.map((bucket, idx) => ({
    title: titleForPart(idx + 1, buckets.length),
    startOffset: bucket[0].startOffset,
    endOffset: bucket[bucket.length - 1].endOffset,
    paragraphs: bucket.map((line) => line.trimmed),
  }));
};

/**
 * Decodes and splits a TXT book into chapters using CJK/English heading detection,
 * falling back to ~8000-char paragraph slices when chapters are absent or oversized.
 */
export const parseTxtBook = (bytes: Uint8Array, fallbackTitle = ""): ParsedTxtBook => {
  const { text: rawText, encoding } = decodeTxtBytes(bytes);
  const normalizedText = rawText.replace(/\r\n?/g, "\n");
  const lines = scanLines(normalizedText);

  const headingIndices: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trimmed.length > 0 && CHAPTER_HEADING_PATTERN.test(line.text)) {
      headingIndices.push(i);
    }
  }

  let detectedTitle = "";
  const rawChapters: Array<Omit<TxtChapter, "index">> = [];

  if (headingIndices.length >= 2) {
    const firstHeadingIdx = headingIndices[0];
    const preambleLines = lines.slice(0, firstHeadingIdx).filter((l) => l.trimmed.length > 0);
    if (preambleLines.length === 1 && preambleLines[0].trimmed.length <= 40) {
      detectedTitle = preambleLines[0].trimmed;
    } else if (preambleLines.length > 0) {
      const preambleChars = preambleLines.reduce((sum, l) => sum + l.trimmed.length, 0);
      if (preambleChars > MAX_SINGLE_CHAPTER_CHARS) {
        rawChapters.push(
          ...sliceLinesIntoChapters(preambleLines, (part) => `前言（${part}）`),
        );
      } else {
        rawChapters.push({
          title: "前言",
          startOffset: preambleLines[0].startOffset,
          endOffset: preambleLines[preambleLines.length - 1].endOffset,
          paragraphs: preambleLines.map((l) => l.trimmed),
        });
      }
    }

    for (let h = 0; h < headingIndices.length; h += 1) {
      const headingLineIdx = headingIndices[h];
      const nextHeadingLineIdx = h + 1 < headingIndices.length ? headingIndices[h + 1] : lines.length;
      const headingLine = lines[headingLineIdx];
      const bodyLines = lines
        .slice(headingLineIdx + 1, nextHeadingLineIdx)
        .filter((line) => line.trimmed.length > 0);
      const charCount = bodyLines.reduce((sum, line) => sum + line.trimmed.length, 0);

      if (charCount > MAX_SINGLE_CHAPTER_CHARS) {
        rawChapters.push(
          ...sliceLinesIntoChapters(
            bodyLines,
            (part) => `${headingLine.trimmed}（第 ${part} 节）`,
          ),
        );
      } else {
        const endOffset =
          bodyLines.length > 0
            ? bodyLines[bodyLines.length - 1].endOffset
            : headingLine.endOffset;
        rawChapters.push({
          title: headingLine.trimmed,
          startOffset: headingLine.startOffset,
          endOffset,
          paragraphs: bodyLines.map((line) => line.trimmed),
        });
      }
    }
  } else {
    rawChapters.push(
      ...sliceLinesIntoChapters(lines, (part) => `第 ${part} 节`),
    );
  }

  const chapters: TxtChapter[] = rawChapters.map((chapter, index) => ({
    index,
    ...chapter,
  }));

  return {
    title: fallbackTitle.trim() || detectedTitle || "未命名文档",
    encoding,
    totalChars: normalizedText.length,
    chapters,
  };
};
