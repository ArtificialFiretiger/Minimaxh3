import type { DialogueTurn, GenerationMedia, GenerationParams, LocalMediaFile } from '../types';
import { LORA_OPTIONS } from './gradioConfig';

const DURATION_FRAMES: Record<string, number> = {
  '1 f': 1,
  '3 s': 73,
  '4.5 s': 107,
  '5 s': 124,
  '6.5 s': 158,
  '8 s': 192,
  '10 s': 243,
  '12 s': 294,
  '15 s': 362,
};

const STRUCTURED_PROMPT_RE = /(integrated_multimodal_description:|detailed_description:|subject_definitions:)/;

export type PromptPresetCategory = 'camera';

export interface CameraActionPromptPreset {
  id: string;
  category: PromptPresetCategory;
  label: string;
  snippet: string;
}

/**
 * 20 MiniMax H3 cinematic camera shot prompts ready to insert into the scene.
 */
export const CAMERA_AND_ACTION_PROMPTS: CameraActionPromptPreset[] = [
  {
    id: 'cam-push-in',
    category: 'camera',
    label: 'Push In',
    snippet: '[push in slowly] Smooth forward dolly camera movement.',
  },
  {
    id: 'cam-pull-out',
    category: 'camera',
    label: 'Pull Out',
    snippet: '[pull out slowly] Smooth backward dolly camera movement.',
  },
  {
    id: 'cam-zoom-in',
    category: 'camera',
    label: 'Zoom In',
    snippet: '[zoom in slowly] Gradual optical lens zoom in.',
  },
  {
    id: 'cam-zoom-out',
    category: 'camera',
    label: 'Zoom Out',
    snippet: '[zoom out slowly] Gradual optical lens zoom out.',
  },
  {
    id: 'cam-orbit',
    category: 'camera',
    label: 'Orbit',
    snippet: '[orbit slowly] Continuous circular camera orbit.',
  },
  {
    id: 'cam-pan-right',
    category: 'camera',
    label: 'Pan Right',
    snippet: '[pan right] Steady horizontal camera pan to the right.',
  },
  {
    id: 'cam-truck-left',
    category: 'camera',
    label: 'Truck Left',
    snippet: '[truck left] Lateral camera tracking slide to the left.',
  },
  {
    id: 'cam-tilt-up',
    category: 'camera',
    label: 'Tilt Up',
    snippet: '[tilt up] Smooth vertical upward camera tilt.',
  },
  {
    id: 'cam-pedestal-up',
    category: 'camera',
    label: 'Pedestal Up',
    snippet: '[pedestal up, tilt down] Vertical upward crane camera lift.',
  },
  {
    id: 'cam-static',
    category: 'camera',
    label: 'Static Shot',
    snippet: '[static] Locked tripod camera with zero camera movement.',
  },
  {
    id: 'cam-low-angle',
    category: 'camera',
    label: 'Low-Angle Hero',
    snippet: '[low angle, subtle tilt up] Heroic low-angle framing looking slightly upward to add stature and dramatic depth.',
  },
  {
    id: 'cam-dolly-track',
    category: 'camera',
    label: 'Dolly Track',
    snippet: '[tracking shot] Smooth lateral dolly tracking alongside the subject at matching pace.',
  },
  {
    id: 'cam-handheld',
    category: 'camera',
    label: 'Handheld Cinema',
    snippet: '[handheld, subtle micro-shake] Organic cinema verite handheld camera with natural breathing movement.',
  },
  {
    id: 'cam-steadicam',
    category: 'camera',
    label: 'Steadicam Follow',
    snippet: '[steadicam follow] Fluid gliding follow shot moving seamlessly through the scene.',
  },
  {
    id: 'cam-crane-reveal',
    category: 'camera',
    label: 'Crane Reveal',
    snippet: '[crane up, wide reveal] Sweeping crane ascent rising above the foreground to reveal the wider environment.',
  },
  {
    id: 'cam-whip-pan',
    category: 'camera',
    label: 'Whip Pan',
    snippet: '[whip pan] Fast, energetic horizontal whip pan with crisp motion blur into the next framing.',
  },
  {
    id: 'cam-dutch-tilt',
    category: 'camera',
    label: 'Dutch Tilt',
    snippet: '[dutch angle, slow push in] Canted horizon framing with a tense, measured forward creep.',
  },
  {
    id: 'cam-over-shoulder',
    category: 'camera',
    label: 'Over-the-Shoulder',
    snippet: '[over-the-shoulder, shallow depth of field] Intimate framing looking past the foreground shoulder with soft background bokeh.',
  },
  {
    id: 'cam-rack-focus',
    category: 'camera',
    label: 'Rack Focus',
    snippet: '[static, rack focus] Locked framing shifting crisp optical focus smoothly from foreground to background.',
  },
  {
    id: 'cam-birdseye',
    category: 'camera',
    label: 'Overhead Top-Down',
    snippet: "[overhead bird's-eye view, slow rotate] High-angle top-down perspective drifting in a slow, measured rotation.",
  },
];

export interface DeliveryOption {
  label: string;
  value: string;
}

