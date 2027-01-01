import express from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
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
const MAX_PULL_VIDEO_BYTES = 250 * 1024 * 1024;
const MAX_THUMB_BYTES = 4 * 1024 * 1024;

const VIDEOS_DIR = path.resolve(__dirname, 'videos');
const THUMBS_DIR = path.join(VIDEOS_DIR, 'thumbs');
const META_DIR = path.join(VIDEOS_DIR, 'meta');
const REFS_DIR = path.join(VIDEOS_DIR, 'refs');

const MAX_CHAR_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_CHAR_AUDIO_BYTES = 35 * 1024 * 1024;
const CHARACTERS_DIR = path.resolve(__dirname, 'characters');
const CHARACTERS_ASSETS_DIR = path.join(CHARACTERS_DIR, 'assets');
const CHARACTERS_META_DIR = path.join(CHARACTERS_DIR, 'meta');

const SETS_DIR = path.resolve(__dirname, 'sets');
const SETS_ASSETS_DIR = path.join(SETS_DIR, 'assets');
const SETS_META_DIR = path.join(SETS_DIR, 'meta');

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
      const hexPair = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        return isPrivateOrBlockedIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
      }
      return true;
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

async function assertPublicHttpUrl(rawUrl: string, isRedirect = false): Promise<URL> {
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
  const safeHost = hostname.replace(/[^a-z0-9._:-]/gi, '') || 'remote host';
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
    throw new Error(`Could not resolve host "${safeHost}".`);
  }
  for (const record of records) {
    if (isPrivateOrBlockedIp(record.address)) {
      const label = isRedirect ? 'Redirect address' : 'Resolved address';
      throw new Error(`${label} for "${safeHost}" points to a private or blocked network.`);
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

function isAllowedVideoName(name: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(mp4|webm|mov)$/i.test(name);
}

function sanitizeVideoFilename(rawName: string, fallbackExt: string): string {
  const base = path.basename(rawName.split('?')[0] || '');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  const ext = path.extname(cleaned).toLowerCase();
  if (ext === '.mp4' || ext === '.webm' || ext === '.mov') {
    return cleaned.slice(0, 80);
  }
  const stem = cleaned.replace(/\.[^.]*$/, '') || `h3-video-${Date.now()}`;
  return `${stem.slice(0, 72)}${fallbackExt}`;
}

async function ensureVideoDirs(): Promise<void> {
  await fs.mkdir(VIDEOS_DIR, { recursive: true });
  await fs.mkdir(THUMBS_DIR, { recursive: true });
  await fs.mkdir(META_DIR, { recursive: true });
  await fs.mkdir(REFS_DIR, { recursive: true });
}

function videoStem(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

async function findThumbFile(videoName: string): Promise<string | null> {
  const stem = videoStem(videoName);
  for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
    const candidate = `${stem}.${ext}`;
    try {
      const stat = await fs.stat(path.join(THUMBS_DIR, candidate));
      if (stat.isFile()) return candidate;
    } catch {
      // missing
    }
  }
  return null;
}

interface StoredVideoRefAsset {
  file: string;
  name: string;
  type: string;
  size: number;
}

interface StoredVideoRefs {
  startFrame: StoredVideoRefAsset | null;
  endFrame: StoredVideoRefAsset | null;
  references: Array<StoredVideoRefAsset | null>;
  voices: Array<StoredVideoRefAsset | null>;
}

interface VideoSidecarMeta {
  prompt?: string;
  sourceUrl?: string;
  createdAt?: string;
  params?: Record<string, unknown> | null;
  refs?: StoredVideoRefs | null;
}

async function unlinkConfinedVideoRef(assetFile: string | null | undefined): Promise<void> {
  if (!assetFile || !isAllowedCharacterAssetName(assetFile)) return;
  const resolved = path.resolve(REFS_DIR, assetFile);
  if (!resolved.startsWith(REFS_DIR + path.sep)) return;
  await fs.unlink(resolved).catch(() => {});
}

function collectStoredRefFiles(refs: StoredVideoRefs | null | undefined): string[] {
  if (!refs) return [];
  const files: string[] = [];
  if (refs.startFrame?.file) files.push(refs.startFrame.file);
  if (refs.endFrame?.file) files.push(refs.endFrame.file);
  if (Array.isArray(refs.references)) {
    for (const r of refs.references) {
      if (r?.file) files.push(r.file);
    }
  }
  if (Array.isArray(refs.voices)) {
    for (const v of refs.voices) {
      if (v?.file) files.push(v.file);
    }
  }
  return files;
}

async function writeVideoRefAssetFile(
  stem: string,
  slot: string,
  decoded: { bytes: Buffer; ext: string }
): Promise<string> {
  const safeStem = stem.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'video';
  const safeSlot = slot.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 20) || 'ref';
  const rand = crypto.randomBytes(4).toString('hex');
  const filename = `${safeStem}-${safeSlot}-${rand}.${decoded.ext}`;
  const destPath = path.resolve(REFS_DIR, filename);
  if (!destPath.startsWith(REFS_DIR + path.sep)) {
    throw new Error('Invalid reference asset path.');
  }
  const tmpPath = path.resolve(REFS_DIR, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
  await fs.writeFile(tmpPath, decoded.bytes);
  try {
    await fs.rename(tmpPath, destPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
  return filename;
}

async function formatVideoRefAsset(asset: StoredVideoRefAsset | null | undefined) {
  if (!asset || !isAllowedCharacterAssetName(asset.file)) return null;
  try {
    const target = path.resolve(REFS_DIR, asset.file);
    if (!target.startsWith(REFS_DIR + path.sep)) return null;
    const stat = await fs.stat(target);
    if (!stat.isFile()) return null;
    return {
      url: `/videos/refs/${encodeURIComponent(asset.file)}`,
      name: asset.name || asset.file,
      type: asset.type || 'application/octet-stream',
      size: asset.size || stat.size,
    };
  } catch {
    return null;
  }
}

async function formatVideoRefs(refs: StoredVideoRefs | null | undefined) {
  if (!refs) return null;
  const [startFrame, endFrame, references, voices] = await Promise.all([
    formatVideoRefAsset(refs.startFrame),
    formatVideoRefAsset(refs.endFrame),
    Promise.all(
      Array.from({ length: 9 }, (_, i) => formatVideoRefAsset(refs.references?.[i]))
    ),
    Promise.all(
      Array.from({ length: 3 }, (_, i) => formatVideoRefAsset(refs.voices?.[i]))
    ),
  ]);
  const hasAny =
    Boolean(startFrame) ||
    Boolean(endFrame) ||
    references.some(Boolean) ||
    voices.some(Boolean);
  if (!hasAny) return null;
  return { startFrame, endFrame, references, voices };
}

async function readVideoMeta(videoName: string): Promise<VideoSidecarMeta> {
  const metaPath = path.resolve(META_DIR, `${videoStem(videoName)}.json`);
  if (!metaPath.startsWith(META_DIR + path.sep)) return {};
  try {
    const raw = await fs.readFile(metaPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as VideoSidecarMeta) : {};
  } catch {
    return {};
  }
}

async function writeVideoMeta(videoName: string, meta: VideoSidecarMeta): Promise<void> {
  const metaPath = path.resolve(META_DIR, `${videoStem(videoName)}.json`);
  if (!metaPath.startsWith(META_DIR + path.sep)) return;
  const tmpPath = path.resolve(META_DIR, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
  await fs.writeFile(tmpPath, JSON.stringify(meta, null, 2), 'utf8');
  try {
    await fs.rename(tmpPath, metaPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

async function saveThumbDataUrl(videoName: string, dataUrl: string): Promise<string | null> {
  const match = dataUrl.trim().match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buf.length === 0 || buf.length > MAX_THUMB_BYTES) return null;

  const stem = videoStem(videoName);
  for (const oldExt of ['jpg', 'jpeg', 'png', 'webp']) {
    await fs.unlink(path.join(THUMBS_DIR, `${stem}.${oldExt}`)).catch(() => {});
  }
  const thumbName = `${stem}.${ext}`;
  const thumbPath = path.resolve(THUMBS_DIR, thumbName);
  if (!thumbPath.startsWith(THUMBS_DIR + path.sep)) return null;
  await fs.writeFile(thumbPath, buf);
  return thumbName;
}

async function buildVideoRecord(name: string) {
  const filePath = path.join(VIDEOS_DIR, name);
  const [stat, meta, thumbName] = await Promise.all([
    fs.stat(filePath),
    readVideoMeta(name),
    findThumbFile(name),
  ]);
  const refs = await formatVideoRefs(meta.refs);
  return {
    name,
    url: `/videos/${encodeURIComponent(name)}`,
    thumbnailUrl: thumbName ? `/videos/thumbs/${encodeURIComponent(thumbName)}` : null,
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    prompt: typeof meta.prompt === 'string' ? meta.prompt : '',
    sourceUrl: typeof meta.sourceUrl === 'string' ? meta.sourceUrl : '',
    params: meta.params && typeof meta.params === 'object' ? meta.params : null,
    refs,
  };
}

async function listVideoRecords() {
  await ensureVideoDirs();
  const entries = await fs.readdir(VIDEOS_DIR, { withFileTypes: true });
  const records = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isAllowedVideoName(entry.name)) continue;
    records.push(await buildVideoRecord(entry.name));
  }
  records.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return records;
}

interface StoredCharacterAssetMeta {
  file: string;
  name: string;
  type: string;
  size: number;
}

const MAX_CHAR_IMAGES = 9;
const MAX_CHAR_DESCRIPTION_CHARS = 10000;

interface StoredCharacterMeta {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  image: StoredCharacterAssetMeta | null;
  images?: StoredCharacterAssetMeta[];
  audio: StoredCharacterAssetMeta | null;
}

function getStoredCharacterImages(meta: StoredCharacterMeta | null | undefined): StoredCharacterAssetMeta[] {
  if (!meta) return [];
  if (Array.isArray(meta.images)) {
    return meta.images.filter(
      (item): item is StoredCharacterAssetMeta =>
        Boolean(item && typeof item === 'object' && typeof item.file === 'string' && isAllowedCharacterAssetName(item.file))
    );
  }
  if (meta.image && typeof meta.image.file === 'string' && isAllowedCharacterAssetName(meta.image.file)) {
    return [meta.image];
  }
  return [];
}

function collectStoredCharacterImageFiles(meta: StoredCharacterMeta | null | undefined): string[] {
  if (!meta) return [];
  const files = new Set<string>();
  if (meta.image && typeof meta.image.file === 'string' && isAllowedCharacterAssetName(meta.image.file)) {
    files.add(meta.image.file);
  }
  if (Array.isArray(meta.images)) {
    for (const item of meta.images) {
      if (item && typeof item.file === 'string' && isAllowedCharacterAssetName(item.file)) {
        files.add(item.file);
      }
    }
  }
  return Array.from(files);
}

function extractCharacterAssetFilenameFromUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let pathname = '';
  try {
    pathname = new URL(trimmed, 'http://local').pathname;
  } catch {
    return null;
  }
  const marker = '/characters/assets/';
  const idx = pathname.indexOf(marker);
  if (idx === -1) return null;
  const tail = pathname.slice(idx + marker.length);
  if (!tail || tail.includes('/') || tail.includes('\\')) return null;
  let decoded = '';
  try {
    decoded = decodeURIComponent(tail);
  } catch {
    return null;
  }
  if (!isAllowedCharacterAssetName(decoded)) return null;
  return decoded;
}

const AUDIO_MIME_TO_EXT: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/vnd.wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'video/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/opus': 'ogg',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/webm': 'webm',
  'video/webm': 'webm',
};

async function ensureCharacterDirs(): Promise<void> {
  await fs.mkdir(CHARACTERS_DIR, { recursive: true });
  await fs.mkdir(CHARACTERS_ASSETS_DIR, { recursive: true });
  await fs.mkdir(CHARACTERS_META_DIR, { recursive: true });
}

function isValidCharacterId(id: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,79}$/.test(id);
}

function isAllowedCharacterAssetName(name: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,110}$/.test(name);
}

function sanitizeOriginalCharacterFilename(raw: unknown, fallback: string): string {
  const str = typeof raw === 'string' ? raw : '';
  const base = path.basename(str.replace(/\\/g, '/'));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 80);
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : fallback;
}

