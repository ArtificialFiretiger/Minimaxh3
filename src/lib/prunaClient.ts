import type {
  GenerationMedia,
  GenerationParams,
  LocalMediaFile,
  PrunaModelChoice,
} from '../types';
import { buildH3FinalPrompt } from './h3PromptBuilder';
import { normalizePrunaAudioMime, preparePrunaVoiceClips } from './prunaAudio';
import { detectServerBackend, resolveRelativeUrl, type ServerVideoBackend } from './serverVideos';

export type ResolvedPrunaModel = 'p-video-2-pro' | 'p-video-2-pro-reference' | 'p-video-2';

const STRUCTURED_H3_RE =
  /(integrated_multimodal_description:|detailed_description:|subject_definitions:)/;

const PRUNA_MAX_IMAGES = 9;
const PRUNA_MAX_AUDIOS = 3;
const PRUNA_MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MiB
const PRUNA_MAX_AUDIO_BYTES = 45 * 1024 * 1024; // 45 MiB proxy cap (Pruna allows 50 MiB)

export interface PrunaModelResolution {
  model: ResolvedPrunaModel;
  autoSwitched: boolean;
  reason: string | null;
}

export interface PrunaPromptResolution {
  prompt: string;
  mode: 'structured' | 'rebuilt' | 'wrapped';
  warnings: string[];
}

export interface PrunaUploadResult {
  id: string;
  url: string;
}

export interface PrunaHealthResult {
  ok: boolean;
  configured: boolean;
  latencyMs: number;
  status?: number;
}

export interface PrunaStartResult {
  predictionId: string;
  model: ResolvedPrunaModel;
  status: string;
  generationUrl: string | null;
  playbackUrl: string | null;
  uploadedImages: number;
  uploadedAudios: number;
  promptMode: PrunaPromptResolution['mode'];
  inputKeys: string[];
  dryRun?: boolean;
}

export interface PrunaDebugTrace {
  curl: string;
  status: number;
  latencyMs: number;
  response: string;
  note?: string;
}

export interface PrunaDebugOptions {
  debug?: boolean;
  onDebugLog?: (message: string) => void;
}

export interface PrunaPollResult {
  predictionId: string;
  status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled' | 'unknown';
  generationUrl: string | null;
  playbackUrl: string | null;
  errorMessage: string | null;
}

function formatPrunaDebugLog(label: string, json: Record<string, unknown>): string | null {
  const raw = json._debug;
  if (!raw || typeof raw !== 'object') return null;
  const trace = raw as Partial<PrunaDebugTrace>;
  if (typeof trace.curl !== 'string' || !trace.curl.trim()) return null;
  const status = typeof trace.status === 'number' ? trace.status : 0;
  const isDryRun = json.dryRun === true || json.status === 'dry_run';
  const latencyMs = typeof trace.latencyMs === 'number' && trace.latencyMs > 0 ? `${trace.latencyMs}ms` : '';
  const metaParts = [
    label,
    isDryRun ? 'DRY RUN — NOT SENT' : status > 0 ? `HTTP ${status}` : 'network error',
    latencyMs,
  ].filter(Boolean);
  const lines = [`[${metaParts.join(' · ')}]`];
  if (typeof trace.note === 'string' && trace.note.trim()) {
    lines.push(`# ${trace.note.trim()}`);
  }
  lines.push(trace.curl.trim());
  if (typeof trace.response === 'string' && trace.response.trim()) {
    lines.push(`# Response:\n${trace.response.trim()}`);
  }
  return lines.join('\n');
}

function formatDeliveryCurlLog(generationUrl: string): string {
  const escaped = generationUrl.replace(/'/g, "'\\''");
  return [
    `[Pruna Delivery GET]`,
    `curl -L -X GET '${escaped}' \\`,
    `  -H 'apikey: $PRUNA_API_KEY' \\`,
    `  -o output.mp4`,
  ].join('\n');
}

export function extractPrunaErrorMessage(
  json: Record<string, unknown> | null | undefined,
  fallback: string
): string {
  if (!json || typeof json !== 'object') return fallback;

  if (typeof json.error === 'string' && json.error.trim()) {
    return json.error.trim();
  }
  if (json.error && typeof json.error === 'object') {
    const errObj = json.error as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message.trim();
    }
  }
  if (typeof json.message === 'string' && json.message.trim()) {
    return json.message.trim();
  }
  if (typeof json.detail === 'string' && json.detail.trim()) {
    return json.detail.trim();
  }
  if (Array.isArray(json.detail) && json.detail.length > 0) {
    const parts = json.detail
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const loc = Array.isArray(rec.loc) ? rec.loc.join('.') : '';
          const msg = typeof rec.msg === 'string' ? rec.msg : JSON.stringify(rec);
          return loc ? `${loc}: ${msg}` : msg;
        }
        return '';
      })
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.join('; ');
    }
  }
  if (typeof json.raw === 'string' && json.raw.trim()) {
    return json.raw.trim().slice(0, 300);
  }
  return fallback;
}

