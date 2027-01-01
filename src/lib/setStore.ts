import type { LocalMediaFile, SetProfile } from '../types';
import { cloneLocalMedia } from './characterStore';
import { detectServerBackend, resolveRelativeUrl, toAbsoluteServerUrl } from './serverVideos';

const DB_NAME = 'h3studio_sets_db';
const DB_VERSION = 1;
const STORE_NAME = 'sets';

interface StoredMediaBlob {
  blob: Blob;
  name: string;
  type: string;
}

interface StoredSetRow {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  image: StoredMediaBlob | null;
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
    req.onerror = () => reject(req.error || new Error('Failed to open references library database.'));
  });
}

function toStoredMedia(media: LocalMediaFile | null): StoredMediaBlob | null {
  if (!media) return null;
  return {
    blob: media.file,
    name: media.name,
    type: media.type || media.file.type || 'image/png',
  };
}

function fromStoredMedia(stored: StoredMediaBlob | null): LocalMediaFile | null {
  if (!stored || !stored.blob) return null;
  const file =
    stored.blob instanceof File
      ? stored.blob
      : new File([stored.blob], stored.name || 'set-image', {
          type: stored.type || stored.blob.type || 'image/png',
        });
  return {
    file,
    previewUrl: URL.createObjectURL(file),
    name: stored.name || file.name,
    size: file.size,
    type: file.type,
  };
}

export async function loadSetsFromDb(): Promise<SetProfile[]> {
  try {
    const db = await openDatabase();
    return await new Promise<SetProfile[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredSetRow[] | undefined) || [];
        const profiles: SetProfile[] = rows
          .map((row) => ({
            id: row.id,
            name: row.name,
            description: row.description || '',
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            image: fromStoredMedia(row.image),
          }))
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        resolve(profiles);
      };
      req.onerror = () => reject(req.error || new Error('Failed to load references.'));
    });
  } catch {
    return [];
  }
}

export async function saveSetToDb(profile: SetProfile): Promise<void> {
  const db = await openDatabase();
  const row: StoredSetRow = {
    id: profile.id,
    name: profile.name,
    description: profile.description,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
    image: toStoredMedia(profile.image),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save reference.'));
  });
}

export async function deleteSetFromDb(id: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete reference.'));
  });
}

interface ExportedSetMedia {
  name: string;
  type: string;
  size: number;
  dataUrl: string;
}

interface ExportedSetEntry {
  id?: string;
  name: string;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
  image: ExportedSetMedia | null;
}

interface SetExportBundle {
  format: 'h3studio-set-bundle';
  version: 1;
  exportedAt: string;
  sets: ExportedSetEntry[];
}

const MAX_IMPORT_JSON_BYTES = 150 * 1024 * 1024;
const MAX_IMPORT_IMAGE_BYTES = 25 * 1024 * 1024;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode reference image.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read reference image.'));
    reader.readAsDataURL(blob);
  });
}

function decodeBase64ImageDataUrl(rawDataUrl: unknown, fallbackName: string): LocalMediaFile | null {
  if (!rawDataUrl || typeof rawDataUrl !== 'object') return null;
  const candidate = rawDataUrl as Partial<ExportedSetMedia>;
  if (typeof candidate.dataUrl !== 'string') {
    throw new Error('Invalid image attachment in reference file.');
  }

  const match = candidate.dataUrl.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    throw new Error('Unsupported image encoding in reference file.');
  }

  const mime = match[1].trim().toLowerCase();
  if (!mime.startsWith('image/')) {
    throw new Error(`Unsupported image MIME type "${mime}" in reference file.`);
  }

  const cleanedB64 = match[2].replace(/\s+/g, '');
  const binaryStr = atob(cleanedB64);
  const byteLen = binaryStr.length;
  if (byteLen === 0) {
    throw new Error('Empty image attachment in reference file.');
  }
  if (byteLen > MAX_IMPORT_IMAGE_BYTES) {
    throw new Error('Image attachment exceeds 25 MB limit.');
  }

  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }

  const rawName =
    typeof candidate.name === 'string' && candidate.name.trim()
      ? candidate.name.trim()
      : fallbackName;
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
  return cleaned || 'set';
}

export async function exportSetsToBundle(
  profiles: SetProfile[]
): Promise<{ blob: Blob; filename: string }> {
  if (profiles.length === 0) {
    throw new Error('No references to export.');
  }

  const exportedEntries: ExportedSetEntry[] = [];
  for (const profile of profiles) {
    const image = profile.image
      ? {
          name: profile.image.name,
          type: profile.image.type || profile.image.file.type || 'image/png',
          size: profile.image.size,
          dataUrl: await blobToDataUrl(profile.image.file),
        }
      : null;

    exportedEntries.push({
      id: profile.id,
      name: profile.name,
      description: profile.description,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
      image,
    });
  }

  const bundle: SetExportBundle = {
    format: 'h3studio-set-bundle',
    version: 1,
    exportedAt: new Date().toISOString(),
    sets: exportedEntries,
  };

  const json = JSON.stringify(bundle, null, 2);
  const blob = new Blob([json], { type: 'application/json' });

  const dateTag = new Date().toISOString().slice(0, 10);
  const filename =
    profiles.length === 1
      ? `${slugifyFilename(profiles[0].name)}.h3set.json`
      : `h3studio-sets-${dateTag}.h3set.json`;

  return { blob, filename };
}