export const DELIVERY_EXPRESSION_PRESETS: DeliveryOption[] = [
  { label: 'Calmly', value: 'calmly' },
  { label: 'Smiling warmly', value: 'smiling warmly' },
  { label: 'Whispering', value: 'whispering' },
  { label: 'Excitedly', value: 'excitedly' },
  { label: 'Firmly', value: 'firmly' },
  { label: 'Laughing softly', value: 'laughing softly' },
];

export const SPEAKING_ACTION_PRESETS: DeliveryOption[] = [
  // 10 actions moved from Scene & Action and tailored for dialogue delivery
  { label: 'Turn & eye contact', value: 'turning toward the lens with a subtle confident smile' },
  { label: 'Walk toward camera', value: 'walking steadily forward with relaxed shoulders' },
  { label: 'Expressive hand gesture', value: 'using natural open-hand gestures and subtle nods' },
  { label: 'Lean in attentively', value: 'leaning slightly forward with focused posture' },
  { label: 'Pick up & inspect object', value: 'turning a nearby object in their hands while speaking' },
  { label: 'Composed in gentle breeze', value: 'standing composed as a gentle breeze catches hair and coat' },
  { label: 'Glance over shoulder', value: 'glancing back over one shoulder with a curious expression' },
  { label: 'Two-shot reaction', value: 'turning toward their companion with a warm smile and nod' },
  { label: 'Energetic pace', value: 'speaking urgently while moving at a brisk pace' },
  { label: 'Pause & deep breath', value: 'taking a slow calm breath with a steady gaze' },
  // 10 additional actions specifically associated with speaking
  { label: 'Steady lens eye contact', value: 'holding steady eye contact directly with the camera' },
  { label: 'Raise eyebrows curiously', value: 'raising their eyebrows curiously mid-thought' },
  { label: 'Nod slowly in agreement', value: 'nodding slowly in thoughtful agreement' },
  { label: 'Tilt head thoughtfully', value: 'tilting their head slightly with a thoughtful expression' },
  { label: 'Point for emphasis', value: 'gesturing subtly with one hand to emphasize a point' },
  { label: 'Cross arms candidly', value: 'crossing their arms loosely while speaking candidly' },
  { label: 'Casual shrug', value: 'giving a light, casual shrug with open palms' },
  { label: 'Lean back with wry grin', value: 'leaning back slightly with a relaxed, wry grin' },
  { label: 'Glance down then look up', value: 'glancing down briefly before looking back up earnestly' },
  { label: 'Cup hand to confide', value: 'leaning in and cupping one hand slightly to confide quietly' },
];

export const DELIVERY_PRESETS = [
  ...DELIVERY_EXPRESSION_PRESETS.map((d) => d.value),
  ...SPEAKING_ACTION_PRESETS.map((d) => d.value),
] as const;

export interface CastSpeakerInfo {
  speakerIndex: number;
  subjectTag: string;
  label: string;
  hasVoice: boolean;
  audioNum: number | null;
  previewUrl: string | null;
}

export interface AudioBindingInfo {
  audioNum: number;
  rawVoiceSlot: number;
  targetSubjectNum: number;
}

export interface ResolvedCastVoiceBindings {
  nRefs: number;
  nVoices: number;
  audioBindings: AudioBindingInfo[];
  rawRefIdxToSubjectNum: Map<number, number>;
  subjectNumToAudioNum: Map<number, number>;
  voiceSlotToBinding: Map<number, AudioBindingInfo>;
}

/**
 * Matches run_h3.py's runtime compaction:
 * - Non-empty reference images compact sequentially to <Subject 1..nRefs>.
 * - Non-empty voices compact sequentially to <Audio 1..nVoices> (audio_guide, audio_guide2, audio_guide3).
 * - Each voice at raw slot vIdx binds to the <Subject S> at raw reference slot vIdx when present,
 *   otherwise falls back to the first unvoiced subject so <Audio 1> is never misassigned to a silent character.
 */