export function resolvePrunaModelSelection(
  choice: PrunaModelChoice,
  media: GenerationMedia
): PrunaModelResolution {
  const hasRefs = media.references.some(Boolean);
  const hasVoices = media.voices.some(Boolean);
  const hasStart = Boolean(media.startFrame);

  if (choice === 'auto') {
    if (hasRefs || (hasVoices && hasStart)) {
      return {
        model: 'p-video-2-pro-reference',
        autoSwitched: false,
        reason: null,
      };
    }
    if (hasVoices && !hasRefs && !hasStart) {
      return {
        model: 'p-video-2-pro-reference',
        autoSwitched: false,
        reason: 'Voice references require at least one reference image or start frame.',
      };
    }
    return { model: 'p-video-2-pro', autoSwitched: false, reason: null };
  }

  // Never silently drop attached reference images or voice clips when user selected a non-reference model
  if (choice !== 'p-video-2-pro-reference' && (hasRefs || hasVoices)) {
    return {
      model: 'p-video-2-pro-reference',
      autoSwitched: true,
      reason: `Switched from ${choice} to p-video-2-pro-reference so attached reference images and voice clips are uploaded.`,
    };
  }

  return { model: choice, autoSwitched: false, reason: null };
}

export function resolvePrunaModel(
  choice: PrunaModelChoice,
  media: GenerationMedia
): ResolvedPrunaModel {
  return resolvePrunaModelSelection(choice, media).model;
}

/**
 * Guarantees that prompts sent to Pruna AI always follow MiniMax H3 structure
 * and warns if manually edited prompts omit tags for attached references/voices.
 */
export function ensurePrunaH3Prompt(
  params: GenerationParams,
  media: GenerationMedia
): PrunaPromptResolution {
  const rawFinal = (params.finalPrompt || '').trim();
  const warnings: string[] = [];

  let prompt = '';
  let mode: PrunaPromptResolution['mode'] = 'rebuilt';

  if (!rawFinal) {
    prompt = buildH3FinalPrompt(params, media).trim();
    mode = 'rebuilt';
  } else if (STRUCTURED_H3_RE.test(rawFinal)) {
    prompt = rawFinal;
    mode = 'structured';
  } else {
    prompt = buildH3FinalPrompt({ ...params, scene: rawFinal }, media).trim();
    mode = 'wrapped';
  }

  const refCount = media.references.filter(Boolean).length;
  const voiceCount = media.voices.filter(Boolean).length;
  if (mode === 'structured') {
    if (refCount > 0 && !/<Picture\s+\d+>/i.test(prompt) && !/<Subject\s+\d+>/i.test(prompt)) {
      warnings.push(
        `Manual Final Prompt does not mention <Picture N> or <Subject N> for your ${refCount} reference image(s). Click Rebuild to bind them.`
      );
    }
    if (voiceCount > 0 && !/<Audio\s+\d+>/i.test(prompt)) {
      warnings.push(
        `Manual Final Prompt does not mention <Audio N> for your ${voiceCount} voice clip(s). Click Rebuild to bind voice timbre.`
      );
    }
  }

  const hasScriptedDialogue =
    params.dialogueLines.some((l) => l.text.trim().length > 0) ||
    Boolean(params.spokenLine.trim()) ||
    /<d>[\s\S]*?<\/d>/i.test(prompt);
  if (voiceCount > 0 && !hasScriptedDialogue) {
    warnings.push(
      'Voice audio is attached without any dialogue lines, so H3 marks it as a silent reference. Add dialogue lines in the Dialogue Editor to hear the referenced voice.'
    );
  }

  const nonEmptyTurns = params.dialogueLines.filter((l) => l.text.trim().length > 0);
  const targetSec = parseFloat(params.duration) || 5;
  if (nonEmptyTurns.length >= 2 && targetSec < 8) {
    warnings.push(
      `${nonEmptyTurns.length} dialogue lines in a ${targetSec}s clip may cut off the 2nd speaker. Consider 8s–12s so both voices finish cleanly.`
    );
  }

  return { prompt, mode, warnings };
}

