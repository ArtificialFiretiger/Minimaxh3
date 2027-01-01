import type { CharacterProfile, LocalMediaFile } from '../types';
import { detectServerBackend, resolveRelativeUrl, toAbsoluteServerUrl } from './serverVideos';

const DB_NAME = 'h3studio_characters_db';
const DB_VERSION = 1;
const STORE_NAME = 'characters';

export const MAX_CHARACTER_IMAGES = 9;
export const MAX_CHARACTER_DESCRIPTION_CHARS = 10000;

export function getCharacterImages(profile: {
  image: LocalMediaFile | null;
  images?: LocalMediaFile[];
}): LocalMediaFile[] {
  if (Array.isArray(profile.images) && profile.images.length > 0) {
    return profile.images;
  }
  return profile.image ? [profile.image] : [];
}

interface StoredMediaBlob {
  blob: Blob;
  name: string;
  type: string;
}

interface StoredCharacterRow {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  image: StoredMediaBlob | null;
  images?: StoredMediaBlob[];
  audio: StoredMediaBlob | null;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open character library database.'));
  });
}

function toStoredMedia(media: LocalMediaFile | null): StoredMediaBlob | null {
  if (!media) return null;
  return {
    blob: media.file,
    name: media.name,
    type: media.type || media.file.type || 'application/octet-stream',
  };
}

function fromStoredMedia(stored: StoredMediaBlob | null): LocalMediaFile | null {
  if (!stored || !stored.blob) return null;
  const file =
    stored.blob instanceof File
      ? stored.blob
      : new File([stored.blob], stored.name || 'character-asset', {
          type: stored.type || stored.blob.type || 'application/octet-stream',
        });
  return {
    file,
    previewUrl: URL.createObjectURL(file),
    name: stored.name || file.name,
    size: file.size,
    type: file.type,
  };
}

export async function loadCharactersFromDb(): Promise<CharacterProfile[]> {
  try {
    const db = await openDatabase();
    return await new Promise<CharacterProfile[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredCharacterRow[] | undefined) || [];
        const profiles: CharacterProfile[] = rows
          .map((row) => {
            const hydratedImages =
              Array.isArray(row.images) && row.images.length > 0
                ? row.images
                    .map((img) => fromStoredMedia(img))
                    .filter((x): x is LocalMediaFile => Boolean(x))
                : (() => {
                    const single = fromStoredMedia(row.image);
                    return single ? [single] : [];
                  })();
            return {
              id: row.id,
              name: row.name,
              description: row.description || '',
              createdAt: row.createdAt,
              updatedAt: row.updatedAt,
              image: hydratedImages[0] ?? null,
              images: hydratedImages,
              audio: fromStoredMedia(row.audio),
            };
          })
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        resolve(profiles);
      };
      req.onerror = () => reject(req.error || new Error('Failed to load characters.'));
    });
  } catch {
    return [];
  }
}

export async function saveCharacterToDb(profile: CharacterProfile): Promise<void> {
  const db = await openDatabase();
  const imgList = getCharacterImages(profile).slice(0, MAX_CHARACTER_IMAGES);
  const storedImages = imgList
    .map((img) => toStoredMedia(img))
    .filter((x): x is StoredMediaBlob => Boolean(x));
  const row: StoredCharacterRow = {
    id: profile.id,
    name: profile.name,
    description: profile.description,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
    image: storedImages[0] ?? null,
    images: storedImages,
    audio: toStoredMedia(profile.audio),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save character.'));
  });
}

export async function deleteCharacterFromDb(id: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete character.'));
  });
}

/**
 * Clones a LocalMediaFile with an independent Blob URL so composer slots
 * and character cards can be cleared independently without breaking previews.
 */
export function cloneLocalMedia(media: LocalMediaFile | null): LocalMediaFile | null {
  if (!media) return null;
  return {
    file: media.file,
    previewUrl: URL.createObjectURL(media.file),
    name: media.name,
    size: media.size,
    type: media.type,
    ...(media.serverUrl ? { serverUrl: media.serverUrl } : {}),
  };
}

interface ExportedCharacterMedia {
  name: string;
  type: string;
  size: number;
  dataUrl: string;
}

interface ExportedCharacterEntry {
  id?: string;
  name: string;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
  image: ExportedCharacterMedia | null;
  images?: ExportedCharacterMedia[];
  audio: ExportedCharacterMedia | null;
}

interface CharacterExportBundle {
  format: 'h3studio-character-bundle';
  version: 1;
  exportedAt: string;
  characters: ExportedCharacterEntry[];
}

