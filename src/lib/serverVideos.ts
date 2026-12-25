import type {
  ArchivedAssetInfo,
  ArchivedGenerationMedia,
  GenerationMedia,
  GenerationParams,
  LocalMediaFile,
  ServerVideoRecord,
} from '../types';

export type ServerVideoBackend = 'express' | 'php';

let cachedBackend: ServerVideoBackend | null = null;

export function resolveRelativeUrl(relPath: string): string {
  try {
    return new URL(relPath, window.location.href).toString();
  } catch {
    return `/${relPath.replace(/^\/+/, '')}`;
  }
}

function isJsonResponse(res: Response): boolean {
  const ct = res.headers.get('content-type') || '';
  return ct.toLowerCase().includes('application/json');
}

export async function detectServerBackend(): Promise<ServerVideoBackend> {
  if (cachedBackend) return cachedBackend;

  try {
    const expressRes = await fetch('/api/videos', { method: 'GET', cache: 'no-store' });
    if (expressRes.ok && isJsonResponse(expressRes)) {
      cachedBackend = 'express';
      return 'express';
    }
  } catch {
    // Try PHP endpoint next
  }

  try {
    const phpUrl = resolveRelativeUrl('api/videos.php');
    const phpRes = await fetch(phpUrl, { method: 'GET', cache: 'no-store' });
    if (phpRes.ok && isJsonResponse(phpRes)) {
      cachedBackend = 'php';
      return 'php';
    }
  } catch {
    // Fall back to express default
  }

  return 'express';
}

export async function getFetchMediaEndpoint(): Promise<string> {
  const backend = await detectServerBackend();
  return backend === 'php' ? resolveRelativeUrl('api/fetch-media.php') : '/api/fetch-media';
}

export function getBrowsableVideosFolderUrl(): string {
  if (cachedBackend === 'php') {
    return resolveRelativeUrl('videos/');
  }
  return resolveRelativeUrl('videos/');
}

export function toAbsoluteServerUrl(urlOrPath: string): string {
  if (!urlOrPath) return '';
  if (/^https?:\/\//i.test(urlOrPath)) return urlOrPath;
  try {
    return new URL(urlOrPath, window.location.origin).toString();
  } catch {
    return urlOrPath;
  }
}

export function isAlreadyServerVideoUrl(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.href);
    return (
      parsed.origin === window.location.origin &&
      /\/videos\/[^/]+\.(mp4|webm|mov)$/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export async function captureThumbnailDataUrl(videoUrl: string): Promise<string | null> {
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-9999px';
  container.style.top = '0';
  container.style.width = '16px';
  container.style.height = '16px';
  container.style.opacity = '0.001';
  container.style.pointerEvents = 'none';
  container.setAttribute('aria-hidden', 'true');

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = videoUrl;

  container.appendChild(video);
  document.body.appendChild(container);

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        cleanup();
        reject(new Error('Thumbnail load timed out'));
      }, 9000);
      const onLoaded = () => {
        if (video.readyState >= 2 && video.videoWidth > 0) {
          cleanup();
          resolve();
        }
      };
      const onErr = () => {
        cleanup();
        reject(new Error('Thumbnail video load failed'));
      };
      const cleanup = () => {
        window.clearTimeout(timer);
        video.removeEventListener('loadeddata', onLoaded);
        video.removeEventListener('canplay', onLoaded);
        video.removeEventListener('error', onErr);
      };
      if (video.readyState >= 2 && video.videoWidth > 0) {
        cleanup();
        resolve();
        return;
      }
      video.addEventListener('loadeddata', onLoaded);
      video.addEventListener('canplay', onLoaded);
      video.addEventListener('error', onErr);
    });

    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const seekSec = dur > 0.5 ? Math.min(0.35, dur * 0.15) : 0;
    if (seekSec > 0.02) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        }, 3000);
        const onSeeked = () => {
          window.clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          window.requestAnimationFrame(() => window.setTimeout(resolve, 40));
        };
        video.addEventListener('seeked', onSeeked);
        video.currentTime = seekSec;
      });
    }

    if (!video.videoWidth || !video.videoHeight) return null;
    const scale = Math.min(1, 640 / video.videoWidth);
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    return dataUrl.startsWith('data:image/jpeg') ? dataUrl : null;
  } catch {
    return null;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    container.remove();
  }
}