export function resolveCastAndVoiceBindings(
  media: Pick<GenerationMedia, 'references' | 'voices'>
): ResolvedCastVoiceBindings {
  const activeRefs = media.references
    .map((item, rawIdx) => ({ item, rawIdx }))
    .filter((entry): entry is { item: NonNullable<typeof entry.item>; rawIdx: number } =>
      Boolean(entry.item)
    );

  const rawRefIdxToSubjectNum = new Map<number, number>();
  activeRefs.forEach((entry, idx) => {
    rawRefIdxToSubjectNum.set(entry.rawIdx, idx + 1);
  });

  const activeVoices = media.voices
    .map((item, rawIdx) => ({ item, rawIdx }))
    .filter((entry): entry is { item: NonNullable<typeof entry.item>; rawIdx: number } =>
      Boolean(entry.item)
    );

  const nRefs = activeRefs.length;
  const nVoices = activeVoices.length;
  const subjectNumToAudioNum = new Map<number, number>();
  const voiceSlotToBinding = new Map<number, AudioBindingInfo>();
  const usedSubjects = new Set<number>();
  const unassignedVoices: Array<{ rawVoiceSlot: number; audioNum: number }> = [];

  // Pass 1: exact slot pairing (Voice N <-> Ref N)
  activeVoices.forEach((entry, idx) => {
    const audioNum = idx + 1;
    const matchedSubject = rawRefIdxToSubjectNum.get(entry.rawIdx);
    if (matchedSubject !== undefined && !usedSubjects.has(matchedSubject)) {
      usedSubjects.add(matchedSubject);
      subjectNumToAudioNum.set(matchedSubject, audioNum);
      voiceSlotToBinding.set(entry.rawIdx, {
        audioNum,
        rawVoiceSlot: entry.rawIdx,
        targetSubjectNum: matchedSubject,
      });
    } else {
      unassignedVoices.push({ rawVoiceSlot: entry.rawIdx, audioNum });
    }
  });

  // Pass 2: fallback for voices whose exact Ref slot is empty
  for (const pending of unassignedVoices) {
    let targetSubjectNum = 1;
    if (nRefs > 0) {
      const nextFreeSubject = Array.from({ length: nRefs }, (_, i) => i + 1).find(
        (sNum) => !usedSubjects.has(sNum)
      );
      targetSubjectNum = nextFreeSubject ?? Math.min(pending.audioNum, nRefs);
    }
    usedSubjects.add(targetSubjectNum);
    if (!subjectNumToAudioNum.has(targetSubjectNum)) {
      subjectNumToAudioNum.set(targetSubjectNum, pending.audioNum);
    }
    voiceSlotToBinding.set(pending.rawVoiceSlot, {
      audioNum: pending.audioNum,
      rawVoiceSlot: pending.rawVoiceSlot,
      targetSubjectNum,
    });
  }

  const audioBindings = Array.from(voiceSlotToBinding.values()).sort(
    (a, b) => a.audioNum - b.audioNum
  );

  return {
    nRefs,
    nVoices,
    audioBindings,
    rawRefIdxToSubjectNum,
    subjectNumToAudioNum,
    voiceSlotToBinding,
  };
}

export function getCastSpeakers(
  media: Pick<GenerationMedia, 'startFrame' | 'references' | 'voices'>,
  referenceLabels: string
): CastSpeakerInfo[] {
  const activeRefs = media.references
    .map((item, rawIdx) => ({ item, rawIdx }))
    .filter((entry): entry is { item: NonNullable<typeof entry.item>; rawIdx: number } =>
      Boolean(entry.item)
    );

  const { nVoices, subjectNumToAudioNum } = resolveCastAndVoiceBindings(media);
  const parsedNames = parseReferenceLabelsList(referenceLabels).map((s) => s.trim());

  if (activeRefs.length === 0) {
    const audioNum = nVoices > 0 ? 1 : null;
    return [
      {
        speakerIndex: 0,
        subjectTag: 'Subject 1',
        label: 'Main character',
        hasVoice: audioNum !== null,
        audioNum,
        previewUrl: media.startFrame?.previewUrl ?? null,
      },
    ];
  }

  return activeRefs.map((entry, idx) => {
    const subjectNum = idx + 1;
    const audioNum = subjectNumToAudioNum.get(subjectNum) ?? null;
    return {
      speakerIndex: idx,
      subjectTag: `<Subject ${subjectNum}>`,
      label: parsedNames[idx] || entry.item.name.replace(/\.[^.]+$/, '') || `Reference ${subjectNum}`,
      hasVoice: audioNum !== null,
      audioNum,
      previewUrl: entry.item.previewUrl,
    };
  });
}

export function getDurationStats(duration: string): {
  frames: number;
  durationSec: number;
  secsLabel: string;
  endStamp: string;
} {
  const frames = DURATION_FRAMES[duration] ?? 124;
  const durationSec = frames / 24;
  const secsLabel = durationSec.toFixed(1).replace(/\.0$/, '');
  const endStamp = durationSec.toFixed(2);
  return { frames, durationSec, secsLabel, endStamp };
}

export function appendPromptSnippet(currentScene: string, snippet: string): string {
  const trimmed = currentScene.trim();
  const cleanSnippet = snippet.trim();
  if (!trimmed) return cleanSnippet;
  const endsWithPunct = /[.!?…\]]$/.test(trimmed);
  return endsWithPunct ? `${trimmed} ${cleanSnippet}` : `${trimmed}. ${cleanSnippet}`;
}

export function parseReferenceLabelsList(referenceLabels: string): string[] {
  if (!referenceLabels) return [];
  return referenceLabels.split(',').map((s) => s.replace(/^\s+/, ''));
}

export function getReferenceLabelForSlot(
  references: Array<LocalMediaFile | null>,
  referenceLabels: string,
  slotIdx: number
): string {
  if (!references[slotIdx]) return '';
  const parsed = parseReferenceLabelsList(referenceLabels);
  let activeIdx = 0;
  for (let i = 0; i < references.length; i++) {
    if (references[i]) {
      if (i === slotIdx) {
        return parsed[activeIdx] || '';
      }
      activeIdx += 1;
    }
  }
  return '';
}

export function getSubjectLabelMap(
  references: Array<LocalMediaFile | null>,
  referenceLabels: string
): Map<number, string> {
  const map = new Map<number, string>();
  const parsed = parseReferenceLabelsList(referenceLabels);
  let activeIdx = 0;
  for (let i = 0; i < references.length; i++) {
    if (references[i]) {
      const subjectNum = activeIdx + 1;
      const clean = (parsed[activeIdx] || '').trim();
      if (clean) {
        map.set(subjectNum, clean);
      }
      activeIdx += 1;
    }
  }
  return map;
}

