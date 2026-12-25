import type { LocalMediaFile } from '../types';
import { getFetchMediaEndpoint } from './serverVideos';

export interface CapturedVideoFrame {
  media: LocalMediaFile;
  width: number;
  height: number;
  timestampSec: number;
}

function hasOpaquePixels(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    const samplePoints = [
      [Math.floor(width * 0.5), Math.floor(height * 0.5)],
      [Math.floor(width * 0.25), Math.floor(height * 0.25)],
      [Math.floor(width * 0.75), Math.floor(height * 0.75)],
      [Math.floor(width * 0.25), Math.floor(height * 0.75)],
      [Math.floor(width * 0.75), Math.floor(height * 0.25)],
    ];
    for (const [x, y] of samplePoints) {
      const pixel = ctx.getImageData(Math.max(0, x), Math.max(0, y), 1, 1).data;
      if (pixel[3] > 0) return true;
    }
    return false;
  } catch {
    // getImageData can fail only on tainted canvas, which drawImage already guards
    return true;
  }
}

function drawVideoToPng(
  video: HTMLVideoElement,
  filename: string
): Promise<CapturedVideoFrame> {
  return new Promise((resolve, reject) => {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      reject(new Error('Video frame dimensions are unavailable.'));
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas 2D context is unavailable.'));
      return;
    }

    try {
      ctx.drawImage(video, 0, 0, width, height);
      if (!hasOpaquePixels(ctx, width, height)) {
        reject(new Error('Decoded video frame is not ready yet.'));
        return;
      }
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('Failed to encode captured frame as PNG.'));
            return;
          }
          const file = new File([blob], filename, { type: 'image/png' });
          resolve({
            media: {
              file,
              previewUrl: URL.createObjectURL(file),
              name: filename,
              size: file.size,
              type: 'image/png',
            },
            width,
            height,
            timestampSec: video.currentTime,
          });
        },
        'image/png',
        0.95
      );
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Frame capture blocked by cross-origin policy.'));
    }
  });
}

function waitForLoadedFrameData(video: HTMLVideoElement, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 2 && video.videoWidth > 0) {
      resolve();
      return;
    }

    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timed out while loading video for frame capture.'));
    }, timeoutMs);

    const onReady = () => {
      if (video.readyState >= 2 && video.videoWidth > 0) {
        cleanup();
        resolve();
      }
    };
    const onError = () => {
      cleanup();
      reject(new Error('Unable to load video stream for frame capture.'));
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('error', onError);
    };

    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('error', onError);
  });
}

function waitForRenderedFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const rVfc = (
      video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      }
    ).requestVideoFrameCallback;

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.requestAnimationFrame(() => {
        window.setTimeout(resolve, 40);
      });
    };

    if (typeof rVfc === 'function') {
      try {
        rVfc.call(video, finish);
        window.setTimeout(finish, 260);
        return;
      } catch {
        // Fallback below
      }
    }
    finish();
  });
}

function seekVideoAndPaint(video: HTMLVideoElement, targetTime: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const safeTarget = Number.isFinite(targetTime) ? Math.max(0, targetTime) : 0;

    const completeWhenReady = () => {
      if (video.readyState >= 2) {
        waitForRenderedFrame(video).then(resolve);
        return;
      }
      const readyTimer = window.setTimeout(() => {
        video.removeEventListener('canplay', onCanPlay);
        video.removeEventListener('loadeddata', onCanPlay);
        waitForRenderedFrame(video).then(resolve);
      }, 2000);
      const onCanPlay = () => {
        if (video.readyState >= 2) {
          window.clearTimeout(readyTimer);
          video.removeEventListener('canplay', onCanPlay);
          video.removeEventListener('loadeddata', onCanPlay);
          waitForRenderedFrame(video).then(resolve);
        }
      };
      video.addEventListener('canplay', onCanPlay);
      video.addEventListener('loadeddata', onCanPlay);
    };

    if (Math.abs(video.currentTime - safeTarget) < 0.005 && video.readyState >= 2) {
      completeWhenReady();
      return;
    }

    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timed out while seeking to target video frame.'));
    }, 10000);

    const onSeeked = () => {
      cleanup();
      completeWhenReady();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Failed while seeking video frame.'));
    };
    const cleanup = () => {
      window.clearTimeout(timeout);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };

    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = safeTarget;
  });
}

async function resolveVideoDuration(
  video: HTMLVideoElement,
  fallbackDuration?: number
): Promise<number> {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    return video.duration;
  }
  if (video.seekable.length > 0) {
    const end = video.seekable.end(video.seekable.length - 1);
    if (Number.isFinite(end) && end > 0) return end;
  }
  if (fallbackDuration && Number.isFinite(fallbackDuration) && fallbackDuration > 0) {
    return fallbackDuration;
  }
  // Probe end of stream for videos reporting Infinity duration
  try {
    await seekVideoAndPaint(video, 1e6);
    if (Number.isFinite(video.duration) && video.duration > 0) {
      return video.duration;
    }
    if (Number.isFinite(video.currentTime) && video.currentTime > 0) {
      return video.currentTime;
    }
  } catch {
    // Ignore probe failure
  }
  return 0;
}

