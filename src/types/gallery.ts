// src/types/gallery.ts

export type GalleryPhotoStatus = 'pending' | 'approved' | 'rejected';

/** 'video' is a timelapse or other clip; older servers omit the field (image). */
export type GalleryMediaType = 'image' | 'video';

export interface GalleryPhoto {
  id: number;
  caption: string | null;
  /** Server-relative path, e.g. /gallery-uploads/ab12….jpg (or .mp4 for a video) */
  image_src: string;
  media_type?: GalleryMediaType;
  /** A video's still frame, e.g. /gallery-uploads/ab12….poster.jpg, when one was captured. */
  poster_src?: string | null;
  width: number | null;
  height: number | null;
  status: GalleryPhotoStatus;
  created_at: string;
  /** True when the signed-in caller may delete this photo (owner or moderator). */
  can_delete?: boolean;
}

export interface GalleryUser {
  id: number;
  email: string;
  token: string;
}
