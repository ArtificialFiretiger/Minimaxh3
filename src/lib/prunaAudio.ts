import type { LocalMediaFile } from '../types';

export const PRUNA_COMBINED_AUDIO_BUDGET_SEC = 13.5; // Safe margin below Pruna's 15s combined hard cap
export const PRUNA_HARD_AUDIO_LIMIT_SEC = 15.0;
const TARGET_VOICE_SAMPLE_RATE = 24000;
const FADE_OUT_SEC = 0.04;

export function normalizePrunaAudioMime(rawMime: string, filename = ''): string {
  const clean = (rawMime || '').split(';')[0].trim().toLowerCase();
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
  if (clean.startsWith('audio/')) {
    return clean;
  }
  const ext = filename.toLowerCase().split('.').pop() || '';
  const extMap: Record<string, string> = {
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    ogg: 'audio/ogg',
    opus: 'audio/ogg',
    flac: 'audio/flac',
    webm: 'audio/webm',
  };
  return extMap[ext] || clean || 'audio/wav';
}

/**
 * Water-filling duration allocator: keeps short clips intact and proportionally trims
 * only the longer clips so the combined total stays within `budgetSec`.
 */
export function allocateAudioDurations(
  durations: number[],
  budgetSec: number = PRUNA_COMBINED_AUDIO_BUDGET_SEC
): number[] {
  const n = durations.length;
  if (n === 0) return [];

  const total = durations.reduce((acc, d) => acc + Math.max(0, d), 0);
  if (total <= budgetSec) {
    return durations.map((d) => Math.max(0, d));
  }

  const targets = new Array<number>(n).fill(0);
  const remainingIndices = durations.map((_, i) => i);
  let remainingBudget = budgetSec;

  while (remainingIndices.length > 0) {
    const share = remainingBudget / remainingIndices.length;
    const fitted = remainingIndices.filter((i) => Math.max(0, durations[i]) <= share);
    if (fitted.length === 0) {
      for (const idx of remainingIndices) {
        targets[idx] = share;
      }
      break;
    }
    for (const idx of fitted) {
      targets[idx] = Math.max(0, durations[idx]);
      remainingBudget -= targets[idx];
    }
    for (let j = remainingIndices.length - 1; j >= 0; j--) {
      if (fitted.includes(remainingIndices[j])) {
        remainingIndices.splice(j, 1);
      }
    }
  }

  return targets;
}

/**
 * Parses a standard RIFF/WAVE header to compute exact duration in seconds without Web Audio.
 */
export function readWavDurationFromBytes(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) =>
    String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let byteRate = 0;
  let dataSize = 0;
  let offset = 12;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = tag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ' && chunkSize >= 16 && offset + 20 <= bytes.byteLength) {
      byteRate = view.getUint32(offset + 16, true);
    } else if (chunkId === 'data') {
      dataSize = Math.min(chunkSize, bytes.byteLength - (offset + 8));
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (byteRate <= 0 || dataSize <= 0) return null;
  return dataSize / byteRate;
}

/**
 * Pure-JS fallback trimmer for standard 16-bit PCM RIFF/WAVE files (mono or stereo).
 * Mixes channels to mono float samples and trims to `maxDurationSec` without Web Audio.
 */
export function decodeAndTrimPcm16Wav(
  bytes: Uint8Array,
  maxDurationSec: number
): { samples: Float32Array; sampleRate: number } | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) =>
    String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let blockAlign = 0;
  let dataOffset = 0;
  let dataSize = 0;
  let offset = 12;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = tag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ' && chunkSize >= 16 && offset + 24 <= bytes.byteLength) {
      audioFormat = view.getUint16(offset + 8, true);
      channels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      blockAlign = view.getUint16(offset + 20, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, bytes.byteLength - dataOffset);
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (
    audioFormat !== 1 ||
    bitsPerSample !== 16 ||
    channels < 1 ||
    sampleRate <= 0 ||
    blockAlign < channels * 2 ||
    dataSize <= 0
  ) {
    return null;
  }

  const totalFrames = Math.floor(dataSize / blockAlign);
  const maxFrames = Math.min(totalFrames, Math.max(1, Math.floor(maxDurationSec * sampleRate)));
  const mono = new Float32Array(maxFrames);

  for (let f = 0; f < maxFrames; f++) {
    let sum = 0;
    const framePos = dataOffset + f * blockAlign;
    for (let c = 0; c < channels; c++) {
      sum += view.getInt16(framePos + c * 2, true) / 32768;
    }
    mono[f] = sum / channels;
  }

  let outSamples = mono;
  let outRate = sampleRate;
  if (sampleRate > TARGET_VOICE_SAMPLE_RATE) {
    outRate = TARGET_VOICE_SAMPLE_RATE;
    const ratio = sampleRate / outRate;
    const outLen = Math.max(1, Math.floor(maxFrames / ratio));
    outSamples = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(maxFrames, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) {
        sum += mono[j];
      }
      outSamples[i] = sum / (end - start);
    }
  }

  const fadeSamples = Math.min(outSamples.length, Math.floor(FADE_OUT_SEC * outRate));
  for (let i = 0; i < fadeSamples; i++) {
    const idx = outSamples.length - fadeSamples + i;
    outSamples[idx] *= 1 - i / fadeSamples;
  }

  return { samples: outSamples, sampleRate: outRate };
}