export async function uploadServerVideoThumbnail(
  name: string,
  thumbnailDataUrl: string
): Promise<string | null> {
  const backend = await detectServerBackend();
  const endpoint =
    backend === 'php' ? resolveRelativeUrl('api/videos.php') : '/api/videos/thumbnail';
  const payload =
    backend === 'php'
      ? { action: 'thumbnail', name, thumbnailDataUrl }
      : { name, thumbnailDataUrl };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return typeof json?.thumbnailUrl === 'string' ? json.thumbnailUrl : null;
  } catch {
    return null;
  }
}

export async function listServerVideos(): Promise<{
  videos: ServerVideoRecord[];
  backend: ServerVideoBackend;
}> {
  const backend = await detectServerBackend();
  const endpoint = backend === 'php' ? resolveRelativeUrl('api/videos.php') : '/api/videos';
  const res = await fetch(endpoint, { method: 'GET', cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Unable to list server videos (HTTP ${res.status}).`);
  }
  const json = await res.json();
  const videos = Array.isArray(json?.videos) ? (json.videos as ServerVideoRecord[]) : [];
  return { videos, backend };
}

export async function pullVideoToServer(options: {
  url: string;
  filename?: string;
  prompt?: string;
}): Promise<ServerVideoRecord> {
  const backend = await detectServerBackend();
  const endpoint =
    backend === 'php' ? resolveRelativeUrl('api/videos.php') : '/api/videos/pull';
  const payload =
    backend === 'php'
      ? { action: 'pull', ...options }
      : options;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.video) {
    throw new Error(
      typeof json?.error === 'string'
        ? json.error
        : `Failed to save video to server (HTTP ${res.status}).`
    );
  }

  const video = json.video as ServerVideoRecord;

  // Generate & upload a same-origin JPEG thumbnail if the server doesn't have one yet
  if (!video.thumbnailUrl && video.url) {
    const thumbDataUrl = await captureThumbnailDataUrl(toAbsoluteServerUrl(video.url));
    if (thumbDataUrl) {
      const savedThumbUrl = await uploadServerVideoThumbnail(video.name, thumbDataUrl);
      if (savedThumbUrl) {
        video.thumbnailUrl = savedThumbUrl;
      }
    }
  }

  return video;
}

export async function deleteServerVideo(name: string): Promise<void> {
  const backend = await detectServerBackend();
  if (backend === 'php') {
    const res = await fetch(resolveRelativeUrl('api/videos.php'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', name }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      throw new Error(
        typeof json?.error === 'string' ? json.error : `Delete failed (HTTP ${res.status}).`
      );
    }
    return;
  }

  const res = await fetch(`/api/videos/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(
      typeof json?.error === 'string' ? json.error : `Delete failed (HTTP ${res.status}).`
    );
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode referenced media asset.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read referenced media asset.'));
    reader.readAsDataURL(blob);
  });
}

async function encodeRefAsset(media: LocalMediaFile | null, fallbackType: string) {
  if (!media) return null;
  return {
    name: media.name,
    type: media.type || media.file.type || fallbackType,
    dataUrl: await blobToDataUrl(media.file),
  };
}