export function mapPrunaResolution(
  resolution: string,
  model: ResolvedPrunaModel
): '480p' | '720p' | '768p' | '1080p' {
  const num = parseInt(resolution, 10) || 480;
  if (model === 'p-video-2') {
    return num >= 1080 ? '1080p' : '720p';
  }
  if (num >= 1080) return '1080p';
  if (num >= 540) return '768p';
  return '480p';
}

export function mapPrunaDuration(duration: string, model: ResolvedPrunaModel): number {
  if (duration === '1 f') return 5;
  const parsed = parseFloat(duration);
  if (!Number.isFinite(parsed)) return 5;
  const maxSec = model === 'p-video-2' ? 20 : 15;
  const minSec = model === 'p-video-2' ? 1 : 5;
  return Math.max(minSec, Math.min(maxSec, Math.round(parsed)));
}

export function mapPrunaAspectRatio(
  aspectRatio: string,
  model: ResolvedPrunaModel
): string | undefined {
  if (aspectRatio.startsWith('16:9')) return '16:9';
  if (aspectRatio.startsWith('9:16')) return '9:16';
  if (aspectRatio.startsWith('1:1')) return '1:1';
  if (aspectRatio.startsWith('4:3')) return '4:3';
  if (aspectRatio.startsWith('3:4')) return '3:4';
  if (aspectRatio.startsWith('21:9')) return '16:9';
  // On p-video-2-pro and p-video-2, omit aspect_ratio for "Auto (match image)"
  // so Pruna uses its native default or matches input image instead of rejecting "adaptive".
  return model === 'p-video-2-pro-reference' ? 'adaptive' : undefined;
}

export function mapPrunaMode(
  qualityPreset: string,
  model: ResolvedPrunaModel
): 'speed' | 'cost' | 'quality' {
  const lower = qualityPreset.toLowerCase();
  if (lower.includes('quality')) {
    // p-video-2-pro-reference only supports 'speed' and 'cost'
    return model === 'p-video-2-pro-reference' ? 'speed' : 'quality';
  }
  if (lower.includes('balanced')) return 'cost';
  return 'speed';
}

