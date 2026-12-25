import type { DialogueTurn, GenerationMedia, GenerationParams } from '../types';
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

export type PromptPresetCategory = 'camera' | 'action';

export interface CameraActionPromptPreset {
  id: string;
  category: PromptPresetCategory;
  label: string;
  snippet: string;
}

/**
 * 20 MiniMax H3 camera shot and physical action prompts ready to insert into the scene.
 */
export const CAMERA_AND_ACTION_PROMPTS: CameraActionPromptPreset[] = [
  // 10 Camera Shots
  {
    id: 'cam-push-in',
    category: 'camera',
    label: 'Slow Push-In',
    snippet: '[push in with slow speed] Smooth dolly move toward the subject to sharpen focus on their expression.',
  },
  {
    id: 'cam-pull-back',
    category: 'camera',
    label: 'Pull-Back Reveal',
    snippet: '[pull out slowly] Camera tracks backward smoothly, revealing the surrounding environment.',
  },
  {
    id: 'cam-pan-right',
    category: 'camera',
    label: 'Smooth Pan Right',
    snippet: '[pan right with steady speed] Lateral sweep across the scene following the motion.',
  },
  {
    id: 'cam-truck-left',
    category: 'camera',
    label: 'Tracking Side Shot',
    snippet: '[truck left] Camera glides parallel beside the subject at waist height with steady framing.',
  },
  {
    id: 'cam-orbit-arc',
    category: 'camera',
    label: 'Orbiting Arc',
    snippet: '[orbit around subject slowly] Continuous curved camera move circling partway around the character.',
  },
  {
    id: 'cam-low-hero',
    category: 'camera',
    label: 'Low-Angle Hero Tilt',
    snippet: '[pedestal down, tilt up slightly] Low camera perspective looking upward for dramatic scale.',
  },
  {
    id: 'cam-static-tripod',
    category: 'camera',
    label: 'Locked Tripod Static',
    snippet: '[static] Crisp locked-off tripod shot with zero camera shake; only the subject moves.',
  },
  {
    id: 'cam-rack-focus',
    category: 'camera',
    label: 'Shallow Rack Focus',
    snippet: '[static, shallow depth of field] Focus pulls cleanly from soft foreground details onto the speaker’s eyes.',
  },
  {
    id: 'cam-handheld-walk',
    category: 'camera',
    label: 'Handheld Documentary',
    snippet: '[handheld follow with natural micro-motion] Intimate documentary framing leading the subject forward.',
  },
  {
    id: 'cam-crane-rise',
    category: 'camera',
    label: 'Crane Rise Overhead',
    snippet: '[pedestal up, tilt down] Camera lifts smoothly above the subject into an elevated wide view.',
  },

  // 10 Action Prompts
  {
    id: 'act-turn-smile',
    category: 'action',
    label: 'Turn & Eye Contact',
    snippet: 'Turns their head slowly toward the lens, makes clear eye contact, and offers a subtle confident smile.',
  },
  {
    id: 'act-walk-forward',
    category: 'action',
    label: 'Walk Toward Camera',
    snippet: 'Walks steadily forward with natural stride rhythm, relaxed shoulders, and subtle coat movement.',
  },
  {
    id: 'act-hand-gesture',
    category: 'action',
    label: 'Expressive Hand Gesture',
    snippet: 'Uses natural open-hand gestures and subtle head nods with relaxed posture.',
  },
  {
    id: 'act-lean-in',
    category: 'action',
    label: 'Lean In Attentively',
    snippet: 'Leans slightly forward with focused posture, eyebrows lifting subtly as they address the listener.',
  },
  {
    id: 'act-inspect-object',
    category: 'action',
    label: 'Pick Up & Inspect',
    snippet: 'Reaches out to pick up a nearby object, turning it in the light while examining the surface closely.',
  },
  {
    id: 'act-wind-hair',
    category: 'action',
    label: 'Breeze in Hair & Coat',
    snippet: 'Holds a composed stance as a gentle breeze catches hair strands and jacket edges naturally.',
  },
  {
    id: 'act-over-shoulder',
    category: 'action',
    label: 'Glance Over Shoulder',
    snippet: 'Pauses mid-step, glances back over one shoulder with a curious expression, then turns forward again.',
  },
  {
    id: 'act-two-shot-react',
    category: 'action',
    label: 'Two-Shot Reaction',
    snippet: 'Turns toward the companion beside them, listens attentively, and responds with a warm smile and subtle nod.',
  },
  {
    id: 'act-brisk-sprint',
    category: 'action',
    label: 'Energetic Sprint',
    snippet: 'Breaks into a brisk forward run as dust kicks up underfoot and clothing trails with momentum.',
  },
  {
    id: 'act-pause-breathe',
    category: 'action',
    label: 'Pause & Deep Breath',
    snippet: 'Stops moving, takes a slow visible breath, blinks naturally, and settles into a calm, steady gaze.',
  },
];

