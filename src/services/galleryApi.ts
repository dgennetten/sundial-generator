// src/services/galleryApi.ts
import type { GalleryPhoto } from '../types/gallery';

/**
 * The PHP endpoints only exist on the production host, so localhost talks to
 * precisionsundial.com directly — same convention as sundialPrintUtils.ts.
 */
export const GALLERY_ORIGIN =
  typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'https://precisionsundial.com'
    : '';

export const galleryUrl = (path: string): string => `${GALLERY_ORIGIN}${path}`;

/** Resolves a server-relative image or video path against the API origin. */
export const galleryImageUrl = (imageSrc: string): string =>
  imageSrc.startsWith('http') ? imageSrc : `${GALLERY_ORIGIN}${imageSrc}`;

interface PhotosResponse {
  photos?: GalleryPhoto[];
  error?: string;
}

// A stalled request (flaky connection, unresponsive server) must not leave the
// gallery spinning forever — abort after this long so the caller can show its
// error/retry state instead.
const PHOTOS_TIMEOUT_MS = 15_000;

/** Approved photos, plus the caller's own pending ones when a token is passed. */
export async function fetchGalleryPhotos(token?: string | null): Promise<GalleryPhoto[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PHOTOS_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(galleryUrl('/gallery-photos.php'), {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: controller.signal,
    });
  } catch {
    // AbortError (timeout) or TypeError ("Failed to fetch") — the request never
    // completed. Surface it so loadPhotos falls into its error state.
    throw new GalleryNetworkError();
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as PhotosResponse;
  return data.photos ?? [];
}

interface UploadResponse {
  success?: boolean;
  photo?: GalleryPhoto;
  error?: string;
}

/** Thrown when the request never reached the server (network drop, timeout). */
export class GalleryNetworkError extends Error {
  constructor() {
    super('network');
    this.name = 'GalleryNetworkError';
  }
}

const UPLOAD_TIMEOUT_MS = 60_000;
// A timelapse can be tens of MB, which takes minutes on a slow uplink.
const VIDEO_UPLOAD_TIMEOUT_MS = 15 * 60_000;

/** Extra fields sent with a video: its still frame and pixel size. */
export interface GalleryVideoExtras {
  poster?: File | null;
  width?: number | null;
  height?: number | null;
}

export const isGalleryVideoFile = (file: File): boolean => file.type.startsWith('video/');

export async function uploadGalleryPhoto(
  file: File,
  caption: string,
  token: string,
  video?: GalleryVideoExtras,
): Promise<GalleryPhoto> {
  const isVideo = isGalleryVideoFile(file);
  const form = new FormData();
  form.append(isVideo ? 'video' : 'image', file);
  form.append('caption', caption);
  if (isVideo && video) {
    if (video.poster) form.append('poster', video.poster);
    if (video.width) form.append('width', String(video.width));
    if (video.height) form.append('height', String(video.height));
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    isVideo ? VIDEO_UPLOAD_TIMEOUT_MS : UPLOAD_TIMEOUT_MS,
  );

  let res: Response;
  try {
    res = await fetch(galleryUrl('/gallery-upload.php'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: controller.signal,
    });
  } catch {
    // AbortError (timeout) and TypeError ("Failed to fetch") both mean the
    // upload didn't complete — surface one clear, translatable message.
    throw new GalleryNetworkError();
  } finally {
    clearTimeout(timer);
  }

  let data: UploadResponse;
  try {
    data = (await res.json()) as UploadResponse;
  } catch {
    throw new Error('Upload failed. Please try again.');
  }
  if (!res.ok || !data.success || !data.photo) {
    throw new Error(data.error ?? 'Upload failed. Please try again.');
  }
  return data.photo;
}

interface DeleteResponse {
  success?: boolean;
  deleted?: number;
  error?: string;
}

export async function deleteGalleryPhoto(id: number, token: string): Promise<void> {
  const res = await fetch(galleryUrl('/gallery-delete.php'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ id }),
  });

  let data: DeleteResponse;
  try {
    data = (await res.json()) as DeleteResponse;
  } catch {
    throw new Error('Delete failed. Please try again.');
  }
  if (!res.ok || !data.success) {
    throw new Error(data.error ?? 'Delete failed. Please try again.');
  }
}
