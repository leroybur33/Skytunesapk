import React, { memo, useEffect, useMemo, useState } from 'react';
import { generateGradientArtworkDataUrl } from '../utils/artworkEngine';

const fallbackCache = new Map<string, string>();

function getCachedGradientFallback(title: string, artist: string): string {
  const key = `${title}::${artist}`;
  const existing = fallbackCache.get(key);
  if (existing) return existing;
  const generated = generateGradientArtworkDataUrl(title || 'SkyTunes', artist || 'Library', 300);
  if (fallbackCache.size > 300) {
    const firstKey = fallbackCache.keys().next().value;
    if (firstKey) fallbackCache.delete(firstKey);
  }
  fallbackCache.set(key, generated);
  return generated;
}

interface ArtworkImgProps {
  src?: string | null;
  title?: string;
  artist?: string;
  alt?: string;
  width?: number;
  height?: number;
  eager?: boolean;
  className?: string;
}

const ArtworkImgComponent: React.FC<ArtworkImgProps> = ({
  src,
  title = 'SkyTunes',
  artist = 'Library',
  alt = '',
  width,
  height,
  eager = false,
  className = 'h-full w-full object-cover',
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const fallbackUrl = useMemo(
    () => getCachedGradientFallback(title, artist),
    [title, artist]
  );

  const resolvedSrc = !src || failed ? fallbackUrl : src;

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      width={width}
      height={height}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (!failed) setFailed(true);
      }}
      className={className}
    />
  );
};

export const ArtworkImg = memo(ArtworkImgComponent);
