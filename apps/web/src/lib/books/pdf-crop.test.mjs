import { describe, expect, test } from "bun:test";
import { computeAutoCropBox } from "./pdf-crop.ts";

const createWhitePage = (width, height) => {
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  return { data, width, height };
};

const fillRect = (image, x0, y0, x1, y1, gray = 20) => {
  const { data, width, height } = image;
  const startX = Math.max(0, x0);
  const endX = Math.min(width, x1);
  const startY = Math.max(0, y0);
  const endY = Math.min(height, y1);
  for (let y = startY; y < endY; y += 1) {
    for (let x = startX; x < endX; x += 1) {
      const idx = (y * width + x) * 4;
      data[idx] = gray;
      data[idx + 1] = gray;
      data[idx + 2] = gray;
      data[idx + 3] = 255;
    }
  }
};

describe("computeAutoCropBox", () => {
  test("computes normalized crop margins with 2% default breathing padding", () => {
    const page = createWhitePage(400, 600);
    // Content spans 20%..80% horizontally and 15%..85% vertically.
    fillRect(page, 80, 90, 320, 510, 30);

    const crop = computeAutoCropBox(page);
    expect(crop.left).toBeCloseTo(0.18, 2);
    expect(crop.right).toBeCloseTo(0.18, 2);
    expect(crop.top).toBeCloseTo(0.13, 2);
    expect(crop.bottom).toBeCloseTo(0.13, 2);
  });

  test("returns zero margins for completely blank white pages", () => {
    const page = createWhitePage(300, 400);
    expect(computeAutoCropBox(page)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  test("falls back to zero crop when page only has sparse dust speckles", () => {
    const page = createWhitePage(400, 400);
    // A tiny 2x2 speck on a 400x400 page is well below default minContentRatio (0.0005).
    fillRect(page, 10, 10, 12, 12, 0);
    expect(computeAutoCropBox(page)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  test("returns zero margins for full-bleed content reaching the edges", () => {
    const page = createWhitePage(200, 200);
    fillRect(page, 0, 0, 200, 200, 100);
    expect(computeAutoCropBox(page)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  test("handles empty or malformed image data safely", () => {
    expect(computeAutoCropBox({ data: new Uint8ClampedArray(0), width: 0, height: 0 })).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
    expect(computeAutoCropBox({ data: new Uint8ClampedArray(8), width: 100, height: 100 })).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
  });

  test("respects custom whiteThreshold and paddingRatio", () => {
    const page = createWhitePage(200, 200);
    // Light gray background (240) should be ignored when whiteThreshold is 230.
    fillRect(page, 0, 0, 200, 200, 240);
    fillRect(page, 40, 40, 160, 160, 50);

    const crop = computeAutoCropBox(page, { whiteThreshold: 230, paddingRatio: 0.05 });
    expect(crop.left).toBeCloseTo(0.15, 2);
    expect(crop.right).toBeCloseTo(0.15, 2);
    expect(crop.top).toBeCloseTo(0.15, 2);
    expect(crop.bottom).toBeCloseTo(0.15, 2);
  });
});
