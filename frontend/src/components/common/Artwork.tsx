import React, { useEffect, useState } from "react";

interface ArtworkProps {
  urls: Array<string | undefined | null>;
  alt: string;
  className?: string;
  eager?: boolean;
  fallback?: React.ReactNode;
}

/**
 * Unified image component with multi-URL fallback on load failure and layout-safe placeholder.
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

  useEffect(() => {
    setIdx(0);
  }, [candidatesKey]);

  const currentSrc = idx < candidates.length ? candidates[idx] : null;
  if (!currentSrc) {
    if (fallback) {
      return <>{fallback}</>;
    }
    return (
      <div
        className="w-full h-full bg-gradient-to-br from-zinc-300 to-zinc-400 dark:from-zinc-800 dark:to-zinc-900"
        role="img"
        aria-label={alt}
      />
    );
  }

  return (
    <img
      src={currentSrc}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      className={className}
      onError={() => setIdx((prev) => prev + 1)}
    />
  );
};