export function serializeSlotLabels(
  references: Array<LocalMediaFile | null>,
  labelsBySlot: Map<number, string>
): string {
  const compacted: string[] = [];
  for (let slot = 0; slot < references.length; slot++) {
    if (references[slot]) {
      compacted.push((labelsBySlot.get(slot) || '').replace(/,/g, ' '));
    }
  }
  while (compacted.length > 0 && !compacted[compacted.length - 1].trim()) {
    compacted.pop();
  }
  return compacted.join(', ');
}

export function updateReferenceLabelForSlot(
  references: Array<LocalMediaFile | null>,
  referenceLabels: string,
  slotIdx: number,
  nextLabel: string
): string {
  const parsed = parseReferenceLabelsList(referenceLabels);
  const labelsBySlot = new Map<number, string>();
  let activeIdx = 0;
  for (let slot = 0; slot < references.length; slot++) {
    if (references[slot]) {
      if (parsed[activeIdx]) {
        labelsBySlot.set(slot, parsed[activeIdx]);
      }
      activeIdx += 1;
    }
  }
  const sanitized = nextLabel.replace(/,/g, ' ');
  if (sanitized) {
    labelsBySlot.set(slotIdx, sanitized);
  } else {
    labelsBySlot.delete(slotIdx);
  }
  return serializeSlotLabels(references, labelsBySlot);
}

export function compactReferenceLabelsAfterRefChange(
  prevRefs: Array<LocalMediaFile | null>,
  nextRefs: Array<LocalMediaFile | null>,
  referenceLabels: string,
  pendingLabelsBySlot?: Record<number, string>
): string {
  const parsed = parseReferenceLabelsList(referenceLabels);
  const labelsBySlot = new Map<number, string>();
  let activeIdx = 0;
  for (let slot = 0; slot < prevRefs.length; slot++) {
    if (prevRefs[slot]) {
      const existing = parsed[activeIdx] || '';
      if (existing) {
        labelsBySlot.set(slot, existing);
      }
      activeIdx += 1;
    }
  }
  for (let slot = 0; slot < nextRefs.length; slot++) {
    if (!nextRefs[slot]) {
      labelsBySlot.delete(slot);
    } else if (!prevRefs[slot] && pendingLabelsBySlot?.[slot]?.trim()) {
      labelsBySlot.set(slot, pendingLabelsBySlot[slot].trim());
    }
  }
  return serializeSlotLabels(nextRefs, labelsBySlot);
}

function getActiveTriggers(params: Pick<GenerationParams, 'lora1' | 'lora2' | 'autoTriggerWords'>, sceneLower: string): string[] {
  if (!params.autoTriggerWords) return [];
  const meta1 = LORA_OPTIONS.find((l) => l.value === params.lora1);
  const meta2 = LORA_OPTIONS.find((l) => l.value === params.lora2);
  const raw = [meta1?.triggerWord, meta2?.triggerWord].filter((t): t is string => Boolean(t));
  const deduped: string[] = [];
  for (const t of raw) {
    const clean = t.trim();
    if (!clean) continue;
    if (sceneLower.includes(clean.toLowerCase())) continue;
    if (!deduped.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      deduped.push(clean);
    }
  }
  return deduped;
}

/**
 * Normalizes a spoken line for MiniMax H3 `<d>[Language] ...</d>` tags:
 * - Collapses newlines/extra whitespace so the line stays intact inside `<d>`.
 * - Strips redundant wrapping quotes that can cause pronunciation artifacts.
 * - Ensures terminal punctuation right before `</d>` so H3 terminates cleanly
 *   instead of trailing off into mumbled or gibberish syllables.
 */
function formatVerbatimDialogueText(raw: string): string {
  let clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';

  const quotePairs: Array<[string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ['“', '”'],
    ['‘', '’'],
  ];
  let changed = true;
  while (changed && clean.length >= 2) {
    changed = false;
    for (const [open, close] of quotePairs) {
      if (clean.startsWith(open) && clean.endsWith(close)) {
        clean = clean.slice(open.length, clean.length - close.length).trim();
        changed = true;
      }
    }
  }

  if (!clean) return '';
  if (!/[.!?…？！。]$/.test(clean)) {
    clean = `${clean}.`;
  }
  return clean;
}

