// ============================================================
// AppImage Component - Robust Image Display with Graceful Fallback
// Prevents distortion, handles broken URLs, aspect ratios, responsive sizing,
// cache-complete detection (resolves white/blank images), and transparent PNG backdrop
// ============================================================
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '@/services/supabase';

export interface AppImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  alt: string;
  fallbackSrc?: string;
  className?: string;
  aspectRatio?: 'square' | 'video' | 'portrait' | 'auto';
  containerClassName?: string;
}

export interface ImageValidationResult {
  valid: boolean;
  error?: string;
  width?: number;
  height?: number;
  dataUrl?: string;
  fileSize?: number;
}

/**
 * Compresses an HTMLImageElement onto an offscreen canvas so uploaded images
 * stay lightweight (~40–100KB) and never exceed browser localStorage or DB payload limits.
 */
function compressImageToDataUrl(
  img: HTMLImageElement,
  preferredMime: string = 'image/jpeg',
  maxDimension: number = 960,
  quality: number = 0.82
): string {
  let targetWidth = img.naturalWidth;
  let targetHeight = img.naturalHeight;

  if (targetWidth > maxDimension || targetHeight > maxDimension) {
    if (targetWidth >= targetHeight) {
      targetHeight = Math.round((targetHeight * maxDimension) / targetWidth);
      targetWidth = maxDimension;
    } else {
      targetWidth = Math.round((targetWidth * maxDimension) / targetHeight);
      targetHeight = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return img.src;

  // Fill white backdrop for JPEGs to avoid black background on transparent PNGs
  const outputMime = preferredMime === 'image/png' ? 'image/webp' : 'image/jpeg';
  if (outputMime === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  }
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  const compressed = canvas.toDataURL(outputMime, quality);
  // Fallback to JPEG if browser returned PNG for unsupported webp encoder
  if (outputMime === 'image/webp' && !compressed.startsWith('data:image/webp')) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    return canvas.toDataURL('image/jpeg', quality);
  }
  return compressed;
}

/**
 * Validates and optimizes an image file before upload (MIME, size, corrupted file, 0x0 dimension)
 */
export async function validateProductImageFile(file: File): Promise<ImageValidationResult> {
  const allowedMime = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedMime.includes(file.type)) {
    return {
      valid: false,
      error: `Unsupported image format (${file.type || 'unknown'}). Please upload a JPEG, PNG, or WebP image.`,
    };
  }

  // 5MB max
  const maxBytes = 5 * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      valid: false,
      error: `File size (${(file.size / (1024 * 1024)).toFixed(1)}MB) exceeds maximum allowed limit of 5.0MB.`,
    };
  }

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const rawDataUrl = e.target?.result as string;
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth === 0 || img.naturalHeight === 0) {
          resolve({
            valid: false,
            error: 'Corrupted image: zero dimensions detected (0x0).',
          });
        } else {
          let optimizedDataUrl = rawDataUrl;
          try {
            const compressed = compressImageToDataUrl(img, file.type);
            if (compressed && compressed.length < rawDataUrl.length) {
              optimizedDataUrl = compressed;
            }
          } catch {
            optimizedDataUrl = rawDataUrl;
          }

          resolve({
            valid: true,
            width: img.naturalWidth,
            height: img.naturalHeight,
            dataUrl: optimizedDataUrl,
            fileSize: Math.round((optimizedDataUrl.length * 3) / 4),
          });
        }
      };
      img.onerror = () => {
        resolve({
          valid: false,
          error: 'Image decoding failed. The image file appears to be corrupted or invalid.',
        });
      };
      img.src = rawDataUrl;
    };
    reader.onerror = () => {
      resolve({
        valid: false,
        error: 'Failed to read file from disk.',
      });
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Validates, optimizes, and uploads a product image to Supabase Storage (`product-images`)
 * when available, falling back cleanly to the optimized compressed Data URL.
 */
export async function uploadProductImage(
  file: File,
  slugHint: string = 'product'
): Promise<ImageValidationResult & { url?: string; storedInCloud?: boolean }> {
  const validation = await validateProductImageFile(file);
  if (!validation.valid || !validation.dataUrl) {
    return validation;
  }

  if (isSupabaseConfigured()) {
    try {
      const cleanHint = slugHint.replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'product';
      const ext = validation.dataUrl.startsWith('data:image/webp') ? 'webp' : 'jpg';
      const filePath = `${cleanHint}-${Date.now()}.${ext}`;
      const blob = await (await fetch(validation.dataUrl)).blob();

      const { error: uploadErr } = await supabase.storage
        .from('product-images')
        .upload(filePath, blob, {
          contentType: ext === 'webp' ? 'image/webp' : 'image/jpeg',
          upsert: true,
        });

      if (!uploadErr) {
        const { data: pubData } = supabase.storage
          .from('product-images')
          .getPublicUrl(filePath);
        if (pubData?.publicUrl) {
          return {
            ...validation,
            url: pubData.publicUrl,
            storedInCloud: true,
          };
        }
      }
    } catch (err) {
      console.warn('Supabase Storage upload fallback to compressed Data URL:', err);
    }
  }

  return {
    ...validation,
    url: validation.dataUrl,
    storedInCloud: false,
  };
}

/**
 * Normalizes image paths to handle base URL, local public assets, and absolute URLs cleanly.
 */
export function normalizeImageUrl(rawUrl?: string | null): string {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return '';
  }

  const url = rawUrl.trim();

  // If already absolute HTTP/HTTPS or data URI, return as-is
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url;
  }

  const baseUrl = import.meta.env.BASE_URL || '/';
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

  // If it's referencing logo.png, we know logo.png and logo.jpg both exist in public/logo
  if (url.includes('logo/logo')) {
    return `${cleanBase}logo/logo.jpg`;
  }

  // If it starts with base URL already
  if (url.startsWith(cleanBase)) {
    return url;
  }

  // Strip leading slash
  const stripped = url.startsWith('/') ? url.slice(1) : url;

  return `${cleanBase}${stripped}`;
}

