import type {
  ExamplePrompt,
  GenerationParams,
  GradioApiEndpointSpec,
  LoraMeta,
  PrunaModelChoice,
} from '../types';

export const DEFAULT_ENDPOINT_URL = 'https://mutual-take-off-frequently.trycloudflare.com';
export const PRUNA_ENDPOINT_URL = 'https://api.pruna.ai';

export const PRUNA_MODELS: Array<{
  value: PrunaModelChoice;
  label: string;
  description: string;
}> = [
  {
    value: 'auto',
    label: 'Auto (H3 Pro / H3 Pro Reference)',
    description:
      'Automatically uses p-video-2-pro-reference when character references or voices are attached, otherwise p-video-2-pro.',
  },
  {
    value: 'p-video-2-pro',
    label: 'p-video-2-pro (MiniMax H3 Pro)',
    description:
      'Text-to-video and first/last keyframe generation (5–15 s). Auto-switches to reference model if refs/voices are attached.',
  },
  {
    value: 'p-video-2-pro-reference',
    label: 'p-video-2-pro-reference (H3 Pro Reference)',
    description:
      'Character image references (up to 9, max 20 MB each) + voice audio (up to 3) + optional keyframes.',
  },
  {
    value: 'p-video-2',
    label: 'p-video-2 (Pruna P-Video 2)',
    description:
      'Fast Pruna P-Video 2 generation (720p/1080p). Auto-switches to reference model if refs/voices are attached.',
  },
];

export const STORAGE_KEYS = {
  endpointUrl: 'h3studio.endpointUrl',
  endpointProvider: 'h3studio.endpointProvider',
  prunaModel: 'h3studio.prunaModel',
  prunaDebug: 'h3studio.prunaDebug',
  jobs: 'h3studio.jobs',
  draftParams: 'h3studio.draftParams',
  timelineClips: 'h3studio.timelineClips',
  chainQueue: 'h3studio.chainQueue',
} as const;

/** Exact Gradio fn_index values extracted from window.gradio_config dependencies */
export const FN_INDEX = {
  loadExample: 0,
  loraInfo1: 1,
  loraInfo2: 2,
  startGeneration: 3,
  pollJob: 4,
  stopGeneration: 5,
  loadLatestVideo: 6,
  clearForm: 7,
} as const;

export const LANGUAGES = [
  'English',
  'Chinese',
  'Spanish',
  'French',
  'German',
  'Japanese',
  'Korean',
  'Hindi',
  'Urdu',
  'Arabic',
  'Portuguese',
  'Russian',
  'Italian',
  'Turkish',
  'Indonesian',
] as const;

export const RESOLUTIONS = [
  '360p (fastest)',
  '480p (recommended)',
  '540p',
  '720p (slow)',
  '1080p (slow)',
] as const;

export const ASPECT_RATIOS = [
  'Auto (match image)',
  '16:9 Landscape',
  '9:16 Portrait',
  '1:1 Square',
  '4:3 Classic',
  '3:4 Portrait',
  '21:9 Cinema',
] as const;

export const DURATIONS = [
  '1 f',
  '3 s',
  '4.5 s',
  '5 s',
  '6.5 s',
  '8 s',
  '10 s',
  '12 s',
  '15 s',
] as const;

export const QUALITY_PRESETS = [
  '⚡ Fast — 4 steps',
  '⚖️ Balanced — 6 steps',
  '💎 Quality — 8 steps',
] as const;

export const SAMPLERS = [
  {
    value: 'res_multistep',
    label: 'res_multistep',
    description: 'Crisper audio with the fused turbo checkpoint.',
  },
  {
    value: 'euler',
    label: 'euler',
    description: 'Standard solver used for PDMD / DMAD runs.',
  },
] as const;