const MAX_IMPORT_JSON_BYTES = 150 * 1024 * 1024;
const MAX_IMPORT_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_IMPORT_AUDIO_BYTES = 35 * 1024 * 1024;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode media asset.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read media asset.'));
    reader.readAsDataURL(blob);
  });
}

function decodeBase64DataUrl(
  rawDataUrl: unknown,
  kind: 'image' | 'audio',
  fallbackName: string
): LocalMediaFile | null {
  if (!rawDataUrl || typeof rawDataUrl !== 'object') return null;
  const candidate = rawDataUrl as Partial<ExportedCharacterMedia>;
  if (typeof candidate.dataUrl !== 'string') {
    throw new Error(`Invalid ${kind} attachment in character file.`);
  }

  const match = candidate.dataUrl.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    throw new Error(`Unsupported ${kind} encoding in character file.`);
  }

  const mime = match[1].trim().toLowerCase();
  const validMime =
    kind === 'image'
      ? mime.startsWith('image/')
      : mime.startsWith('audio/') || mime === 'video/webm' || mime === 'video/mp4';
  if (!validMime) {
    throw new Error(`Unsupported ${kind} MIME type "${mime}" in character file.`);
  }

  const cleanedB64 = match[2].replace(/\s+/g, '');
  const binaryStr = atob(cleanedB64);
  const byteLen = binaryStr.length;
  const maxBytes = kind === 'image' ? MAX_IMPORT_IMAGE_BYTES : MAX_IMPORT_AUDIO_BYTES;
  if (byteLen === 0) {
    throw new Error(`Empty ${kind} attachment in character file.`);
  }
  if (byteLen > maxBytes) {
    throw new Error(
      `${kind === 'image' ? 'Image' : 'Audio'} attachment exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`
    );
  }

  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }

  const rawName = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name.trim() : fallbackName;
  const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || fallbackName;
  const file = new File([bytes], safeName, { type: mime });

  return {
    file,
    previewUrl: URL.createObjectURL(file),
    name: file.name,
    size: file.size,
    type: file.type,
  };
}

function slugifyFilename(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'character';
}

export async function exportCharactersToBundle(
  profiles: CharacterProfile[]
): Promise<{ blob: Blob; filename: string }> {
  if (profiles.length === 0) {
    throw new Error('No characters to export.');
  }

  const exportedEntries: ExportedCharacterEntry[] = [];
  for (const profile of profiles) {
    const profileImages = getCharacterImages(profile).slice(0, MAX_CHARACTER_IMAGES);
    const exportedImages: ExportedCharacterMedia[] = [];
    for (const img of profileImages) {
      exportedImages.push({
        name: img.name,
        type: img.type || img.file.type || 'image/png',
        size: img.size,
        dataUrl: await blobToDataUrl(img.file),
      });
    }

    const audio = profile.audio
      ? {
          name: profile.audio.name,
          type: profile.audio.type || profile.audio.file.type || 'audio/wav',
          size: profile.audio.size,
          dataUrl: await blobToDataUrl(profile.audio.file),
        }
      : null;

    exportedEntries.push({
      id: profile.id,
      name: profile.name,
      description: profile.description,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
      image: exportedImages[0] ?? null,
      images: exportedImages,
      audio,
    });
  }

  const bundle: CharacterExportBundle = {
    format: 'h3studio-character-bundle',
    version: 1,
    exportedAt: new Date().toISOString(),
    characters: exportedEntries,
  };

  const json = JSON.stringify(bundle, null, 2);
  const blob = new Blob([json], { type: 'application/json' });

  const dateTag = new Date().toISOString().slice(0, 10);
  const filename =
    profiles.length === 1
      ? `${slugifyFilename(profiles[0].name)}.h3char.json`
      : `h3studio-characters-${dateTag}.h3char.json`;

  return { blob, filename };
}