function buildDialogueClause(
  dialogueLines: DialogueTurn[],
  legacySpokenLine: string,
  legacyLanguage: string,
  nRefs: number,
  subjectNumToAudioNum: Map<number, number>
): { clause: string; hasDialogue: boolean; spokenSpeakerNumbers: Set<number> } {
  const effectiveLines: Array<{
    speakerIndex: number;
    speakerName?: string;
    text: string;
    language: string;
    delivery?: string;
  }> = dialogueLines
    .map((line) => ({
      speakerIndex: Math.max(0, line.speakerIndex),
      speakerName: line.speakerName?.trim() || undefined,
      text: formatVerbatimDialogueText(line.text),
      language: line.language || 'English',
      delivery: line.delivery?.trim(),
    }))
    .filter((line) => line.text.length > 0);

  if (effectiveLines.length === 0) {
    const legacyFormatted = formatVerbatimDialogueText(legacySpokenLine);
    if (legacyFormatted) {
      effectiveLines.push({
        speakerIndex: 0,
        text: legacyFormatted,
        language: legacyLanguage || 'English',
      });
    }
  }

  if (effectiveLines.length === 0) {
    return {
      clause:
        ' All characters keep their mouths naturally closed and remain vocally silent throughout the shot; zero spoken words, whispering, humming, or unprompted vocalizations occur.',
      hasDialogue: false,
      spokenSpeakerNumbers: new Set<number>(),
    };
  }

  const spokenSpeakerNumbers = new Set<number>();
  const distinctSpeakers = new Set<number>();

  const segments = effectiveLines.map((line, idx) => {
    let speakerNum: number;
    let speakerDisplay: string;
    let mappedAudioNum: number | undefined;

    if (nRefs > 0) {
      if (line.speakerIndex < nRefs) {
        speakerNum = line.speakerIndex + 1;
        spokenSpeakerNumbers.add(speakerNum);
        speakerDisplay = `<Subject ${speakerNum}>`;
        mappedAudioNum = subjectNumToAudioNum.get(speakerNum);
      } else if (line.speakerName) {
        speakerNum = line.speakerIndex + 1;
        speakerDisplay = line.speakerName;
        mappedAudioNum = undefined;
      } else {
        speakerNum = nRefs;
        spokenSpeakerNumbers.add(speakerNum);
        speakerDisplay = `<Subject ${speakerNum}>`;
        mappedAudioNum = subjectNumToAudioNum.get(speakerNum);
      }
    } else {
      speakerNum = line.speakerIndex + 1;
      speakerDisplay = line.speakerName
        ? line.speakerName
        : speakerNum === 1
          ? 'The main character'
          : `Speaker ${speakerNum}`;
      mappedAudioNum = speakerNum === 1 ? subjectNumToAudioNum.get(1) : undefined;
    }

    distinctSpeakers.add(speakerNum);

    const voiceClause =
      mappedAudioNum !== undefined
        ? ` using strictly the voice timbre and pitch from <Audio ${mappedAudioNum}>`
        : '';
    const cleanDelivery = line.delivery ? line.delivery.replace(/\.+$/, '').trim() : '';
    const deliveryClause = cleanDelivery ? `, ${cleanDelivery}` : '';
    const speakerTag = `S${speakerNum}`;
    const verb = idx === 0 ? 'clearly speaks' : 'then clearly responds';
    return `${speakerDisplay} (${speakerTag})${deliveryClause}${voiceClause}, with crisp synchronized lip movements, ${verb}: <d>[${line.language}] ${line.text}</d>`;
  });

  const strictVerbatimRule =
    'Only the exact scripted words inside the <d> tags are spoken with clear, intelligible pronunciation; every speaker keeps their lips closed and maintains complete vocal silence before, between, and after those exact words, with zero improvised dialogue, filler syllables, or mumbling.';

  const multiVoiceRule =
    spokenSpeakerNumbers.size >= 2 || distinctSpeakers.size >= 2
      ? ' Each speaker uses exclusively their own distinct voice pitch, cadence, and timbre; never blend, swap, or carry one speaker’s voice onto another speaker.'
      : '';

  return {
    clause: ` ${segments.join(' ')}${multiVoiceRule} ${strictVerbatimRule}`,
    hasDialogue: true,
    spokenSpeakerNumbers,
  };
}

function buildSoundscapeClause(rawSoundEffects: string, hasDialogue: boolean): string {
  const cleanSfx = (rawSoundEffects || '').trim();
  if (!cleanSfx) {
    return hasDialogue
      ? 'Clean acoustic room tone matching the visible setting, keeping foreground scripted speech crystal clear with zero background voices, crowd chatter, or mumbling.'
      : 'Clean, realistic environmental soundscape matching only the visible physical action, with zero background voices, crowd chatter, or speech.';
  }

  const explicitlyWantsVoices = /\b(chatter|voices?|crowd|singing|murmur|audience|applause)\b/i.test(
    cleanSfx
  );
  if (explicitlyWantsVoices) {
    return cleanSfx;
  }

  return `${cleanSfx.replace(/[.]+$/, '')}; zero unprompted background voices or indistinct speech babble.`;
}

/**
 * Builds the complete MiniMax H3 prompt client-side matching run_h3.py's structured prompt contract
 * and H3 best practices (frame anchors, subject definitions, retention analysis, camera tags,
 * multi-speaker dialogue tags, strict verbatim speech bounds, overall soundscape, and non-diegetic music).
 */
