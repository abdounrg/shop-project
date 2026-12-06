import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface SmartImageProps {
  src: string;
  alt: string;
  /**
   * contain: shows the complete picture (zero zoom/crop) inside a framed stage
   * over a soft blurred ambient backdrop of the same image.
   * cover: fills the frame edge to edge.
   */
  fit?: 'contain' | 'cover';
  className?: string;
  eager?: boolean;
  fallback?: ReactNode;
  onError?: () => void;
}

type AspectKind = 'portrait' | 'landscape' | 'square';

function classifyAspect(w: number, h: number): AspectKind {
  if (!w || !h) return 'square';
  const ratio = w / h;
  if (ratio < 0.86) return 'portrait';
  if (ratio > 1.18) return 'landscape';
  return 'square';
}

/**
 * Product media stage with an ambient color-matched backdrop, loading shimmer,
 * aspect-aware framing, and smooth decode fade-in.
 */
export function SmartImage({
  src,
  alt,
  fit = 'contain',
  className = '',
  eager = false,
  fallback,
  onError,
}: SmartImageProps) {
  const [loaded, setLoaded] = useState(false);
  const [aspect, setAspect] = useState<AspectKind>('square');
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    setLoaded(false);
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) {
      setAspect(classifyAspect(img.naturalWidth, img.naturalHeight));
      setLoaded(true);
    }
  }, [src]);

  return (
    <span
      className={`smart-image fit-${fit} is-${aspect} ${loaded ? 'is-loaded' : ''} ${className}`}
    >
      {fit === 'contain' && (
        <img
          className="smart-image-backdrop"
          src={src}
          alt=""
          aria-hidden="true"
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
        />
      )}
      {fallback && (
        <span className="smart-image-fallback" aria-hidden="true">
          {fallback}
        </span>
      )}
      <span className="smart-image-stage">
        <img
          ref={imgRef}
          className="smart-image-main"
          src={src}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={(e) => {
            setAspect(
              classifyAspect(
                e.currentTarget.naturalWidth,
                e.currentTarget.naturalHeight,
              ),
            );
            setLoaded(true);
          }}
          onError={onError}
        />
      </span>
    </span>
  );
}