export async function parseAndImportCharacters(
  file: File,
  existingIds: Set<string>
): Promise<CharacterProfile[]> {
  if (file.size > MAX_IMPORT_JSON_BYTES) {
    throw new Error('Character bundle exceeds the 150 MB file size limit.');
  }

  let parsed: unknown;
  try {
    const text = await file.text();
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  let rawEntries: unknown[];
  if (Array.isArray(parsed)) {
    rawEntries = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as { characters?: unknown }).characters)
  ) {
    rawEntries = (parsed as { characters: unknown[] }).characters;
  } else if (parsed && typeof parsed === 'object' && 'name' in parsed) {
    rawEntries = [parsed];
  } else {
    throw new Error('Unrecognized character file format. Expected an .h3char.json export.');
  }

  if (rawEntries.length === 0) {
    throw new Error('Character file contains no characters.');
  }

  const imported: CharacterProfile[] = [];
  const usedIds = new Set(existingIds);

  for (let idx = 0; idx < rawEntries.length; idx++) {
    const entry = rawEntries[idx];
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Character entry #${idx + 1} is invalid.`);
    }
    const obj = entry as Partial<ExportedCharacterEntry>;
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 120) : '';
    if (!name) {
      throw new Error(`Character entry #${idx + 1} is missing a name.`);
    }

    const description =
      typeof obj.description === 'string'
        ? obj.description.trim().slice(0, MAX_CHARACTER_DESCRIPTION_CHARS)
        : '';

    const rawImages =
      Array.isArray(obj.images) && obj.images.length > 0
        ? obj.images.slice(0, MAX_CHARACTER_IMAGES)
        : obj.image
          ? [obj.image]
          : [];
    const images: LocalMediaFile[] = [];
    for (let imgIdx = 0; imgIdx < rawImages.length; imgIdx++) {
      const decoded = decodeBase64DataUrl(
        rawImages[imgIdx],
        'image',
        `${slugifyFilename(name)}-${imgIdx + 1}.png`
      );
      if (decoded) images.push(decoded);
    }

    const audio = obj.audio
      ? decodeBase64DataUrl(obj.audio, 'audio', `${slugifyFilename(name)}.wav`)
      : null;

    if (images.length === 0 && !audio) {
      throw new Error(`Character "${name}" has no image or audio attachment.`);
    }

    const now = new Date().toISOString();
    let id =
      typeof obj.id === 'string' && obj.id.trim() && !usedIds.has(obj.id.trim())
        ? obj.id.trim()
        : `char-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    while (usedIds.has(id)) {
      id = `char-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    }
    usedIds.add(id);

    const createdAt =
      typeof obj.createdAt === 'string' && !Number.isNaN(Date.parse(obj.createdAt))
        ? obj.createdAt
        : now;
    const updatedAt =
      typeof obj.updatedAt === 'string' && !Number.isNaN(Date.parse(obj.updatedAt))
        ? obj.updatedAt
        : now;

    imported.push({
      id,
      name,
      description,
      createdAt,
      updatedAt,
      image: images[0] ?? null,
      images,
      audio,
    });
  }

  return imported;
}

interface ServerCharacterAssetInfo {
  url: string;
  name: string;
  type: string;
  size: number;
}

interface ServerCharacterRecord {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  image: ServerCharacterAssetInfo | null;
  images?: ServerCharacterAssetInfo[];
  audio: ServerCharacterAssetInfo | null;
}

async function getCharactersEndpoint(): Promise<{ url: string; backend: 'express' | 'php' }> {
  const backend = await detectServerBackend();
  return {
    backend,
    url: backend === 'php' ? resolveRelativeUrl('api/characters.php') : '/api/characters',
  };
}

