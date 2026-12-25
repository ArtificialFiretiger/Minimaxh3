import type { AiProgressPayload, GenerationMedia, GenerationParams, GradioFileData } from '../types';
import { FN_INDEX } from './gradioConfig';

export interface GradioUpdateObject {
  __type__: 'update';
  value?: unknown;
}

export function isGradioUpdate(val: unknown): val is GradioUpdateObject {
  return typeof val === 'object' && val !== null && (val as { __type__?: string }).__type__ === 'update';
}

export function isFileData(val: unknown): val is GradioFileData {
  return (
    typeof val === 'object' &&
    val !== null &&
    'path' in val &&
    typeof (val as { path?: unknown }).path === 'string' &&
    !isGradioUpdate(val)
  );
}

/**
 * Gradio 5 gr.Video outputs `{ video: FileData, subtitles: FileData | null }`.
 * Unwraps that shape as well as flat FileData objects or raw server path strings.
 */
export function extractVideoFileData(val: unknown): GradioFileData | null {
  if (!val || isGradioUpdate(val)) return null;
  if (typeof val === 'string' && val.trim()) {
    return { path: val.trim() };
  }
  if (isFileData(val)) {
    return val;
  }
  if (typeof val === 'object' && 'video' in val) {
    const inner = (val as { video?: unknown }).video;
    if (isFileData(inner)) return inner;
    if (typeof inner === 'string' && inner.trim()) {
      return { path: inner.trim() };
    }
  }
  return null;
}

/**
 * Normalizes a user-supplied URL (e.g. "https://xyz.trycloudflare.com/?view=api")
 * into a clean Gradio API base origin without trailing slash or query string.
 */
export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return trimmed.replace(/[?#].*$/, '').replace(/\/+$/, '');
  }
}

export function createSessionHash(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 11; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function resolveMediaUrl(baseUrl: string, file: GradioFileData | null | undefined): string | null {
  if (!file) return null;
  if (file.url && /^https?:\/\//i.test(file.url)) {
    return file.url;
  }
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!cleanBase || !file.path) return null;
  return `${cleanBase}/gradio_api/file=${encodeURI(file.path)}`;
}

/** Direct FastAPI route in run_h3.py returning the newest MP4 without Gradio caching */
export function getDirectVideoUrl(baseUrl: string, cacheBust?: string | number): string | null {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!cleanBase) return null;
  const suffix = cacheBust !== undefined ? `?t=${encodeURIComponent(String(cacheBust))}` : '';
  return `${cleanBase}/aiq_video${suffix}`;
}

/** FastAPI route in run_h3.py returning live fractional progress JSON */
export async function fetchAiProgress(baseUrl: string): Promise<AiProgressPayload | null> {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!cleanBase) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${cleanBase}/aiq_progress`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (typeof json !== 'object' || json === null || !('active' in json)) return null;
    return json as AiProgressPayload;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function formatFetchError(err: unknown, baseUrl: string): string {
  if (err instanceof TypeError && /fetch|network/i.test(err.message)) {
    return `Cannot reach ${baseUrl}. The Cloudflare tunnel may be offline, restarting, or blocking cross-origin requests.`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected network error while contacting the Gradio API.';
}

async function postPredict(
  baseUrl: string,
  fnIndex: number,
  data: unknown[],
  sessionHash: string,
  timeoutMs = 30000
): Promise<{ data: unknown[]; duration?: number; is_generating?: boolean }> {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${cleanBase}/gradio_api/run/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data,
        fn_index: fnIndex,
        session_hash: sessionHash,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      let detail = '';
      try {
        const text = await res.text();
        detail = text.slice(0, 220);
      } catch {
        // ignore body read failure
      }
      if (res.status === 502 || res.status === 503 || res.status === 530) {
        throw new Error(`Tunnel unavailable (HTTP ${res.status}). Check that the backend notebook is still running.`);
      }
      throw new Error(`Gradio API returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }

    const json = await res.json();
    if (!Array.isArray(json.data)) {
      throw new Error('Unexpected response format from Gradio /run/predict.');
    }
    return json;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)} s.`);
    }
    throw new Error(formatFetchError(err, cleanBase));
  } finally {
    window.clearTimeout(timer);
  }
}

export async function checkConnection(baseUrl: string): Promise<{
  latencyMs: number;
  endpointCount: number;
  endpoints: string[];
}> {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!cleanBase) {
    throw new Error('Enter a valid Gradio server URL.');
  }

  const start = performance.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(`${cleanBase}/gradio_api/info`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from /gradio_api/info`);
    }
    const info = await res.json();
    const endpoints = Object.keys(info?.named_endpoints || {});
    return {
      latencyMs: Math.round(performance.now() - start),
      endpointCount: endpoints.length,
      endpoints,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Connection check timed out after 12 s.');
    }
    throw new Error(formatFetchError(err, cleanBase));
  } finally {
    window.clearTimeout(timer);
  }
}