export default function AppImage({
  src,
  alt,
  fallbackSrc,
  className = 'w-full h-full object-cover',
  aspectRatio,
  containerClassName = '',
  loading = 'lazy',
  ...rest
}: AppImageProps) {
  const [hasError, setHasError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const cleanSrc = normalizeImageUrl(src);
  const defaultFallback = normalizeImageUrl(fallbackSrc || `${import.meta.env.BASE_URL}images/pickle.jpg`);

  // Proactively check if the DOM image is already loaded and complete from cache.
  // This solves the production bug where cached images have complete=true before React binds onLoad,
  // preventing onLoad from firing and leaving the element permanently trapped in opacity-0!
  const checkComplete = useCallback((el: HTMLImageElement | null) => {
    if (!el) return;
    if (el.complete) {
      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
        setIsLoading(false);
        setHasError(false);
      } else {
        setIsLoading(false);
        setHasError(true);
      }
    }
  }, []);

  useEffect(() => {
    if (!cleanSrc) {
      setHasError(true);
      setIsLoading(false);
      return;
    }
    setHasError(false);
    if (cleanSrc.startsWith('data:')) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);

    if (imgRef.current) {
      checkComplete(imgRef.current);
    }
  }, [cleanSrc, checkComplete]);

  const aspectClass =
    aspectRatio === 'square'
      ? 'aspect-square'
      : aspectRatio === 'video'
      ? 'aspect-video'
      : aspectRatio === 'portrait'
      ? 'aspect-[3/4]'
      : '';

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br from-stone-50 via-slate-50 to-stone-100 flex items-center justify-center ${aspectClass} ${containerClassName}`}
    >
      {/* Skeleton Loading State */}
      {isLoading && !hasError && (
        <div className="absolute inset-0 bg-gradient-to-r from-gray-100 via-gray-200 to-gray-100 animate-pulse pointer-events-none" />
      )}

      {/* Render Fallback on Error or Empty URL */}
      {hasError ? (
        <img
          src={defaultFallback}
          alt={alt || 'Product Image'}
          className={`${className} transition-opacity duration-300 opacity-100`}
          loading={loading}
          onError={(e) => {
            (e.target as HTMLImageElement).style.display = 'none';
          }}
        />
      ) : (
        <img
          ref={(node) => {
            imgRef.current = node;
            checkComplete(node);
          }}
          src={cleanSrc}
          alt={alt}
          className={`${className} transition-opacity duration-300 ${
            isLoading ? 'opacity-0' : 'opacity-100'
          }`}
          loading={cleanSrc.startsWith('data:') ? 'eager' : loading}
          onLoad={(e) => {
            const target = e.currentTarget;
            if (target.naturalWidth > 0) {
              setIsLoading(false);
              setHasError(false);
            } else {
              setIsLoading(false);
              setHasError(true);
            }
          }}
          onError={() => {
            setIsLoading(false);
            setHasError(true);
          }}
          {...rest}
        />
      )}
    </div>
  );
}