async function fetchVideoAsBlobUrl(videoUrl: string): Promise<string> {
  if (videoUrl.startsWith('blob:') || videoUrl.startsWith('data:')) {
    const localResp = await fetch(videoUrl);
    if (!localResp.ok) {
      throw new Error('Unable to read local video blob for frame capture.');
    }
    const blob = await localResp.blob();
    if (blob.size === 0) {
      throw new Error('Video blob is empty.');
    }
    return URL.createObjectURL(blob);
  }

  try {
    const direct = await fetch(videoUrl);
    if (direct.ok) {
      const blob = await direct.blob();
      if (blob.size > 0) return URL.createObjectURL(blob);
    }
  } catch {
    // Cross-origin blocked in browser; fall back to server proxy below
  }

  const proxyEndpoint = await getFetchMediaEndpoint();
  const proxied = await fetch(proxyEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: videoUrl, kind: 'video' }),
  });

  if (!proxied.ok) {
    const errJson = await proxied.json().catch(() => ({}));
    throw new Error(
      typeof errJson?.error === 'string'
        ? errJson.error
        : `Failed to download video for frame capture (HTTP ${proxied.status}).`
    );
  }

  const blob = await proxied.blob();
  if (blob.size === 0) {
    throw new Error('Downloaded video is empty.');
  }
  return URL.createObjectURL(blob);
}

async function captureFromOffscreenSrc(
  src: string,
  useAnonymousCors: boolean,
  mode: 'last' | 'current',
  currentSec: number,
  filename: string,
  fallbackDuration?: number,
  loadTimeoutMs = 12000
): Promise<CapturedVideoFrame> {
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-9999px';
  container.style.top = '0';
  container.style.width = '16px';
  container.style.height = '16px';
  container.style.opacity = '0.001';
  container.style.pointerEvents = 'none';
  container.style.overflow = 'hidden';
  container.setAttribute('aria-hidden', 'true');

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  if (useAnonymousCors) {
    video.crossOrigin = 'anonymous';
  }
  video.src = src;

  container.appendChild(video);
  document.body.appendChild(container);

  try {
    await waitForLoadedFrameData(video, loadTimeoutMs);
    const duration = await resolveVideoDuration(video, fallbackDuration);
    const seekableEnd =
      video.seekable.length > 0 ? video.seekable.end(video.seekable.length - 1) : duration;
    const maxTime =
      Number.isFinite(seekableEnd) && seekableEnd > 0
        ? duration > 0
          ? Math.min(duration, seekableEnd)
          : seekableEnd
        : duration;

    if (mode === 'current') {
      const target = Math.max(0, maxTime > 0 ? Math.min(maxTime - 0.02, currentSec) : currentSec);
      await seekVideoAndPaint(video, target);
      return await drawVideoToPng(video, filename);
    }

    // For last frame, try ~2 frames before EOF first (avoids empty trailing audio-only frames),
    // then fall back slightly earlier if the browser hasn't decoded a frame at that exact offset.
    const candidates =
      maxTime > 0.25
        ? [maxTime - 0.08, maxTime - 0.16, maxTime * 0.9]
        : maxTime > 0.04
          ? [Math.max(0, maxTime - 0.04), 0]
          : [0];

    let lastErr: Error | null = null;
    for (const target of candidates) {
      try {
        await seekVideoAndPaint(video, Math.max(0, target));
        return await drawVideoToPng(video, filename);
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error('Unable to decode target video frame.');
      }
    }
    throw lastErr || new Error('Unable to capture the final frame from this video.');
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    container.remove();
  }
}

export async function captureVideoFrame(options: {
  videoUrl: string;
  mode: 'last' | 'current';
  videoElement?: HTMLVideoElement | null;
}): Promise<CapturedVideoFrame> {
  const { videoUrl, mode, videoElement } = options;
  const currentSec = videoElement ? videoElement.currentTime : 0;
  const fallbackDuration = videoElement ? videoElement.duration : undefined;
  const filename = `${mode === 'last' ? 'last_frame' : 'frame'}_${Date.now()}.png`;

  const isLocalOrSameOrigin =
    videoUrl.startsWith('blob:') ||
    videoUrl.startsWith('data:') ||
    videoUrl.startsWith(window.location.origin);

  // Fast path: capture current frame straight from visible player if canvas isn't tainted
  if (mode === 'current' && videoElement && videoElement.readyState >= 2) {
    try {
      return await drawVideoToPng(videoElement, filename);
    } catch {
      // Cross-origin tainted; fall through to CORS / Blob capture
    }
  }

  // Primary path: offscreen DOM-attached video (no crossOrigin flag needed for blob/data/same-origin)
  try {
    return await captureFromOffscreenSrc(
      videoUrl,
      !isLocalOrSameOrigin,
      mode,
      currentSec,
      filename,
      fallbackDuration,
      isLocalOrSameOrigin ? 12000 : 8000
    );
  } catch {
    // Fallback: download as same-origin Blob URL (direct CORS or /api/fetch-media proxy)
    const blobUrl = await fetchVideoAsBlobUrl(videoUrl);
    try {
      return await captureFromOffscreenSrc(
        blobUrl,
        false,
        mode,
        currentSec,
        filename,
        fallbackDuration,
        15000
      );
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }
}