async function unlinkConfinedCharacterAsset(assetFile: string | null | undefined): Promise<void> {
  if (!assetFile || !isAllowedCharacterAssetName(assetFile)) return;
  const resolved = path.resolve(CHARACTERS_ASSETS_DIR, assetFile);
  if (!resolved.startsWith(CHARACTERS_ASSETS_DIR + path.sep)) return;
  await fs.unlink(resolved).catch(() => {});
}

function verifyCharacterImageMagic(buf: Buffer, ext: string): boolean {
  if (ext === 'png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (ext === 'jpg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === 'gif') {
    const head = buf.subarray(0, 6).toString('ascii');
    return head === 'GIF87a' || head === 'GIF89a';
  }
  if (ext === 'bmp') {
    return buf.length >= 2 && buf.subarray(0, 2).toString('ascii') === 'BM';
  }
  if (ext === 'webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (ext === 'avif') {
    const brand = buf.length >= 12 ? buf.subarray(8, 12).toString('ascii') : '';
    return (
      buf.length >= 12 &&
      buf.subarray(4, 8).toString('ascii') === 'ftyp' &&
      (brand === 'avif' || brand === 'avis' || brand === 'mif1')
    );
  }
  return false;
}

function verifyCharacterAudioMagic(buf: Buffer, ext: string): boolean {
  if (buf.length < 12) return false;
  if (ext === 'wav') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WAVE'
    );
  }
  if (ext === 'flac') {
    return buf.subarray(0, 4).toString('ascii') === 'fLaC';
  }
  if (ext === 'ogg') {
    return buf.subarray(0, 4).toString('ascii') === 'OggS';
  }
  if (ext === 'webm') {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  if (ext === 'm4a') {
    return buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (ext === 'mp3') {
    return (
      buf.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
    );
  }
  if (ext === 'aac') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'ADIF' ||
      (buf[0] === 0xff && (buf[1] & 0xf0) === 0xf0)
    );
  }
  return false;
}

function decodeCharacterImageDataUrl(rawMedia: unknown) {
  if (!rawMedia || typeof rawMedia !== 'object') {
    throw new Error('Invalid image payload.');
  }
  const media = rawMedia as { dataUrl?: unknown; name?: unknown };
  const dataUrl = typeof media.dataUrl === 'string' ? media.dataUrl.trim() : '';
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif|bmp|avif);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw new Error('Unsupported image format in character upload.');
  }
  const sub = match[1].toLowerCase();
  const ext = sub === 'jpeg' ? 'jpg' : sub;
  const mime = `image/${sub === 'jpg' ? 'jpeg' : sub}`;
  const bytes = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (bytes.length === 0) {
    throw new Error('Empty image payload.');
  }
  if (bytes.length > MAX_CHAR_IMAGE_BYTES) {
    throw new Error('Character image exceeds the 25 MB limit.');
  }
  if (!verifyCharacterImageMagic(bytes, ext)) {
    throw new Error('Image content does not match its declared format.');
  }
  return {
    bytes,
    ext,
    mime,
    name: sanitizeOriginalCharacterFilename(media.name, `character.${ext}`),
    size: bytes.length,
  };
}

function decodeCharacterAudioDataUrl(rawMedia: unknown) {
  if (!rawMedia || typeof rawMedia !== 'object') {
    throw new Error('Invalid audio payload.');
  }
  const media = rawMedia as { dataUrl?: unknown; name?: unknown };
  const dataUrl = typeof media.dataUrl === 'string' ? media.dataUrl.trim() : '';
  const match = dataUrl.match(/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw new Error('Unsupported audio encoding in character upload.');
  }
  const mime = match[1].toLowerCase();
  const ext = AUDIO_MIME_TO_EXT[mime];
  if (!ext) {
    throw new Error(`Unsupported audio MIME type "${mime}".`);
  }
  const bytes = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (bytes.length < 12) {
    throw new Error('Empty or corrupt audio payload.');
  }
  if (bytes.length > MAX_CHAR_AUDIO_BYTES) {
    throw new Error('Character audio exceeds the 35 MB limit.');
  }
  if (!verifyCharacterAudioMagic(bytes, ext)) {
    throw new Error('Audio content does not match a valid audio stream header.');
  }
  return {
    bytes,
    ext,
    mime: mime === 'video/mp4' ? 'audio/mp4' : mime,
    name: sanitizeOriginalCharacterFilename(media.name, `voice.${ext}`),
    size: bytes.length,
  };
}