/**
 * Encodes mono floating-point audio samples (-1..1) as a canonical 16-bit PCM WAV Blob.
 */
export function encodeMonoPcmWav(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let pos = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(pos, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    pos += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function mixAndResampleToMono(audioBuffer: AudioBuffer, maxDurationSec: number): {
  samples: Float32Array;
  sampleRate: number;
} {
  const srcRate = audioBuffer.sampleRate;
  const channels = audioBuffer.numberOfChannels;
  const maxSrcSamples = Math.min(audioBuffer.length, Math.max(1, Math.floor(maxDurationSec * srcRate)));

  const mono = new Float32Array(maxSrcSamples);
  for (let c = 0; c < channels; c++) {
    const chData = audioBuffer.getChannelData(c);
    for (let i = 0; i < maxSrcSamples; i++) {
      mono[i] += chData[i] / channels;
    }
  }

  // Downsample only if higher than TARGET_VOICE_SAMPLE_RATE to keep speech crisp & upload small
  let outSamples = mono;
  let outRate = srcRate;
  if (srcRate > TARGET_VOICE_SAMPLE_RATE) {
    outRate = TARGET_VOICE_SAMPLE_RATE;
    const ratio = srcRate / outRate;
    const outLen = Math.max(1, Math.floor(maxSrcSamples / ratio));
    outSamples = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(maxSrcSamples, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) {
        sum += mono[j];
      }
      outSamples[i] = sum / (end - start);
    }
  }

  // Apply short fade-out so trimming mid-phrase never clicks or pops
  const fadeSamples = Math.min(outSamples.length, Math.floor(FADE_OUT_SEC * outRate));
  for (let i = 0; i < fadeSamples; i++) {
    const idx = outSamples.length - fadeSamples + i;
    outSamples[idx] *= 1 - i / fadeSamples;
  }

  return { samples: outSamples, sampleRate: outRate };
}

function toWavFilename(originalName: string): string {
  const base = originalName.replace(/\.[^.]+$/, '') || 'voice-ref';
  return `${base}.wav`;
}

async function decodeWithWebAudio(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Browser Web Audio API is unavailable for audio trimming.');
  }
  const ctx = new AudioCtx();
  try {
    // Pass a copy because decodeAudioData detaches the buffer
    return await ctx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    void ctx.close().catch(() => {});
  }
}

export interface PreparedPrunaVoice {
  slot: number;
  media: LocalMediaFile;
  originalDurationSec: number | null;
  finalDurationSec: number | null;
  trimmed: boolean;
  mimeNormalized: boolean;
}

/**
 * Normalizes audio MIME types (e.g. audio/x-wav -> audio/wav), measures clip durations,
 * and trims only when combined length exceeds Pruna's 15-second combined audio limit.
 * Never mutates the original saved character files.
 */
