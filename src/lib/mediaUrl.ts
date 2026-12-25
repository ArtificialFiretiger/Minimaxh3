import type { LocalMediaFile } from '../types';
import { getFetchMediaEndpoint } from './serverVideos';

const MAX_CLIENT_BYTES = 30 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'audio/aac': '.aac',
  'audio/webm': '.webm',
};

function buildFilename(rawUrl: string, mimeType: string, headerName: string | null, kind: 'image' | 'audio'): string {
  if (headerName && headerName.trim()) return headerName.trim();
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const base = parsed.pathname.split('/').pop() || '';
      const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
      if (cleaned && cleaned.includes('.')) return cleaned;
    }
  } catch {
    // ignore
  }
  const ext = EXT_BY_MIME[mimeType.toLowerCase()] || (kind === 'image' ? '.png' : '.wav');
  return `${kind}-${Date.now()}${ext}`;
}

function validateMime(mimeType: string, kind: 'image' | 'audio'): void {
  const clean = mimeType.split(';')[0]?.trim().toLowerCase() || '';
  if (kind === 'image' && clean && !clean.startsWith('image/')) {
    throw new Error(`URL did not return an image (received ${clean}).`);
  }
  if (
    kind === 'audio' &&
    clean &&
    !clean.startsWith('audio/') &&
    clean !== 'video/webm' &&
    clean !== 'video/mp4'
  ) {
    throw new Error(`URL did not return audio (received ${clean}).`);
  }
}

function blobToLocalMedia(blob: Blob, rawUrl: string, headerName: string | null, kind: 'image' | 'audio'): LocalMediaFile {
  if (blob.size === 0) {
    throw new Error('The loaded media file is empty.');
  }
  if (blob.size > MAX_CLIENT_BYTES) {
    throw new Error('Media file exceeds the 30 MB limit.');
  }
  const rawMime = blob.type?.split(';')[0]?.trim() || '';
  validateMime(rawMime, kind);
  const mimeType = rawMime || (kind === 'image' ? 'image/png' : 'audio/wav');
  const filename = buildFilename(rawUrl, mimeType, headerName, kind);
  const file = new File([blob], filename, { type: mimeType });
  return {
    file,
    previewUrl: URL.createObjectURL(file),
    name: filename,
    size: file.size,
    type: mimeType,
  };
}

export async function fetchMediaFromUrl(rawUrl: string, kind: 'image' | 'audio'): Promise<LocalMediaFile> {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('Enter an image or audio URL.');

  // 1. Handle blob: URLs (only readable if created in the same browser origin/tab)
  if (/^blob:/i.test(trimmed)) {
    const inner = trimmed.slice(5);
    let innerOrigin = '';
    try {
      innerOrigin = new URL(inner).origin;
    } catch {
      innerOrigin = '';
    }

    if (innerOrigin && innerOrigin !== window.location.origin) {
      throw new Error(
        `Browser security blocks reading blob: URLs from ${innerOrigin}. Right-click the image there → Copy image (then paste here) or Save and upload it.`
      );
    }

    try {
      const resp = await fetch(trimmed);
      if (!resp.ok) {
        throw new Error('That blob: link has expired or is no longer available.');
      }
      const blob = await resp.blob();
      return blobToLocalMedia(blob, trimmed, null, kind);
    } catch (err) {
      throw new Error(
        err instanceof Error
          ? err.message
          : 'Could not read that blob: link. Try copying or saving the file instead.'
      );
    }
  }

  // 2. Handle base64/inline data: URLs client-side without touching the server
  if (/^data:/i.test(trimmed)) {
    const mimeMatch = trimmed.match(/^data:([^;,]+)/i);
    const declaredMime = mimeMatch?.[1]?.trim().toLowerCase() || '';
    validateMime(declaredMime, kind);
    try {
      const resp = await fetch(trimmed);
      const blob = await resp.blob();
      return blobToLocalMedia(blob, trimmed, null, kind);
    } catch {
      throw new Error('Could not decode that data: URL.');
    }
  }

  // 3. Handle standard http:// and https:// URLs
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid http://, https://, data:, or same-origin blob: URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http://, https://, data:, and same-origin blob: URLs are supported.');
  }
  const cleanUrl = parsed.toString();

  let blob: Blob | null = null;
  let headerName: string | null = null;
  let lastError = '';

  // Primary: server-side proxy route so external hosts without CORS headers work reliably
  try {
    const proxyEndpoint = await getFetchMediaEndpoint();
    const res = await fetch(proxyEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: cleanUrl, kind }),
    });

    if (res.ok) {
      const rawBlob = await res.blob();
      const respMime = res.headers.get('content-type')?.split(';')[0]?.trim() || rawBlob.type;
      blob = respMime && rawBlob.type !== respMime ? new Blob([rawBlob], { type: respMime }) : rawBlob;
      headerName = res.headers.get('x-media-filename');
    } else {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const errJson = await res.json().catch(() => ({}));
        lastError = typeof errJson?.error === 'string' ? errJson.error : `Server error (${res.status}).`;
        if (res.status === 400 || res.status === 415 || res.status === 504) {
          throw new Error(lastError);
        }
      }
    }
  } catch (err) {
    if (err instanceof Error && lastError && err.message === lastError) {
      throw err;
    }
  }

  if (!blob) {
    try {
      const direct = await fetch(cleanUrl);
      if (!direct.ok) {
        throw new Error(`Remote host returned HTTP ${direct.status}.`);
      }
      const fetchedBlob = await direct.blob();
      const detectedMime = fetchedBlob.type || direct.headers.get('content-type')?.split(';')[0]?.trim() || '';
      blob = detectedMime && fetchedBlob.type !== detectedMime
        ? new Blob([fetchedBlob], { type: detectedMime })
        : fetchedBlob;
    } catch (err) {
      throw new Error(
        err instanceof Error
          ? err.message
          : lastError || 'Could not download media from that URL.'
      );
    }
  }

  return blobToLocalMedia(blob, cleanUrl, headerName, kind);
}
