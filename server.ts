import express from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 15000;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_AUDIO_BYTES = 30 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

const IMAGE_EXT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};

const AUDIO_EXT_MIME: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
};

const VIDEO_EXT_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateOrBlockedIpv4(ip);
  if (family === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) return isPrivateOrBlockedIpv4(mapped);
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // unique local
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // link-local
    }
    if (normalized.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error('Local or private hostnames are not allowed.');
  }
  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error('Private or loopback IP addresses are not allowed.');
    }
    return parsed;
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records.length) {
    throw new Error('Could not resolve host.');
  }
  for (const record of records) {
    if (isPrivateOrBlockedIp(record.address)) {
      throw new Error('Resolved address points to a private or blocked network.');
    }
  }
  return parsed;
}

function sanitizeFilename(raw: string, fallbackExt: string): string {
  const base = raw.split('/').pop()?.split('?')[0] || '';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  if (cleaned && cleaned !== '.' && cleaned !== '..') {
    return cleaned;
  }
  return `remote-media${fallbackExt}`;
}

function extractDispositionFilename(header: string): string {
  const utfMatch = header.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1]);
    } catch {
      return utfMatch[1];
    }
  }
  const plainMatch = header.match(/filename="?([^";\r\n]+)"?/i);
  return plainMatch?.[1]?.trim() || '';
}

function inferMimeType(
  headerType: string,
  urlPath: string,
  dispositionHeader: string,
  kind: 'image' | 'audio' | 'video'
): string | null {
  const cleanHeader = headerType.split(';')[0]?.trim().toLowerCase() || '';
  const extFromUrl = path.extname(urlPath.toLowerCase());
  const dispositionName = extractDispositionFilename(dispositionHeader);
  const extFromDisposition = path.extname(dispositionName.toLowerCase());
  const ext = extFromUrl || extFromDisposition;
  const extMap =
    kind === 'image' ? IMAGE_EXT_MIME : kind === 'audio' ? AUDIO_EXT_MIME : VIDEO_EXT_MIME;

  if (kind === 'image' && cleanHeader.startsWith('image/')) {
    return cleanHeader;
  }
  if (
    kind === 'audio' &&
    (cleanHeader.startsWith('audio/') || cleanHeader === 'video/webm' || cleanHeader === 'video/mp4')
  ) {
    return cleanHeader === 'video/mp4' ? 'audio/mp4' : cleanHeader;
  }
  if (kind === 'video' && (cleanHeader.startsWith('video/') || cleanHeader === 'application/mp4')) {
    return cleanHeader === 'application/mp4' ? 'video/mp4' : cleanHeader;
  }
  if (
    (!cleanHeader || cleanHeader === 'application/octet-stream' || cleanHeader === 'binary/octet-stream') &&
    extMap[ext]
  ) {
    return extMap[ext];
  }
  return null;
}

function sniffVideoMime(buf: Buffer): string | null {
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  }
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'video/webm';
  }
  return null;
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Buffer> {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    throw new Error(`File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`);
  }
  if (!response.body) {
    return Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`);
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks, total);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/fetch-media', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const kind =
      req.body?.kind === 'audio'
        ? 'audio'
        : req.body?.kind === 'image'
          ? 'image'
          : req.body?.kind === 'video'
            ? 'video'
            : null;

    if (!rawUrl || !kind) {
      res.status(400).json({ error: 'Provide a valid url and kind ("image", "audio", or "video").' });
      return;
    }

    const maxBytes =
      kind === 'image' ? MAX_IMAGE_BYTES : kind === 'audio' ? MAX_AUDIO_BYTES : MAX_VIDEO_BYTES;
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      kind === 'video' ? 90000 : FETCH_TIMEOUT_MS
    );

    try {
      let currentUrl = await assertPublicHttpUrl(rawUrl);
      let upstream: Response | null = null;

      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const resp = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            Accept:
              kind === 'image'
                ? 'image/*,*/*;q=0.5'
                : kind === 'audio'
                  ? 'audio/*,video/webm,video/mp4;q=0.6,*/*;q=0.4'
                  : 'video/*,*/*;q=0.4',
            'User-Agent': 'H3-Studio-MediaFetcher/1.0',
          },
        });

        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location || hop === MAX_REDIRECTS) {
            throw new Error('Too many redirects while fetching media URL.');
          }
          const nextUrl = new URL(location, currentUrl).toString();
          currentUrl = await assertPublicHttpUrl(nextUrl);
          continue;
        }

        upstream = resp;
        break;
      }

      if (!upstream || !upstream.ok) {
        const code = upstream ? upstream.status : 502;
        res.status(502).json({ error: `Remote server returned HTTP ${code}.` });
        return;
      }

      const contentTypeHeader = upstream.headers.get('content-type') || '';
      const cleanHeader = contentTypeHeader.split(';')[0]?.trim().toLowerCase() || '';
      const dispositionHeader = upstream.headers.get('content-disposition') || '';
      let resolvedMime = inferMimeType(contentTypeHeader, currentUrl.pathname, dispositionHeader, kind);

      const canSniffVideo =
        kind === 'video' &&
        !resolvedMime &&
        (!cleanHeader || cleanHeader === 'application/octet-stream' || cleanHeader === 'binary/octet-stream');

      if (!resolvedMime && !canSniffVideo) {
        res.status(415).json({
          error: `URL did not return a supported ${kind} file (received ${contentTypeHeader || 'unknown type'}).`,
        });
        return;
      }

      const body = await readBodyWithLimit(upstream, maxBytes);
      if (body.length === 0) {
        res.status(502).json({ error: 'Remote server returned an empty file.' });
        return;
      }

      if (!resolvedMime && canSniffVideo) {
        resolvedMime = sniffVideoMime(body);
        if (!resolvedMime) {
          res.status(415).json({
            error: `URL did not return a valid video stream (received ${contentTypeHeader || 'unknown type'}).`,
          });
          return;
        }
      }

      const fallbackExt = kind === 'image' ? '.png' : kind === 'audio' ? '.wav' : '.mp4';
      const preferredName = extractDispositionFilename(dispositionHeader) || currentUrl.pathname;
      const filename = sanitizeFilename(preferredName, fallbackExt);

      res.setHeader('Content-Type', resolvedMime!);
      res.setHeader('Content-Length', String(body.length));
      res.setHeader('X-Media-Filename', filename);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(body);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        res.status(504).json({ error: 'Fetching the media URL timed out.' });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unable to fetch remote media.';
      res.status(400).json({ error: message });
    } finally {
      clearTimeout(timer);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`H3 Studio listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