export const LORA_OPTIONS: LoraMeta[] = [
  {
    value: 'None',
    label: 'None',
    recommendedStrength: 1,
    description: '',
    triggerWord: null,
  },
  {
    value: '🧑 Realism People (fal)',
    label: 'Realism People (fal)',
    recommendedStrength: 1,
    description: 'Natural skin, faces, expressions and film lighting for people shots.',
    triggerWord: 'r34l1sm',
  },
  {
    value: '🎥 Camera Motion',
    label: 'Camera Motion',
    recommendedStrength: 0.9,
    description: 'Push-in, pull-back, orbit, aerial, handheld... describe the move after the trigger.',
    triggerWord: 'camera motion',
  },
  {
    value: '🔄 360° Orbit (same image as first + last frame)',
    label: '360° Orbit (same start & end frame)',
    recommendedStrength: 1,
    description: 'Put the same image as start and end frame: the camera orbits the frozen scene and lands back on it.',
    triggerWord: 'One frozen instant. Only the camera moves. In a continuous 360 orbit.',
  },
  {
    value: '⚔️ Weapon Combat (BUNNY)',
    label: 'Weapon Combat (BUNNY)',
    recommendedStrength: 1,
    description: 'Weapon swings, blocks, parries and dynamic fight choreography.',
    triggerWord: 'BUNNY',
  },
  {
    value: '🧱 Spatial & Physics',
    label: 'Spatial & Physics',
    recommendedStrength: 0.4,
    description: 'More physical collisions, bounces and gravity. Keep it at 0.3–0.5.',
    triggerWord: null,
  },
  {
    value: '🗣️ Natural Face & Speech',
    label: 'Natural Face & Speech',
    recommendedStrength: 0.7,
    description: "Talking heads: facial muscle motion and clear speech. Put the line in 'Spoken line'.",
    triggerWord: null,
  },
  {
    value: '🎞️ Studio 1939 Animation',
    label: 'Studio 1939 Animation',
    recommendedStrength: 1,
    description: 'Hand-painted golden-age animation look.',
    triggerWord: 'gulliv3r,',
  },
  {
    value: '🌸 Anime Motion',
    label: 'Anime Motion',
    recommendedStrength: 1,
    description: 'Subtle looping anime motion, best with a start image.',
    triggerWord: 'Anime-Motion',
  },
  {
    value: '📼 VHS Tape (1980s)',
    label: 'VHS Tape (1980s)',
    recommendedStrength: 1,
    description: 'Worn VHS look and sound. Damage tiers: lightly worn / worn / badly damaged.',
    triggerWord: 'vh5tape, worn VHS tape recording with visible tape damage.',
  },
];

export const EXAMPLE_PROMPTS: ExamplePrompt[] = [
  {
    id: 'tokyo-violin',
    title: 'Tokyo street violinist',
    scene:
      'A street musician plays a glowing violin on a rainy neon-lit Tokyo night, the camera slowly circles him as puddles reflect pink and blue signs and people with umbrellas pass by.',
    spokenLine: '',
    language: 'English',
    soundEffects: 'Rain on pavement, distant traffic, the violin melody echoing between buildings.',
    backgroundMusic: '',
  },
  {
    id: 'cozy-cafe',
    title: 'Cozy cafe dialogue',
    scene:
      'A young woman in a cozy cafe looks up from her laptop, smiles warmly at the camera and leans forward.',
    spokenLine: 'You made it! I saved you the best seat by the window.',
    language: 'English',
    soundEffects: 'Soft espresso machine steam, ceramic cups clinking gently.',
    backgroundMusic: 'Soft lo-fi jazz.',
  },
  {
    id: 'snowy-fox',
    title: 'Snowy ridge fox',
    scene:
      'A red fox runs across a snowy ridge at sunrise, powder spraying from every stride as a long-lens camera pans with it.',
    spokenLine: '',
    language: 'English',
    soundEffects: 'Fast paw impacts in powder, cold wind, distant crows.',
    backgroundMusic: 'Low sustained cellos rising slowly.',
  },
];