async function writeCharacterAssetFile(
  id: string,
  slot: 'image' | 'audio',
  decoded: { bytes: Buffer; ext: string }
): Promise<string> {
  const rand = crypto.randomBytes(4).toString('hex');
  const filename = `${id}-${slot}-${rand}.${decoded.ext}`;
  const destPath = path.resolve(CHARACTERS_ASSETS_DIR, filename);
  if (!destPath.startsWith(CHARACTERS_ASSETS_DIR + path.sep)) {
    throw new Error('Invalid asset path.');
  }
  const tmpPath = path.resolve(CHARACTERS_ASSETS_DIR, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
  await fs.writeFile(tmpPath, decoded.bytes);
  try {
    await fs.rename(tmpPath, destPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
  return filename;
}

async function readCharacterMeta(id: string): Promise<StoredCharacterMeta | null> {
  if (!isValidCharacterId(id)) return null;
  const metaPath = path.resolve(CHARACTERS_META_DIR, `${id}.json`);
  if (!metaPath.startsWith(CHARACTERS_META_DIR + path.sep)) return null;
  try {
    const raw = await fs.readFile(metaPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as StoredCharacterMeta) : null;
  } catch {
    return null;
  }
}

async function formatCharacterResponse(meta: StoredCharacterMeta) {
  const imagesOut: Array<{ url: string; name: string; type: string; size: number }> = [];
  for (const imgMeta of getStoredCharacterImages(meta)) {
    try {
      const stat = await fs.stat(path.join(CHARACTERS_ASSETS_DIR, imgMeta.file));
      if (stat.isFile()) {
        imagesOut.push({
          url: `/characters/assets/${encodeURIComponent(imgMeta.file)}`,
          name: imgMeta.name || imgMeta.file,
          type: imgMeta.type || 'image/png',
          size: imgMeta.size || stat.size,
        });
      }
    } catch {
      // missing asset
    }
  }

  let audioOut: { url: string; name: string; type: string; size: number } | null = null;
  if (meta.audio && isAllowedCharacterAssetName(meta.audio.file)) {
    try {
      const stat = await fs.stat(path.join(CHARACTERS_ASSETS_DIR, meta.audio.file));
      if (stat.isFile()) {
        audioOut = {
          url: `/characters/assets/${encodeURIComponent(meta.audio.file)}`,
          name: meta.audio.name || meta.audio.file,
          type: meta.audio.type || 'audio/wav',
          size: meta.audio.size || stat.size,
        };
      }
    } catch {
      // missing asset
    }
  }

  return {
    id: meta.id,
    name: meta.name,
    description: meta.description || '',
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    image: imagesOut[0] ?? null,
    images: imagesOut,
    audio: audioOut,
  };
}

async function listServerCharacters() {
  await ensureCharacterDirs();
  const entries = await fs.readdir(CHARACTERS_META_DIR, { withFileTypes: true });
  const records = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const id = entry.name.slice(0, -5);
    const meta = await readCharacterMeta(id);
    if (!meta || !isValidCharacterId(meta.id)) continue;
    records.push(await formatCharacterResponse(meta));
  }
  records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return records;
}

interface StoredSetMeta {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  image: StoredCharacterAssetMeta | null;
}

async function ensureSetDirs(): Promise<void> {
  await fs.mkdir(SETS_DIR, { recursive: true });
  await fs.mkdir(SETS_ASSETS_DIR, { recursive: true });
  await fs.mkdir(SETS_META_DIR, { recursive: true });
}

async function unlinkConfinedSetAsset(assetFile: string | null | undefined): Promise<void> {
  if (!assetFile || !isAllowedCharacterAssetName(assetFile)) return;
  const resolved = path.resolve(SETS_ASSETS_DIR, assetFile);
  if (!resolved.startsWith(SETS_ASSETS_DIR + path.sep)) return;
  await fs.unlink(resolved).catch(() => {});
}

async function writeSetAssetFile(
  id: string,
  decoded: { bytes: Buffer; ext: string }
): Promise<string> {
  const rand = crypto.randomBytes(4).toString('hex');
  const filename = `${id}-image-${rand}.${decoded.ext}`;
  const destPath = path.resolve(SETS_ASSETS_DIR, filename);
  if (!destPath.startsWith(SETS_ASSETS_DIR + path.sep)) {
    throw new Error('Invalid set asset path.');
  }
  const tmpPath = path.resolve(SETS_ASSETS_DIR, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
  await fs.writeFile(tmpPath, decoded.bytes);
  try {
    await fs.rename(tmpPath, destPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
  return filename;
}

async function readSetMeta(id: string): Promise<StoredSetMeta | null> {
  if (!isValidCharacterId(id)) return null;
  const metaPath = path.resolve(SETS_META_DIR, `${id}.json`);
  if (!metaPath.startsWith(SETS_META_DIR + path.sep)) return null;
  try {
    const raw = await fs.readFile(metaPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as StoredSetMeta) : null;
  } catch {
    return null;
  }
}

async function formatSetResponse(meta: StoredSetMeta) {
  let imageOut: { url: string; name: string; type: string; size: number } | null = null;
  if (meta.image && isAllowedCharacterAssetName(meta.image.file)) {
    try {
      const stat = await fs.stat(path.join(SETS_ASSETS_DIR, meta.image.file));
      if (stat.isFile()) {
        imageOut = {
          url: `/sets/assets/${encodeURIComponent(meta.image.file)}`,
          name: meta.image.name || meta.image.file,
          type: meta.image.type || 'image/png',
          size: meta.image.size || stat.size,
        };
      }
    } catch {
      // missing asset
    }
  }

  return {
    id: meta.id,
    name: meta.name,
    description: meta.description || '',
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    image: imageOut,
  };
}

async function listServerSets() {
  await ensureSetDirs();
  const entries = await fs.readdir(SETS_META_DIR, { withFileTypes: true });
  const records = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const id = entry.name.slice(0, -5);
    const meta = await readSetMeta(id);
    if (!meta || !isValidCharacterId(meta.id)) continue;
    records.push(await formatSetResponse(meta));
  }
  records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return records;
}

const PRUNA_BASE_URL = 'https://api.pruna.ai';
const ALLOWED_PRUNA_MODELS = new Set([
  'p-video-2-pro',
  'p-video-2-pro-reference',
  'p-video-2',
  'p-video',
]);

function getPrunaApiKey(): string {
  const fromEnv = (process.env.PRUNA_API_KEY || '').trim();
  if (fromEnv && fromEnv !== 'MY_PRUNA_API_KEY') {
    return fromEnv;
  }
  try {
    const envPath = path.resolve(__dirname, '.env');
    if (fsSync.existsSync(envPath)) {
      const content = fsSync.readFileSync(envPath, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        if (key !== 'PRUNA_API_KEY') continue;
        let val = trimmed.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1).trim();
        }
        if (val && val !== 'MY_PRUNA_API_KEY') {
          return val;
        }
      }
    }
  } catch {
    // ignore unreadable .env
  }
  return '';
}

function isStrictPrunaDeliveryUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'api.pruna.ai' &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password &&
      parsed.pathname.startsWith('/v1/predictions/delivery/')
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function unwrapPrunaDeliverySourceUrl(rawUrl: string): string {
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) return rawUrl;
    const candidate = /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : new URL(`/${trimmed.replace(/^\/+/, '')}`, 'http://localhost');
    const normalizedPath = candidate.pathname;
    const isDeliveryProxy = normalizedPath.endsWith('/api/pruna/delivery');
    const isPhpProxy = normalizedPath.endsWith('/api/pruna.php');
    if (isDeliveryProxy || isPhpProxy) {
      if (isPhpProxy && candidate.searchParams.get('action') !== 'delivery') {
        return rawUrl;
      }
      const inner = candidate.searchParams.get('url') || '';
      const strict = isStrictPrunaDeliveryUrl(inner);
      if (strict) {
        return strict.toString();
      }
    }
  } catch {
    // ignore
  }
  return rawUrl;
}