export async function uploadGradioFile(baseUrl: string, file: File): Promise<GradioFileData> {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const form = new FormData();
  form.append('files', file);

  try {
    const res = await fetch(`${cleanBase}/gradio_api/upload`, {
      method: 'POST',
      body: form,
    });

    if (!res.ok) {
      throw new Error(`File upload failed (HTTP ${res.status}) for ${file.name}.`);
    }

    const paths = (await res.json()) as string[];
    const serverPath = Array.isArray(paths) ? paths[0] : null;
    if (!serverPath) {
      throw new Error(`Server did not return a path for ${file.name}.`);
    }

    return {
      path: serverPath,
      url: `${cleanBase}/gradio_api/file=${encodeURI(serverPath)}`,
      orig_name: file.name,
      size: file.size,
      mime_type: file.type || null,
      is_stream: false,
      meta: { _type: 'gradio.FileData' },
    };
  } catch (err) {
    throw new Error(formatFetchError(err, cleanBase));
  }
}

export async function fetchLoraInfo(
  baseUrl: string,
  slot: 1 | 2,
  choice: string,
  sessionHash: string
): Promise<{ strength: number | null; info: string }> {
  const fnIndex = slot === 1 ? FN_INDEX.loraInfo1 : FN_INDEX.loraInfo2;
  const res = await postPredict(baseUrl, fnIndex, [choice], sessionHash, 15000);
  const strengthRaw = res.data[0];
  const infoRaw = res.data[1];

  let strength: number | null = null;
  if (isGradioUpdate(strengthRaw) && typeof strengthRaw.value === 'number') {
    strength = strengthRaw.value;
  } else if (typeof strengthRaw === 'number') {
    strength = strengthRaw;
  }

  return {
    strength,
    info: typeof infoRaw === 'string' ? infoRaw : '',
  };
}

/**
 * Uploads any attached media files and submits the exact 36-element array
 * matching dependencies[id=3] (/start_generation).
 */
export async function startGeneration(
  baseUrl: string,
  sessionHash: string,
  params: GenerationParams,
  media: GenerationMedia,
  onUploadProgress?: (message: string) => void
): Promise<{ video: GradioFileData | null; status: string }> {
  const uploadIfPresent = async (
    item: GenerationMedia['startFrame'],
    label: string
  ): Promise<GradioFileData | null> => {
    if (!item) return null;
    onUploadProgress?.(`Uploading ${label} (${item.name})...`);
    return uploadGradioFile(baseUrl, item.file);
  };

  // Deduplicate identical File references (e.g. 360° Orbit uses same image for start & end)
  const uploadedCache = new Map<File, GradioFileData>();
  const uploadCached = async (item: GenerationMedia['startFrame'], label: string): Promise<GradioFileData | null> => {
    if (!item) return null;
    const cached = uploadedCache.get(item.file);
    if (cached) return cached;
    const uploaded = await uploadIfPresent(item, label);
    if (uploaded) uploadedCache.set(item.file, uploaded);
    return uploaded;
  };

  const startFrame = await uploadCached(media.startFrame, 'start frame');
  const endFrame = await uploadCached(media.endFrame, 'end frame');
  const customLoraFile = await uploadCached(media.customLoraFile, 'custom LoRA');

  const references: Array<GradioFileData | null> = [];
  for (let i = 0; i < 9; i++) {
    references.push(await uploadCached(media.references[i] ?? null, `reference ${i + 1}`));
  }

  const voices: Array<GradioFileData | null> = [];
  for (let i = 0; i < 3; i++) {
    voices.push(await uploadCached(media.voices[i] ?? null, `voice ${i + 1}`));
  }

  const effectivePrompt = (params.finalPrompt || '').trim() || params.scene;

  const payload: unknown[] = [
    effectivePrompt, // 0: comp 6
    params.spokenLine, // 1: comp 8
    params.language, // 2: comp 9
    params.soundEffects, // 3: comp 12
    params.backgroundMusic, // 4: comp 13
    startFrame, // 5: comp 29
    endFrame, // 6: comp 30
    params.referenceLabels, // 7: comp 45
    params.resolution, // 8: comp 18
    params.aspectRatio, // 9: comp 19
    params.duration, // 10: comp 21
    params.qualityPreset, // 11: comp 23
    params.sampler, // 12: comp 73
    params.flowShift, // 13: comp 74
    params.seed, // 14: comp 24
    params.lora1, // 15: comp 54
    params.lora1Strength, // 16: comp 55
    params.lora2, // 17: comp 59
    params.lora2Strength, // 18: comp 60
    params.customLoraUrl, // 19: comp 64
    customLoraFile, // 20: comp 65
    params.customLoraStrength, // 21: comp 66
    params.autoTriggerWords, // 22: comp 69
    params.customSteps, // 23: comp 75
    ...references, // 24..32: comp 34..44
    ...voices, // 33..35: comp 47..49
  ];

  onUploadProgress?.('Submitting job to /start_generation...');
  const res = await postPredict(baseUrl, FN_INDEX.startGeneration, payload, sessionHash, 60000);

  const videoRaw = res.data[0];
  const statusRaw = res.data[1];

  return {
    video: extractVideoFileData(videoRaw),
    status: typeof statusRaw === 'string' ? statusRaw : '',
  };
}

