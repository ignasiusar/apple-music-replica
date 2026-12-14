import React, { useEffect, useRef, useState } from "react";

interface ArtworkProps {
  urls: Array<string | undefined | null>;
  alt: string;
  className?: string;
  eager?: boolean;
  fallback?: React.ReactNode;
}

/**
 * Unified image component with shimmer loading skeleton, proxy single retry,
 * no-referrer CDN loading, and layout-safe fallback.
 */
export const Artwork: React.FC<ArtworkProps> = ({
  urls,
  alt,
  className = "w-full h-full object-cover",
  eager = false,
  fallback,
}) => {
  const candidates = Array.from(new Set(urls.filter((u): u is string => Boolean(u && u.trim()))));
  const candidatesKey = candidates.join("|");
  const [idx, setIdx] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setIdx(0);
    setAttempt(0);
    setLoadedSrc(null);
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
    };
  }, [candidatesKey]);

  const currentSrc = idx < candidates.length ? candidates[idx] : null;
  const finalSrc =
    currentSrc && attempt > 0
      ? `${currentSrc}${currentSrc.includes("?") ? "&" : "?"}retry=${attempt}`
      : currentSrc;

  useEffect(() => {
    if (finalSrc && imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoadedSrc(finalSrc);
    }
  }, [finalSrc]);

  if (!finalSrc) {
    if (fallback !== undefined) {
      return <>{fallback}</>;
    }
    return (
      <div
        className={`${className} bg-gradient-to-br from-zinc-300 to-zinc-400 dark:from-zinc-800 dark:to-zinc-900`}
        role="img"
        aria-label={alt}
      />
    );
  }

  const loaded = loadedSrc === finalSrc;

  return (
    <div className="relative w-full h-full">
      {!loaded && <div className="skeleton absolute inset-0 rounded-[inherit]" aria-hidden="true" />}
      <img
        ref={imgRef}
        src={finalSrc}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        referrerPolicy="no-referrer"
        className={`${className} transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`}
        onLoad={() => setLoadedSrc(finalSrc)}
        onError={() => {
          if (attempt === 0 && currentSrc?.startsWith("/api/")) {
            retryTimerRef.current = window.setTimeout(() => setAttempt(1), 1500);
          } else {
            setAttempt(0);
            setIdx((prev) => prev + 1);
          }
        }}
      />
    </div>
  );
};