export function buildH3FinalPrompt(
  params: Pick<
    GenerationParams,
    | 'scene'
    | 'spokenLine'
    | 'language'
    | 'soundEffects'
    | 'backgroundMusic'
    | 'referenceLabels'
    | 'duration'
    | 'lora1'
    | 'lora2'
    | 'autoTriggerWords'
    | 'dialogueLines'
  >,
  media: Pick<GenerationMedia, 'startFrame' | 'endFrame' | 'references' | 'voices'>
): string {
  const scene = (params.scene || '').trim();
  const triggers = getActiveTriggers(params, scene.toLowerCase());

  if (STRUCTURED_PROMPT_RE.test(scene)) {
    return triggers.length > 0 ? `${triggers.join(' ')} ${scene}`.trim() : scene;
  }

  const hasStart = Boolean(media.startFrame);
  const hasEnd = Boolean(media.endFrame);
  const { nRefs, nVoices, audioBindings, subjectNumToAudioNum } =
    resolveCastAndVoiceBindings(media);

  // Nothing filled yet — return empty string rather than empty boilerplate
  const hasRawDialogue =
    params.dialogueLines.some((l) => l.text.trim().length > 0) ||
    Boolean(params.spokenLine.trim());
  if (!scene && !hasRawDialogue && !hasStart && nRefs === 0) {
    return '';
  }

  const triggerPrefix = triggers
    .map((t) => `${t}${/[.,;:]$/.test(t) ? ' ' : ', '}`)
    .join('');

  const { secsLabel, endStamp } = getDurationStats(params.duration);

  const { clause: dialogueClause, hasDialogue, spokenSpeakerNumbers } = buildDialogueClause(
    params.dialogueLines,
    params.spokenLine,
    params.language,
    nRefs,
    subjectNumToAudioNum
  );

  const sound = buildSoundscapeClause(params.soundEffects, hasDialogue);
  const music = (params.backgroundMusic || '').trim() || 'N/A';

  let pictures = 0;
  const anchors: string[] = [];
  if (hasStart) {
    pictures += 1;
    anchors.push(
      `For the target video, at 0.00 seconds into the target video, <Picture ${pictures}> (from [Shot 1]) is fully referenced.`
    );
  }
  if (hasEnd) {
    pictures += 1;
    anchors.push(
      `For the target video, at ${endStamp} seconds into the target video, <Picture ${pictures}> (from [Shot 1]) is fully referenced.`
    );
  }

  const effectiveScene =
    scene ||
    (nRefs > 0
      ? 'The characters appear naturally in a sharply lit scene.'
      : hasStart
        ? 'Natural subtle motion continues smoothly from the starting frame.'
        : '');

  if (nRefs === 0) {
    const lead = hasStart
      ? 'Continue directly from <Picture 1>, preserving its subject, composition and lighting. '
      : '';
    const sceneWithDot =
      effectiveScene && !/[.!?]$/.test(effectiveScene) ? `${effectiveScene}.` : effectiveScene;
    const body = [
      `integrated_multimodal_description: [Shot 1] ${triggerPrefix}A ${secsLabel}-second cinematic single take. ${lead}${sceneWithDot}${dialogueClause}`.trim(),
      `overall_soundscape: ${sound}`,
      `non_diegetic_music: ${music}`,
    ].join('\n');

    return [...anchors, body].join('\n');
  }

  const refNames = parseReferenceLabelsList(params.referenceLabels || '').map((n) => n.trim());

  const subjects: string[] = [];
  const audioDefs: string[] = [];
  const retention: string[] = [];

  for (let i = 0; i < nRefs; i++) {
    const label = refNames[i] || (i === 0 ? 'the main subject' : 'the subject');
    const picNum = pictures + i + 1;
    subjects.push(
      `<Subject ${i + 1}> is ${label} in <Picture ${picNum}>, preserving their exact identity, appearance, proportions, clothing and distinctive details.`
    );
    retention.push(
      `<Subject ${i + 1}> (appears in [Shot 1]): fully_preserved - identity and appearance are retained; the setting, action, camera and lighting are new.`
    );
  }

  for (const binding of audioBindings) {
    const { audioNum, targetSubjectNum } = binding;
    const targetLabel = refNames[targetSubjectNum - 1];
    const subjectRef = targetLabel
      ? `<Subject ${targetSubjectNum}> (${targetLabel})`
      : `<Subject ${targetSubjectNum}>`;
    const speakerSpeaks = hasDialogue && spokenSpeakerNumbers.has(targetSubjectNum);

    if (speakerSpeaks) {
      audioDefs.push(
        `<Audio ${audioNum}> is the exclusive voice-timbre reference for ${subjectRef}, defining only ${subjectRef}'s unique vocal identity, pitch, and texture.`
      );
      retention.push(
        `<Audio ${audioNum}>: reference - transfer strictly the voice timbre, pitch, and cadence to ${subjectRef} ONLY (never to any other speaker); do not copy any spoken words, phrases, or background audio from <Audio ${audioNum}>.`
      );
    } else {
      audioDefs.push(
        `<Audio ${audioNum}> is an inactive reference track paired with ${subjectRef} (no dialogue scripted).`
      );
      retention.push(
        `<Audio ${audioNum}>: silent_reference - no spoken lines are scripted for ${subjectRef}; keep ${subjectRef} vocally silent and do not emit any words from <Audio ${audioNum}>.`
      );
    }
  }

  const taskTag = nVoices > 0 ? '[reference generation + audio reference]' : '[reference generation]';
  const sceneWithDot =
    effectiveScene && !/[.!?]$/.test(effectiveScene) ? `${effectiveScene}.` : effectiveScene;
  const summaryDirective = hasDialogue
    ? 'Scripted <d> dialogue only, with zero unprompted speech.'
    : 'Silent visual action with closed lips and zero spoken dialogue.';

  return [
    ...anchors,
    'subject_definitions:',
    ...subjects,
    ...audioDefs,
    'summary:',
    `${taskTag} ${sceneWithDot} ${summaryDirective}`.trim(),
    'retention_analysis:',
    ...retention,
    'detailed_description:',
    `${triggerPrefix}The target video is a ${secsLabel}-second cinematic single take. [Shot 1] ${sceneWithDot}${dialogueClause} Identities, motion and lighting remain stable and physically coherent.`,
    `overall_soundscape: ${sound}`,
    `non_diegetic_music: ${music}`,
  ].join('\n');
}