export async function pollJob(
  baseUrl: string,
  sessionHash: string,
  currentState: unknown
): Promise<{
  video: GradioFileData | null;
  videoChanged: boolean;
  status: string | null;
  statusChanged: boolean;
  nextState: unknown;
}> {
  const res = await postPredict(baseUrl, FN_INDEX.pollJob, [currentState], sessionHash, 15000);
  const videoRaw = res.data[0];
  const statusRaw = res.data[1];
  const nextState = res.data.length > 2 ? res.data[2] : currentState;

  const videoChanged = !isGradioUpdate(videoRaw);
  const statusChanged = !isGradioUpdate(statusRaw);

  const video = videoChanged ? extractVideoFileData(videoRaw) : null;
  const status = statusChanged && typeof statusRaw === 'string' ? statusRaw : null;

  return {
    video,
    videoChanged,
    status,
    statusChanged,
    nextState,
  };
}

export async function stopGeneration(baseUrl: string, sessionHash: string): Promise<{ status: string }> {
  const res = await postPredict(baseUrl, FN_INDEX.stopGeneration, [], sessionHash, 15000);
  const statusRaw = res.data[0];
  return {
    status: typeof statusRaw === 'string' ? statusRaw : 'Stop requested.',
  };
}

export async function loadLatestVideo(
  baseUrl: string,
  sessionHash: string
): Promise<{ video: GradioFileData | null; status: string }> {
  const res = await postPredict(baseUrl, FN_INDEX.loadLatestVideo, [], sessionHash, 20000);
  const videoRaw = res.data[0];
  const statusRaw = res.data[1];
  return {
    video: extractVideoFileData(videoRaw),
    status: typeof statusRaw === 'string' ? statusRaw : '',
  };
}

export function buildCurlSnippet(baseUrl: string, params: GenerationParams): string {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const effectivePrompt = (params.finalPrompt || '').trim() || params.scene;
  const payload = {
    fn_index: FN_INDEX.startGeneration,
    session_hash: 'h3studio_cli',
    data: [
      effectivePrompt,
      params.spokenLine,
      params.language,
      params.soundEffects,
      params.backgroundMusic,
      null,
      null,
      params.referenceLabels,
      params.resolution,
      params.aspectRatio,
      params.duration,
      params.qualityPreset,
      params.sampler,
      params.flowShift,
      params.seed,
      params.lora1,
      params.lora1Strength,
      params.lora2,
      params.lora2Strength,
      params.customLoraUrl,
      null,
      params.customLoraStrength,
      params.autoTriggerWords,
      params.customSteps,
      null, null, null, null, null, null, null, null, null,
      null, null, null,
    ],
  };

  const json = JSON.stringify(payload, null, 2).replace(/'/g, "'\\''");
  return `curl -X POST "${cleanBase}/gradio_api/run/predict" \\
  -H "Content-Type: application/json" \\
  -d '${json}'`;
}

export function inferStatusFromMessage(message: string): 'running' | 'completed' | 'stopped' | 'error' | null {
  const trimmed = message.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (trimmed.startsWith('❌') || lower.includes('gpu error') || lower.includes('out of gpu memory') || lower.includes('failed') || lower.includes('traceback')) {
    return 'error';
  }
  if (lower.includes('stopping after the current step')) {
    return 'running';
  }
  if (lower.includes('generation stopped') || lower.includes('stopped.') || lower.includes('cancelled') || lower.includes('canceled') || lower.includes('aborted')) {
    return 'stopped';
  }
  if (trimmed.startsWith('✅') || trimmed.startsWith('📁') || lower.includes('done in ') || lower.includes('loaded latest video')) {
    return 'completed';
  }
  if (
    trimmed.startsWith('🚀') ||
    trimmed.startsWith('⏳') ||
    lower.includes('generation started') ||
    lower.includes('already being generated') ||
    lower.includes('working') ||
    lower.includes('starting') ||
    lower.includes('encoding') ||
    lower.includes('denoising') ||
    lower.includes('saving mp4')
  ) {
    return 'running';
  }
  return null;
}

export function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatRelativeTime(iso: string): string {
  const deltaSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (deltaSec < 10) return 'just now';
  if (deltaSec < 60) return `${deltaSec}s ago`;
  const deltaMin = Math.floor(deltaSec / 60);
  if (deltaMin < 60) return `${deltaMin}m ago`;
  const deltaHr = Math.floor(deltaMin / 60);
  if (deltaHr < 24) return `${deltaHr}h ago`;
  return new Date(iso).toLocaleDateString();
}
