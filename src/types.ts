export type ActiveTab = 'compose' | 'monitor' | 'characters' | 'sets' | 'library' | 'timeline' | 'schema';

export type ApiProvider = 'gradio' | 'pruna';

export type PrunaModelChoice = 'auto' | 'p-video-2-pro' | 'p-video-2-pro-reference' | 'p-video-2';

export type JobStatus = 'idle' | 'queued' | 'uploading' | 'submitting' | 'running' | 'completed' | 'stopped' | 'error';

export interface GradioFileMeta {
  _type: 'gradio.FileData';
}

export interface GradioFileData {
  path: string;
  url?: string | null;
  size?: number | null;
  orig_name?: string | null;
  mime_type?: string | null;
  is_stream?: boolean;
  meta?: GradioFileMeta;
}

export interface LocalMediaFile {
  file: File;
  previewUrl: string;
  name: string;
  size: number;
  type: string;
  serverUrl?: string;
}

export interface CharacterProfile {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  image: LocalMediaFile | null;
  images?: LocalMediaFile[];
  audio: LocalMediaFile | null;
}

export interface SetProfile {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  image: LocalMediaFile | null;
}

export interface LoraMeta {
  value: string;
  label: string;
  recommendedStrength: number;
  description: string;
  triggerWord: string | null;
  note?: string;
}

export interface ExamplePrompt {
  id: string;
  title: string;
  scene: string;
  spokenLine: string;
  language: string;
  soundEffects: string;
  backgroundMusic: string;
}

export interface DialogueTurn {
  id: string;
  speakerIndex: number;
  speakerName?: string;
  text: string;
  language: string;
  delivery?: string;
}

export interface GenerationParams {
  scene: string;
  spokenLine: string;
  language: string;
  soundEffects: string;
  backgroundMusic: string;
  referenceLabels: string;
  resolution: string;
  aspectRatio: string;
  duration: string;
  qualityPreset: string;
  sampler: string;
  flowShift: number;
  seed: number;
  lora1: string;
  lora1Strength: number;
  lora2: string;
  lora2Strength: number;
  customLoraUrl: string;
  customLoraStrength: number;
  autoTriggerWords: boolean;
  customSteps: number;
  dialogueLines: DialogueTurn[];
  finalPrompt: string;
  finalPromptEdited: boolean;
}

export interface GenerationMedia {
  startFrame: LocalMediaFile | null;
  endFrame: LocalMediaFile | null;
  references: Array<LocalMediaFile | null>; // Length 9
  voices: Array<LocalMediaFile | null>; // Length 3
  customLoraFile: LocalMediaFile | null;
}

export interface StatusLogEntry {
  id: string;
  timestamp: string;
  source: 'poll' | 'submit' | 'stop' | 'latest' | 'upload' | 'system' | 'error' | 'queue' | 'debug';
  message: string;
}

export interface ArchivedAssetInfo {
  url: string;
  name: string;
  type: string;
  size: number;
}

export interface ArchivedGenerationMedia {
  startFrame: ArchivedAssetInfo | null;
  endFrame: ArchivedAssetInfo | null;
  references: Array<ArchivedAssetInfo | null>; // Length 9
  voices: Array<ArchivedAssetInfo | null>; // Length 3
}

export interface ServerVideoRecord {
  name: string;
  url: string;
  thumbnailUrl: string | null;
  size: number;
  modifiedAt: string;
  prompt: string;
  sourceUrl: string;
  params?: GenerationParams | null;
  refs?: ArchivedGenerationMedia | null;
}

export interface TimelineClip {
  id: string;
  sourceKey: string;
  title: string;
  prompt: string;
  videoUrl: string;
  thumbnailUrl: string | null;
  durationSec: number;
  trimStart: number;
  trimEnd: number | null;
  muted: boolean;
  addedAt: string;
}

export interface JobRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  durationMs?: number;
  status: JobStatus;
  statusMessage: string;
  provider?: ApiProvider;
  prunaModel?: string;
  prunaPredictionId?: string | null;
  endpointUrl: string;
  videoUrl: string | null;
  videoPath: string | null;
  serverVideoUrl?: string | null;
  thumbnailUrl?: string | null;
  params: GenerationParams;
  hasStartFrame: boolean;
  hasEndFrame: boolean;
  referenceCount: number;
  voiceCount: number;
  hasCustomLoraFile?: boolean;
  archivedRefs?: ArchivedGenerationMedia | null;
}

export interface ConnectionInfo {
  provider: ApiProvider;
  prunaModel: PrunaModelChoice;
  baseUrl: string;
  status: 'unknown' | 'checking' | 'connected' | 'error';
  latencyMs: number | null;
  endpointCount: number | null;
  lastCheckedAt: string | null;
  errorMessage: string | null;
}

export interface AiProgressPayload {
  active: boolean;
  fraction: number;
  text: string;
  started: number;
  finished: number;
  video: string | null;
  message: string;
  elapsed: number;
}

export interface GradioApiEndpointSpec {
  path: string;
  fnIndex: number;
  method: string;
  description: string;
  paramsCount: number;
  returns: string[];
  parameters: Array<{
    index: number;
    componentId: number;
    name: string;
    label: string;
    type: string;
    defaultValue: string;
    notes?: string;
  }>;
}
