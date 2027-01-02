import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";
import { getDesktopSessionToken } from "@/lib/api";
import { getCachedBookCover, putCachedBookCover } from "@/lib/books/book-file-cache";

const MAX_CACHE_ENTRIES = 120;
const COVER_CACHE_KEY_PREFIX = "cover:";
const blobUrlCache = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<string>>();

const getCachedBlobUrl = (cacheKey: string): string | null => {
  const existing = blobUrlCache.get(cacheKey);
  if (!existing) return null;
  blobUrlCache.delete(cacheKey);
  blobUrlCache.set(cacheKey, existing);
  return existing;
};

const putCachedBlobUrl = (cacheKey: string, blobUrl: string) => {
  blobUrlCache.delete(cacheKey);
  blobUrlCache.set(cacheKey, blobUrl);
  while (blobUrlCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = blobUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldestUrl = blobUrlCache.get(oldestKey);
    blobUrlCache.delete(oldestKey);
    if (oldestUrl) URL.revokeObjectURL(oldestUrl);
  }
};

/**
 * Book covers keep the `?v=<updatedAt>` version in their key, so a re-uploaded
 * cover misses the stored copy instead of showing the previous image.
 */
const toCoverCacheKey = (src: string): string | null => {
  const queryIndex = src.indexOf("?");
  const path = queryIndex === -1 ? src : src.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : src.slice(queryIndex + 1);
  if (!path.includes("/api/v1/books/") || !path.endsWith("/cover")) return null;
  const version = new URLSearchParams(query).get("v");
  return `${COVER_CACHE_KEY_PREFIX}${path}${version ? `?v=${encodeURIComponent(version)}` : ""}`;
};

/**
 * Resolves an authenticated image through three tiers: an in-memory Blob URL
 * (instant), the persisted cover store (local and offline-safe), then the network.
 */
const loadBlobUrl = (
  src: string,
  token: string,
  coverCacheKey: string | null,
): Promise<string> => {
  const cacheKey = coverCacheKey ?? `${token}\0${src}`;
  const cached = getCachedBlobUrl(cacheKey);
  if (cached) return Promise.resolve(cached);

  const existingRequest = inFlightRequests.get(cacheKey);
  if (existingRequest) return existingRequest;

  const request = (async () => {
    if (coverCacheKey) {
      const storedCover = await getCachedBookCover(coverCacheKey);
      if (storedCover) {
        const storedBlobUrl = URL.createObjectURL(storedCover);
        putCachedBlobUrl(cacheKey, storedBlobUrl);
        return storedBlobUrl;
      }
    }

    const response = await fetch(src, {
      credentials: "include",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const blob = await response.blob();
    if (coverCacheKey) void putCachedBookCover(coverCacheKey, blob);
    const blobUrl = URL.createObjectURL(blob);
    putCachedBlobUrl(cacheKey, blobUrl);
    return blobUrl;
  })().finally(() => {
    inFlightRequests.delete(cacheKey);
  });

  inFlightRequests.set(cacheKey, request);
  return request;
};

export type AuthenticatedImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  src: string;
  onError?: () => void;
};

/**
 * Renders book covers and proxied catalog images. In Electron desktop sessions,
 * attaches the Bearer session token via fetch + Blob URL (memory cache, then the
 * persisted cover store, then the network); in standard browser sessions (cookie
 * auth) or for local blob/data URLs, renders a plain `<img>` and lets the
 * browser HTTP cache do the work.
 */
export const AuthenticatedImage = ({
  src,
  onError,
  alt,
  ...rest
}: AuthenticatedImageProps) => {
  const token = getDesktopSessionToken();
  const needsAuthFetch = Boolean(token) && !src.startsWith("blob:") && !src.startsWith("data:");
  const coverCacheKey = needsAuthFetch ? toCoverCacheKey(src) : null;
  const cacheKey = needsAuthFetch && token ? (coverCacheKey ?? `${token}\0${src}`) : null;

  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (!needsAuthFetch) return src;
    return cacheKey ? getCachedBlobUrl(cacheKey) : null;
  });

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!needsAuthFetch || !token) {
      setResolvedSrc(src);
      return;
    }

    const cached = cacheKey ? getCachedBlobUrl(cacheKey) : null;
    if (cached) {
      setResolvedSrc(cached);
      return;
    }

    let cancelled = false;
    setResolvedSrc(null);

    void loadBlobUrl(src, token, coverCacheKey)
      .then((blobUrl) => {
        if (!cancelled) setResolvedSrc(blobUrl);
      })
      .catch(() => {
        if (!cancelled) onErrorRef.current?.();
      });

    return () => {
      cancelled = true;
    };
  }, [needsAuthFetch, src, token, cacheKey, coverCacheKey]);

  if (!resolvedSrc) return null;

  return (
    <img
      {...rest}
      src={resolvedSrc}
      alt={alt}
      onError={() => onErrorRef.current?.()}
    />
  );
};