export const DEFAULT_PARAMS: GenerationParams = {
  scene: '',
  spokenLine: '',
  language: 'English',
  soundEffects: '',
  backgroundMusic: '',
  referenceLabels: '',
  resolution: '480p (recommended)',
  aspectRatio: 'Auto (match image)',
  duration: '5 s',
  qualityPreset: '⚡ Fast — 4 steps',
  sampler: 'res_multistep',
  flowShift: 12,
  seed: -1,
  lora1: 'None',
  lora1Strength: 1,
  lora2: 'None',
  lora2Strength: 1,
  customLoraUrl: '',
  customLoraStrength: 1,
  autoTriggerWords: true,
  customSteps: 0,
  dialogueLines: [],
  finalPrompt: '',
  finalPromptEdited: false,
};

export function getDisplayLabel(value: string): string {
  // Strip leading emoji markers for cleaner studio typography while preserving exact API value
  return value.replace(/^[\p{Extended_Pictographic}\uFE0F\u200D]+\s*/gu, '').trim();
}

export function getEffectiveSteps(params: Pick<GenerationParams, 'qualityPreset' | 'customSteps'>): number {
  if (params.customSteps > 0) return params.customSteps;
  const match = params.qualityPreset.match(/(\d+)\s*steps/i);
  return match ? Number(match[1]) : 4;
}

/**
 * Estimates relative compute cost based on the backend's published guidance:
 * "480p + 5 s is the sweet spot on T4; 360p is the fastest preview.
 * Time per step grows with the square of the length × resolution:
 * 480p 10 s ≈ 3x and 15 s ≈ 6x a 5 s clip; 720p 15 s takes ~45 min."
 */
export function getComputeGuidance(params: Pick<GenerationParams, 'resolution' | 'duration' | 'qualityPreset' | 'customSteps'>): {
  label: string;
  lowVramRisk: boolean;
  steps: number;
} {
  const steps = getEffectiveSteps(params);
  const resNum = parseInt(params.resolution, 10) || 480;
  const isSingleFrame = params.duration === '1 f';
  const durSec = isSingleFrame ? 0.2 : parseFloat(params.duration) || 5;
  const lowVramRisk = resNum >= 720 || durSec >= 10;

  if (isSingleFrame) {
    return { label: 'Fast single frame preview', lowVramRisk: false, steps };
  }

  const resFactor = (resNum / 480) ** 2;
  const durFactor = durSec / 5;
  // Smooth match to backend notes: 480p 10s ~3x, 15s ~6x
  const adjustedDurFactor = durFactor <= 1 ? durFactor : durFactor ** 1.585;
  const stepFactor = steps / 4;
  const rel = resFactor * adjustedDurFactor * stepFactor;

  if (resNum === 720 && durSec >= 15) {
    return { label: '~45 min estimate · low-VRAM mode', lowVramRisk: true, steps };
  }
  if (resNum >= 1080) {
    return { label: `${rel.toFixed(1)}× baseline · very slow low-VRAM mode`, lowVramRisk: true, steps };
  }
  if (rel <= 0.7) {
    return { label: `${rel.toFixed(1)}× baseline · fastest preview`, lowVramRisk, steps };
  }
  if (rel <= 1.35) {
    return { label: `~${rel.toFixed(1)}× baseline · sweet spot on 2× T4`, lowVramRisk, steps };
  }
  return {
    label: `~${rel.toFixed(1)}× baseline${lowVramRisk ? ' · auto low-VRAM mode' : ''}`,
    lowVramRisk,
    steps,
  };
}

