import type { GenerationMedia, LocalMediaFile } from '../types';

const DB_NAME = 'h3studio_job_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'job_media';
const MAX_STORED_JOBS = 30;

interface StoredMediaBlob {
  blob: Blob;
  name: string;
  type: string;
}

interface StoredJobMediaRow {
  jobId: string;
  savedAt: number;
  startFrame: StoredMediaBlob | null;
  endFrame: StoredMediaBlob | null;
  references: Array<StoredMediaBlob | null>;
  voices: Array<StoredMediaBlob | null>;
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
        db.createObjectStore(STORE_NAME, { keyPath: 'jobId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open job media database.'));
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

function fromStoredMedia(stored: StoredMediaBlob | null, fallbackName: string): LocalMediaFile | null {
  if (!stored || !stored.blob) return null;
  const file =
    stored.blob instanceof File
      ? stored.blob
      : new File([stored.blob], stored.name || fallbackName, {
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

export function hasRemixableMedia(media: GenerationMedia | null | undefined): boolean {
  if (!media) return false;
  return Boolean(
    media.startFrame ||
      media.endFrame ||
      media.references.some(Boolean) ||
      media.voices.some(Boolean)
  );
}

export function cloneMediaWithFreshUrls(media: GenerationMedia): GenerationMedia {
  const cloneOne = (item: LocalMediaFile | null): LocalMediaFile | null => {
    if (!item) return null;
    return {
      file: item.file,
      previewUrl: URL.createObjectURL(item.file),
      name: item.name,
      size: item.size,
      type: item.type,
      ...(item.serverUrl ? { serverUrl: item.serverUrl } : {}),
    };
  };

  return {
    startFrame: cloneOne(media.startFrame),
    endFrame: cloneOne(media.endFrame),
    references: Array.from({ length: 9 }, (_, i) => cloneOne(media.references[i] ?? null)),
    voices: Array.from({ length: 3 }, (_, i) => cloneOne(media.voices[i] ?? null)),
    customLoraFile: cloneOne(media.customLoraFile),
  };
}

export async function saveJobMediaToDb(jobId: string, media: GenerationMedia): Promise<void> {
  if (!jobId || !hasRemixableMedia(media)) return;
  try {
    const db = await openDatabase();
    const row: StoredJobMediaRow = {
      jobId,
      savedAt: Date.now(),
      startFrame: toStoredMedia(media.startFrame),
      endFrame: toStoredMedia(media.endFrame),
      references: Array.from({ length: 9 }, (_, i) => toStoredMedia(media.references[i] ?? null)),
      voices: Array.from({ length: 3 }, (_, i) => toStoredMedia(media.voices[i] ?? null)),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to save job media.'));
    });

    // Best-effort prune to keep browser storage bounded
    const allRows = await new Promise<StoredJobMediaRow[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredJobMediaRow[] | undefined) || []);
      req.onerror = () => resolve([]);
    });
    if (allRows.length > MAX_STORED_JOBS) {
      allRows.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
      const expired = allRows.slice(MAX_STORED_JOBS);
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const r of expired) store.delete(r.jobId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch {
    // Non-fatal fallback; server archive and in-memory map may still hold media
  }
}

export async function loadJobMediaFromDb(jobId: string): Promise<GenerationMedia | null> {
  if (!jobId) return null;
  try {
    const db = await openDatabase();
    const row = await new Promise<StoredJobMediaRow | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(jobId);
      req.onsuccess = () => resolve(req.result as StoredJobMediaRow | undefined);
      req.onerror = () => reject(req.error || new Error('Failed to load job media.'));
    });
    if (!row) return null;
    return {
      startFrame: fromStoredMedia(row.startFrame, 'start-frame.png'),
      endFrame: fromStoredMedia(row.endFrame, 'end-frame.png'),
      references: Array.from({ length: 9 }, (_, i) =>
        fromStoredMedia(row.references?.[i] ?? null, `reference-${i + 1}.png`)
      ),
      voices: Array.from({ length: 3 }, (_, i) =>
        fromStoredMedia(row.voices?.[i] ?? null, `voice-${i + 1}.wav`)
      ),
      customLoraFile: null,
    };
  } catch {
    return null;
  }
}

export async function deleteJobMediaFromDb(jobId: string): Promise<void> {
  if (!jobId) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(jobId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export async function clearJobMediaDb(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