export interface ParsedDialogueScriptResult {
  turns: DialogueTurn[];
  errors: string[];
  warnings: string[];
  speakerNames: string[];
}

const LANGUAGE_ALIASES: Record<string, string> = {
  en: 'English',
  eng: 'English',
  english: 'English',
  zh: 'Chinese',
  cn: 'Chinese',
  mandarin: 'Chinese',
  chinese: 'Chinese',
  es: 'Spanish',
  esp: 'Spanish',
  spanish: 'Spanish',
  fr: 'French',
  fre: 'French',
  french: 'French',
  de: 'German',
  ger: 'German',
  german: 'German',
  ja: 'Japanese',
  jp: 'Japanese',
  jpn: 'Japanese',
  japanese: 'Japanese',
  ko: 'Korean',
  kr: 'Korean',
  kor: 'Korean',
  korean: 'Korean',
  hi: 'Hindi',
  hindi: 'Hindi',
  ur: 'Urdu',
  urdu: 'Urdu',
  ar: 'Arabic',
  arabic: 'Arabic',
  pt: 'Portuguese',
  portuguese: 'Portuguese',
  ru: 'Russian',
  russian: 'Russian',
  it: 'Italian',
  italian: 'Italian',
  tr: 'Turkish',
  turkish: 'Turkish',
  id: 'Indonesian',
  indonesian: 'Indonesian',
};

const POSITIONAL_SPEAKER_RE =
  /^(?:<)?(?:subject|sub|s|ref|reference|actor|speaker|character|char)?\s*#?(\d+)(?:>)?$/i;

function matchRealCastSpeaker(
  rawCharacter: string,
  castSpeakers: CastSpeakerInfo[]
): number | null {
  const hasRealCast = !(
    castSpeakers.length === 1 &&
    castSpeakers[0].label === 'Main character' &&
    castSpeakers[0].subjectTag === 'Subject 1'
  );
  if (!hasRealCast || castSpeakers.length === 0) {
    return null;
  }

  const clean = rawCharacter.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();

  // 1. Exact label or subjectTag match
  const exactMatch = castSpeakers.find((sp) => {
    const labelLower = sp.label.trim().toLowerCase();
    const tagLower = sp.subjectTag.trim().toLowerCase();
    const bareTagLower = tagLower.replace(/[<>]/g, '');
    return lower === labelLower || lower === tagLower || lower === bareTagLower;
  });
  if (exactMatch) {
    return exactMatch.speakerIndex;
  }

  // 2. Numeric / Subject N / Actor N / Ref N pattern (1-based)
  const numMatch = clean.match(POSITIONAL_SPEAKER_RE);
  if (numMatch) {
    const oneBased = parseInt(numMatch[1], 10);
    if (oneBased >= 1 && oneBased <= castSpeakers.length) {
      return castSpeakers[oneBased - 1].speakerIndex;
    }
    return null;
  }

  // 3. Partial / word-level match on label (e.g. "Vance" -> "Detective Vance")
  const partialMatches = castSpeakers.filter((sp) => {
    const labelLower = sp.label.trim().toLowerCase();
    return labelLower.includes(lower) || lower.includes(labelLower);
  });
  if (partialMatches.length > 0) {
    return partialMatches[0].speakerIndex;
  }

  return null;
}

function resolveDeliveryFromToken(rawDelivery: string): string {
  const clean = rawDelivery.trim();
  const lower = clean.toLowerCase();
  if (
    !clean ||
    lower === 'default' ||
    lower === 'natural' ||
    lower === 'natural / default' ||
    lower === 'none' ||
    lower === '-'
  ) {
    return '';
  }

  const allPresets = [...DELIVERY_EXPRESSION_PRESETS, ...SPEAKING_ACTION_PRESETS];
  const exact = allPresets.find(
    (opt) => opt.label.toLowerCase() === lower || opt.value.toLowerCase() === lower
  );
  if (exact) return exact.value;

  const prefixMatches = allPresets.filter(
    (opt) => opt.label.toLowerCase().startsWith(lower) || opt.value.toLowerCase().startsWith(lower)
  );
  if (prefixMatches.length === 1) {
    return prefixMatches[0].value;
  }

  // Preserve custom delivery text verbatim so the custom delivery field displays it
  return clean;
}

function resolveLanguageFromToken(
  rawLanguage: string,
  defaultLanguage: string,
  supportedLanguages: readonly string[]
): { language: string; warning?: string } {
  const clean = rawLanguage.trim();
  const fallback =
    supportedLanguages.find((l) => l.toLowerCase() === defaultLanguage.trim().toLowerCase()) ||
    supportedLanguages[0] ||
    'English';

  const lower = clean.toLowerCase();
  if (!clean || lower === '-' || lower === 'default') {
    return { language: fallback };
  }

  const alias = LANGUAGE_ALIASES[lower];
  if (alias) {
    const matchedAlias = supportedLanguages.find(
      (l) => l.toLowerCase() === alias.toLowerCase()
    );
    if (matchedAlias) return { language: matchedAlias };
  }

  const exact = supportedLanguages.find((l) => l.toLowerCase() === lower);
  if (exact) return { language: exact };

  const prefix = supportedLanguages.filter((l) => l.toLowerCase().startsWith(lower));
  if (prefix.length === 1) return { language: prefix[0] };

  return {
    language: fallback,
    warning: `unrecognized language "${clean}"; defaulted to ${fallback}`,
  };
}