export async function preparePrunaVoiceClips(
  entries: Array<{ slot: number; media: LocalMediaFile }>,
  onStage?: (msg: string) => void
): Promise<PreparedPrunaVoice[]> {
  if (entries.length === 0) return [];

  const decodedItems: Array<{
    slot: number;
    media: LocalMediaFile;
    canonicalMime: string;
    durationSec: number | null;
    audioBuffer: AudioBuffer | null;
    rawBuffer: ArrayBuffer;
  }> = [];

  for (const entry of entries) {
    const canonicalMime = normalizePrunaAudioMime(entry.media.type, entry.media.name);
    const rawBuffer = await entry.media.file.arrayBuffer();
    const wavDuration = readWavDurationFromBytes(new Uint8Array(rawBuffer));
    let audioBuffer: AudioBuffer | null = null;
    let durationSec = wavDuration;

    try {
      audioBuffer = await decodeWithWebAudio(rawBuffer);
      durationSec = audioBuffer.duration;
    } catch {
      // Fallback to WAV header duration if Web Audio decoding fails
    }

    decodedItems.push({
      slot: entry.slot,
      media: entry.media,
      canonicalMime,
      durationSec,
      audioBuffer,
      rawBuffer,
    });
  }

  const knownDurations = decodedItems.map((item) => item.durationSec ?? 0);
  const totalSec = knownDurations.reduce((a, b) => a + b, 0);
  const needsTrim = totalSec > PRUNA_COMBINED_AUDIO_BUDGET_SEC;

  if (totalSec > 0) {
    const summary = decodedItems
      .map((item) =>
        item.durationSec !== null
          ? `Voice ${item.slot + 1}: ${item.durationSec.toFixed(1)}s`
          : `Voice ${item.slot + 1}: unknown`
      )
      .join(', ');
    onStage?.(`Checked voice audio (${summary} · total ${totalSec.toFixed(1)}s / 15s limit)`);
  }

  const targetDurations = needsTrim
    ? allocateAudioDurations(knownDurations, PRUNA_COMBINED_AUDIO_BUDGET_SEC)
    : knownDurations;

  const prepared: PreparedPrunaVoice[] = [];

  for (let i = 0; i < decodedItems.length; i++) {
    const item = decodedItems[i];
    const origDur = item.durationSec;
    const targetDur = targetDurations[i];
    const shouldTrim = needsTrim && origDur !== null && origDur > targetDur + 0.05;
    const mimeNormalized = item.canonicalMime !== item.media.type.toLowerCase();

    if (shouldTrim) {
      const trimmedResult = item.audioBuffer
        ? mixAndResampleToMono(item.audioBuffer, targetDur)
        : decodeAndTrimPcm16Wav(new Uint8Array(item.rawBuffer), targetDur);
      if (!trimmedResult) {
        throw new Error(
          `Voice ${item.slot + 1} (${item.media.name}, ${origDur.toFixed(1)}s) pushes combined audio to ${totalSec.toFixed(1)}s (Pruna max is 15s) and could not be decoded for auto-trimming. Please upload a shorter WAV/MP3 clip.`
        );
      }
      const { samples, sampleRate } = trimmedResult;
      const wavBlob = encodeMonoPcmWav(samples, sampleRate);
      const wavName = toWavFilename(item.media.name);
      const wavFile = new File([wavBlob], wavName, { type: 'audio/wav' });
      const actualDur = samples.length / sampleRate;

      onStage?.(
        `Trimmed Voice ${item.slot + 1} (${item.media.name}) ${origDur.toFixed(1)}s → ${actualDur.toFixed(1)}s (audio/wav) to fit Pruna's 15s combined limit.`
      );

      prepared.push({
        slot: item.slot,
        media: {
          ...item.media,
          file: wavFile,
          name: wavName,
          type: 'audio/wav',
          size: wavFile.size,
        },
        originalDurationSec: origDur,
        finalDurationSec: actualDur,
        trimmed: true,
        mimeNormalized: true,
      });
      continue;
    }

    if (mimeNormalized) {
      const normalizedFile = new File([item.rawBuffer], item.media.name, {
        type: item.canonicalMime,
      });
      onStage?.(
        `Normalized Voice ${item.slot + 1} MIME (${item.media.type || 'unknown'} → ${item.canonicalMime}).`
      );
      prepared.push({
        slot: item.slot,
        media: {
          ...item.media,
          file: normalizedFile,
          type: item.canonicalMime,
          size: normalizedFile.size,
        },
        originalDurationSec: origDur,
        finalDurationSec: origDur,
        trimmed: false,
        mimeNormalized: true,
      });
      continue;
    }

    prepared.push({
      slot: item.slot,
      media: item.media,
      originalDurationSec: origDur,
      finalDurationSec: origDur,
      trimmed: false,
      mimeNormalized: false,
    });
  }

  return prepared;
}
