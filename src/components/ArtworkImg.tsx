import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { pickArtworkPalette } from '../utils/artworkEngine';
import {
  artworkLoader,
  selectArtworkThumbSize,
  withArtworkSizeParam,
} from '../utils/artworkLoader';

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
  const thumbSize = useMemo(
    () => selectArtworkThumbSize(width, height),
    [width, height]
  );

  const sizedSrc = useMemo(() => {
    if (!src) return '';
    return withArtworkSizeParam(src, thumbSize);
  }, [src, thumbSize]);

  // Synchronous L1 RAM check so scrolling back over cached rows paints on frame 0 with zero flicker
  const immediateCachedUrl = useMemo(() => {
    if (!sizedSrc) return null;
    if (sizedSrc.startsWith('data:') || sizedSrc.startsWith('blob:')) {
      return sizedSrc;
    }
    return artworkLoader.getCachedMemoryUrl(sizedSrc);
  }, [sizedSrc]);

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(immediateCachedUrl);
  const [loadedForSrc, setLoadedForSrc] = useState<string>(
    immediateCachedUrl ? sizedSrc : ''
  );
  const requestTokenRef = useRef(0);

  useEffect(() => {
    const token = ++requestTokenRef.current;

    if (!sizedSrc) {
      setResolvedUrl(null);
      setLoadedForSrc('');
      return;
    }

    if (sizedSrc.startsWith('data:') || sizedSrc.startsWith('blob:')) {
      setResolvedUrl(sizedSrc);
      setLoadedForSrc(sizedSrc);
      return;
    }

    const memHit = artworkLoader.getCachedMemoryUrl(sizedSrc);
    if (memHit) {
      setResolvedUrl(memHit);
      setLoadedForSrc(sizedSrc);
      return;
    }

    // Immediately clear stale artwork from any previous song bound to this slot
    setResolvedUrl(null);
    setLoadedForSrc('');

    const controller = new AbortController();
    void artworkLoader
      .load(sizedSrc, {
        priority: 'visible',
        signal: controller.signal,
      })
      .then((result) => {
        if (controller.signal.aborted || requestTokenRef.current !== token) {
          return;
        }
        if (result && result.objectUrl) {
          setResolvedUrl(result.objectUrl);
          setLoadedForSrc(sizedSrc);
        }
      });

    return () => {
      controller.abort();
    };
  }, [sizedSrc]);

  // Lightweight deterministic CSS gradient placeholder — zero SVG encoding or bitmap decode on UI thread
  const placeholderStyle = useMemo<React.CSSProperties>(() => {
    const palette = pickArtworkPalette(artist || 'Library', title || 'SkyTunes');
    return {
      background: `linear-gradient(135deg, ${palette.primaryHex} 0%, ${palette.secondaryHex} 100%)`,
    };
  }, [artist, title]);

  const initials = useMemo(() => {
    const clean = (title || artist || 'ST').replace(/[^A-Za-z0-9\s]/g, '').trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return (clean.slice(0, 2) || 'ST').toUpperCase();
  }, [title, artist]);

  const isReady = Boolean(resolvedUrl && loadedForSrc === sizedSrc);

  return (
    <span
      className="relative block h-full w-full overflow-hidden select-none"
      style={placeholderStyle}
      data-artwork-ready={isReady ? '1' : '0'}
      data-artwork-size={thumbSize}
    >
      {!isReady && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center font-display text-[11px] font-bold tracking-wider text-white/75"
        >
          {initials}
        </span>
      )}
      {isReady && resolvedUrl && (
        <img
          src={resolvedUrl}
          alt={alt}
          width={width}
          height={height}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            if (loadedForSrc === sizedSrc) {
              setResolvedUrl(null);
              setLoadedForSrc('');
            }
          }}
          className={`${className} transition-opacity duration-150 opacity-100`}
        />
      )}
    </span>
  );
};

export const ArtworkImg = memo(ArtworkImgComponent);