/**
 * Parses multi-line dialogue blocks formatted as:
 *   character / delivery / language / dialogtext
 * Handles spaces around "/", blank lines between turns, wrapped continuation lines,
 * multi-comma custom delivery notes, and distinct named speakers even before cast images are attached.
 */
export function parseQuickDialogueScript(
  rawScript: string,
  castSpeakers: CastSpeakerInfo[],
  defaultLanguage: string,
  supportedLanguages: readonly string[]
): ParsedDialogueScriptResult {
  const lines = rawScript.split(/\r?\n/);
  const turns: DialogueTurn[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const baseStamp = Date.now();

  const hasRealCast = !(
    castSpeakers.length === 1 &&
    castSpeakers[0].label === 'Main character' &&
    castSpeakers[0].subjectTag === 'Subject 1'
  );
  const namedSpeakerSlots = new Map<string, number>();
  const usedSlots = new Set<number>();
  const speakerNames: string[] = [];

  const allocateSpeakerSlot = (rawCharacter: string): { speakerIndex: number; speakerName?: string } => {
    const clean = rawCharacter.trim();
    const isPositionalTag = !clean || POSITIONAL_SPEAKER_RE.test(clean) || /^main character$/i.test(clean);
    const displayName = isPositionalTag ? undefined : clean;
    if (displayName && !speakerNames.includes(displayName)) {
      speakerNames.push(displayName);
    }

    const matchedCastIdx = matchRealCastSpeaker(clean, castSpeakers);
    if (matchedCastIdx !== null) {
      usedSlots.add(matchedCastIdx);
      if (clean) {
        namedSpeakerSlots.set(clean.toLowerCase(), matchedCastIdx);
      }
      return { speakerIndex: matchedCastIdx, speakerName: displayName };
    }

    // Check explicit 1-based positional tag when no cast is loaded
    const posMatch = clean.match(POSITIONAL_SPEAKER_RE);
    if (posMatch) {
      const idx = Math.max(0, parseInt(posMatch[1], 10) - 1);
      usedSlots.add(idx);
      return { speakerIndex: idx };
    }

    const key = clean.toLowerCase() || '__default__';
    const existing = namedSpeakerSlots.get(key);
    if (existing !== undefined) {
      return { speakerIndex: existing, speakerName: displayName };
    }

    // Pick first free slot in loaded cast if any, otherwise next sequential integer
    let nextIdx = 0;
    if (hasRealCast) {
      const freeCast = castSpeakers.find((sp) => !usedSlots.has(sp.speakerIndex));
      if (freeCast) {
        nextIdx = freeCast.speakerIndex;
      } else {
        while (usedSlots.has(nextIdx)) nextIdx += 1;
      }
    } else {
      while (usedSlots.has(nextIdx)) nextIdx += 1;
    }

    usedSlots.add(nextIdx);
    namedSpeakerSlots.set(key, nextIdx);
    return { speakerIndex: nextIdx, speakerName: displayName };
  };

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    const parts = trimmed.split('/');
    const looksLikeNewTurnHeader =
      parts.length >= 4 && parts[0].trim().length <= 48 && parts[2].trim().length <= 32;

    if (!looksLikeNewTurnHeader) {
      // Allow wrapped multi-line speech continuation when a turn is already active
      const looksLikeWrappedProse =
        turns.length > 0 && (parts.length === 1 || parts[0].trim().length > 48);
      if (looksLikeWrappedProse) {
        const lastTurn = turns[turns.length - 1];
        lastTurn.text = `${lastTurn.text} ${trimmed}`.trim();
        return;
      }
      errors.push(
        `Line ${idx + 1}: expected "character/delivery/language/dialogtext" format (need 3 "/" separators).`
      );
      return;
    }

    const rawCharacter = parts[0];
    const rawDelivery = parts[1];
    const rawLanguage = parts[2];
    const dialogText = parts.slice(3).join('/').trim();

    if (!dialogText) {
      errors.push(`Line ${idx + 1}: dialog text cannot be empty.`);
      return;
    }

    const { speakerIndex, speakerName } = allocateSpeakerSlot(rawCharacter);
    const delivery = resolveDeliveryFromToken(rawDelivery);
    const langRes = resolveLanguageFromToken(rawLanguage, defaultLanguage, supportedLanguages);
    if (langRes.warning) {
      warnings.push(`Line ${idx + 1}: ${langRes.warning}`);
    }

    turns.push({
      id: `dlg-${baseStamp}-${turns.length}-${Math.random().toString(36).slice(2, 6)}`,
      speakerIndex,
      ...(speakerName ? { speakerName } : {}),
      text: dialogText,
      language: langRes.language,
      delivery,
    });
  });

  return { turns, errors, warnings, speakerNames };
}