export async function parseAndImportSets(
  file: File,
  existingIds: Set<string>
): Promise<SetProfile[]> {
  if (file.size > MAX_IMPORT_JSON_BYTES) {
    throw new Error('Reference bundle exceeds the 150 MB file size limit.');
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
    Array.isArray((parsed as { sets?: unknown }).sets)
  ) {
    rawEntries = (parsed as { sets: unknown[] }).sets;
  } else if (parsed && typeof parsed === 'object' && 'name' in parsed) {
    rawEntries = [parsed];
  } else {
    throw new Error('Unrecognized reference file format. Expected an .h3set.json export.');
  }

  if (rawEntries.length === 0) {
    throw new Error('Reference file contains no references.');
  }

  const imported: SetProfile[] = [];
  const usedIds = new Set(existingIds);

  for (let idx = 0; idx < rawEntries.length; idx++) {
    const entry = rawEntries[idx];
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Reference entry #${idx + 1} is invalid.`);
    }
    const obj = entry as Partial<ExportedSetEntry>;
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 120) : '';
    if (!name) {
      throw new Error(`Reference entry #${idx + 1} is missing a name.`);
    }

    const description =
      typeof obj.description === 'string' ? obj.description.trim().slice(0, 400) : '';

    const image = obj.image
      ? decodeBase64ImageDataUrl(obj.image, `${slugifyFilename(name)}.png`)
      : null;

    if (!image) {
      throw new Error(`Reference "${name}" has no image attachment.`);
    }

    const now = new Date().toISOString();
    let id =
      typeof obj.id === 'string' && obj.id.trim() && !usedIds.has(obj.id.trim())
        ? obj.id.trim()
        : `set-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    while (usedIds.has(id)) {
      id = `set-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
      image,
    });
  }

  return imported;
}

interface ServerSetAssetInfo {
  url: string;
  name: string;
  type: string;
  size: number;
}

interface ServerSetRecord {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  image: ServerSetAssetInfo | null;
}

async function getSetsEndpoint(): Promise<{ url: string; backend: 'express' | 'php' }> {
  const backend = await detectServerBackend();
  return {
    backend,
    url: backend === 'php' ? resolveRelativeUrl('api/sets.php') : '/api/sets',
  };
}

async function hydrateServerAsset(asset: ServerSetAssetInfo | null): Promise<LocalMediaFile | null> {
  if (!asset || !asset.url) return null;
  try {
    const absUrl = toAbsoluteServerUrl(asset.url);
    const res = await fetch(absUrl, { cache: 'no-store' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const mime = asset.type || blob.type || 'image/png';
    const file = new File([blob], asset.name || 'set-image', { type: mime });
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

async function hydrateServerSet(record: ServerSetRecord): Promise<SetProfile> {
  const image = await hydrateServerAsset(record.image);
  return {
    id: record.id,
    name: record.name,
    description: record.description || '',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    image,
  };
}

export async function fetchServerSets(): Promise<SetProfile[]> {
  const { url } = await getSetsEndpoint();
  const res = await fetch(url, { method: 'GET', cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof json?.error === 'string'
        ? json.error
        : `Unable to load references from server (HTTP ${res.status}).`
    );
  }
  const rows = Array.isArray(json?.sets) ? (json.sets as ServerSetRecord[]) : [];
  const hydrated = await Promise.all(rows.map((row) => hydrateServerSet(row)));
  return hydrated.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export async function saveSetToServer(profile: SetProfile): Promise<SetProfile> {
  const { url } = await getSetsEndpoint();

  const keepImage = Boolean(profile.image?.serverUrl);
  const imagePayload =
    profile.image && !keepImage
      ? {
          name: profile.image.name,
          type: profile.image.type || profile.image.file.type || 'image/png',
          dataUrl: await blobToDataUrl(profile.image.file),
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
      image: imagePayload,
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.set) {
    throw new Error(
      typeof json?.error === 'string'
        ? json.error
        : `Unable to save reference to server (HTTP ${res.status}).`
    );
  }

  const saved = json.set as ServerSetRecord;
  return {
    id: saved.id,
    name: saved.name,
    description: saved.description || '',
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
    image: profile.image
      ? {
          ...cloneLocalMedia(profile.image)!,
          serverUrl: saved.image?.url ?? profile.image.serverUrl,
        }
      : null,
  };
}

export async function deleteSetFromServer(id: string): Promise<void> {
  const { backend, url } = await getSetsEndpoint();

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
        : `Unable to delete reference from server (HTTP ${res.status}).`
    );
  }
}

export async function loadAndSyncSets(): Promise<{
  sets: SetProfile[];
  migratedCount: number;
  source: 'server' | 'local';
  error?: string;
}> {
  try {
    const serverSets = await fetchServerSets();
    const serverIds = new Set(serverSets.map((s) => s.id));
    const localLegacy = await loadSetsFromDb();

    let migratedCount = 0;
    const merged = [...serverSets];

    for (const legacy of localLegacy) {
      if (!legacy.image) {
        await deleteSetFromDb(legacy.id).catch(() => {});
        continue;
      }
      if (serverIds.has(legacy.id)) {
        await deleteSetFromDb(legacy.id).catch(() => {});
        continue;
      }
      try {
        const uploaded = await saveSetToServer(legacy);
        merged.push(uploaded);
        serverIds.add(uploaded.id);
        migratedCount += 1;
        await deleteSetFromDb(legacy.id).catch(() => {});
      } catch {
        // Leave unmigrated legacy entry for retry on next load
      }
    }

    merged.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return { sets: merged, migratedCount, source: 'server' };
  } catch (err) {
    const fallbackLocal = await loadSetsFromDb();
    return {
      sets: fallbackLocal,
      migratedCount: 0,
      source: 'local',
      error: err instanceof Error ? err.message : 'Unable to reach server reference storage.',
    };
  }
}
