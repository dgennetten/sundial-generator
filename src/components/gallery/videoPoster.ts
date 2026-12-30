// src/components/gallery/videoPoster.ts
//
// Grabs a still frame from a chosen video in the browser, so the gallery grid
// can show a light JPEG tile instead of loading every clip. Also reports the
// clip's pixel size, which the server can't read without ffmpeg.
//
// Any failure (a codec this browser can't decode, such as HEVC on some
// desktops, or a timeout) resolves with a null poster. The upload still goes
// ahead and the gallery falls back to the video's own first frame.

const MAX_DIM = 2000; // longest edge, px — matches GALLERY_MAX_DIMENSION server-side
const JPEG_QUALITY = 0.85;
const TIMEOUT_MS = 15_000;

export interface VideoPosterResult {
  poster: File | null;
  width: number | null;
  height: number | null;
}

const EMPTY: VideoPosterResult = { poster: null, width: null, height: null };

export function captureVideoPoster(file: File): Promise<VideoPosterResult> {
  if (typeof document === 'undefined') return Promise.resolve(EMPTY);

  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    let finished = false;
    let width: number | null = null;
    let height: number | null = null;

    const finish = (result: VideoPosterResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(result);
    };

    const timer = setTimeout(() => finish({ poster: null, width, height }), TIMEOUT_MS);

    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    video.onerror = () => finish(EMPTY);

    video.onloadedmetadata = () => {
      width = video.videoWidth || null;
      height = video.videoHeight || null;
      // A frame a little way in avoids the black or blank first frame many
      // cameras write; a timelapse looks the same either way.
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      video.currentTime = Math.min(1, duration * 0.1);
    };

    video.onseeked = () => {
      try {
        const w0 = video.videoWidth;
        const h0 = video.videoHeight;
        if (!w0 || !h0) {
          finish({ poster: null, width, height });
          return;
        }
        const scale = Math.min(1, MAX_DIM / Math.max(w0, h0));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w0 * scale));
        canvas.height = Math.max(1, Math.round(h0 * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish({ poster: null, width, height });
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          blob => {
            const baseName = file.name.replace(/\.[^.]+$/, '') || 'video';
            finish({
              poster: blob ? new File([blob], `${baseName}-poster.jpg`, { type: 'image/jpeg' }) : null,
              width,
              height,
            });
          },
          'image/jpeg',
          JPEG_QUALITY,
        );
      } catch {
        finish({ poster: null, width, height });
      }
    };

    video.src = url;
  });
}