export const API_ENDPOINT_SPECS: GradioApiEndpointSpec[] = [
  {
    path: '/start_generation',
    fnIndex: FN_INDEX.startGeneration,
    method: 'POST /gradio_api/run/predict',
    description: 'Queues a video + audio generation job using 36 positional inputs in exact component order. Returns initial video state and status message.',
    paramsCount: 36,
    returns: ['Video (FileData | null)', 'Status (string)'],
    parameters: [
      { index: 0, componentId: 6, name: 'param_0', label: 'Scene / action', type: 'string', defaultValue: '""' },
      { index: 1, componentId: 8, name: 'param_1', label: 'Spoken line', type: 'string', defaultValue: '""' },
      { index: 2, componentId: 9, name: 'param_2', label: 'Language', type: 'enum (15)', defaultValue: '"English"' },
      { index: 3, componentId: 12, name: 'param_3', label: 'Sound effects / ambience', type: 'string', defaultValue: '""' },
      { index: 4, componentId: 13, name: 'param_4', label: 'Background music', type: 'string', defaultValue: '""' },
      { index: 5, componentId: 29, name: 'param_5', label: 'Start frame', type: 'ImageData | null', defaultValue: 'null' },
      { index: 6, componentId: 30, name: 'param_6', label: 'End frame', type: 'ImageData | null', defaultValue: 'null' },
      { index: 7, componentId: 45, name: 'param_7', label: 'Reference labels (CSV)', type: 'string', defaultValue: '""' },
      { index: 8, componentId: 18, name: 'param_8', label: 'Resolution', type: 'enum (5)', defaultValue: '"480p (recommended)"' },
      { index: 9, componentId: 19, name: 'param_9', label: 'Aspect ratio', type: 'enum (7)', defaultValue: '"Auto (match image)"' },
      { index: 10, componentId: 21, name: 'param_10', label: 'Duration', type: 'enum (9)', defaultValue: '"5 s"' },
      { index: 11, componentId: 23, name: 'param_11', label: 'Quality / speed', type: 'enum (3)', defaultValue: '"⚡ Fast — 4 steps"' },
      { index: 12, componentId: 73, name: 'param_12', label: 'Sampler', type: 'euler | res_multistep', defaultValue: '"res_multistep"' },
      { index: 13, componentId: 74, name: 'param_13', label: 'Flow shift (video)', type: 'number (1–16, step 0.5)', defaultValue: '12' },
      { index: 14, componentId: 24, name: 'param_14', label: 'Seed (-1 = random)', type: 'integer', defaultValue: '-1' },
      { index: 15, componentId: 54, name: 'param_15', label: 'LoRA 1', type: 'enum (10)', defaultValue: '"None"' },
      { index: 16, componentId: 55, name: 'param_16', label: 'Strength 1', type: 'number (0–1.5, step 0.05)', defaultValue: '1' },
      { index: 17, componentId: 59, name: 'param_17', label: 'LoRA 2', type: 'enum (10)', defaultValue: '"None"' },
      { index: 18, componentId: 60, name: 'param_18', label: 'Strength 2', type: 'number (0–1.5, step 0.05)', defaultValue: '1' },
      { index: 19, componentId: 64, name: 'param_19', label: 'Custom LoRA URL', type: 'string', defaultValue: '""' },
      { index: 20, componentId: 65, name: 'param_20', label: 'Custom LoRA file (.safetensors)', type: 'FileData | null', defaultValue: 'null' },
      { index: 21, componentId: 66, name: 'param_21', label: 'Custom strength', type: 'number (0–1.5, step 0.05)', defaultValue: '1' },
      { index: 22, componentId: 69, name: 'param_22', label: 'Auto-add trigger words', type: 'boolean', defaultValue: 'true' },
      { index: 23, componentId: 75, name: 'param_23', label: 'Custom steps (0 = preset)', type: 'integer (0–12)', defaultValue: '0' },
      { index: 24, componentId: 34, name: 'param_24', label: 'Reference 1', type: 'ImageData | null', defaultValue: 'null' },
      { index: 25, componentId: 35, name: 'param_25', label: 'Reference 2', type: 'ImageData | null', defaultValue: 'null' },
      { index: 26, componentId: 36, name: 'param_26', label: 'Reference 3', type: 'ImageData | null', defaultValue: 'null' },
      { index: 27, componentId: 38, name: 'param_27', label: 'Reference 4', type: 'ImageData | null', defaultValue: 'null' },
      { index: 28, componentId: 39, name: 'param_28', label: 'Reference 5', type: 'ImageData | null', defaultValue: 'null' },
      { index: 29, componentId: 40, name: 'param_29', label: 'Reference 6', type: 'ImageData | null', defaultValue: 'null' },
      { index: 30, componentId: 42, name: 'param_30', label: 'Reference 7', type: 'ImageData | null', defaultValue: 'null' },
      { index: 31, componentId: 43, name: 'param_31', label: 'Reference 8', type: 'ImageData | null', defaultValue: 'null' },
      { index: 32, componentId: 44, name: 'param_32', label: 'Reference 9', type: 'ImageData | null', defaultValue: 'null' },
      { index: 33, componentId: 47, name: 'param_33', label: 'Voice 1 (2–15 s)', type: 'FileData | null', defaultValue: 'null' },
      { index: 34, componentId: 48, name: 'param_34', label: 'Voice 2 (2–15 s)', type: 'FileData | null', defaultValue: 'null' },
      { index: 35, componentId: 49, name: 'param_35', label: 'Voice 3 (2–15 s)', type: 'FileData | null', defaultValue: 'null' },
    ],
  },
  {
    path: '/poll_job',
    fnIndex: FN_INDEX.pollJob,
    method: 'POST /gradio_api/run/predict',
    description: 'Polls the active background job state (driven by a 2 s Gradio timer). Pass the previous gr.State token as data[0] (starts as null).',
    paramsCount: 1,
    returns: ['Video (FileData | update)', 'Status (string | update)', 'State token'],
    parameters: [
      { index: 0, componentId: 84, name: 'state', label: 'Job state token', type: 'any (gr.State)', defaultValue: 'null', notes: 'Returns {"__type__":"update"} while unchanged.' },
    ],
  },
  {
    path: '/stop_generation',
    fnIndex: FN_INDEX.stopGeneration,
    method: 'POST /gradio_api/run/predict',
    description: 'Requests cancellation of the currently running generation.',
    paramsCount: 0,
    returns: ['Status (string)'],
    parameters: [],
  },
  {
    path: '/load_latest_video',
    fnIndex: FN_INDEX.loadLatestVideo,
    method: 'POST /gradio_api/run/predict',
    description: 'Reads the newest generated MP4 from /kaggle/working/outputs on the server. Useful after a page reload or tunnel hiccup.',
    paramsCount: 0,
    returns: ['Video (FileData | null)', 'Status (string)'],
    parameters: [],
  },
  {
    path: '/lora_info',
    fnIndex: FN_INDEX.loraInfo1,
    method: 'POST /gradio_api/run/predict',
    description: 'Returns recommended strength slider value and markdown trigger-word guidance for LoRA slot 1.',
    paramsCount: 1,
    returns: ['Strength 1 update', 'Info markdown (string)'],
    parameters: [
      { index: 0, componentId: 54, name: 'choice', label: 'LoRA 1', type: 'enum (10)', defaultValue: '"None"' },
    ],
  },
  {
    path: '/lora_info_1',
    fnIndex: FN_INDEX.loraInfo2,
    method: 'POST /gradio_api/run/predict',
    description: 'Returns recommended strength slider value and markdown trigger-word guidance for LoRA slot 2.',
    paramsCount: 1,
    returns: ['Strength 2 update', 'Info markdown (string)'],
    parameters: [
      { index: 0, componentId: 59, name: 'choice', label: 'LoRA 2', type: 'enum (10)', defaultValue: '"None"' },
    ],
  },
  {
    path: '/lambda',
    fnIndex: FN_INDEX.clearForm,
    method: 'POST /gradio_api/run/predict',
    description: 'Server-side clear button handler that resets video, status, prompt fields, media slots, and seed.',
    paramsCount: 0,
    returns: ['22 component reset outputs'],
    parameters: [],
  },
];