async function fetchPublicRemoteUrl(
  rawUrl: string,
  acceptHeader: string,
  timeoutMs: number
): Promise<{ response: Response; finalUrl: URL }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let currentUrl = await assertPublicHttpUrl(rawUrl);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const headers: Record<string, string> = {
        Accept: acceptHeader,
        'User-Agent': 'H3-Studio-MediaFetcher/1.0',
      };
      if (
        currentUrl.protocol === 'https:' &&
        currentUrl.hostname.toLowerCase() === 'api.pruna.ai' &&
        !currentUrl.port &&
        !currentUrl.username &&
        !currentUrl.password
      ) {
        const prunaKey = getPrunaApiKey();
        if (prunaKey) {
          headers.apikey = prunaKey;
        }
      }
      const resp = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers,
      });
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          throw new Error('Too many redirects while fetching media URL.');
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = await assertPublicHttpUrl(nextUrl, true);
        continue;
      }
      return { response: resp, finalUrl: currentUrl };
    }
    throw new Error('Failed to resolve remote URL.');
  } finally {
    clearTimeout(timer);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytesHuman(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderVideosGalleryHtml(
  videos: Array<{
    name: string;
    url: string;
    thumbnailUrl: string | null;
    size: number;
    modifiedAt: string;
    prompt: string;
  }>,
  origin: string
): string {
  const cards = videos
    .map((v) => {
      const fullUrl = `${origin}${v.url}`;
      const thumbHtml = v.thumbnailUrl
        ? `<img src="${escapeHtml(v.thumbnailUrl)}" alt="${escapeHtml(v.name)}" loading="lazy" />`
        : `<video src="${escapeHtml(v.url)}#t=0.2" muted playsinline preload="metadata" class="js-auto-thumb" data-video-name="${escapeHtml(v.name)}"></video>`;
      const promptHtml = v.prompt ? `<p class="prompt">${escapeHtml(v.prompt)}</p>` : '';
      const dateStr = v.modifiedAt.slice(0, 16).replace('T', ' ');
      return `<article class="card" data-search="${escapeHtml((v.name + ' ' + v.prompt).toLowerCase())}">
        <div>
          <div class="thumb-box js-play" data-url="${escapeHtml(v.url)}" data-name="${escapeHtml(v.name)}">
            ${thumbHtml}
            <span class="play-badge">Play</span>
          </div>
          <div class="body">
            <p class="name" title="${escapeHtml(v.name)}">${escapeHtml(v.name)}</p>
            ${promptHtml}
            <p class="meta">${escapeHtml(formatBytesHuman(v.size))} · ${escapeHtml(dateStr)}</p>
          </div>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-sm btn-accent js-copy" data-url="${escapeHtml(fullUrl)}">Copy URL</button>
          <a class="btn btn-sm" href="${escapeHtml(v.url)}" download="${escapeHtml(v.name)}">Download</a>
        </div>
      </article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Videos Archive — H3 Studio</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #0B0D10; color: #F1F3F7; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .wrap { max-width: 1400px; margin: 0 auto; padding: 24px 20px 56px; }
    .header { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 16px; padding-bottom: 18px; border-bottom: 1px solid #222732; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 24px; font-weight: 650; letter-spacing: -0.02em; }
    .sub { margin: 6px 0 0; font-size: 13px; color: #9BA3B4; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .search { height: 36px; width: 260px; max-width: 100%; border-radius: 6px; border: 1px solid #313847; background: #12151B; color: #F1F3F7; padding: 0 12px; font-size: 13px; }
    .search:focus { outline: none; border-color: #E59F3D; }
    .btn { display: inline-flex; align-items: center; justify-content: center; height: 36px; padding: 0 13px; border-radius: 6px; border: 1px solid #313847; background: #12151B; color: #F1F3F7; font-size: 12px; font-weight: 600; text-decoration: none; cursor: pointer; white-space: nowrap; }
    .btn:hover { border-color: #475066; background: #171B23; }
    .btn-accent { background: #E59F3D; border-color: #E59F3D; color: #0B0D10; }
    .btn-accent:hover { background: #F0AF52; border-color: #F0AF52; }
    .btn-sm { height: 32px; padding: 0 10px; font-size: 12px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
    .card { display: flex; flex-direction: column; justify-content: space-between; border: 1px solid #222732; background: #12151B; border-radius: 8px; overflow: hidden; }
    .thumb-box { position: relative; aspect-ratio: 16 / 9; background: #07080A; border-bottom: 1px solid #222732; overflow: hidden; cursor: pointer; }
    .thumb-box img, .thumb-box video { width: 100%; height: 100%; object-fit: cover; display: block; }
    .play-badge { position: absolute; right: 10px; bottom: 10px; background: rgba(11,13,16,0.85); border: 1px solid #313847; color: #F1F3F7; border-radius: 4px; padding: 4px 8px; font-size: 11px; font-weight: 600; }
    .body { padding: 14px; }
    .name { margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .prompt { margin: 6px 0 0; font-size: 12px; line-height: 1.45; color: #9BA3B4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .meta { margin: 8px 0 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #6E7789; }
    .actions { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-top: 1px solid #222732; background: #0E1116; }
    .empty { border: 1px solid #222732; background: #12151B; border-radius: 8px; padding: 56px 24px; text-align: center; color: #9BA3B4; }
    .modal { position: fixed; inset: 0; background: rgba(7,8,10,0.85); display: none; align-items: center; justify-content: center; padding: 20px; z-index: 50; }
    .modal.open { display: flex; }
    .modal-inner { width: 100%; max-width: 920px; background: #12151B; border: 1px solid #313847; border-radius: 8px; overflow: hidden; }
    .modal-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border-bottom: 1px solid #222732; }
    .modal video { width: 100%; max-height: 72vh; background: #000; display: block; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <h1>Server Videos Folder</h1>
        <p class="sub">${videos.length} saved video${videos.length === 1 ? '' : 's'} in <code>/videos</code></p>
      </div>
      <div class="toolbar">
        <input id="filterInput" class="search" type="search" placeholder="Filter by filename or prompt..." />
        <a class="btn" href="/">Open H3 Studio</a>
      </div>
    </div>
    ${videos.length === 0 ? '<div class="empty"><p>No videos have been pulled into <code>/videos</code> yet.</p></div>' : `<div id="videoGrid" class="grid">${cards}</div>`}
  </div>
  <div id="playerModal" class="modal" role="dialog" aria-modal="true">
    <div class="modal-inner">
      <div class="modal-top">
        <span id="modalTitle" class="name"></span>
        <button id="closeModal" type="button" class="btn btn-sm">Close</button>
      </div>
      <video id="modalVideo" controls autoplay playsinline></video>
    </div>
  </div>
  <script>
    (function () {
      const filterInput = document.getElementById('filterInput');
      const cards = Array.from(document.querySelectorAll('#videoGrid .card'));
      if (filterInput) {
        filterInput.addEventListener('input', function () {
          const q = filterInput.value.trim().toLowerCase();
          cards.forEach(function (card) {
            const hay = card.getAttribute('data-search') || '';
            card.style.display = !q || hay.includes(q) ? '' : 'none';
          });
        });
      }
      document.querySelectorAll('.js-copy').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          const url = btn.getAttribute('data-url') || '';
          try {
            await navigator.clipboard.writeText(url);
            const orig = btn.textContent;
            btn.textContent = 'Copied!';
            setTimeout(function () { btn.textContent = orig; }, 1600);
          } catch (e) {}
        });
      });
      const modal = document.getElementById('playerModal');
      const modalVideo = document.getElementById('modalVideo');
      const modalTitle = document.getElementById('modalTitle');
      const closeModal = document.getElementById('closeModal');
      function hideModal() {
        modal.classList.remove('open');
        modalVideo.pause();
        modalVideo.removeAttribute('src');
        modalVideo.load();
      }
      document.querySelectorAll('.js-play').forEach(function (box) {
        box.addEventListener('click', function () {
          modalTitle.textContent = box.getAttribute('data-name') || '';
          modalVideo.src = box.getAttribute('data-url') || '';
          modal.classList.add('open');
        });
      });
      closeModal.addEventListener('click', hideModal);
      modal.addEventListener('click', function (e) { if (e.target === modal) hideModal(); });
    })();
  </script>
</body>
</html>`;
}

async function startServer() {
  await ensureVideoDirs();
  await ensureCharacterDirs();
  await ensureSetDirs();
  const app = express();
  app.use('/api/fetch-media', express.json({ limit: '64kb' }));
  app.use('/api/videos/refs', express.json({ limit: '120mb' }));
  app.use('/api/videos', express.json({ limit: '6mb' }));
  app.use(['/api/characters', '/h3minimax/api/characters'], express.json({ limit: '120mb' }));
  app.use(['/api/sets', '/h3minimax/api/sets'], express.json({ limit: '40mb' }));
  app.use(['/api/pruna', '/h3minimax/api/pruna'], express.json({ limit: '65mb' }));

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
          currentUrl = await assertPublicHttpUrl(nextUrl, true);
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

  app.get('/api/videos', async (_req, res) => {
    try {
      const videos = await listVideoRecords();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ videos });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to list videos.' });
    }
  });

  app.post('/api/videos/pull', async (req, res) => {
    const inputUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const rawUrl = unwrapPrunaDeliverySourceUrl(inputUrl);
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 2000) : '';
    const preferredName = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
    const thumbDataUrl = typeof req.body?.thumbnailDataUrl === 'string' ? req.body.thumbnailDataUrl : '';

    if (!rawUrl) {
      res.status(400).json({ error: 'Missing video url.' });
      return;
    }

    try {
      await ensureVideoDirs();
      const existing = await listVideoRecords();
      const dup = existing.find((v) => v.sourceUrl === rawUrl);
      if (dup) {
        if (thumbDataUrl) {
          await saveThumbDataUrl(dup.name, thumbDataUrl);
        }
        res.json({ alreadyExists: true, video: await buildVideoRecord(dup.name) });
        return;
      }

      const { response: upstream, finalUrl } = await fetchPublicRemoteUrl(
        rawUrl,
        'video/*,*/*;q=0.4',
        120000
      );
      if (!upstream.ok) {
        res.status(502).json({ error: `Remote server returned HTTP ${upstream.status}.` });
        return;
      }

      const body = await readBodyWithLimit(upstream, MAX_PULL_VIDEO_BYTES);
      if (body.length === 0) {
        res.status(502).json({ error: 'Remote server returned an empty file.' });
        return;
      }

      const contentType = (upstream.headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() || '';
      const sniffedMime = sniffVideoMime(body);
      const validMime =
        sniffedMime ||
        (contentType.startsWith('video/') || contentType === 'application/mp4'
          ? contentType === 'application/mp4'
            ? 'video/mp4'
            : contentType
          : null);
      if (!validMime) {
        res.status(415).json({ error: 'URL did not return a valid MP4/WebM/MOV video file.' });
        return;
      }

      const fallbackExt =
        validMime === 'video/webm' ? '.webm' : validMime === 'video/quicktime' ? '.mov' : '.mp4';
      const disposition = upstream.headers.get('content-disposition') || '';
      const rawCandidate =
        preferredName ||
        extractDispositionFilename(disposition) ||
        finalUrl.pathname;
      let safeName = sanitizeVideoFilename(rawCandidate, fallbackExt);
      if (safeName.startsWith('aiq_video')) {
        safeName = `h3-${Date.now()}-${crypto.randomBytes(2).toString('hex')}${fallbackExt}`;
      }

      let finalName = safeName;
      try {
        await fs.access(path.join(VIDEOS_DIR, finalName));
        const ext = path.extname(safeName);
        const stem = videoStem(safeName).slice(0, 56);
        finalName = `${stem}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}${ext}`;
      } catch {
        // does not exist, safe to use
      }

      const destPath = path.resolve(VIDEOS_DIR, finalName);
      if (!destPath.startsWith(VIDEOS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid destination filename.' });
        return;
      }

      await fs.writeFile(destPath, body);
      await writeVideoMeta(finalName, {
        prompt,
        sourceUrl: rawUrl,
        createdAt: new Date().toISOString(),
      });
      if (thumbDataUrl) {
        await saveThumbDataUrl(finalName, thumbDataUrl);
      }

      res.json({ alreadyExists: false, video: await buildVideoRecord(finalName) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to pull video.' });
    }
  });

  app.post('/api/videos/thumbnail', async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const thumbDataUrl = typeof req.body?.thumbnailDataUrl === 'string' ? req.body.thumbnailDataUrl : '';
    if (!isAllowedVideoName(name)) {
      res.status(400).json({ error: 'Invalid video filename.' });
      return;
    }
    const targetPath = path.resolve(VIDEOS_DIR, name);
    if (!targetPath.startsWith(VIDEOS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid video filename.' });
      return;
    }
    try {
      await fs.access(targetPath);
      const saved = await saveThumbDataUrl(name, thumbDataUrl);
      if (!saved) {
        res.status(400).json({ error: 'Invalid thumbnail payload.' });
        return;
      }
      res.json({ thumbnailUrl: `/videos/thumbs/${encodeURIComponent(saved)}` });
    } catch {
      res.status(404).json({ error: 'Video not found.' });
    }
  });

  app.post('/api/videos/refs', async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!isAllowedVideoName(name)) {
      res.status(400).json({ error: 'Invalid video filename.' });
      return;
    }
    const targetPath = path.resolve(VIDEOS_DIR, name);
    if (!targetPath.startsWith(VIDEOS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid video filename.' });
      return;
    }

    try {
      await fs.access(targetPath);
    } catch {
      res.status(404).json({ error: 'Video not found.' });
      return;
    }

    await ensureVideoDirs();
    const existingMeta = await readVideoMeta(name);
    const stem = videoStem(name);
    const createdFiles: string[] = [];
    const oldFiles = collectStoredRefFiles(existingMeta.refs);

    try {
      const nextParams =
        req.body?.params && typeof req.body.params === 'object' && !Array.isArray(req.body.params)
          ? (() => {
              const serialized = JSON.stringify(req.body.params);
              if (serialized.length > 65536) {
                throw new Error('Generation parameters metadata exceeds 64 KB limit.');
              }
              return JSON.parse(serialized) as Record<string, unknown>;
            })()
          : existingMeta.params ?? null;

      let nextRefs: StoredVideoRefs | null = existingMeta.refs ?? null;
      const rawMedia = req.body?.media;
      if (rawMedia && typeof rawMedia === 'object' && !Array.isArray(rawMedia)) {
        const saveOne = async (
          raw: unknown,
          slot: string,
          kind: 'image' | 'audio'
        ): Promise<StoredVideoRefAsset | null> => {
          if (!raw || typeof raw !== 'object') return null;
          const obj = raw as { dataUrl?: unknown };
          if (typeof obj.dataUrl !== 'string' || !obj.dataUrl.trim()) return null;
          const decoded =
            kind === 'image'
              ? decodeCharacterImageDataUrl(raw)
              : decodeCharacterAudioDataUrl(raw);
          const savedFile = await writeVideoRefAssetFile(stem, slot, decoded);
          createdFiles.push(savedFile);
          return {
            file: savedFile,
            name: decoded.name,
            type: decoded.mime,
            size: decoded.size,
          };
        };

        const startFrame = await saveOne(rawMedia.startFrame, 'start', 'image');
        const endFrame = await saveOne(rawMedia.endFrame, 'end', 'image');
        const references: Array<StoredVideoRefAsset | null> = [];
        const rawRefs = Array.isArray(rawMedia.references) ? rawMedia.references : [];
        for (let i = 0; i < 9; i++) {
          references.push(await saveOne(rawRefs[i], `ref${i + 1}`, 'image'));
        }
        const voices: Array<StoredVideoRefAsset | null> = [];
        const rawVoices = Array.isArray(rawMedia.voices) ? rawMedia.voices : [];
        for (let i = 0; i < 3; i++) {
          voices.push(await saveOne(rawVoices[i], `voice${i + 1}`, 'audio'));
        }

        const hasAny =
          Boolean(startFrame) ||
          Boolean(endFrame) ||
          references.some(Boolean) ||
          voices.some(Boolean);
        nextRefs = hasAny ? { startFrame, endFrame, references, voices } : null;
      }

      const scenePrompt =
        !existingMeta.prompt && nextParams && typeof nextParams.scene === 'string'
          ? nextParams.scene.trim().slice(0, 2000)
          : existingMeta.prompt || '';

      await writeVideoMeta(name, {
        ...existingMeta,
        prompt: scenePrompt,
        params: nextParams,
        refs: nextRefs,
      });

      if (rawMedia && typeof rawMedia === 'object' && oldFiles.length > 0) {
        await Promise.all(oldFiles.map((f) => unlinkConfinedVideoRef(f)));
      }

      res.json({ video: await buildVideoRecord(name) });
    } catch (err) {
      await Promise.all(createdFiles.map((f) => unlinkConfinedVideoRef(f)));
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to save referenced media.',
      });
    }
  });

  app.delete('/api/videos/:name', async (req, res) => {
    const name = path.basename(req.params.name || '');
    if (!isAllowedVideoName(name)) {
      res.status(400).json({ error: 'Invalid video filename.' });
      return;
    }
    const targetPath = path.resolve(VIDEOS_DIR, name);
    if (!targetPath.startsWith(VIDEOS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid video path.' });
      return;
    }
    try {
      const existingMeta = await readVideoMeta(name);
      await fs.unlink(targetPath);
      const stem = videoStem(name);
      for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
        await fs.unlink(path.join(THUMBS_DIR, `${stem}.${ext}`)).catch(() => {});
      }
      await Promise.all(collectStoredRefFiles(existingMeta.refs).map((f) => unlinkConfinedVideoRef(f)));
      await fs.unlink(path.join(META_DIR, `${stem}.json`)).catch(() => {});
      res.json({ deleted: name });
    } catch {
      res.status(404).json({ error: 'Video not found.' });
    }
  });

  app.get(['/api/characters', '/h3minimax/api/characters'], async (_req, res) => {
    try {
      const characters = await listServerCharacters();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ characters });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to list characters.' });
    }
  });

  app.post(['/api/characters', '/h3minimax/api/characters'], async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : null;
    if (!body) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }

    const action = typeof body.action === 'string' ? body.action : 'save';
    const id = typeof body.id === 'string' ? body.id.trim() : '';

    if (action === 'delete') {
      if (!isValidCharacterId(id)) {
        res.status(400).json({ error: 'Invalid character ID.' });
        return;
      }
      const existing = await readCharacterMeta(id);
      if (!existing) {
        res.status(404).json({ error: 'Character not found.' });
        return;
      }
      await Promise.all([
        ...collectStoredCharacterImageFiles(existing).map((f) => unlinkConfinedCharacterAsset(f)),
        unlinkConfinedCharacterAsset(existing.audio?.file),
        fs.unlink(path.join(CHARACTERS_META_DIR, `${id}.json`)).catch(() => {}),
      ]);
      res.json({ deleted: id });
      return;
    }

    if (!isValidCharacterId(id)) {
      res.status(400).json({ error: 'Invalid character ID.' });
      return;
    }

    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
    if (!name) {
      res.status(400).json({ error: 'Character name is required.' });
      return;
    }

    const description =
      typeof body.description === 'string'
        ? body.description.trim().slice(0, MAX_CHAR_DESCRIPTION_CHARS)
        : '';

    await ensureCharacterDirs();
    const existing = await readCharacterMeta(id);
    const now = new Date().toISOString();
    const rawCreated = typeof body.createdAt === 'string' ? body.createdAt : '';
    const createdAt =
      existing?.createdAt ||
      (rawCreated && !Number.isNaN(Date.parse(rawCreated)) ? rawCreated : now);

    const existingImgByFile = new Map<string, StoredCharacterAssetMeta>();
    for (const imgMeta of getStoredCharacterImages(existing)) {
      existingImgByFile.set(imgMeta.file, imgMeta);
    }
    if (existing?.image?.file && isAllowedCharacterAssetName(existing.image.file)) {
      existingImgByFile.set(existing.image.file, existing.image);
    }

    const keepImage = Boolean(body.keepImage);
    const keepAudio = Boolean(body.keepAudio);
    let newImagesMeta: StoredCharacterAssetMeta[] = [];
    let newAudioMeta: StoredCharacterAssetMeta | null = null;
    const keptImageFiles = new Set<string>();
    const createdFiles: string[] = [];
    const filesToDeleteAfter: string[] = [];

    try {
      if (Array.isArray(body.images)) {
        if (body.images.length > MAX_CHAR_IMAGES) {
          throw new Error(`Characters can have at most ${MAX_CHAR_IMAGES} reference images.`);
        }
        for (const entry of body.images) {
          if (!entry || typeof entry !== 'object') {
            throw new Error('Invalid character image entry.');
          }
          const imgEntry = entry as { keepServerUrl?: unknown; dataUrl?: unknown; name?: unknown };
          if (typeof imgEntry.keepServerUrl === 'string' && imgEntry.keepServerUrl.trim()) {
            const keptFile = extractCharacterAssetFilenameFromUrl(imgEntry.keepServerUrl);
            const matched = keptFile ? existingImgByFile.get(keptFile) : undefined;
            if (!keptFile || !matched) {
              throw new Error('Referenced character image does not belong to this character.');
            }
            if (!keptImageFiles.has(keptFile)) {
              keptImageFiles.add(keptFile);
              newImagesMeta.push(matched);
            }
          } else if (typeof imgEntry.dataUrl === 'string' && imgEntry.dataUrl.trim()) {
            const decoded = decodeCharacterImageDataUrl(imgEntry);
            const savedFile = await writeCharacterAssetFile(id, 'image', decoded);
            createdFiles.push(savedFile);
            newImagesMeta.push({
              file: savedFile,
              name: decoded.name,
              type: decoded.mime,
              size: decoded.size,
            });
          } else {
            throw new Error('Each character image must include image data or a valid saved URL.');
          }
        }
        for (const oldFile of existingImgByFile.keys()) {
          if (!keptImageFiles.has(oldFile)) {
            filesToDeleteAfter.push(oldFile);
          }
        }
      } else if (body.image && typeof body.image === 'object' && body.image.dataUrl) {
        const decoded = decodeCharacterImageDataUrl(body.image);
        const savedFile = await writeCharacterAssetFile(id, 'image', decoded);
        createdFiles.push(savedFile);
        newImagesMeta = [
          {
            file: savedFile,
            name: decoded.name,
            type: decoded.mime,
            size: decoded.size,
          },
        ];
        for (const oldFile of existingImgByFile.keys()) {
          filesToDeleteAfter.push(oldFile);
        }
      } else if (keepImage && existingImgByFile.size > 0) {
        const legacyImgs = getStoredCharacterImages(existing);
        newImagesMeta = legacyImgs.length > 0 ? legacyImgs : Array.from(existingImgByFile.values()).slice(0, 1);
        for (const img of newImagesMeta) {
          keptImageFiles.add(img.file);
        }
        for (const oldFile of existingImgByFile.keys()) {
          if (!keptImageFiles.has(oldFile)) {
            filesToDeleteAfter.push(oldFile);
          }
        }
      } else {
        for (const oldFile of existingImgByFile.keys()) {
          filesToDeleteAfter.push(oldFile);
        }
      }

      if (body.audio && typeof body.audio === 'object' && body.audio.dataUrl) {
        const decoded = decodeCharacterAudioDataUrl(body.audio);
        const savedFile = await writeCharacterAssetFile(id, 'audio', decoded);
        createdFiles.push(savedFile);
        newAudioMeta = {
          file: savedFile,
          name: decoded.name,
          type: decoded.mime,
          size: decoded.size,
        };
        if (existing?.audio?.file) {
          filesToDeleteAfter.push(existing.audio.file);
        }
      } else if (keepAudio && existing?.audio?.file) {
        newAudioMeta = existing.audio;
      } else if (existing?.audio?.file) {
        filesToDeleteAfter.push(existing.audio.file);
      }

      if (newImagesMeta.length === 0 && !newAudioMeta) {
        throw new Error('Character must include at least an image or voice audio clip.');
      }

      const record: StoredCharacterMeta = {
        id,
        name,
        description,
        createdAt,
        updatedAt: now,
        image: newImagesMeta[0] ?? null,
        images: newImagesMeta,
        audio: newAudioMeta,
      };

      const metaPath = path.resolve(CHARACTERS_META_DIR, `${id}.json`);
      if (!metaPath.startsWith(CHARACTERS_META_DIR + path.sep)) {
        throw new Error('Invalid character metadata path.');
      }
      const tmpMetaPath = path.resolve(CHARACTERS_META_DIR, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
      await fs.writeFile(tmpMetaPath, JSON.stringify(record, null, 2), 'utf8');
      try {
        await fs.rename(tmpMetaPath, metaPath);
      } catch (err) {
        await fs.unlink(tmpMetaPath).catch(() => {});
        throw err;
      }

      await Promise.all(filesToDeleteAfter.map((f) => unlinkConfinedCharacterAsset(f)));

      res.json({ character: await formatCharacterResponse(record) });
    } catch (err) {
      await Promise.all(createdFiles.map((f) => unlinkConfinedCharacterAsset(f)));
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to save character on server.',
      });
    }
  });

  app.delete(['/api/characters/:id', '/h3minimax/api/characters/:id'], async (req, res) => {
    const id = path.basename(req.params.id || '');
    if (!isValidCharacterId(id)) {
      res.status(400).json({ error: 'Invalid character ID.' });
      return;
    }
    const existing = await readCharacterMeta(id);
    if (!existing) {
      res.status(404).json({ error: 'Character not found.' });
      return;
    }
    await Promise.all([
      ...collectStoredCharacterImageFiles(existing).map((f) => unlinkConfinedCharacterAsset(f)),
      unlinkConfinedCharacterAsset(existing.audio?.file),
      fs.unlink(path.join(CHARACTERS_META_DIR, `${id}.json`)).catch(() => {}),
    ]);
    res.json({ deleted: id });
  });

  app.get(['/api/sets', '/h3minimax/api/sets'], async (_req, res) => {
    try {
      const sets = await listServerSets();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ sets });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to list sets.' });
    }
  });

  app.post(['/api/sets', '/h3minimax/api/sets'], async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : null;
    if (!body) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }

    const action = typeof body.action === 'string' ? body.action : 'save';
    const id = typeof body.id === 'string' ? body.id.trim() : '';

    if (action === 'delete') {
      if (!isValidCharacterId(id)) {
        res.status(400).json({ error: 'Invalid set ID.' });
        return;
      }
      const existing = await readSetMeta(id);
      if (!existing) {
        res.status(404).json({ error: 'Set not found.' });
        return;
      }
      await Promise.all([
        unlinkConfinedSetAsset(existing.image?.file),
        fs.unlink(path.join(SETS_META_DIR, `${id}.json`)).catch(() => {}),
      ]);
      res.json({ deleted: id });
      return;
    }

    if (!isValidCharacterId(id)) {
      res.status(400).json({ error: 'Invalid set ID.' });
      return;
    }

    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
    if (!name) {
      res.status(400).json({ error: 'Set name is required.' });
      return;
    }

    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 400) : '';

    await ensureSetDirs();
    const existing = await readSetMeta(id);
    const now = new Date().toISOString();
    const rawCreated = typeof body.createdAt === 'string' ? body.createdAt : '';
    const createdAt =
      existing?.createdAt ||
      (rawCreated && !Number.isNaN(Date.parse(rawCreated)) ? rawCreated : now);

    const keepImage = Boolean(body.keepImage);
    let newImageMeta: StoredCharacterAssetMeta | null = null;
    const createdFiles: string[] = [];
    const filesToDeleteAfter: string[] = [];

    try {
      if (body.image && typeof body.image === 'object' && body.image.dataUrl) {
        const decoded = decodeCharacterImageDataUrl(body.image);
        const savedFile = await writeSetAssetFile(id, decoded);
        createdFiles.push(savedFile);
        newImageMeta = {
          file: savedFile,
          name: decoded.name,
          type: decoded.mime,
          size: decoded.size,
        };
        if (existing?.image?.file) {
          filesToDeleteAfter.push(existing.image.file);
        }
      } else if (keepImage && existing?.image?.file) {
        newImageMeta = existing.image;
      } else if (existing?.image?.file) {
        filesToDeleteAfter.push(existing.image.file);
      }

      if (!newImageMeta) {
        throw new Error('Set must include an image.');
      }

      const record: StoredSetMeta = {
        id,
        name,
        description,
        createdAt,
        updatedAt: now,
        image: newImageMeta,
      };

      const metaPath = path.resolve(SETS_META_DIR, `${id}.json`);
      if (!metaPath.startsWith(SETS_META_DIR + path.sep)) {
        throw new Error('Invalid set metadata path.');
      }
      const tmpMeta = path.resolve(SETS_META_DIR, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
      await fs.writeFile(tmpMeta, JSON.stringify(record, null, 2), 'utf8');
      try {
        await fs.rename(tmpMeta, metaPath);
      } catch (err) {
        await fs.unlink(tmpMeta).catch(() => {});
        throw err;
      }

      await Promise.all(filesToDeleteAfter.map((f) => unlinkConfinedSetAsset(f)));

      res.json({ set: await formatSetResponse(record) });
    } catch (err) {
      await Promise.all(createdFiles.map((f) => unlinkConfinedSetAsset(f)));
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to save set on server.',
      });
    }
  });

  app.delete(['/api/sets/:id', '/h3minimax/api/sets/:id'], async (req, res) => {
    const id = path.basename(req.params.id || '');
    if (!isValidCharacterId(id)) {
      res.status(400).json({ error: 'Invalid set ID.' });
      return;
    }
    const existing = await readSetMeta(id);
    if (!existing) {
      res.status(404).json({ error: 'Set not found.' });
      return;
    }
    await Promise.all([
      unlinkConfinedSetAsset(existing.image?.file),
      fs.unlink(path.join(SETS_META_DIR, `${id}.json`)).catch(() => {}),
    ]);
    res.json({ deleted: id });
  });

  function shellQuoteForCurl(value: string): string {
    return `'${value.replace(/'/g, "'\\''")}'`;
  }

  function isTruthyDebugFlag(val: unknown): boolean {
    return val === true || val === 1 || val === '1' || val === 'true';
  }

  function sanitizeDebugResponseBody(json: Record<string, unknown>): string {
    try {
      const serialized = JSON.stringify(json, null, 2);
      return serialized.length > 4000 ? `${serialized.slice(0, 4000)}\n... [truncated]` : serialized;
    } catch {
      return '{}';
    }
  }

  function buildPrunaDebugTrace(opts: {
    curl: string;
    status: number;
    latencyMs: number;
    response?: Record<string, unknown>;
    note?: string;
  }): {
    curl: string;
    status: number;
    latencyMs: number;
    response: string;
    note?: string;
  } {
    const out: {
      curl: string;
      status: number;
      latencyMs: number;
      response: string;
      note?: string;
    } = {
      curl: opts.curl,
      status: opts.status,
      latencyMs: opts.latencyMs,
      response: opts.response ? sanitizeDebugResponseBody(opts.response) : '',
    };
    if (opts.note) {
      out.note = opts.note;
    }
    return out;
  }

  app.get(['/api/pruna/health', '/h3minimax/api/pruna/health'], async (req, res) => {
    const debug = isTruthyDebugFlag(req.query.debug);
    const apiKey = getPrunaApiKey();
    if (!apiKey) {
      res.json({
        ok: false,
        configured: false,
        error: 'PRUNA_API_KEY is not configured on the server (.env or host environment).',
      });
      return;
    }
    const targetUrl = `${PRUNA_BASE_URL}/v1/predictions/status/health-probe-check`;
    const debugCurl = [
      `curl -X GET ${shellQuoteForCurl(targetUrl)}`,
      `  -H 'apikey: $PRUNA_API_KEY'`,
      `  -H 'Accept: application/json'`,
    ].join(' \\\n');
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const upstream = await fetch(targetUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          apikey: apiKey,
          Accept: 'application/json',
        },
      });
      const latencyMs = Date.now() - startedAt;
      const bodyJson = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
      const _debug = debug
        ? buildPrunaDebugTrace({
            curl: debugCurl,
            status: upstream.status,
            latencyMs,
            response: bodyJson,
          })
        : undefined;
      if (debug) {
        console.log(`[pruna/debug] GET health -> HTTP ${upstream.status} (${latencyMs}ms)`);
      }
      if (upstream.status === 401 || upstream.status === 403) {
        res.status(401).json({
          ok: false,
          configured: true,
          latencyMs,
          error: `Pruna API rejected PRUNA_API_KEY (HTTP ${upstream.status}).`,
          ...(_debug ? { _debug } : {}),
        });
        return;
      }
      // 404 / 400 / 422 / 200 all confirm valid auth + reachability against api.pruna.ai
      res.json({
        ok: upstream.status < 500,
        configured: true,
        latencyMs,
        status: upstream.status,
        ...(_debug ? { _debug } : {}),
      });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const msg = err instanceof Error ? err.message : 'Unable to reach api.pruna.ai.';
      res.status(502).json({
        ok: false,
        configured: true,
        error: msg,
        ...(debug
          ? {
              _debug: buildPrunaDebugTrace({
                curl: debugCurl,
                status: 0,
                latencyMs,
                response: { error: msg },
              }),
            }
          : {}),
      });
    } finally {
      clearTimeout(timer);
    }
  });

  function canonicalizePrunaMime(raw: string): string {
    const clean = raw.split(';')[0].trim().toLowerCase();
    if (
      clean === 'audio/x-wav' ||
      clean === 'audio/wave' ||
      clean === 'audio/vnd.wave' ||
      clean === 'audio/x-pn-wav'
    ) {
      return 'audio/wav';
    }
    if (clean === 'audio/mp3' || clean === 'audio/x-mp3' || clean === 'audio/x-mpeg') {
      return 'audio/mpeg';
    }
    if (clean === 'audio/x-m4a' || clean === 'audio/m4a') {
      return 'audio/mp4';
    }
    if (clean === 'audio/x-flac') {
      return 'audio/flac';
    }
    if (clean === 'audio/x-aac') {
      return 'audio/aac';
    }
    return clean;
  }

  function resolvePrunaUploadMime(rawMime: string, bodyType: unknown, filename: string): string {
    const cleanRaw = canonicalizePrunaMime(rawMime);
    if (
      cleanRaw.startsWith('image/') ||
      cleanRaw.startsWith('audio/') ||
      cleanRaw === 'video/mp4' ||
      cleanRaw === 'video/webm'
    ) {
      return cleanRaw;
    }
    const cleanBodyType = typeof bodyType === 'string' ? canonicalizePrunaMime(bodyType) : '';
    if (
      cleanBodyType.startsWith('image/') ||
      cleanBodyType.startsWith('audio/') ||
      cleanBodyType === 'video/mp4' ||
      cleanBodyType === 'video/webm'
    ) {
      return cleanBodyType;
    }
    const ext = path.extname(filename.toLowerCase());
    return IMAGE_EXT_MIME[ext] || AUDIO_EXT_MIME[ext] || VIDEO_EXT_MIME[ext] || cleanRaw;
  }

  function extractPrunaUpstreamError(json: Record<string, unknown>, fallback: string): string {
    if (typeof json.error === 'string' && json.error.trim()) return json.error.trim();
    if (json.error && typeof json.error === 'object') {
      const msg = (json.error as Record<string, unknown>).message;
      if (typeof msg === 'string' && msg.trim()) return msg.trim();
    }
    if (typeof json.message === 'string' && json.message.trim()) return json.message.trim();
    if (typeof json.detail === 'string' && json.detail.trim()) return json.detail.trim();
    if (Array.isArray(json.detail) && json.detail.length > 0) {
      const joined = json.detail
        .map((d) => {
          if (typeof d === 'string') return d;
          if (d && typeof d === 'object') {
            const rec = d as Record<string, unknown>;
            const loc = Array.isArray(rec.loc) ? rec.loc.join('.') : '';
            const msg = typeof rec.msg === 'string' ? rec.msg : JSON.stringify(rec);
            return loc ? `${loc}: ${msg}` : msg;
          }
          return '';
        })
        .filter(Boolean)
        .join('; ');
      if (joined) return joined;
    }
    return fallback;
  }

  function isStrictPrunaFileUrl(rawUrl: unknown): boolean {
    if (typeof rawUrl !== 'string') return false;
    try {
      const parsed = new URL(rawUrl.trim());
      return (
        parsed.protocol === 'https:' &&
        parsed.hostname.toLowerCase() === 'api.pruna.ai' &&
        !parsed.port &&
        !parsed.username &&
        !parsed.password &&
        parsed.pathname.startsWith('/v1/files/')
      );
    } catch {
      return false;
    }
  }

  function validatePrunaInputMediaUrls(input: Record<string, unknown>): string | null {
    const arrayOrStringFields = ['image', 'audio', 'video'] as const;
    for (const field of arrayOrStringFields) {
      const val = input[field];
      if (val === undefined || val === null) continue;
      if (typeof val === 'string') {
        if (!isStrictPrunaFileUrl(val)) {
          return `Invalid ${field} URL: upload media via /api/pruna/files first.`;
        }
      } else if (Array.isArray(val)) {
        for (const item of val) {
          if (!isStrictPrunaFileUrl(item)) {
            return `Invalid ${field} URL entry: upload media via /api/pruna/files first.`;
          }
        }
      } else {
        return `Invalid ${field} field type.`;
      }
    }
    const singleFields = ['first_frame_image', 'last_frame_image'] as const;
    for (const field of singleFields) {
      const val = input[field];
      if (val === undefined || val === null) continue;
      if (!isStrictPrunaFileUrl(val)) {
        return `Invalid ${field} URL: upload media via /api/pruna/files first.`;
      }
    }
    return null;
  }

  app.post(['/api/pruna/files', '/h3minimax/api/pruna/files'], async (req, res) => {
    const apiKey = getPrunaApiKey();
    if (!apiKey) {
      res.status(500).json({ error: 'PRUNA_API_KEY is not configured on the server.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : null;
    const dataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl.trim() : '';
    const rawName = sanitizeOriginalCharacterFilename(body?.name, 'media-upload.bin');
    const match = dataUrl.match(/^data:([a-zA-Z0-9.+/-]*)(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) {
      res.status(400).json({ error: 'Invalid base64 media payload.' });
      return;
    }
    const mime = resolvePrunaUploadMime(match[1], body?.type, rawName);
    if (!mime.startsWith('image/') && !mime.startsWith('audio/') && mime !== 'video/mp4' && mime !== 'video/webm') {
      res.status(415).json({ error: `Unsupported media type for Pruna upload: ${mime || 'unknown'}` });
      return;
    }
    const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (buf.length === 0) {
      res.status(400).json({ error: 'Media file is empty.' });
      return;
    }
    if (mime.startsWith('image/') && buf.length > 20 * 1024 * 1024) {
      res.status(413).json({ error: 'Image exceeds Pruna’s 20 MB per-image upload limit.' });
      return;
    }
    if (buf.length > 45 * 1024 * 1024) {
      res.status(413).json({ error: 'Media file exceeds the 45 MB upload limit.' });
      return;
    }

    const debug = isTruthyDebugFlag(body?.debug);
    const originalMime = (match[1] || '').trim().toLowerCase() || 'unspecified';
    const debugCurl = [
      `curl -X POST ${shellQuoteForCurl(`${PRUNA_BASE_URL}/v1/files`)}`,
      `  -H 'apikey: $PRUNA_API_KEY'`,
      `  -F ${shellQuoteForCurl(`content=@${rawName};type=${mime}`)}`,
    ].join(' \\\n');
    const debugNote = `size=${buf.length} bytes, sentMime=${mime}, dataUrlMime=${originalMime}`;

    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const form = new FormData();
      form.append('content', new Blob([buf], { type: mime }), rawName);
      const upstream = await fetch(`${PRUNA_BASE_URL}/v1/files`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          apikey: apiKey,
        },
        body: form,
      });
      const latencyMs = Date.now() - startedAt;
      const json = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
      const _debug = debug
        ? buildPrunaDebugTrace({
            curl: debugCurl,
            status: upstream.status,
            latencyMs,
            response: json,
            note: debugNote,
          })
        : undefined;
      if (debug) {
        console.log(`[pruna/debug] POST /v1/files (${rawName}, ${mime}, ${buf.length}B) -> HTTP ${upstream.status} (${latencyMs}ms)`);
      }
      if (!upstream.ok) {
        const msg = extractPrunaUpstreamError(
          json,
          `Pruna file upload failed (HTTP ${upstream.status}).`
        );
        res.status(upstream.status).json({ ...json, error: msg, ...(_debug ? { _debug } : {}) });
        return;
      }
      const urls = json.urls && typeof json.urls === 'object' ? (json.urls as Record<string, unknown>) : {};
      const fileId = typeof json.id === 'string' ? json.id : '';
      const fileUrl =
        (typeof urls.get === 'string' && urls.get) ||
        (typeof json.url === 'string' && json.url) ||
        (fileId ? `${PRUNA_BASE_URL}/v1/files/${fileId}` : '');
      if (!fileUrl || !isStrictPrunaFileUrl(fileUrl)) {
        res.status(502).json({
          error: 'Pruna /v1/files response did not include a valid file URL.',
          ...(_debug ? { _debug } : {}),
        });
        return;
      }
      console.log(`[pruna/files] uploaded ${mime} (${buf.length} B) -> ${fileId || 'ok'}`);
      res.json({ id: fileId, url: fileUrl, raw: json, ...(_debug ? { _debug } : {}) });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const msg = err instanceof Error ? err.message : 'Pruna upload failed.';
      res.status(502).json({
        error: msg,
        ...(debug
          ? {
              _debug: buildPrunaDebugTrace({
                curl: debugCurl,
                status: 0,
                latencyMs,
                response: { error: msg },
                note: debugNote,
              }),
            }
          : {}),
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post(['/api/pruna/predictions', '/h3minimax/api/pruna/predictions'], async (req, res) => {
    const apiKey = getPrunaApiKey();
    if (!apiKey) {
      res.status(500).json({ error: 'PRUNA_API_KEY is not configured on the server.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : null;
    const model = typeof body?.model === 'string' ? body.model.trim() : '';
    const input =
      body?.input && typeof body.input === 'object' && !Array.isArray(body.input)
        ? (body.input as Record<string, unknown>)
        : null;
    if (!ALLOWED_PRUNA_MODELS.has(model)) {
      res.status(400).json({ error: `Unsupported Pruna model "${model}".` });
      return;
    }
    if (!input || typeof input.prompt !== 'string' || !input.prompt.trim()) {
      res.status(400).json({ error: 'Prediction prompt is required.' });
      return;
    }
    const urlError = validatePrunaInputMediaUrls(input);
    if (urlError) {
      res.status(400).json({ error: urlError });
      return;
    }

    const imageCount = Array.isArray(input.image)
      ? input.image.length
      : input.image
        ? 1
        : 0;
    const audioCount = Array.isArray(input.audio)
      ? input.audio.length
      : input.audio
        ? 1
        : 0;
    const keyframeCount =
      (input.first_frame_image ? 1 : 0) + (input.last_frame_image ? 1 : 0);
    console.log(
      `[pruna/predictions] model=${model} keys=${Object.keys(input).join(',')} images=${imageCount} keyframes=${keyframeCount} audios=${audioCount} upsampler=${String(input.prompt_upsampler ?? 'default')}`
    );

    const debug = isTruthyDebugFlag(body?.debug);
    const requestBodyStr = JSON.stringify({ input });
    const debugCurl = [
      `curl -X POST ${shellQuoteForCurl(`${PRUNA_BASE_URL}/v1/predictions`)}`,
      `  -H 'apikey: $PRUNA_API_KEY'`,
      `  -H ${shellQuoteForCurl(`Model: ${model}`)}`,
      `  -H 'Content-Type: application/json'`,
      `  -H 'Accept: application/json'`,
      `  -d ${shellQuoteForCurl(JSON.stringify({ input }, null, 2))}`,
    ].join(' \\\n');
    const debugNote = `model=${model}, images=${imageCount}, keyframes=${keyframeCount}, audios=${audioCount}, upsampler=${String(input.prompt_upsampler ?? 'default')}`;

    if (debug) {
      console.log(`[pruna/debug] DRY RUN POST /v1/predictions (${model}) — request NOT sent`);
      res.status(200).json({
        dryRun: true,
        status: 'dry_run',
        model,
        message: 'Debug mode enabled — prediction request was NOT sent to Pruna AI.',
        _debug: buildPrunaDebugTrace({
          curl: debugCurl,
          status: 0,
          latencyMs: 0,
          response: {
            dryRun: true,
            message: 'Debug mode enabled — prediction request was NOT sent to Pruna AI.',
          },
          note: `DRY RUN (NOT SENT) · ${debugNote}`,
        }),
      });
      return;
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const upstream = await fetch(`${PRUNA_BASE_URL}/v1/predictions`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          apikey: apiKey,
          Model: model,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: requestBodyStr,
      });
      const latencyMs = Date.now() - startedAt;
      const json = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
      const _debug = debug
        ? buildPrunaDebugTrace({
            curl: debugCurl,
            status: upstream.status,
            latencyMs,
            response: json,
            note: debugNote,
          })
        : undefined;
      if (debug) {
        console.log(`[pruna/debug] POST /v1/predictions (${model}) -> HTTP ${upstream.status} (${latencyMs}ms)`);
      }
      if (!upstream.ok) {
        const msg = extractPrunaUpstreamError(
          json,
          `Pruna prediction request failed (HTTP ${upstream.status}).`
        );
        res.status(upstream.status).json({ ...json, error: msg, ...(_debug ? { _debug } : {}) });
        return;
      }
      res.status(upstream.status).json({ ...json, ...(_debug ? { _debug } : {}) });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const msg = err instanceof Error ? err.message : 'Unable to create Pruna prediction.';
      res.status(502).json({
        error: msg,
        ...(debug
          ? {
              _debug: buildPrunaDebugTrace({
                curl: debugCurl,
                status: 0,
                latencyMs,
                response: { error: msg },
                note: debugNote,
              }),
            }
          : {}),
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get(['/api/pruna/status/:id', '/h3minimax/api/pruna/status/:id'], async (req, res) => {
    const debug = isTruthyDebugFlag(req.query.debug);
    const apiKey = getPrunaApiKey();
    if (!apiKey) {
      res.status(500).json({ error: 'PRUNA_API_KEY is not configured on the server.' });
      return;
    }
    const id = (req.params.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,120}$/.test(id)) {
      res.status(400).json({ error: 'Invalid prediction ID.' });
      return;
    }

    const targetUrl = `${PRUNA_BASE_URL}/v1/predictions/status/${encodeURIComponent(id)}`;
    const debugCurl = [
      `curl -X GET ${shellQuoteForCurl(targetUrl)}`,
      `  -H 'apikey: $PRUNA_API_KEY'`,
      `  -H 'Accept: application/json'`,
    ].join(' \\\n');
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const upstream = await fetch(targetUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          apikey: apiKey,
          Accept: 'application/json',
        },
      });
      const latencyMs = Date.now() - startedAt;
      const json = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
      const _debug = debug
        ? buildPrunaDebugTrace({
            curl: debugCurl,
            status: upstream.status,
            latencyMs,
            response: json,
          })
        : undefined;
      if (debug) {
        console.log(`[pruna/debug] GET /v1/predictions/status/${id} -> HTTP ${upstream.status} (${latencyMs}ms)`);
      }
      res.status(upstream.status).json({ ...json, ...(_debug ? { _debug } : {}) });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const msg = err instanceof Error ? err.message : 'Unable to poll Pruna prediction status.';
      res.status(502).json({
        error: msg,
        ...(debug
          ? {
              _debug: buildPrunaDebugTrace({
                curl: debugCurl,
                status: 0,
                latencyMs,
                response: { error: msg },
              }),
            }
          : {}),
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get(['/api/pruna/delivery', '/h3minimax/api/pruna/delivery'], async (req, res) => {
    const apiKey = getPrunaApiKey();
    if (!apiKey) {
      res.status(500).json({ error: 'PRUNA_API_KEY is not configured on the server.' });
      return;
    }
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const target = isStrictPrunaDeliveryUrl(rawUrl);
    if (!target) {
      res.status(400).json({ error: 'Invalid Pruna delivery URL.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);
    try {
      const reqHeaders: Record<string, string> = {
        apikey: apiKey,
        Accept: 'video/*,*/*;q=0.5',
      };
      const range = req.get('range');
      if (range) {
        reqHeaders.Range = range;
      }

      let currentUrl: URL = target;
      let upstream: Response | null = null;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const isPrunaHost =
          currentUrl.protocol === 'https:' &&
          currentUrl.hostname.toLowerCase() === 'api.pruna.ai' &&
          !currentUrl.port &&
          !currentUrl.username &&
          !currentUrl.password;
        const resp = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: isPrunaHost
            ? reqHeaders
            : { Accept: reqHeaders.Accept, ...(range ? { Range: range } : {}) },
        });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          if (!loc || hop === MAX_REDIRECTS) {
            throw new Error('Too many redirects from delivery endpoint.');
          }
          currentUrl = await assertPublicHttpUrl(new URL(loc, currentUrl).toString(), true);
          continue;
        }
        upstream = resp;
        break;
      }

      if (!upstream) {
        res.status(502).json({ error: 'No response from Pruna delivery.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'video/mp4';
      const contentLength = upstream.headers.get('content-length');
      const contentRange = upstream.headers.get('content-range');
      const acceptRanges = upstream.headers.get('accept-ranges');
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      if (contentLength) res.setHeader('Content-Length', contentLength);
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      res.setHeader('Cache-Control', 'no-store');
      const buf = await readBodyWithLimit(upstream, MAX_PULL_VIDEO_BYTES);
      res.send(buf);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to stream Pruna video.' });
    } finally {
      clearTimeout(timer);
    }
  });

  app.all(['/api/*', '/h3minimax/api/*'], (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.get(['/videos', '/videos/'], async (req, res) => {
    try {
      const videos = await listVideoRecords();
      const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
      const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
      const origin = `${proto}://${host}`;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(renderVideosGalleryHtml(videos, origin));
    } catch (err) {
      res.status(500).send(err instanceof Error ? err.message : 'Unable to browse videos.');
    }
  });

  app.use(['/videos/meta', '/h3minimax/videos/meta'], (_req, res) => {
    res.status(403).json({ error: 'Access denied.' });
  });
  app.use(['/videos', '/h3minimax/videos'], express.static(VIDEOS_DIR, { fallthrough: false }));

  app.use(['/characters/meta', '/h3minimax/characters/meta'], (_req, res) => {
    res.status(403).json({ error: 'Access denied.' });
  });
  app.use(
    ['/characters/assets', '/h3minimax/characters/assets'],
    express.static(CHARACTERS_ASSETS_DIR, { fallthrough: false })
  );

  app.use(['/sets/meta', '/h3minimax/sets/meta'], (_req, res) => {
    res.status(403).json({ error: 'Access denied.' });
  });
  app.use(
    ['/sets/assets', '/h3minimax/sets/assets'],
    express.static(SETS_ASSETS_DIR, { fallthrough: false })
  );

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