export async function uploadServerVideoRefs(options: {
  name: string;
  params?: GenerationParams | null;
  media?: GenerationMedia | null;
}): Promise<ServerVideoRecord | null> {
  const { name, params, media } = options;
  if (!name) return null;

  const backend = await detectServerBackend();
  const endpoint =
    backend === 'php' ? resolveRelativeUrl('api/videos.php') : '/api/videos/refs';

  let mediaPayload: {
    startFrame: { name: string; type: string; dataUrl: string } | null;
    endFrame: { name: string; type: string; dataUrl: string } | null;
    references: Array<{ name: string; type: string; dataUrl: string } | null>;
    voices: Array<{ name: string; type: string; dataUrl: string } | null>;
  } | null = null;

  if (media) {
    const [startFrame, endFrame, references, voices] = await Promise.all([
      encodeRefAsset(media.startFrame, 'image/png'),
      encodeRefAsset(media.endFrame, 'image/png'),
      Promise.all(
        Array.from({ length: 9 }, (_, i) => encodeRefAsset(media.references[i] ?? null, 'image/png'))
      ),
      Promise.all(
        Array.from({ length: 3 }, (_, i) => encodeRefAsset(media.voices[i] ?? null, 'audio/wav'))
      ),
    ]);
    mediaPayload = { startFrame, endFrame, references, voices };
  }

  const payload =
    backend === 'php'
      ? {
          action: 'refs',
          name,
          params: params ?? null,
          media: mediaPayload,
        }
      : {
          name,
          params: params ?? null,
          media: mediaPayload,
        };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.video) {
    throw new Error(
      typeof json?.error === 'string'
        ? json.error
        : `Failed to archive referenced media (HTTP ${res.status}).`
    );
  }
  return json.video as ServerVideoRecord;
}

async function hydrateSingleArchivedAsset(
  asset: ArchivedAssetInfo | null | undefined,
  fallbackName: string,
  fallbackMime: string
): Promise<LocalMediaFile | null> {
  if (!asset || !asset.url) return null;
  try {
    const absUrl = toAbsoluteServerUrl(asset.url);
    const res = await fetch(absUrl, { cache: 'no-store' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const mime = asset.type || blob.type || fallbackMime;
    const file = new File([blob], asset.name || fallbackName, { type: mime });
    return {
      file,
      previewUrl: URL.createObjectURL(file),
      name: asset.name || file.name,
      size: file.size || asset.size,
      type: mime,
      serverUrl: asset.url,
    };
  } catch {
    return null;
  }
}

export async function hydrateArchivedMedia(
  refs: ArchivedGenerationMedia | null | undefined
): Promise<GenerationMedia> {
  const empty: GenerationMedia = {
    startFrame: null,
    endFrame: null,
    references: Array.from({ length: 9 }, () => null),
    voices: Array.from({ length: 3 }, () => null),
    customLoraFile: null,
  };
  if (!refs) return empty;

  const [startFrame, endFrame, references, voices] = await Promise.all([
    hydrateSingleArchivedAsset(refs.startFrame, 'start-frame.png', 'image/png'),
    hydrateSingleArchivedAsset(refs.endFrame, 'end-frame.png', 'image/png'),
    Promise.all(
      Array.from({ length: 9 }, (_, i) =>
        hydrateSingleArchivedAsset(refs.references?.[i], `reference-${i + 1}.png`, 'image/png')
      )
    ),
    Promise.all(
      Array.from({ length: 3 }, (_, i) =>
        hydrateSingleArchivedAsset(refs.voices?.[i], `voice-${i + 1}.wav`, 'audio/wav')
      )
    ),
  ]);

  return {
    startFrame,
    endFrame,
    references,
    voices,
    customLoraFile: null,
  };
}

export function countArchivedMedia(refs: ArchivedGenerationMedia | null | undefined): {
  images: number;
  audios: number;
} {
  if (!refs) return { images: 0, audios: 0 };
  const images =
    (refs.startFrame ? 1 : 0) +
    (refs.endFrame ? 1 : 0) +
    (Array.isArray(refs.references) ? refs.references.filter(Boolean).length : 0);
  const audios = Array.isArray(refs.voices) ? refs.voices.filter(Boolean).length : 0;
  return { images, audios };
}