export const DELIVERY_PRESETS = [
  'calmly',
  'smiling warmly',
  'whispering',
  'excitedly',
  'firmly',
  'laughing softly',
] as const;

export interface CastSpeakerInfo {
  speakerIndex: number;
  subjectTag: string;
  label: string;
  hasVoice: boolean;
  previewUrl: string | null;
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

  const activeVoices = media.voices.filter(Boolean);
  const parsedNames = referenceLabels
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (activeRefs.length === 0) {
    return [
      {
        speakerIndex: 0,
        subjectTag: 'Subject 1',
        label: 'Main character',
        hasVoice: activeVoices.length > 0,
        previewUrl: media.startFrame?.previewUrl ?? null,
      },
    ];
  }

  return activeRefs.map((entry, idx) => ({
    speakerIndex: idx,
    subjectTag: `<Subject ${idx + 1}>`,
    label: parsedNames[idx] || entry.item.name.replace(/\.[^.]+$/, '') || `Reference ${idx + 1}`,
    hasVoice: idx < activeVoices.length,
    previewUrl: entry.item.previewUrl,
  }));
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
  nVoices: number
): { clause: string; hasDialogue: boolean; spokenSpeakerNumbers: Set<number> } {
  const effectiveLines: Array<{
    speakerIndex: number;
    text: string;
    language: string;
    delivery?: string;
  }> = dialogueLines
    .map((line) => ({
      speakerIndex: Math.max(0, line.speakerIndex),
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

  const segments = effectiveLines.map((line, idx) => {
    const clampedIndex = nRefs > 0 ? Math.min(line.speakerIndex, nRefs - 1) : 0;
    const speakerNum = clampedIndex + 1;
    spokenSpeakerNumbers.add(speakerNum);

    const speakerName = nRefs > 0 ? `<Subject ${speakerNum}>` : 'The main character';
    const voiceClause =
      nVoices > 0 && clampedIndex < nVoices
        ? ` using strictly the voice timbre and pitch from <Audio ${speakerNum}>`
        : '';
    const deliveryClause = line.delivery ? `, ${line.delivery}` : '';
    const speakerTag = `S${speakerNum}`;
    const verb = idx === 0 ? 'clearly speaks' : 'then clearly responds';
    return `${speakerName} (${speakerTag})${deliveryClause}${voiceClause}, with crisp synchronized lip movements, ${verb}: <d>[${line.language}] ${line.text}</d>`;
  });

  const strictVerbatimRule =
    'Only the exact scripted words inside the <d> tags are spoken with clear, intelligible pronunciation; every speaker keeps their lips closed and maintains complete vocal silence before, between, and after those exact words, with zero improvised dialogue, filler syllables, or mumbling.';

  return {
    clause: ` ${segments.join(' ')} ${strictVerbatimRule}`,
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
  const nRefs = media.references.filter(Boolean).length;
  const nVoices = media.voices.filter(Boolean).length;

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
    nVoices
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

  const refNames = (params.referenceLabels || '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);

  const subjects: string[] = [];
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

  for (let j = 0; j < nVoices; j++) {
    const speakerNum = j + 1;
    const speakerSpeaks = hasDialogue && spokenSpeakerNumbers.has(speakerNum);
    if (speakerSpeaks) {
      retention.push(
        `<Audio ${speakerNum}>: reference - transfer strictly the voice timbre, pitch, and cadence to <Subject ${speakerNum}>; do not copy any spoken words, phrases, or background audio from <Audio ${speakerNum}>.`
      );
    } else {
      retention.push(
        `<Audio ${speakerNum}>: silent_reference - no spoken lines are scripted for <Subject ${speakerNum}>; keep <Subject ${speakerNum}> vocally silent and do not emit any words from <Audio ${speakerNum}>.`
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
