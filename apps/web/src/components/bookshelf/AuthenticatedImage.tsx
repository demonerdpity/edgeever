import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";
import { getDesktopSessionToken } from "@/lib/api";

const MAX_CACHE_ENTRIES = 120;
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

const fetchAuthenticatedBlobUrl = (src: string, token: string): Promise<string> => {
  const cacheKey = `${token}\0${src}`;
  const cached = getCachedBlobUrl(cacheKey);
  if (cached) return Promise.resolve(cached);

  const existingRequest = inFlightRequests.get(cacheKey);
  if (existingRequest) return existingRequest;

  const request = fetch(src, {
    credentials: "include",
    headers: { Authorization: `Bearer ${token}` },
  })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      putCachedBlobUrl(cacheKey, blobUrl);
      return blobUrl;
    })
    .finally(() => {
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
 * attaches the Bearer session token via fetch + Blob URL (with lightweight LRU
 * caching); in standard browser sessions (cookie auth) or for local blob/data
 * URLs, renders a plain `<img>` with zero overhead.
 */
export const AuthenticatedImage = ({
  src,
  onError,
  alt,
  ...rest
}: AuthenticatedImageProps) => {
  const token = getDesktopSessionToken();
  const needsAuthFetch = Boolean(token) && !src.startsWith("blob:") && !src.startsWith("data:");
  const cacheKey = needsAuthFetch && token ? `${token}\0${src}` : null;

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

    const cached = getCachedBlobUrl(`${token}\0${src}`);
    if (cached) {
      setResolvedSrc(cached);
      return;
    }

    let cancelled = false;
    setResolvedSrc(null);

    void fetchAuthenticatedBlobUrl(src, token)
      .then((blobUrl) => {
        if (!cancelled) setResolvedSrc(blobUrl);
      })
      .catch(() => {
        if (!cancelled) onErrorRef.current?.();
      });

    return () => {
      cancelled = true;
    };
  }, [needsAuthFetch, src, token]);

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
