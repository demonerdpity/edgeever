export interface AutoCropBox {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface AutoCropImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface AutoCropOptions {
  whiteThreshold?: number;
  paddingRatio?: number;
  minContentRatio?: number;
}

const ZERO_CROP_BOX: AutoCropBox = { top: 0, right: 0, bottom: 0, left: 0 };

const DEFAULT_WHITE_THRESHOLD = 246;
const DEFAULT_PADDING_RATIO = 0.02;
const DEFAULT_MIN_CONTENT_RATIO = 0.0005;
const SAMPLE_STEP_PX = 2;
const MAX_SINGLE_SIDE_CROP = 0.45;
const ALPHA_VISIBLE_THRESHOLD = 16;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * Estimates normalized (0..1) whitespace margins around PDF page content.
 * Uses 2px sampling for sub-2ms latency and falls back to zero crop on blank
 * or noisy scan pages.
 */
export const computeAutoCropBox = (
  imageData: AutoCropImageData,
  options: AutoCropOptions = {},
): AutoCropBox => {
  const { data, width, height } = imageData;
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return { ...ZERO_CROP_BOX };
  }

  const whiteThreshold = options.whiteThreshold ?? DEFAULT_WHITE_THRESHOLD;
  const paddingRatio = Math.max(0, options.paddingRatio ?? DEFAULT_PADDING_RATIO);
  const minContentRatio = Math.max(0, options.minContentRatio ?? DEFAULT_MIN_CONTENT_RATIO);

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let inkSamples = 0;
  let totalSamples = 0;

  for (let y = 0; y < height; y += SAMPLE_STEP_PX) {
    const rowBase = y * width * 4;
    for (let x = 0; x < width; x += SAMPLE_STEP_PX) {
      totalSamples += 1;
      const offset = rowBase + x * 4;
      const alpha = data[offset + 3];
      if (alpha <= ALPHA_VISIBLE_THRESHOLD) continue;

      const r = data[offset];
      const g = data[offset + 1];
      const b = data[offset + 2];
      if (r < whiteThreshold || g < whiteThreshold || b < whiteThreshold) {
        inkSamples += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (inkSamples === 0 || totalSamples === 0) {
    return { ...ZERO_CROP_BOX };
  }

  if (inkSamples / totalSamples < minContentRatio) {
    return { ...ZERO_CROP_BOX };
  }

  const left = clamp(minX / width - paddingRatio, 0, MAX_SINGLE_SIDE_CROP);
  const right = clamp((width - 1 - maxX) / width - paddingRatio, 0, MAX_SINGLE_SIDE_CROP);
  const top = clamp(minY / height - paddingRatio, 0, MAX_SINGLE_SIDE_CROP);
  const bottom = clamp((height - 1 - maxY) / height - paddingRatio, 0, MAX_SINGLE_SIDE_CROP);

  if (left + right >= 0.9 || top + bottom >= 0.9) {
    return { ...ZERO_CROP_BOX };
  }

  return { top, right, bottom, left };
};