async function hydrateServerAsset(asset: ServerCharacterAssetInfo | null): Promise<LocalMediaFile | null> {
  if (!asset || !asset.url) return null;
  try {
    const absUrl = toAbsoluteServerUrl(asset.url);
    const res = await fetch(absUrl, { cache: 'no-store' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const mime = asset.type || blob.type || 'application/octet-stream';
    const file = new File([blob], asset.name || 'character-asset', { type: mime });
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

async function hydrateServerCharacter(record: ServerCharacterRecord): Promise<CharacterProfile> {
  const rawServerImages =
    Array.isArray(record.images) && record.images.length > 0
      ? record.images
      : record.image
        ? [record.image]
        : [];
  const [hydratedImages, audio] = await Promise.all([
    Promise.all(rawServerImages.map((img) => hydrateServerAsset(img))),
    hydrateServerAsset(record.audio),
  ]);
  const images = hydratedImages.filter((x): x is LocalMediaFile => Boolean(x));
  return {
    id: record.id,
    name: record.name,
    description: record.description || '',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    image: images[0] ?? null,
    images,
    audio,
  };
}

export async function fetchServerCharacters(): Promise<CharacterProfile[]> {
  const { url } = await getCharactersEndpoint();
  const res = await fetch(url, { method: 'GET', cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof json?.error === 'string'
        ? json.error
        : `Unable to load characters from server (HTTP ${res.status}).`
    );
  }
  const rows = Array.isArray(json?.characters) ? (json.characters as ServerCharacterRecord[]) : [];
  const hydrated = await Promise.all(rows.map((row) => hydrateServerCharacter(row)));
  return hydrated.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export async function saveCharacterToServer(profile: CharacterProfile): Promise<CharacterProfile> {
  const { url } = await getCharactersEndpoint();

  const profileImages = getCharacterImages(profile).slice(0, MAX_CHARACTER_IMAGES);
  const keepAudio = Boolean(profile.audio?.serverUrl);

  const imagesPayload = await Promise.all(
    profileImages.map(async (img) => {
      if (img.serverUrl) {
        return { keepServerUrl: img.serverUrl };
      }
      return {
        name: img.name,
        type: img.type || img.file.type || 'image/png',
        dataUrl: await blobToDataUrl(img.file),
      };
    })
  );

  const keepImage = Boolean(profileImages[0]?.serverUrl);
  const imagePayload =
    imagesPayload[0] && 'dataUrl' in imagesPayload[0] ? imagesPayload[0] : null;

  const audioPayload =
    profile.audio && !keepAudio
      ? {
          name: profile.audio.name,
          type: profile.audio.type || profile.audio.file.type || 'audio/wav',
          dataUrl: await blobToDataUrl(profile.audio.file),
        }
      : null;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'save',
      id: profile.id,
      name: profile.name,
      description: profile.description,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
      keepImage,
      keepAudio,
      image: imagePayload,
      images: imagesPayload,
      audio: audioPayload,
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.character) {
    throw new Error(
      typeof json?.error === 'string'
        ? json.error
        : `Unable to save character to server (HTTP ${res.status}).`
    );
  }

  const saved = json.character as ServerCharacterRecord;
  const savedImagesInfo =
    Array.isArray(saved.images) && saved.images.length > 0
      ? saved.images
      : saved.image
        ? [saved.image]
        : [];
  const nextImages: LocalMediaFile[] = profileImages.map((img, i) => ({
    ...cloneLocalMedia(img)!,
    serverUrl: savedImagesInfo[i]?.url ?? img.serverUrl,
  }));

  return {
    id: saved.id,
    name: saved.name,
    description: saved.description || '',
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
    image: nextImages[0] ?? null,
    images: nextImages,
    audio: profile.audio
      ? {
          ...cloneLocalMedia(profile.audio)!,
          serverUrl: saved.audio?.url ?? profile.audio.serverUrl,
        }
      : null,
  };
}

export async function deleteCharacterFromServer(id: string): Promise<void> {
  const { backend, url } = await getCharactersEndpoint();

  const res =
    backend === 'php'
      ? await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete', id }),
        })
      : await fetch(`${url}/${encodeURIComponent(id)}`, { method: 'DELETE' });

  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(
      typeof json?.error === 'string'
        ? json.error
        : `Unable to delete character from server (HTTP ${res.status}).`
    );
  }
}

export async function loadAndSyncCharacters(): Promise<{
  characters: CharacterProfile[];
  migratedCount: number;
  source: 'server' | 'local';
  error?: string;
}> {
  try {
    const serverChars = await fetchServerCharacters();
    const serverIds = new Set(serverChars.map((c) => c.id));
    const localLegacy = await loadCharactersFromDb();

    let migratedCount = 0;
    const merged = [...serverChars];

    for (const legacy of localLegacy) {
      if (!legacy.image && !legacy.audio) {
        await deleteCharacterFromDb(legacy.id).catch(() => {});
        continue;
      }
      if (serverIds.has(legacy.id)) {
        // Already stored on server — clean up legacy browser copy so deletions don't resurrect it
        await deleteCharacterFromDb(legacy.id).catch(() => {});
        continue;
      }
      try {
        const uploaded = await saveCharacterToServer(legacy);
        merged.push(uploaded);
        serverIds.add(uploaded.id);
        migratedCount += 1;
        await deleteCharacterFromDb(legacy.id).catch(() => {});
      } catch {
        // Leave unmigrated legacy entry for retry on next load
      }
    }

    merged.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return { characters: merged, migratedCount, source: 'server' };
  } catch (err) {
    const fallbackLocal = await loadCharactersFromDb();
    return {
      characters: fallbackLocal,
      migratedCount: 0,
      source: 'local',
      error: err instanceof Error ? err.message : 'Unable to reach server character storage.',
    };
  }
}