export function getPrunaDeliveryProxyUrl(
  generationUrl: string,
  backend: ServerVideoBackend
): string {
  if (!generationUrl) return '';
  if (backend === 'php') {
    return `${resolveRelativeUrl('api/pruna.php')}?action=delivery&url=${encodeURIComponent(
      generationUrl
    )}`;
  }
  return `/api/pruna/delivery?url=${encodeURIComponent(generationUrl)}`;
}

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`Unable to read "${file.name}".`));
      }
    };
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function validatePrunaAssetSize(media: LocalMediaFile, kind: 'image' | 'audio'): void {
  const bytes = media.size || media.file.size;
  if (bytes <= 0) {
    throw new Error(`Attached ${kind} "${media.name}" is empty and cannot be uploaded.`);
  }
  if (kind === 'image' && bytes > PRUNA_MAX_IMAGE_BYTES) {
    const mb = (bytes / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Image "${media.name}" is ${mb} MB, which exceeds Pruna's 20 MB per-image limit.`
    );
  }
  if (kind === 'audio' && bytes > PRUNA_MAX_AUDIO_BYTES) {
    const mb = (bytes / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Audio "${media.name}" is ${mb} MB, which exceeds the 45 MB upload proxy limit.`
    );
  }
}

export function buildPrunaPredictionInput(
  params: GenerationParams,
  prompt: string,
  model: ResolvedPrunaModel,
  assets: {
    startFrameUrl: string | null;
    endFrameUrl: string | null;
    refUrls: string[];
    voiceUrls: string[];
  }
): Record<string, unknown> {
  const input: Record<string, unknown> = {
    prompt,
    resolution: mapPrunaResolution(params.resolution, model),
    duration: mapPrunaDuration(params.duration, model),
  };

  const mappedAspect = mapPrunaAspectRatio(params.aspectRatio, model);
  if (mappedAspect) {
    input.aspect_ratio = mappedAspect;
  }

  if (model === 'p-video-2') {
    input.draft = params.qualityPreset.toLowerCase().includes('fast');
  } else {
    input.mode = mapPrunaMode(params.qualityPreset, model);
    input.prompt_upsampler = 'off';
  }

  if (params.seed >= 0) {
    input.seed = Math.trunc(params.seed);
  }

  if (model === 'p-video-2-pro-reference') {
    if (assets.refUrls.length > 0) {
      input.image = assets.refUrls;
      if (assets.startFrameUrl) {
        input.first_frame_image = assets.startFrameUrl;
      }
    } else if (assets.startFrameUrl) {
      // Pass single start frame in `image` instead of `first_frame_image`
      // so Pruna keeps `prompt_upsampler: 'off'` and preserves the H3 prompt verbatim.
      input.image = [assets.startFrameUrl];
    }
    if (assets.endFrameUrl) {
      input.last_frame_image = assets.endFrameUrl;
    }
    if (assets.voiceUrls.length > 0) {
      // Keep `keep_audio` omitted/false so H3 treats clips as voice-timbre references
      // and speaks only the scripted <d> dialogue lines.
      input.audio = assets.voiceUrls;
    }
  } else {
    if (assets.startFrameUrl) {
      input.image = assets.startFrameUrl;
    }
    if (assets.endFrameUrl && model === 'p-video-2-pro') {
      input.last_frame_image = assets.endFrameUrl;
    }
  }

  return input;
}

export async function checkPrunaConnection(
  options?: PrunaDebugOptions
): Promise<PrunaHealthResult> {
  const debug = Boolean(options?.debug);
  const backend = await detectServerBackend();
  const baseEndpoint =
    backend === 'php' ? `${resolveRelativeUrl('api/pruna.php')}?action=health` : '/api/pruna/health';
  const endpoint = debug
    ? `${baseEndpoint}${baseEndpoint.includes('?') ? '&' : '?'}debug=1`
    : baseEndpoint;
  const startedAt = Date.now();
  const res = await fetch(endpoint, { method: 'GET', cache: 'no-store' });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (debug && options?.onDebugLog) {
    const formatted = formatPrunaDebugLog('Pruna Health', json);
    if (formatted) options.onDebugLog(formatted);
  }
  const latencyMs =
    typeof json.latencyMs === 'number' ? json.latencyMs : Date.now() - startedAt;

  if (!res.ok || !json.ok) {
    throw new Error(
      extractPrunaErrorMessage(json, `Pruna endpoint check failed (HTTP ${res.status}).`)
    );
  }

  return {
    ok: true,
    configured: Boolean(json.configured),
    latencyMs,
    status: typeof json.status === 'number' ? json.status : 200,
  };
}

export async function uploadPrunaMediaFile(
  media: LocalMediaFile,
  backend: ServerVideoBackend,
  options?: PrunaDebugOptions & { label?: string }
): Promise<PrunaUploadResult> {
  const debug = Boolean(options?.debug);
  const dataUrl = await fileToDataUrl(media.file);
  const endpoint =
    backend === 'php' ? resolveRelativeUrl('api/pruna.php') : '/api/pruna/files';
  const normalizedType = media.type.toLowerCase().startsWith('audio/')
    ? normalizePrunaAudioMime(media.type, media.name)
    : media.type;
  const payload =
    backend === 'php'
      ? { action: 'files', name: media.name, type: normalizedType, dataUrl, ...(debug ? { debug: true } : {}) }
      : { name: media.name, type: normalizedType, dataUrl, ...(debug ? { debug: true } : {}) };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (debug && options?.onDebugLog) {
    const formatted = formatPrunaDebugLog(
      options.label ? `Pruna Upload · ${options.label}` : `Pruna Upload · ${media.name}`,
      json
    );
    if (formatted) options.onDebugLog(formatted);
  }
  const fileUrl = typeof json.url === 'string' ? json.url.trim() : '';
  const fileId = typeof json.id === 'string' ? json.id.trim() : '';
  if (!res.ok || !fileUrl || !fileUrl.startsWith('https://api.pruna.ai/')) {
    throw new Error(
      extractPrunaErrorMessage(
        json,
        `Pruna media upload failed for ${media.name} (HTTP ${res.status}).`
      )
    );
  }
  return { id: fileId || fileUrl.split('/').pop() || 'file', url: fileUrl };
}

export async function startPrunaGeneration(
  params: GenerationParams,
  media: GenerationMedia,
  modelChoice: PrunaModelChoice,
  onStage?: (msg: string) => void,
  debugOptions?: PrunaDebugOptions
): Promise<PrunaStartResult> {
  const debug = Boolean(debugOptions?.debug);
  const onDebugLog = debugOptions?.onDebugLog;
  const backend = await detectServerBackend();
  const selection = resolvePrunaModelSelection(modelChoice, media);
  const model = selection.model;

  if (selection.autoSwitched && selection.reason) {
    onStage?.(selection.reason);
  }

  const promptRes = ensurePrunaH3Prompt(params, media);
  if (!promptRes.prompt) {
    throw new Error('Prompt is required for Pruna generation.');
  }
  if (promptRes.mode === 'wrapped') {
    onStage?.('Formatted prompt into MiniMax H3 structure for Pruna.');
  }
  for (const warning of promptRes.warnings) {
    onStage?.(`Warning: ${warning}`);
  }

  const activeRefs = media.references.filter((item): item is LocalMediaFile => Boolean(item));
  const activeVoices = media.voices.filter((item): item is LocalMediaFile => Boolean(item));

  if (model === 'p-video-2-pro-reference') {
    const totalImages =
      activeRefs.length + (media.startFrame ? 1 : 0) + (media.endFrame ? 1 : 0);
    if (activeRefs.length === 0 && !media.startFrame) {
      throw new Error(
        activeVoices.length > 0
          ? 'Pruna p-video-2-pro-reference requires at least one reference image or start frame alongside voice audio.'
          : 'p-video-2-pro-reference requires at least one reference image or start frame.'
      );
    }
    if (totalImages > PRUNA_MAX_IMAGES) {
      throw new Error(
        `Pruna p-video-2-pro-reference accepts up to ${PRUNA_MAX_IMAGES} images total (including start/end frames), but ${totalImages} are attached.`
      );
    }
    if (activeVoices.length > PRUNA_MAX_AUDIOS) {
      throw new Error(
        `Pruna p-video-2-pro-reference accepts up to ${PRUNA_MAX_AUDIOS} audio clips, but ${activeVoices.length} are attached.`
      );
    }
    if ((media.startFrame && activeRefs.length > 0) || media.endFrame) {
      onStage?.(
        'Note: Start/end keyframes cause Pruna to run its turbo prompt upsampler even with prompt_upsampler=off. Remove keyframes for strict verbatim H3 prompt + dialogue.'
      );
    }
  }

  // Validate file sizes up front before starting uploads
  if (media.startFrame) validatePrunaAssetSize(media.startFrame, 'image');
  if (media.endFrame && model !== 'p-video-2') validatePrunaAssetSize(media.endFrame, 'image');
  if (model === 'p-video-2-pro-reference') {
    activeRefs.forEach((f) => validatePrunaAssetSize(f, 'image'));
    activeVoices.forEach((f) => validatePrunaAssetSize(f, 'audio'));
  }

  let startFrameUrl: string | null = null;
  let endFrameUrl: string | null = null;
  const refUrls: string[] = [];
  const voiceUrls: string[] = [];

  if (media.startFrame) {
    onStage?.(`Uploading start frame (${media.startFrame.name}) to Pruna...`);
    const uploaded = await uploadPrunaMediaFile(media.startFrame, backend, {
      debug,
      onDebugLog,
      label: `Start frame (${media.startFrame.name})`,
    });
    startFrameUrl = uploaded.url;
    onStage?.(`Uploaded start frame (${media.startFrame.name}) → file ${uploaded.id}`);
  }
  if (media.endFrame && model !== 'p-video-2') {
    onStage?.(`Uploading end frame (${media.endFrame.name}) to Pruna...`);
    const uploaded = await uploadPrunaMediaFile(media.endFrame, backend, {
      debug,
      onDebugLog,
      label: `End frame (${media.endFrame.name})`,
    });
    endFrameUrl = uploaded.url;
    onStage?.(`Uploaded end frame (${media.endFrame.name}) → file ${uploaded.id}`);
  }

  if (model === 'p-video-2-pro-reference') {
    for (let i = 0; i < media.references.length; i++) {
      const refFile = media.references[i];
      if (!refFile) continue;
      onStage?.(`Uploading Ref ${i + 1} (${refFile.name}) to Pruna...`);
      const uploaded = await uploadPrunaMediaFile(refFile, backend, {
        debug,
        onDebugLog,
        label: `Ref ${i + 1} (${refFile.name})`,
      });
      refUrls.push(uploaded.url);
      onStage?.(`Uploaded Ref ${i + 1} (${refFile.name}) → file ${uploaded.id}`);
    }
    const voiceEntries: Array<{ slot: number; media: LocalMediaFile }> = [];
    for (let i = 0; i < media.voices.length; i++) {
      const voiceFile = media.voices[i];
      if (!voiceFile) continue;
      voiceEntries.push({ slot: i, media: voiceFile });
    }
    const preparedVoices = await preparePrunaVoiceClips(voiceEntries, onStage);
    const uploadedAudioSummary: string[] = [];
    for (let idx = 0; idx < preparedVoices.length; idx++) {
      const voiceItem = preparedVoices[idx];
      const durLabel =
        voiceItem.finalDurationSec !== null ? `${voiceItem.finalDurationSec.toFixed(1)}s` : 'auto';
      onStage?.(
        `Uploading <Audio ${idx + 1}> (Voice ${voiceItem.slot + 1}: ${voiceItem.media.name}, ${voiceItem.media.type}, ${durLabel}) to Pruna...`
      );
      const uploaded = await uploadPrunaMediaFile(voiceItem.media, backend, {
        debug,
        onDebugLog,
        label: `<Audio ${idx + 1}> (${voiceItem.media.name}, ${durLabel})`,
      });
      voiceUrls.push(uploaded.url);
      uploadedAudioSummary.push(`<Audio ${idx + 1}>=${uploaded.id}`);
      onStage?.(`Uploaded <Audio ${idx + 1}> (${voiceItem.media.name}) → file ${uploaded.id}`);
    }
    if (uploadedAudioSummary.length > 0) {
      onStage?.(`Audio bindings ready: ${uploadedAudioSummary.join(', ')}`);
    }
  }

  const input = buildPrunaPredictionInput(params, promptRes.prompt, model, {
    startFrameUrl,
    endFrameUrl,
    refUrls,
    voiceUrls,
  });

  const uploadedImages =
    refUrls.length + (startFrameUrl ? 1 : 0) + (endFrameUrl ? 1 : 0);
  const uploadedAudios = voiceUrls.length;
  const inputKeys = Object.keys(input);

  onStage?.(
    debug
      ? `Debug dry run: building ${model} prediction cURL (${uploadedImages} image${uploadedImages === 1 ? '' : 's'}, ${uploadedAudios} voice${uploadedAudios === 1 ? '' : 's'}, fields: ${inputKeys.join(', ')}) — NOT sending...`
      : `Submitting ${model} with H3 prompt (${uploadedImages} image${uploadedImages === 1 ? '' : 's'}, ${uploadedAudios} voice${uploadedAudios === 1 ? '' : 's'}, fields: ${inputKeys.join(', ')})...`
  );

  const endpoint =
    backend === 'php' ? resolveRelativeUrl('api/pruna.php') : '/api/pruna/predictions';
  const bodyPayload =
    backend === 'php'
      ? { action: 'predictions', model, input, ...(debug ? { debug: true } : {}) }
      : { model, input, ...(debug ? { debug: true } : {}) };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyPayload),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const isDryRun = debug && (json.dryRun === true || json.status === 'dry_run');
  if (debug && onDebugLog) {
    const formatted = formatPrunaDebugLog(
      isDryRun ? `Pruna Prediction · ${model}` : `Pruna Prediction · ${model}`,
      json
    );
    if (formatted) onDebugLog(formatted);
  }
  if (!res.ok) {
    throw new Error(
      extractPrunaErrorMessage(json, `Pruna prediction request failed (HTTP ${res.status}).`)
    );
  }

  if (isDryRun) {
    return {
      predictionId: '',
      model,
      status: 'dry_run',
      generationUrl: null,
      playbackUrl: null,
      uploadedImages,
      uploadedAudios,
      promptMode: promptRes.mode,
      inputKeys,
      dryRun: true,
    };
  }

  const predictionId = typeof json.id === 'string' ? json.id : '';
  const status = typeof json.status === 'string' ? json.status : 'starting';
  const generationUrl =
    typeof json.generation_url === 'string' && json.generation_url ? json.generation_url : null;

  if (!predictionId) {
    throw new Error('Pruna API did not return a prediction ID.');
  }
  if (debug && onDebugLog && generationUrl) {
    onDebugLog(formatDeliveryCurlLog(generationUrl));
  }

  return {
    predictionId,
    model,
    status,
    generationUrl,
    playbackUrl: generationUrl ? getPrunaDeliveryProxyUrl(generationUrl, backend) : null,
    uploadedImages,
    uploadedAudios,
    promptMode: promptRes.mode,
    inputKeys,
  };
}

export async function pollPrunaPrediction(
  predictionId: string,
  options?: PrunaDebugOptions
): Promise<PrunaPollResult> {
  const debug = Boolean(options?.debug);
  const backend = await detectServerBackend();
  const baseEndpoint =
    backend === 'php'
      ? `${resolveRelativeUrl('api/pruna.php')}?action=status&id=${encodeURIComponent(
          predictionId
        )}`
      : `/api/pruna/status/${encodeURIComponent(predictionId)}`;
  const endpoint = debug
    ? `${baseEndpoint}${baseEndpoint.includes('?') ? '&' : '?'}debug=1`
    : baseEndpoint;

  const res = await fetch(endpoint, { method: 'GET', cache: 'no-store' });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (debug && options?.onDebugLog) {
    const formatted = formatPrunaDebugLog(`Pruna Poll · ${predictionId}`, json);
    if (formatted) options.onDebugLog(formatted);
  }
  if (!res.ok) {
    throw new Error(
      extractPrunaErrorMessage(json, `Pruna status poll failed (HTTP ${res.status}).`)
    );
  }

  const rawStatus = typeof json.status === 'string' ? json.status.toLowerCase() : 'unknown';
  const status: PrunaPollResult['status'] =
    rawStatus === 'starting' ||
    rawStatus === 'processing' ||
    rawStatus === 'succeeded' ||
    rawStatus === 'failed' ||
    rawStatus === 'canceled'
      ? rawStatus
      : 'unknown';

  let generationUrl: string | null = null;
  if (typeof json.generation_url === 'string' && json.generation_url) {
    generationUrl = json.generation_url;
  } else if (typeof json.output === 'string' && json.output.startsWith('http')) {
    generationUrl = json.output;
  }
  if (debug && options?.onDebugLog && generationUrl && status === 'succeeded') {
    options.onDebugLog(formatDeliveryCurlLog(generationUrl));
  }

  const errorMessage =
    status === 'failed'
      ? extractPrunaErrorMessage(json, 'Pruna prediction failed.')
      : null;

  return {
    predictionId,
    status,
    generationUrl,
    playbackUrl: generationUrl ? getPrunaDeliveryProxyUrl(generationUrl, backend) : null,
    errorMessage,
  };
}

export function buildPrunaCurlSnippet(
  params: GenerationParams,
  media: GenerationMedia,
  modelChoice: PrunaModelChoice
): string {
  const model = resolvePrunaModel(modelChoice, media);
  const { prompt } = ensurePrunaH3Prompt(params, media);
  const activeRefs = media.references.filter(Boolean);
  const activeVoices = media.voices.filter(Boolean);
  const input = buildPrunaPredictionInput(params, prompt, model, {
    startFrameUrl: media.startFrame ? 'https://api.pruna.ai/v1/files/<start_frame_id>' : null,
    endFrameUrl:
      media.endFrame && model !== 'p-video-2'
        ? 'https://api.pruna.ai/v1/files/<end_frame_id>'
        : null,
    refUrls: activeRefs.map((_, i) => `https://api.pruna.ai/v1/files/<ref_${i + 1}_id>`),
    voiceUrls: activeVoices.map((_, i) => `https://api.pruna.ai/v1/files/<voice_${i + 1}_id>`),
  });
  const payload = JSON.stringify({ input }, null, 2);

  return `curl -X POST https://api.pruna.ai/v1/predictions \\
  -H "apikey: $PRUNA_API_KEY" \\
  -H "Model: ${model}" \\
  -H "Content-Type: application/json" \\
  -d '${payload.replace(/'/g, "'\\''")}'`;
}
