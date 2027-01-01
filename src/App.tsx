/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveTab,
  AiProgressPayload,
  ApiProvider,
  CharacterProfile,
  ConnectionInfo,
  ExamplePrompt,
  GenerationMedia,
  GenerationParams,
  JobRecord,
  JobStatus,
  LocalMediaFile,
  PrunaModelChoice,
  ServerVideoRecord,
  SetProfile,
  StatusLogEntry,
  TimelineClip,
} from './types';
import {
  DEFAULT_ENDPOINT_URL,
  DEFAULT_PARAMS,
  PRUNA_ENDPOINT_URL,
  STORAGE_KEYS,
} from './lib/gradioConfig';
import { buildH3FinalPrompt, compactReferenceLabelsAfterRefChange } from './lib/h3PromptBuilder';
import {
  cloneLocalMedia,
  deleteCharacterFromServer,
  getCharacterImages,
  loadAndSyncCharacters,
  saveCharacterToServer,
} from './lib/characterStore';
import {
  deleteSetFromServer,
  loadAndSyncSets,
  saveSetToServer,
} from './lib/setStore';
import {
  clearJobMediaDb,
  cloneMediaWithFreshUrls,
  deleteJobMediaFromDb,
  hasRemixableMedia,
  loadJobMediaFromDb,
  saveJobMediaToDb,
} from './lib/jobMediaStore';
import {
  countArchivedMedia,
  deleteServerVideo,
  hydrateArchivedMedia,
  isAlreadyServerVideoUrl,
  listServerVideos,
  pullVideoToServer,
  toAbsoluteServerUrl,
  uploadServerVideoRefs,
} from './lib/serverVideos';
import { captureVideoFrame } from './lib/videoFrame';
import {
  checkConnection,
  createSessionHash,
  fetchAiProgress,
  formatElapsed,
  getDirectVideoUrl,
  inferStatusFromMessage,
  loadLatestVideo,
  normalizeBaseUrl,
  pollJob,
  resolveMediaUrl,
  startGeneration,
  stopGeneration,
} from './lib/gradioClient';
import {
  checkPrunaConnection,
  pollPrunaPrediction,
  startPrunaGeneration,
} from './lib/prunaClient';
import { TopBar } from './components/TopBar';
import { ComposerPanel } from './components/ComposerPanel';
import { MonitorPanel } from './components/MonitorPanel';
import { CharactersView } from './components/CharactersView';
import { SetsView } from './components/SetsView';
import { LibraryView } from './components/LibraryView';
import { TimelineView } from './components/TimelineView';
import { SchemaView } from './components/SchemaView';
import { EndpointModal } from './components/EndpointModal';

interface JobBaseline {
  finished: number;
  started: number;
  video: string | null;
  sawActive: boolean;
  inactivePolls: number;
}

function createEmptyMedia(): GenerationMedia {
  return {
    startFrame: null,
    endFrame: null,
    references: Array.from({ length: 9 }, () => null),
    voices: Array.from({ length: 3 }, () => null),
    customLoraFile: null,
  };
}

function cloneMediaSnapshot(media: GenerationMedia): GenerationMedia {
  return {
    startFrame: media.startFrame,
    endFrame: media.endFrame,
    references: [...media.references],
    voices: [...media.voices],
    customLoraFile: media.customLoraFile,
  };
}

function readStoredEndpoint(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.endpointUrl);
    return saved ? normalizeBaseUrl(saved) : DEFAULT_ENDPOINT_URL;
  } catch {
    return DEFAULT_ENDPOINT_URL;
  }
}

function readStoredProvider(): ApiProvider {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.endpointProvider);
    return saved === 'pruna' ? 'pruna' : 'gradio';
  } catch {
    return 'gradio';
  }
}

function readStoredPrunaModel(): PrunaModelChoice {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.prunaModel);
    if (
      saved === 'auto' ||
      saved === 'p-video-2-pro' ||
      saved === 'p-video-2-pro-reference' ||
      saved === 'p-video-2'
    ) {
      return saved;
    }
    return 'auto';
  } catch {
    return 'auto';
  }
}

function readStoredPrunaDebug(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.prunaDebug) === '1';
  } catch {
    return false;
  }
}

function readStoredChainQueue(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.chainQueue) === '1';
  } catch {
    return false;
  }
}

function readStoredJobs(): JobRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.jobs);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch {
    return [];
  }
}

function readStoredTimelineClips(): TimelineClip[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.timelineClips);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TimelineClip =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            typeof item.videoUrl === 'string' &&
            item.videoUrl.trim()
        )
    );
  } catch {
    return [];
  }
}

function parseDurationSecondsHint(raw: string | undefined): number {
  if (!raw) return 5;
  const match = raw.match(/(\d+(?:\.\d+)?)/);
  const val = match ? Number(match[1]) : 5;
  return Number.isFinite(val) && val > 0.2 ? val : 5;
}

function readStoredDraft(): GenerationParams {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.draftParams);
    if (!raw) return DEFAULT_PARAMS;
    const parsed = JSON.parse(raw);
    const merged: GenerationParams = {
      ...DEFAULT_PARAMS,
      ...parsed,
      dialogueLines: Array.isArray(parsed?.dialogueLines) ? parsed.dialogueLines : [],
    };
    if (merged.dialogueLines.length === 0 && merged.spokenLine.trim()) {
      merged.dialogueLines = [
        {
          id: 'line-migrated-1',
          speakerIndex: 0,
          text: merged.spokenLine.trim(),
          language: merged.language || 'English',
        },
      ];
    }
    return merged;
  } catch {
    return DEFAULT_PARAMS;
  }
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function basename(filePath: string | null | undefined): string {
  if (!filePath) return '';
  return filePath.split('/').pop() || filePath;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('compose');
  const [endpointModalOpen, setEndpointModalOpen] = useState(false);

  const [sessionHash] = useState<string>(() => createSessionHash());

  // Polling & job lifecycle refs (decoupled from UI selection so browsing history never breaks tracking)
  const pollStateRef = useRef<unknown>(0);
  const pollInFlightRef = useRef<boolean>(false);
  const lastLoggedMessageRef = useRef<string>('');
  const runStartedAtRef = useRef<number | null>(null);
  const runningJobIdRef = useRef<string | null>(null);
  const activeJobFinalizedRef = useRef<boolean>(false);
  const jobBaselineRef = useRef<JobBaseline>({
    finished: 0,
    started: 0,
    video: null,
    sawActive: false,
    inactivePolls: 0,
  });
  const dispatchingRef = useRef<boolean>(false);
  const advanceTimerRef = useRef<number | null>(null);
  const mediaByJobIdRef = useRef<Map<string, GenerationMedia>>(new Map());
  const queueNoticeTimerRef = useRef<number | null>(null);

  const [connection, setConnection] = useState<ConnectionInfo>(() => {
    const provider = readStoredProvider();
    return {
      provider,
      prunaModel: readStoredPrunaModel(),
      baseUrl: provider === 'pruna' ? PRUNA_ENDPOINT_URL : readStoredEndpoint(),
      status: 'unknown',
      latencyMs: null,
      endpointCount: null,
      lastCheckedAt: null,
      errorMessage: null,
    };
  });

  const [params, setParams] = useState<GenerationParams>(() => readStoredDraft());
  const [media, setMedia] = useState<GenerationMedia>(() => createEmptyMedia());
  const [initialJobs] = useState<JobRecord[]>(() => readStoredJobs());
  const [jobs, setJobs] = useState<JobRecord[]>(initialJobs);
  const [queuedJobIds, setQueuedJobIds] = useState<string[]>(() =>
    initialJobs
      .filter((j) => j.status === 'queued')
      .map((j) => j.id)
      .reverse()
  );
  const [autoRunQueue, setAutoRunQueue] = useState<boolean>(true);
  const [chainQueue, setChainQueue] = useState<boolean>(() => readStoredChainQueue());
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const [characters, setCharacters] = useState<CharacterProfile[]>([]);
  const [charactersLoading, setCharactersLoading] = useState<boolean>(false);
  const [charactersError, setCharactersError] = useState<string | null>(null);
  const [sets, setSets] = useState<SetProfile[]>([]);
  const [setsLoading, setSetsLoading] = useState<boolean>(false);
  const [setsError, setSetsError] = useState<string | null>(null);
  const [startFrameToken, setStartFrameToken] = useState<number>(0);
  const [startFrameNotice, setStartFrameNotice] = useState<string | null>(null);
  const [serverVideos, setServerVideos] = useState<ServerVideoRecord[]>([]);
  const [serverVideosLoading, setServerVideosLoading] = useState<boolean>(false);
  const [serverVideosError, setServerVideosError] = useState<string | null>(null);
  const [timelineClips, setTimelineClips] = useState<TimelineClip[]>(() =>
    readStoredTimelineClips()
  );
  const pullingUrlsRef = useRef<Set<string>>(new Set());

  // Refs synced with latest state for stable timers/callbacks
  const jobsRef = useRef<JobRecord[]>(jobs);
  const queuedJobIdsRef = useRef<string[]>(queuedJobIds);
  const autoRunQueueRef = useRef<boolean>(autoRunQueue);
  const chainQueueRef = useRef<boolean>(chainQueue);
  const dispatchedFromQueueIdsRef = useRef<Set<string>>(new Set());
  const chainingRef = useRef<boolean>(false);
  const lastCompletedVideoRef = useRef<{
    jobId: string | null;
    videoUrl: string;
    thumbnailUrl: string | null;
  } | null>(null);
  const videoUrlRef = useRef<string | null>(null);
  const baseUrlRef = useRef<string>(connection.baseUrl);
  const providerRef = useRef<ApiProvider>(connection.provider);
  const prunaModelRef = useRef<PrunaModelChoice>(connection.prunaModel);
  const activeJobProviderRef = useRef<ApiProvider>(connection.provider);
  const activePrunaPredictionIdRef = useRef<string | null>(null);
  const runPollRef = useRef<() => Promise<void>>(async () => {});
  const runQueuedByIdRef = useRef<(jobId: string) => void>(() => {});

  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);
  useEffect(() => {
    queuedJobIdsRef.current = queuedJobIds;
  }, [queuedJobIds]);
  useEffect(() => {
    autoRunQueueRef.current = autoRunQueue;
  }, [autoRunQueue]);
  useEffect(() => {
    chainQueueRef.current = chainQueue;
    try {
      localStorage.setItem(STORAGE_KEYS.chainQueue, chainQueue ? '1' : '0');
    } catch {
      // storage unavailable
    }
  }, [chainQueue]);
  useEffect(() => {
    baseUrlRef.current = connection.baseUrl;
  }, [connection.baseUrl]);
  useEffect(() => {
    providerRef.current = connection.provider;
  }, [connection.provider]);
  useEffect(() => {
    prunaModelRef.current = connection.prunaModel;
  }, [connection.prunaModel]);

  const [status, setStatus] = useState<JobStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [submitLabel, setSubmitLabel] = useState<string>('Submitting...');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  useEffect(() => {
    videoUrlRef.current = videoUrl;
  }, [videoUrl]);
  const [videoPath, setVideoPath] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number>(0);

  const [autoPoll, setAutoPoll] = useState<boolean>(false);
  const [isPolling, setIsPolling] = useState<boolean>(false);
  const [progress, setProgress] = useState<AiProgressPayload | null>(null);
  const [logs, setLogs] = useState<StatusLogEntry[]>([]);
  const [prunaDebug, setPrunaDebug] = useState<boolean>(() => readStoredPrunaDebug());
  const prunaDebugRef = useRef<boolean>(prunaDebug);
  useEffect(() => {
    prunaDebugRef.current = prunaDebug;
    try {
      localStorage.setItem(STORAGE_KEYS.prunaDebug, prunaDebug ? '1' : '0');
    } catch {
      // storage unavailable
    }
  }, [prunaDebug]);

  const selectedJobIdRef = useRef<string | null>(selectedJobId);
  useEffect(() => {
    selectedJobIdRef.current = selectedJobId;
  }, [selectedJobId]);

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  const showQueueNotice = useCallback((message: string) => {
    setQueueNotice(message);
    if (queueNoticeTimerRef.current) {
      window.clearTimeout(queueNoticeTimerRef.current);
    }
    queueNoticeTimerRef.current = window.setTimeout(() => {
      setQueueNotice(null);
    }, 2800);
  }, []);

  // Persist jobs, draft params, and endpoint configuration in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.endpointProvider, connection.provider);
      localStorage.setItem(STORAGE_KEYS.prunaModel, connection.prunaModel);
      if (connection.provider === 'gradio' && connection.baseUrl) {
        localStorage.setItem(STORAGE_KEYS.endpointUrl, connection.baseUrl);
      }
    } catch {
      // storage unavailable
    }
  }, [connection.provider, connection.prunaModel, connection.baseUrl]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.jobs, JSON.stringify(jobs.slice(0, 80)));
    } catch {
      // storage unavailable
    }
  }, [jobs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.draftParams, JSON.stringify(params));
    } catch {
      // storage unavailable
    }
  }, [params]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.timelineClips, JSON.stringify(timelineClips));
    } catch {
      // storage unavailable
    }
  }, [timelineClips]);

  const handleAddServerVideoToTimeline = useCallback((video: ServerVideoRecord) => {
    const clip: TimelineClip = {
      id: makeId('clip'),
      sourceKey: `srv:${video.name}`,
      title: video.name,
      prompt: video.prompt || '',
      videoUrl: video.url,
      thumbnailUrl: video.thumbnailUrl || null,
      durationSec: parseDurationSecondsHint(video.params?.duration),
      trimStart: 0,
      trimEnd: null,
      muted: false,
      addedAt: new Date().toISOString(),
    };
    setTimelineClips((prev) => [...prev, clip]);
  }, []);

  const handleAddJobVideoToTimeline = useCallback((job: JobRecord) => {
    const videoUrl = job.serverVideoUrl || job.videoUrl;
    if (!videoUrl) return;
    const clip: TimelineClip = {
      id: makeId('clip'),
      sourceKey: `job:${job.id}`,
      title: job.params.scene?.trim().slice(0, 64) || 'Generated clip',
      prompt: job.params.scene || '',
      videoUrl,
      thumbnailUrl: job.thumbnailUrl || null,
      durationSec: parseDurationSecondsHint(job.params.duration),
      trimStart: 0,
      trimEnd: null,
      muted: false,
      addedAt: new Date().toISOString(),
    };
    setTimelineClips((prev) => [...prev, clip]);
  }, []);

  const handleUpdateTimelineClip = useCallback((id: string, patch: Partial<TimelineClip>) => {
    setTimelineClips((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  const handleReorderTimelineClips = useCallback((fromIndex: number, toIndex: number) => {
    setTimelineClips((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length) {
        return prev;
      }
      if (fromIndex === toIndex) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const handleDuplicateTimelineClip = useCallback((id: string) => {
    setTimelineClips((prev) => {
      const idx = prev.findIndex((c) => c.id === id);
      if (idx === -1) return prev;
      const copy: TimelineClip = {
        ...prev[idx],
        id: makeId('clip'),
        addedAt: new Date().toISOString(),
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  }, []);

  const handleRemoveTimelineClip = useCallback((id: string) => {
    setTimelineClips((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const handleClearTimeline = useCallback(() => {
    setTimelineClips([]);
  }, []);

  // Keep Final H3 Prompt auto-synced unless the user switched into manual edit mode
  useEffect(() => {
    if (params.finalPromptEdited) return;
    const built = buildH3FinalPrompt(params, media);
    if (built !== params.finalPrompt) {
      setParams((prev) => (prev.finalPromptEdited ? prev : { ...prev, finalPrompt: built }));
    }
  }, [params, media]);

  const appendLog = useCallback((source: StatusLogEntry['source'], message: string) => {
    const trimmed = message.trim();
    if (!trimmed) return;
    if (source === 'poll' && lastLoggedMessageRef.current === trimmed) return;
    if (source !== 'debug') {
      lastLoggedMessageRef.current = trimmed;
    }
    setLogs((prev) => [
      {
        id: makeId('log'),
        timestamp: new Date().toISOString(),
        source,
        message: trimmed,
      },
      ...prev.slice(0, 199),
    ]);
  }, []);

  const handleTogglePrunaDebug = useCallback(
    (enabled: boolean) => {
      setPrunaDebug(enabled);
      prunaDebugRef.current = enabled;
      appendLog(
        'system',
        enabled
          ? 'Pruna AI debug mode ON — cURL requests will be logged and the final prediction request will NOT be sent (API key redacted).'
          : 'Pruna AI debug mode OFF.'
      );
    },
    [appendLog]
  );

  const updateJob = useCallback((id: string, patch: Partial<JobRecord>) => {
    setJobs((prev) =>
      prev.map((j) => (j.id === id ? { ...j, ...patch, updatedAt: new Date().toISOString() } : j))
    );
  }, []);

  const scheduleNextQueuedJob = useCallback(() => {
    clearAdvanceTimer();
    if (!autoRunQueueRef.current) return;
    if (queuedJobIdsRef.current.length === 0) return;
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null;
      if (!autoRunQueueRef.current) return;
      if (dispatchingRef.current || runningJobIdRef.current) return;
      const nextId = queuedJobIdsRef.current[0];
      if (nextId) {
        runQueuedByIdRef.current(nextId);
      }
    }, 2000);
  }, [clearAdvanceTimer]);

  const refreshCharacters = useCallback(async () => {
    setCharactersLoading(true);
    setCharactersError(null);
    try {
      const result = await loadAndSyncCharacters();
      setCharacters(result.characters);
      if (result.error) {
        setCharactersError(result.error);
      }
      if (result.migratedCount > 0) {
        appendLog(
          'system',
          `Migrated ${result.migratedCount} local character${result.migratedCount === 1 ? '' : 's'} to server.`
        );
      }
    } finally {
      setCharactersLoading(false);
    }
  }, [appendLog]);

  const refreshSets = useCallback(async () => {
    setSetsLoading(true);
    setSetsError(null);
    try {
      const result = await loadAndSyncSets();
      setSets(result.sets);
      if (result.error) {
        setSetsError(result.error);
      }
      if (result.migratedCount > 0) {
        appendLog(
          'system',
          `Migrated ${result.migratedCount} local reference${result.migratedCount === 1 ? '' : 's'} to server.`
        );
      }
    } finally {
      setSetsLoading(false);
    }
  }, [appendLog]);

  const refreshServerVideos = useCallback(async () => {
    setServerVideosLoading(true);
    setServerVideosError(null);
    try {
      const { videos } = await listServerVideos();
      setServerVideos(videos);
    } catch (err) {
      setServerVideosError(
        err instanceof Error ? err.message : 'Unable to read server /videos folder.'
      );
    } finally {
      setServerVideosLoading(false);
    }
  }, []);

  const pullCompletedVideoToServer = useCallback(
    async (
      remoteUrl: string,
      pathHint?: string | null,
      promptText?: string,
      jobId?: string | null
    ) => {
      if (!remoteUrl || isAlreadyServerVideoUrl(remoteUrl)) return;
      if (pullingUrlsRef.current.has(remoteUrl)) return;
      pullingUrlsRef.current.add(remoteUrl);
      try {
        let saved = await pullVideoToServer({
          url: remoteUrl,
          filename: pathHint ? basename(pathHint) : undefined,
          prompt: promptText,
        });

        const matchedJob = jobId ? jobsRef.current.find((j) => j.id === jobId) : undefined;
        let archivedMedia = jobId ? mediaByJobIdRef.current.get(jobId) ?? null : null;
        if (!archivedMedia && jobId) {
          archivedMedia = await loadJobMediaFromDb(jobId);
        }

        const shouldArchiveRefs =
          Boolean(matchedJob?.params) || hasRemixableMedia(archivedMedia);
        if (shouldArchiveRefs && (!saved.refs || !saved.params)) {
          try {
            const enriched = await uploadServerVideoRefs({
              name: saved.name,
              params: matchedJob?.params ?? null,
              media: hasRemixableMedia(archivedMedia) ? archivedMedia : null,
            });
            if (enriched) {
              saved = enriched;
            }
          } catch (refErr) {
            const refMsg =
              refErr instanceof Error ? refErr.message : 'Unable to archive reference files.';
            appendLog('error', `Reference archive: ${refMsg}`);
          }
        }

        setServerVideos((prev) => {
          const rest = prev.filter((v) => v.name !== saved.name);
          return [saved, ...rest];
        });
        if (jobId) {
          updateJob(jobId, {
            serverVideoUrl: saved.url,
            thumbnailUrl: saved.thumbnailUrl,
            ...(saved.refs ? { archivedRefs: saved.refs } : {}),
          });
          // Upgrade chain pointer to fast same-origin archived URL if this is still the latest completed job
          if (lastCompletedVideoRef.current?.jobId === jobId) {
            lastCompletedVideoRef.current = {
              jobId,
              videoUrl: saved.url,
              thumbnailUrl: saved.thumbnailUrl,
            };
          }
          // Upgrade auto-added timeline clip to permanent server /videos URL and thumbnail
          const sourceKey = `job:${jobId}`;
          setTimelineClips((prev) =>
            prev.map((c) =>
              c.sourceKey === sourceKey
                ? {
                    ...c,
                    videoUrl: saved.url,
                    thumbnailUrl: saved.thumbnailUrl || c.thumbnailUrl,
                  }
                : c
            )
          );
        }
        const refCounts = countArchivedMedia(saved.refs);
        const refSuffix =
          refCounts.images > 0 || refCounts.audios > 0
            ? ` (archived ${refCounts.images} img, ${refCounts.audios} audio)`
            : '';
        appendLog('latest', `Saved to /videos/${saved.name}${refSuffix}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to pull video to /videos.';
        appendLog('error', `Server video archive: ${msg}`);
      } finally {
        pullingUrlsRef.current.delete(remoteUrl);
      }
    },
    [updateJob, appendLog]
  );

  /**
   * Single idempotent completion/failure/stop transition for the currently running job.
   * Prevents race conditions between /aiq_progress, /poll_job, and queue advancement.
   */
  const finalizeActiveJob = useCallback(
    (
      outcome: 'completed' | 'stopped' | 'error',
      finalMessage: string,
      finalVideoUrl: string | null,
      finalVideoPath: string | null,
      overrideDurationMs?: number
    ) => {
      if (activeJobFinalizedRef.current) return;
      activeJobFinalizedRef.current = true;

      const jobId = runningJobIdRef.current;
      const computedDuration =
        overrideDurationMs && overrideDurationMs > 0
          ? overrideDurationMs
          : runStartedAtRef.current
            ? Date.now() - runStartedAtRef.current
            : undefined;

      // Release active server tracking immediately
      runningJobIdRef.current = null;
      runStartedAtRef.current = null;
      activePrunaPredictionIdRef.current = null;
      setAutoPoll(false);

      if (jobId) {
        updateJob(jobId, {
          status: outcome,
          statusMessage: finalMessage,
          ...(finalVideoUrl ? { videoUrl: finalVideoUrl, videoPath: finalVideoPath } : {}),
          ...(computedDuration ? { durationMs: computedDuration } : {}),
        });
      }

      // Only overwrite viewer if the user is viewing this job (or nothing else)
      const isViewingThisJob = !selectedJobIdRef.current || selectedJobIdRef.current === jobId;
      if (isViewingThisJob) {
        setStatus(outcome);
        setStatusMessage(finalMessage);
        if (finalVideoUrl) {
          setVideoUrl(finalVideoUrl);
          setVideoPath(finalVideoPath);
        }
        if (computedDuration) {
          setElapsedMs(computedDuration);
        }
      }

      if (outcome === 'completed') {
        appendLog(
          'poll',
          finalVideoPath
            ? `Completed: ${basename(finalVideoPath)}`
            : finalMessage || 'Generation completed.'
        );
        const wasQueued = jobId ? dispatchedFromQueueIdsRef.current.has(jobId) : false;
        if (jobId) {
          dispatchedFromQueueIdsRef.current.delete(jobId);
        }
        if (finalVideoUrl) {
          const completedJob = jobId ? jobsRef.current.find((j) => j.id === jobId) : undefined;
          lastCompletedVideoRef.current = {
            jobId: jobId ?? null,
            videoUrl: finalVideoUrl,
            thumbnailUrl: completedJob?.thumbnailUrl ?? null,
          };

          // Auto-add completed queue/chained items to Timeline (deduplicated by job ID)
          if (wasQueued || queuedJobIdsRef.current.length > 0 || chainQueueRef.current) {
            const sourceKey = jobId ? `job:${jobId}` : `url:${finalVideoUrl}`;
            const clipTitle =
              completedJob?.params.scene?.trim().slice(0, 64) ||
              (finalVideoPath ? basename(finalVideoPath) : 'Generated clip');
            const newClip: TimelineClip = {
              id: makeId('clip'),
              sourceKey,
              title: clipTitle,
              prompt: completedJob?.params.scene || '',
              videoUrl: finalVideoUrl,
              thumbnailUrl: completedJob?.thumbnailUrl || null,
              durationSec: parseDurationSecondsHint(completedJob?.params.duration),
              trimStart: 0,
              trimEnd: null,
              muted: false,
              addedAt: new Date().toISOString(),
            };
            setTimelineClips((prev) => {
              if (prev.some((c) => c.sourceKey === sourceKey)) return prev;
              return [...prev, newClip];
            });
            appendLog('queue', `Auto-added to Timeline: ${clipTitle}`);
          }

          void pullCompletedVideoToServer(
            finalVideoUrl,
            finalVideoPath,
            completedJob?.params.scene,
            jobId
          );
        }
        scheduleNextQueuedJob();
      } else if (outcome === 'stopped') {
        clearAdvanceTimer();
        setAutoRunQueue(false);
        appendLog('stop', finalMessage || 'Generation stopped.');
        appendLog('queue', 'Queue paused because generation was stopped.');
      } else {
        clearAdvanceTimer();
        setAutoRunQueue(false);
        appendLog('error', finalMessage || 'Generation failed.');
        appendLog('queue', 'Queue paused after error. Resume when ready.');
      }
    },
    [updateJob, appendLog, pullCompletedVideoToServer, scheduleNextQueuedJob, clearAdvanceTimer]
  );

  const runConnectionCheck = useCallback(
    async (override?: {
      provider?: ApiProvider;
      baseUrl?: string;
      prunaModel?: PrunaModelChoice;
    }) => {
      const targetProvider = override?.provider ?? providerRef.current;
      const targetModel = override?.prunaModel ?? prunaModelRef.current;
      const targetUrl =
        targetProvider === 'pruna'
          ? PRUNA_ENDPOINT_URL
          : normalizeBaseUrl(override?.baseUrl ?? baseUrlRef.current);

      setConnection({
        provider: targetProvider,
        prunaModel: targetModel,
        baseUrl: targetUrl,
        status: 'checking',
        latencyMs: null,
        endpointCount: null,
        lastCheckedAt: null,
        errorMessage: null,
      });

      try {
        if (targetProvider === 'pruna') {
          const prunaHealth = await checkPrunaConnection({
            debug: prunaDebugRef.current,
            onDebugLog: (msg) => appendLog('debug', msg),
          });
          setConnection({
            provider: 'pruna',
            prunaModel: targetModel,
            baseUrl: PRUNA_ENDPOINT_URL,
            status: 'connected',
            latencyMs: prunaHealth.latencyMs,
            endpointCount: 4,
            lastCheckedAt: new Date().toISOString(),
            errorMessage: null,
          });
        } else {
          const info = await checkConnection(targetUrl);
          setConnection({
            provider: 'gradio',
            prunaModel: targetModel,
            baseUrl: targetUrl,
            status: 'connected',
            latencyMs: info.latencyMs,
            endpointCount: info.endpointCount,
            lastCheckedAt: new Date().toISOString(),
            errorMessage: null,
          });
        }
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : targetProvider === 'pruna'
              ? 'Unable to reach Pruna API.'
              : 'Unable to reach Gradio endpoint.';
        setConnection({
          provider: targetProvider,
          prunaModel: targetModel,
          baseUrl: targetUrl,
          status: 'error',
          latencyMs: null,
          endpointCount: null,
          lastCheckedAt: new Date().toISOString(),
          errorMessage: message,
        });
        appendLog('error', `Connection check failed: ${message}`);
      }
    },
    [appendLog]
  );

  /**
   * Resolves the exact completed MP4 URL & full status message from Gradio
   * once /aiq_progress (or poll_job) signals a job finished.
   */
  const resolveCompletedArtifacts = useCallback(
    async (baseUrl: string, liveProgress: AiProgressPayload | null) => {
      const expectedName = liveProgress?.video || '';
      const [pollSettled, latestSettled] = await Promise.allSettled([
        pollJob(baseUrl, sessionHash, pollStateRef.current),
        loadLatestVideo(baseUrl, sessionHash),
      ]);

      let bestUrl: string | null = null;
      let bestPath: string | null = null;
      let fullStatus = liveProgress?.message || '';

      if (pollSettled.status === 'fulfilled') {
        const pr = pollSettled.value;
        if (pr.nextState !== null && pr.nextState !== undefined) {
          pollStateRef.current = pr.nextState;
        }
        if (pr.status && pr.status.trim()) {
          fullStatus = pr.status;
        }
        if (pr.video) {
          const url = resolveMediaUrl(baseUrl, pr.video);
          if (url && (!expectedName || basename(pr.video.path) === expectedName)) {
            bestUrl = url;
            bestPath = pr.video.path;
          }
        }
      }

      if (!bestUrl && latestSettled.status === 'fulfilled') {
        const lr = latestSettled.value;
        if (!fullStatus && lr.status) {
          fullStatus = lr.status;
        }
        if (lr.video) {
          const url = resolveMediaUrl(baseUrl, lr.video);
          if (url && (!expectedName || basename(lr.video.path) === expectedName)) {
            bestUrl = url;
            bestPath = lr.video.path;
          }
        }
      }

      // Final guaranteed fallback to run_h3.py's direct /aiq_video route
      if (!bestUrl && expectedName) {
        bestUrl = getDirectVideoUrl(baseUrl, liveProgress?.finished || Date.now());
        bestPath = expectedName;
      }

      return { bestUrl, bestPath, fullStatus };
    },
    [sessionHash]
  );

  const runPoll = useCallback(async () => {
    if (pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    setIsPolling(true);

    const baseUrl = baseUrlRef.current;

    try {
      // Pruna AI prediction polling path
      const activePredId =
        runningJobIdRef.current && activeJobProviderRef.current === 'pruna'
          ? activePrunaPredictionIdRef.current
          : null;
      const selectedJobObj = selectedJobIdRef.current
        ? jobsRef.current.find((j) => j.id === selectedJobIdRef.current)
        : null;
      const prunaPollId =
        activePredId ||
        (!runningJobIdRef.current &&
        selectedJobObj?.provider === 'pruna' &&
        selectedJobObj?.prunaPredictionId
          ? selectedJobObj.prunaPredictionId
          : null);

      if (prunaPollId) {
        const prunaRes = await pollPrunaPrediction(prunaPollId, {
          debug: prunaDebugRef.current,
          onDebugLog: (msg) => appendLog('debug', msg),
        });
        const elapsedSec = runStartedAtRef.current
          ? Math.max(0, Math.round((Date.now() - runStartedAtRef.current) / 1000))
          : 0;

        if (prunaRes.status === 'succeeded' && prunaRes.playbackUrl) {
          const msg = 'Completed on Pruna AI.';
          if (runningJobIdRef.current) {
            finalizeActiveJob(
              'completed',
              msg,
              prunaRes.playbackUrl,
              prunaRes.generationUrl || `${prunaPollId}.mp4`
            );
          } else {
            setVideoUrl(prunaRes.playbackUrl);
            setVideoPath(prunaRes.generationUrl || `${prunaPollId}.mp4`);
            setStatus('completed');
            setStatusMessage(msg);
          }
          return;
        }

        if (prunaRes.status === 'failed' || prunaRes.status === 'canceled') {
          const errMsg = prunaRes.errorMessage || `Pruna AI prediction ${prunaRes.status}.`;
          if (runningJobIdRef.current) {
            finalizeActiveJob(
              prunaRes.status === 'canceled' ? 'stopped' : 'error',
              errMsg,
              null,
              null
            );
          } else {
            setStatus(prunaRes.status === 'canceled' ? 'stopped' : 'error');
            setStatusMessage(errMsg);
          }
          return;
        }

        const liveMsg = `⏳ Pruna AI (${prunaRes.status}) · ${formatElapsed(elapsedSec * 1000)}`;
        if (runningJobIdRef.current) {
          updateJob(runningJobIdRef.current, { status: 'running', statusMessage: liveMsg });
        }
        if (!selectedJobIdRef.current || selectedJobIdRef.current === runningJobIdRef.current) {
          setStatus('running');
          setStatusMessage(liveMsg);
        }
        return;
      }

      if (providerRef.current === 'pruna' && !runningJobIdRef.current) {
        appendLog('poll', 'No active Pruna AI prediction selected.');
        return;
      }

      // Primary ground truth: lightweight stateless /aiq_progress JSON route
      const liveProgress = await fetchAiProgress(baseUrl);

      if (liveProgress) {
        setProgress(liveProgress);

        // CASE A: Backend is actively running a generation right now
        if (liveProgress.active) {
          jobBaselineRef.current.sawActive = true;
          jobBaselineRef.current.inactivePolls = 0;

          if (liveProgress.started > 0) {
            runStartedAtRef.current = liveProgress.started * 1000;
          }

          const elapsedSec = Math.max(0, Math.round(liveProgress.elapsed || 0));
          const liveMsg = `⏳ ${liveProgress.text || 'Working...'} · ${formatElapsed(elapsedSec * 1000)}`;

          if (runningJobIdRef.current) {
            updateJob(runningJobIdRef.current, { status: 'running', statusMessage: liveMsg });
          }

          if (!selectedJobIdRef.current || selectedJobIdRef.current === runningJobIdRef.current) {
            setStatus('running');
            setStatusMessage(liveMsg);
            if (liveProgress.elapsed > 0) {
              setElapsedMs(liveProgress.elapsed * 1000);
            }
          }
          return;
        }

        // CASE B: Backend reports NOT active — check whether our tracked job has finished
        if (runningJobIdRef.current && !activeJobFinalizedRef.current) {
          const base = jobBaselineRef.current;
          const finishedChanged =
            liveProgress.finished > 0 && liveProgress.finished !== base.finished;
          const startedChanged =
            liveProgress.started > 0 && liveProgress.started !== base.started;
          const videoChanged =
            Boolean(liveProgress.video) && liveProgress.video !== base.video;

          if (
            finishedChanged ||
            videoChanged ||
            (base.sawActive && startedChanged) ||
            (base.sawActive && !liveProgress.active) ||
            base.inactivePolls >= 3
          ) {
            const { bestUrl, bestPath, fullStatus } = await resolveCompletedArtifacts(
              baseUrl,
              liveProgress
            );

            const inferred =
              inferStatusFromMessage(fullStatus) ||
              inferStatusFromMessage(liveProgress.message || '');

            let outcome: 'completed' | 'stopped' | 'error';
            if (inferred === 'error') {
              outcome = 'error';
            } else if (inferred === 'stopped') {
              outcome = 'stopped';
            } else if (bestUrl || inferred === 'completed') {
              outcome = 'completed';
            } else {
              outcome = 'error';
            }

            finalizeActiveJob(
              outcome,
              fullStatus ||
                liveProgress.message ||
                (outcome === 'completed' ? 'Generation completed.' : 'Job ended without output.'),
              bestUrl,
              bestPath,
              liveProgress.elapsed > 0 ? liveProgress.elapsed * 1000 : undefined
            );
            return;
          }

          // Thread might still be flipping PROGRESS.active to true right after start_generation
          base.inactivePolls += 1;
          return;
        }

        // Manual "Poll now" when idle: pull latest video & status via Gradio
        const { bestUrl, bestPath, fullStatus } = await resolveCompletedArtifacts(
          baseUrl,
          liveProgress
        );
        if (bestUrl) {
          setVideoUrl(bestUrl);
          setVideoPath(bestPath);
          setStatus('completed');
        }
        if (fullStatus) {
          setStatusMessage(fullStatus);
          appendLog('poll', fullStatus);
        }
        return;
      }

      // FALLBACK: /aiq_progress unreachable — try Gradio /poll_job directly
      const result = await pollJob(baseUrl, sessionHash, pollStateRef.current);
      if (result.nextState !== null && result.nextState !== undefined) {
        pollStateRef.current = result.nextState;
      }

      const incomingPath = result.video?.path || null;
      const isBaselineVideo =
        Boolean(incomingPath) &&
        basename(incomingPath) === jobBaselineRef.current.video;

      if (result.videoChanged && result.video && !isBaselineVideo && runningJobIdRef.current) {
        const resolved = resolveMediaUrl(baseUrl, result.video);
        finalizeActiveJob(
          'completed',
          result.status || 'Generation completed.',
          resolved,
          result.video.path
        );
        return;
      }

      if (result.statusChanged && result.status !== null) {
        const inferred = inferStatusFromMessage(result.status);
        if (runningJobIdRef.current && (inferred === 'stopped' || inferred === 'error')) {
          finalizeActiveJob(inferred, result.status, null, null);
          return;
        }
        if (runningJobIdRef.current && inferred === 'completed' && !isBaselineVideo) {
          const resolved = result.video ? resolveMediaUrl(baseUrl, result.video) : null;
          finalizeActiveJob('completed', result.status, resolved, result.video?.path || null);
          return;
        }
        if (!selectedJobIdRef.current || selectedJobIdRef.current === runningJobIdRef.current) {
          setStatusMessage(result.status);
        }
        appendLog('poll', result.status);
      }
    } catch (err) {
      // Transient network errors during a long run must NOT stall or fail the job
      const msg = err instanceof Error ? err.message : 'Poll failed.';
      appendLog('error', `Poll retry: ${msg}`);
    } finally {
      pollInFlightRef.current = false;
      setIsPolling(false);
    }
  }, [sessionHash, updateJob, appendLog, resolveCompletedArtifacts, finalizeActiveJob]);

  useEffect(() => {
    runPollRef.current = runPoll;
  }, [runPoll]);

  // Load saved Character & Sets libraries and server /videos archive on mount
  useEffect(() => {
    refreshCharacters();
    refreshSets();
    refreshServerVideos();
  }, [refreshCharacters, refreshSets, refreshServerVideos]);

  // Check endpoint connectivity, reconcile stale local jobs, and sync server state on mount
  useEffect(() => {
    runConnectionCheck();
    if (providerRef.current === 'pruna') {
      const activePrunaJob = jobsRef.current.find(
        (j) =>
          j.provider === 'pruna' &&
          j.prunaPredictionId &&
          (j.status === 'running' || j.status === 'submitting')
      );
      if (activePrunaJob?.prunaPredictionId) {
        runningJobIdRef.current = activePrunaJob.id;
        activeJobProviderRef.current = 'pruna';
        activePrunaPredictionIdRef.current = activePrunaJob.prunaPredictionId;
        activeJobFinalizedRef.current = false;
        runStartedAtRef.current = Date.parse(activePrunaJob.createdAt) || Date.now();
        setSelectedJobId(activePrunaJob.id);
        setStatus('running');
        setAutoPoll(true);
        appendLog('poll', `Resumed polling Pruna AI prediction ${activePrunaJob.prunaPredictionId}`);
      } else {
        setJobs((prev) =>
          prev.map((j) =>
            j.status === 'running' || j.status === 'uploading' || j.status === 'submitting'
              ? {
                  ...j,
                  status: 'stopped',
                  statusMessage: 'Session reloaded before completion status was recorded.',
                }
              : j
          )
        );
      }
      return;
    }

    fetchAiProgress(connection.baseUrl).then(async (live) => {
      if (!live) return;
      setProgress(live);

      if (live.active) {
        // Reconnect to the live job running on the backend
        const existingActive = jobsRef.current.find(
          (j) => j.status === 'running' || j.status === 'uploading' || j.status === 'submitting'
        );
        if (existingActive) {
          runningJobIdRef.current = existingActive.id;
          setSelectedJobId(existingActive.id);
        }
        activeJobFinalizedRef.current = false;
        jobBaselineRef.current = {
          finished: 0,
          started: live.started,
          video: null,
          sawActive: true,
          inactivePolls: 0,
        };
        if (live.started > 0) {
          runStartedAtRef.current = live.started * 1000;
        }
        setStatus('running');
        setAutoPoll(true);
        appendLog('poll', `Reconnected to active server job: ${live.text || 'Working...'}`);
      } else {
        // Mark any stale local "running/uploading/submitting" records cleanly after reload
        const staleIds = jobsRef.current
          .filter(
            (j) => j.status === 'running' || j.status === 'uploading' || j.status === 'submitting'
          )
          .map((j) => j.id);
        if (staleIds.length > 0) {
          const { bestUrl, bestPath, fullStatus } = live.video
            ? await resolveCompletedArtifacts(connection.baseUrl, live)
            : { bestUrl: null, bestPath: null, fullStatus: live.message || '' };
          setJobs((prev) =>
            prev.map((j) => {
              if (!staleIds.includes(j.id)) return j;
              if (j.id === staleIds[0] && bestUrl) {
                return {
                  ...j,
                  status: 'completed',
                  statusMessage: fullStatus || 'Completed while disconnected.',
                  videoUrl: bestUrl,
                  videoPath: bestPath,
                };
              }
              return {
                ...j,
                status: 'stopped',
                statusMessage: 'Session reloaded before completion status was recorded.',
              };
            })
          );
          if (bestUrl) {
            setVideoUrl(bestUrl);
            setVideoPath(bestPath);
            setStatus('completed');
            setStatusMessage(fullStatus || `Latest output: ${live.video}`);
          }
        } else if (live.video) {
          const { bestUrl, bestPath, fullStatus } = await resolveCompletedArtifacts(
            connection.baseUrl,
            live
          );
          if (bestUrl) {
            setVideoUrl(bestUrl);
            setVideoPath(bestPath);
            setStatus('completed');
            setStatusMessage(fullStatus || `Latest output available: ${live.video}`);
          }
        }
      }
    });
  }, []);

  // Stable 2-second auto-polling loop (never resets on callback re-creation)
  useEffect(() => {
    if (!autoPoll) return;
    const id = window.setInterval(() => {
      runPollRef.current();
    }, 2000);
    return () => window.clearInterval(id);
  }, [autoPoll]);

  // Live elapsed timer when a job is active
  useEffect(() => {
    if (status !== 'running' && status !== 'submitting' && status !== 'uploading') return;
    const tick = () => {
      if (runStartedAtRef.current) {
        setElapsedMs(Date.now() - runStartedAtRef.current);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [status]);

  const dispatchGeneration = useCallback(
    async (jobId: string, jobParams: GenerationParams, jobMedia: GenerationMedia) => {
      if (dispatchingRef.current) return;
      dispatchingRef.current = true;
      clearAdvanceTimer();

      const baseUrl = baseUrlRef.current;
      const activeProvider = providerRef.current;
      activeJobProviderRef.current = activeProvider;
      activePrunaPredictionIdRef.current = null;

      if (activeProvider === 'gradio') {
        // Capture backend's exact baseline BEFORE calling start_generation
        const preProgress = await fetchAiProgress(baseUrl);
        if (preProgress?.active) {
          // Wait briefly for the previous job to finish releasing the GPU lock
          for (let attempt = 0; attempt < 10; attempt++) {
            setStatusMessage('Waiting for previous generation to release GPU...');
            await sleep(1500);
            const check = await fetchAiProgress(baseUrl);
            if (!check || !check.active) break;
          }
        }

        const settledBaseline = await fetchAiProgress(baseUrl);
        jobBaselineRef.current = {
          finished: settledBaseline?.finished ?? preProgress?.finished ?? 0,
          started: settledBaseline?.started ?? preProgress?.started ?? 0,
          video: settledBaseline?.video ?? preProgress?.video ?? null,
          sawActive: false,
          inactivePolls: 0,
        };
      }

      activeJobFinalizedRef.current = false;
      runningJobIdRef.current = jobId;
      setSelectedJobId(jobId);

      setVideoUrl(null);
      setVideoPath(null);
      setElapsedMs(0);
      setProgress(null);
      runStartedAtRef.current = Date.now();
      lastLoggedMessageRef.current = '';

      setStatus('uploading');
      setSubmitLabel('Uploading...');
      setStatusMessage('Preparing submission...');
      updateJob(jobId, {
        provider: activeProvider,
        status: 'uploading',
        statusMessage: 'Preparing submission...',
      });
      appendLog(
        'submit',
        `Starting (${activeProvider === 'pruna' ? 'Pruna AI' : 'Gradio'}) · ${jobParams.resolution} · ${jobParams.duration}`
      );

      // Keep a snapshot of submitted images & audio for Remix and server /videos/refs archiving
      const submittedSnapshot = cloneMediaSnapshot(jobMedia);
      if (hasRemixableMedia(submittedSnapshot) || submittedSnapshot.customLoraFile) {
        mediaByJobIdRef.current.set(jobId, submittedSnapshot);
        void saveJobMediaToDb(jobId, submittedSnapshot);
      }

      try {
        if (activeProvider === 'pruna') {
          const prunaRes = await startPrunaGeneration(
            jobParams,
            jobMedia,
            prunaModelRef.current,
            (msg) => {
              setStatusMessage(msg);
              setSubmitLabel(msg.startsWith('Uploading') ? 'Uploading...' : 'Submitting...');
              appendLog('upload', msg);
            },
            {
              debug: prunaDebugRef.current,
              onDebugLog: (msg) => appendLog('debug', msg),
            }
          );

          if (prunaRes.dryRun) {
            const dryMsg = `Debug dry run (${prunaRes.model}): prediction NOT sent · ${prunaRes.uploadedImages} img, ${prunaRes.uploadedAudios} audio · inspect cURL log below.`;
            runningJobIdRef.current = null;
            runStartedAtRef.current = null;
            activePrunaPredictionIdRef.current = null;
            activeJobFinalizedRef.current = true;
            setAutoPoll(false);
            setStatus('stopped');
            setStatusMessage(dryMsg);
            updateJob(jobId, {
              provider: 'pruna',
              prunaModel: prunaRes.model,
              prunaPredictionId: null,
              status: 'stopped',
              statusMessage: dryMsg,
            });
            appendLog('system', dryMsg);
            return;
          }

          activePrunaPredictionIdRef.current = prunaRes.predictionId;
          updateJob(jobId, {
            provider: 'pruna',
            prunaModel: prunaRes.model,
            prunaPredictionId: prunaRes.predictionId,
          });

          if (prunaRes.status === 'succeeded' && prunaRes.playbackUrl) {
            finalizeActiveJob(
              'completed',
              'Completed on Pruna AI.',
              prunaRes.playbackUrl,
              prunaRes.generationUrl || `${prunaRes.predictionId}.mp4`
            );
            return;
          }

          const runningMsg = `Pruna AI prediction queued (${prunaRes.model} · ${prunaRes.predictionId} · ${prunaRes.uploadedImages} img, ${prunaRes.uploadedAudios} audio · H3 ${prunaRes.promptMode})`;
          setStatus('running');
          setStatusMessage(runningMsg);
          updateJob(jobId, { status: 'running', statusMessage: runningMsg });
          appendLog('submit', runningMsg);
          setAutoPoll(true);
          window.setTimeout(() => {
            runPollRef.current();
          }, 1800);
          return;
        }

        const result = await startGeneration(
          baseUrl,
          sessionHash,
          jobParams,
          jobMedia,
          (msg) => {
            setStatusMessage(msg);
            setSubmitLabel(msg.startsWith('Uploading') ? 'Uploading...' : 'Submitting...');
            appendLog('upload', msg);
          }
        );

        if (result.video) {
          const resolved = resolveMediaUrl(baseUrl, result.video);
          finalizeActiveJob(
            'completed',
            result.status || 'Generation completed.',
            resolved,
            result.video.path
          );
          return;
        }

        const lowered = (result.status || '').toLowerCase();
        if (lowered.includes('already being generated')) {
          // Server still busy — keep polling and wait cleanly rather than failing
          setStatus('running');
          setStatusMessage(result.status);
          updateJob(jobId, { status: 'running', statusMessage: result.status });
          appendLog('submit', result.status);
          setAutoPoll(true);
          return;
        }

        const inferred = inferStatusFromMessage(result.status);
        if (inferred === 'error' || inferred === 'stopped') {
          finalizeActiveJob(inferred, result.status || 'Submission failed.', null, null);
          return;
        }

        setStatus('running');
        setStatusMessage(result.status || 'Job started. Monitoring progress...');
        updateJob(jobId, {
          status: 'running',
          statusMessage: result.status || 'Job started on server.',
        });
        appendLog('submit', result.status || 'Job accepted by server.');
        setAutoPoll(true);
        window.setTimeout(() => {
          runPollRef.current();
        }, 1200);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to start generation.';
        finalizeActiveJob('error', message, null, null);
      } finally {
        dispatchingRef.current = false;
      }
    },
    [sessionHash, clearAdvanceTimer, updateJob, appendLog, finalizeActiveJob]
  );

  const handleRunQueuedJob = useCallback(
    async (jobId: string) => {
      if (dispatchingRef.current || runningJobIdRef.current || chainingRef.current) {
        return;
      }
      const target = jobsRef.current.find((j) => j.id === jobId);
      if (!target) return;

      const needsMedia =
        target.hasStartFrame ||
        target.hasEndFrame ||
        target.referenceCount > 0 ||
        target.voiceCount > 0 ||
        Boolean(target.hasCustomLoraFile);
      let savedMedia = mediaByJobIdRef.current.get(jobId) ?? null;
      if (!savedMedia && needsMedia) {
        savedMedia = await loadJobMediaFromDb(jobId);
        if (savedMedia) {
          mediaByJobIdRef.current.set(jobId, savedMedia);
        }
      }

      if (needsMedia && !savedMedia) {
        const errMsg =
          'Attached files were cleared by a page reload. Remix this job to re-attach them.';
        setAutoRunQueue(false);
        updateJob(jobId, { status: 'error', statusMessage: errMsg });
        setQueuedJobIds((prev) => prev.filter((id) => id !== jobId));
        appendLog('error', errMsg);
        return;
      }

      setQueuedJobIds((prev) => prev.filter((id) => id !== jobId));
      dispatchedFromQueueIdsRef.current.add(jobId);

      let nextMedia: GenerationMedia = savedMedia
        ? cloneMediaSnapshot(savedMedia)
        : createEmptyMedia();

      if (chainQueueRef.current) {
        const fallbackCompleted = jobsRef.current.find(
          (j) => j.id !== jobId && j.status === 'completed' && (j.serverVideoUrl || j.videoUrl)
        );
        const prevVideoUrl =
          lastCompletedVideoRef.current?.videoUrl ||
          videoUrlRef.current ||
          fallbackCompleted?.serverVideoUrl ||
          fallbackCompleted?.videoUrl ||
          null;

        if (prevVideoUrl) {
          chainingRef.current = true;
          try {
            appendLog('queue', 'Chaining: capturing last frame from previous video...');
            const captured = await captureVideoFrame({
              videoUrl: toAbsoluteServerUrl(prevVideoUrl),
              mode: 'last',
            });
            nextMedia = {
              ...nextMedia,
              startFrame: captured.media,
            };
            mediaByJobIdRef.current.set(jobId, nextMedia);
            void saveJobMediaToDb(jobId, nextMedia);
            updateJob(jobId, { hasStartFrame: true });
            appendLog(
              'queue',
              `Chained last frame (${captured.width}×${captured.height}) → Start frame.`
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Unable to capture last frame.';
            appendLog(
              'error',
              `Chain frame capture failed: ${msg} — continuing without chained start frame.`
            );
          } finally {
            chainingRef.current = false;
          }
        } else {
          appendLog('queue', 'Chain enabled, but no previous completed video found yet.');
        }
      }

      appendLog('queue', `Starting queued job: ${target.params.scene.slice(0, 60)}`);
      dispatchGeneration(jobId, target.params, nextMedia);
    },
    [dispatchGeneration, updateJob, appendLog]
  );

  useEffect(() => {
    runQueuedByIdRef.current = handleRunQueuedJob;
  }, [handleRunQueuedJob]);

  const handleParamsChange = useCallback((patch: Partial<GenerationParams>) => {
    setParams((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleMediaChange = useCallback((patch: Partial<GenerationMedia>) => {
    setMedia((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleApplyExample = useCallback((example: ExamplePrompt) => {
    setParams((prev) => ({
      ...prev,
      scene: example.scene,
      spokenLine: example.spokenLine,
      language: example.language,
      soundEffects: example.soundEffects,
      backgroundMusic: example.backgroundMusic,
      dialogueLines: example.spokenLine.trim()
        ? [
            {
              id: makeId('dlg'),
              speakerIndex: 0,
              text: example.spokenLine.trim(),
              language: example.language || 'English',
            },
          ]
        : [],
      finalPromptEdited: false,
    }));
  }, []);

  const handleReset = useCallback(() => {
    setParams(DEFAULT_PARAMS);
    setMedia(createEmptyMedia());
  }, []);

  const buildJobRecord = useCallback(
    (jobId: string, initialStatus: JobStatus, initialMessage: string): JobRecord => {
      const now = new Date().toISOString();
      return {
        id: jobId,
        createdAt: now,
        updatedAt: now,
        status: initialStatus,
        statusMessage: initialMessage,
        provider: connection.provider,
        prunaModel: connection.provider === 'pruna' ? connection.prunaModel : undefined,
        endpointUrl: connection.baseUrl,
        videoUrl: null,
        videoPath: null,
        params: { ...params },
        hasStartFrame: Boolean(media.startFrame),
        hasEndFrame: Boolean(media.endFrame),
        referenceCount: media.references.filter(Boolean).length,
        voiceCount: media.voices.filter(Boolean).length,
        hasCustomLoraFile: Boolean(media.customLoraFile),
      };
    },
    [connection.baseUrl, connection.provider, connection.prunaModel, params, media]
  );

  const enqueueCurrent = useCallback(() => {
    const hasPromptInput = Boolean(
      params.scene.trim() ||
        params.finalPrompt.trim() ||
        params.dialogueLines.some((d) => d.text.trim()) ||
        media.startFrame ||
        media.references.some(Boolean)
    );
    if (!hasPromptInput) return;
    const jobId = makeId('job');
    const snapshot = cloneMediaSnapshot(media);
    const hasAnyMedia =
      snapshot.startFrame ||
      snapshot.endFrame ||
      snapshot.customLoraFile ||
      snapshot.references.some(Boolean) ||
      snapshot.voices.some(Boolean);
    if (hasAnyMedia) {
      mediaByJobIdRef.current.set(jobId, snapshot);
      void saveJobMediaToDb(jobId, snapshot);
    }

    const queuedRecord = buildJobRecord(jobId, 'queued', 'Waiting in queue...');
    setJobs((prev) => [queuedRecord, ...prev]);
    setQueuedJobIds((prev) => {
      const next = [...prev, jobId];
      showQueueNotice(`Added to queue (#${next.length})`);
      return next;
    });
    appendLog('queue', `Queued: ${(params.scene || params.finalPrompt || 'Visual generation').slice(0, 72)}`);
  }, [params, media, buildJobRecord, showQueueNotice, appendLog]);

  const handleSubmit = useCallback(() => {
    const hasPromptInput = Boolean(
      params.scene.trim() ||
        params.finalPrompt.trim() ||
        params.dialogueLines.some((d) => d.text.trim()) ||
        media.startFrame ||
        media.references.some(Boolean)
    );
    if (!hasPromptInput) return;
    if (runningJobIdRef.current || dispatchingRef.current) {
      enqueueCurrent();
      return;
    }

    const jobId = makeId('job');
    const newJob = buildJobRecord(jobId, 'uploading', 'Preparing submission...');
    setJobs((prev) => [newJob, ...prev]);
    dispatchGeneration(jobId, { ...params }, cloneMediaSnapshot(media));
  }, [params, media, enqueueCurrent, buildJobRecord, dispatchGeneration]);

  const handleSaveCharacter = useCallback(async (profile: CharacterProfile) => {
    const saved = await saveCharacterToServer(profile);
    setCharactersError(null);
    setCharacters((prev) => {
      const exists = prev.some((c) => c.id === saved.id);
      const next = exists
        ? prev.map((c) => (c.id === saved.id ? saved : c))
        : [saved, ...prev];
      return next.sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    });
  }, []);

  const handleImportCharacters = useCallback(async (profiles: CharacterProfile[]) => {
    if (profiles.length === 0) return;
    const savedProfiles: CharacterProfile[] = [];
    for (const p of profiles) {
      savedProfiles.push(await saveCharacterToServer(p));
    }
    setCharactersError(null);
    setCharacters((prev) => {
      const byId = new Map(prev.map((c) => [c.id, c]));
      for (const p of savedProfiles) {
        byId.set(p.id, p);
      }
      return Array.from(byId.values()).sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    });
  }, []);

  const handleDeleteCharacter = useCallback(async (id: string) => {
    await deleteCharacterFromServer(id);
    setCharactersError(null);
    setCharacters((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const handleApplyCharacter = useCallback(
    (character: CharacterProfile, imageIndex = 0): { ok: boolean; message: string } => {
      const charImages = getCharacterImages(character);
      const currentRefsCount = media.references.filter(Boolean).length;
      const currentVoicesCount = media.voices.filter(Boolean).length;
      const rawLabels = params.referenceLabels.split(',').map((s) => s.trim());

      const safeImageIndex =
        charImages.length > 0
          ? Math.min(Math.max(0, imageIndex), charImages.length - 1)
          : 0;
      const selectedImage = charImages.length > 0 ? charImages[safeImageIndex] : null;
      const imgSuffix = charImages.length > 1 ? ` (image #${safeImageIndex + 1})` : '';

      // Collapse multi-line character descriptions to a concise single-line label for comma-separated referenceLabels
      const firstLineDesc = (character.description || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);
      const sanitizedLabelSource = (firstLineDesc || character.name).replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      const charLabel =
        sanitizedLabelSource.length > 80
          ? `${sanitizedLabelSource.slice(0, 77).trimEnd()}...`
          : sanitizedLabelSource;

      const buildUpdatedLabels = (
        nextRefs: Array<LocalMediaFile | null>,
        insertedSlot: number,
        insertedLabel: string
      ): string => {
        const labelsBySlot = new Map<number, string>();
        let oldActiveIdx = 0;
        for (let slot = 0; slot < 9; slot++) {
          if (media.references[slot]) {
            const existing = rawLabels[oldActiveIdx] || '';
            if (existing) labelsBySlot.set(slot, existing);
            oldActiveIdx += 1;
          }
        }
        labelsBySlot.set(insertedSlot, insertedLabel);

        const compacted: string[] = [];
        for (let slot = 0; slot < 9; slot++) {
          if (nextRefs[slot]) {
            compacted.push(labelsBySlot.get(slot) || '');
          }
        }
        return compacted
          .filter((l, i) => Boolean(l) || i < compacted.length - 1)
          .join(', ')
          .replace(/,\s*$/, '');
      };

      if (selectedImage && character.audio) {
        if (currentVoicesCount >= 3) {
          return { ok: false, message: 'All 3 voice slots are full. Clear a voice slot first.' };
        }
        if (currentRefsCount >= 9) {
          return { ok: false, message: 'All 9 reference image slots are full.' };
        }

        // Pair selected image + Voice N in the first slot (0..2) where both are free
        const pairedSlot = [0, 1, 2].find(
          (i) => media.references[i] === null && media.voices[i] === null
        );
        if (pairedSlot === undefined) {
          return {
            ok: false,
            message: 'Actor slots (Ref 1–3) are already occupied. Clear one of Ref 1–3 to attach a paired image + voice.',
          };
        }

        const nextRefs = [...media.references];
        nextRefs[pairedSlot] = cloneLocalMedia(selectedImage)!;

        const nextVoices = [...media.voices];
        nextVoices[pairedSlot] = cloneLocalMedia(character.audio)!;

        const finalLabels = buildUpdatedLabels(nextRefs, pairedSlot, charLabel);

        setMedia((prev) => ({
          ...prev,
          references: nextRefs,
          voices: nextVoices,
        }));
        setParams((prev) => ({
          ...prev,
          referenceLabels: finalLabels,
        }));
        return {
          ok: true,
          message: `Added ${character.name}${imgSuffix} to Ref ${pairedSlot + 1} + Voice ${pairedSlot + 1}.`,
        };
      }

      if (selectedImage) {
        const emptyRefSlot = media.references.findIndex((r) => r === null);
        if (emptyRefSlot === -1) {
          return { ok: false, message: 'All 9 reference image slots are full.' };
        }
        const nextRefs = [...media.references];
        nextRefs[emptyRefSlot] = cloneLocalMedia(selectedImage)!;

        const finalLabels = buildUpdatedLabels(nextRefs, emptyRefSlot, charLabel);

        setMedia((prev) => ({ ...prev, references: nextRefs }));
        setParams((prev) => ({
          ...prev,
          referenceLabels: finalLabels,
        }));
        return {
          ok: true,
          message: `Added ${character.name}${imgSuffix} to Ref ${emptyRefSlot + 1}.`,
        };
      }

      if (character.audio) {
        if (currentVoicesCount >= 3) {
          return { ok: false, message: 'All 3 voice slots are full.' };
        }
        if (currentVoicesCount >= currentRefsCount) {
          return {
            ok: false,
            message: `${character.name} only has audio—add a reference image first so the voice has a face to match.`,
          };
        }
        // Prefer an unvoiced Ref slot in 0..2, otherwise first open voice slot
        const matchingSlot = [0, 1, 2].find(
          (i) => media.references[i] !== null && media.voices[i] === null
        );
        const targetVoiceSlot =
          matchingSlot !== undefined
            ? matchingSlot
            : media.voices.findIndex((v) => v === null);
        if (targetVoiceSlot === -1) {
          return { ok: false, message: 'All 3 voice slots are full.' };
        }

        const nextVoices = [...media.voices];
        nextVoices[targetVoiceSlot] = cloneLocalMedia(character.audio)!;
        setMedia((prev) => ({ ...prev, voices: nextVoices }));
        return {
          ok: true,
          message: `Added ${character.name}'s voice to Voice ${targetVoiceSlot + 1}.`,
        };
      }

      return { ok: false, message: 'Character has no image or audio attached.' };
    },
    [media.references, media.voices, params.referenceLabels]
  );

  const handleSaveSet = useCallback(async (profile: SetProfile) => {
    const saved = await saveSetToServer(profile);
    setSetsError(null);
    setSets((prev) => {
      const exists = prev.some((s) => s.id === saved.id);
      const next = exists
        ? prev.map((s) => (s.id === saved.id ? saved : s))
        : [saved, ...prev];
      return next.sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    });
  }, []);

  const handleImportSets = useCallback(async (profiles: SetProfile[]) => {
    if (profiles.length === 0) return;
    const savedProfiles: SetProfile[] = [];
    for (const p of profiles) {
      savedProfiles.push(await saveSetToServer(p));
    }
    setSetsError(null);
    setSets((prev) => {
      const byId = new Map(prev.map((s) => [s.id, s]));
      for (const p of savedProfiles) {
        byId.set(p.id, p);
      }
      return Array.from(byId.values()).sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    });
  }, []);

  const handleDeleteSet = useCallback(async (id: string) => {
    await deleteSetFromServer(id);
    setSetsError(null);
    setSets((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const handleApplySet = useCallback(
    (setItem: SetProfile): { ok: boolean; message: string } => {
      if (!setItem.image) {
        return { ok: false, message: `${setItem.name} has no image attached.` };
      }
      setMedia((prev) => ({
        ...prev,
        startFrame: cloneLocalMedia(setItem.image)!,
      }));
      const msg = `Loaded reference "${setItem.name}" into First Frame.`;
      setStartFrameNotice(msg);
      setStartFrameToken((n) => n + 1);
      appendLog('system', msg);
      return { ok: true, message: msg };
    },
    [appendLog]
  );

  const handleAddSetToOtherRef = useCallback(
    (setItem: SetProfile): { ok: boolean; message: string } => {
      if (!setItem.image) {
        return { ok: false, message: `${setItem.name} has no image attached.` };
      }
      const emptyOtherSlot = [3, 4, 5, 6, 7, 8].find((i) => media.references[i] === null);
      if (emptyOtherSlot === undefined) {
        return { ok: false, message: 'All 6 Other Reference slots (Ref 4–9) are full.' };
      }
      const nextRefs = [...media.references];
      nextRefs[emptyOtherSlot] = cloneLocalMedia(setItem.image)!;
      const cleanSetLabel = setItem.name.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      const nextLabels = compactReferenceLabelsAfterRefChange(
        media.references,
        nextRefs,
        params.referenceLabels,
        { [emptyOtherSlot]: cleanSetLabel }
      );
      setMedia((prev) => ({ ...prev, references: nextRefs }));
      setParams((prev) => ({ ...prev, referenceLabels: nextLabels }));
      const msg = `Added reference "${setItem.name}" to Other References (Ref ${emptyOtherSlot + 1}).`;
      appendLog('system', msg);
      return { ok: true, message: msg };
    },
    [media.references, params.referenceLabels, appendLog]
  );

  const handleSnapshotStartFrame = useCallback(
    (capturedMedia: LocalMediaFile, info: string) => {
      setMedia((prev) => ({
        ...prev,
        startFrame: capturedMedia,
      }));
      setStartFrameNotice('Captured video frame loaded into Start frame.');
      setStartFrameToken((n) => n + 1);
      appendLog('system', info);
      if (activeTab === 'monitor') {
        setActiveTab('compose');
      }
    },
    [activeTab, appendLog]
  );

  const handleMoveQueueItem = useCallback((jobId: string, direction: 'up' | 'down') => {
    setQueuedJobIds((prev) => {
      const idx = prev.indexOf(jobId);
      if (idx === -1) return prev;
      const swapWith = direction === 'up' ? idx - 1 : idx + 1;
      if (swapWith < 0 || swapWith >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[swapWith]] = [copy[swapWith], copy[idx]];
      return copy;
    });
  }, []);

  const handleRemoveQueueItem = useCallback(
    (jobId: string) => {
      mediaByJobIdRef.current.delete(jobId);
      setQueuedJobIds((prev) => prev.filter((id) => id !== jobId));
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      appendLog('queue', 'Removed item from queue.');
    },
    [appendLog]
  );

  const handleClearQueue = useCallback(() => {
    clearAdvanceTimer();
    setQueuedJobIds((prev) => {
      for (const id of prev) {
        mediaByJobIdRef.current.delete(id);
      }
      setJobs((jobsPrev) => jobsPrev.filter((j) => !prev.includes(j.id)));
      return [];
    });
    appendLog('queue', 'Cleared all queued jobs.');
  }, [clearAdvanceTimer, appendLog]);

  const handleStop = useCallback(async () => {
    clearAdvanceTimer();
    setAutoRunQueue(false);
    if (activeJobProviderRef.current === 'pruna' || providerRef.current === 'pruna') {
      finalizeActiveJob('stopped', 'Stopped monitoring Pruna AI prediction.', null, null);
      return;
    }
    try {
      const res = await stopGeneration(baseUrlRef.current, sessionHash);
      setStatusMessage(res.status || 'Stop requested.');
      appendLog('stop', res.status || 'Stop requested.');
      const inferred = inferStatusFromMessage(res.status);
      if (inferred === 'stopped') {
        finalizeActiveJob('stopped', res.status, null, null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send stop command.';
      appendLog('error', msg);
      setStatusMessage(msg);
    }
  }, [clearAdvanceTimer, sessionHash, appendLog, finalizeActiveJob]);

  const handleLoadLatest = useCallback(async () => {
    if (providerRef.current === 'pruna') {
      const selectedJobObj = selectedJobIdRef.current
        ? jobsRef.current.find((j) => j.id === selectedJobIdRef.current)
        : jobsRef.current.find((j) => j.provider === 'pruna' && j.prunaPredictionId);
      if (selectedJobObj?.prunaPredictionId) {
        try {
          const prunaRes = await pollPrunaPrediction(selectedJobObj.prunaPredictionId, {
            debug: prunaDebugRef.current,
            onDebugLog: (msg) => appendLog('debug', msg),
          });
          if (prunaRes.status === 'succeeded' && prunaRes.playbackUrl) {
            setVideoUrl(prunaRes.playbackUrl);
            setVideoPath(prunaRes.generationUrl || `${selectedJobObj.prunaPredictionId}.mp4`);
            setStatus('completed');
            setStatusMessage('Loaded Pruna AI video.');
            updateJob(selectedJobObj.id, {
              videoUrl: prunaRes.playbackUrl,
              videoPath: prunaRes.generationUrl || `${selectedJobObj.prunaPredictionId}.mp4`,
              status: 'completed',
              statusMessage: 'Completed on Pruna AI.',
            });
            void pullCompletedVideoToServer(
              prunaRes.playbackUrl,
              prunaRes.generationUrl,
              selectedJobObj.params.scene,
              selectedJobObj.id
            );
            return;
          }
          setStatusMessage(`Pruna AI status: ${prunaRes.status}`);
          appendLog('latest', `Pruna AI prediction ${selectedJobObj.prunaPredictionId}: ${prunaRes.status}`);
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to check Pruna prediction.';
          setStatusMessage(msg);
          appendLog('error', msg);
          return;
        }
      }
      await refreshServerVideos();
      appendLog('latest', 'Refreshed /videos archive.');
      return;
    }

    const baseUrl = baseUrlRef.current;
    try {
      const liveProgress = await fetchAiProgress(baseUrl);
      if (liveProgress) setProgress(liveProgress);

      const { bestUrl, bestPath, fullStatus } = await resolveCompletedArtifacts(
        baseUrl,
        liveProgress
      );

      setStatusMessage(fullStatus || 'Checked server outputs.');
      appendLog('latest', fullStatus || 'Checked latest output.');

      if (bestUrl) {
        setVideoUrl(bestUrl);
        setVideoPath(bestPath);
        setStatus('completed');

        const targetId = selectedJobIdRef.current || runningJobIdRef.current;
        if (targetId) {
          updateJob(targetId, {
            videoUrl: bestUrl,
            videoPath: bestPath,
            status: 'completed',
            statusMessage: fullStatus || 'Loaded latest video from server.',
          });
          const targetJob = jobsRef.current.find((j) => j.id === targetId);
          void pullCompletedVideoToServer(bestUrl, bestPath, targetJob?.params.scene, targetId);
        } else {
          const recoveredId = makeId('job');
          const now = new Date().toISOString();
          const sceneText =
            params.scene ||
            basename(bestPath) ||
            liveProgress?.video ||
            'Recovered server video';
          const recovered: JobRecord = {
            id: recoveredId,
            createdAt: now,
            updatedAt: now,
            status: 'completed',
            statusMessage: fullStatus || 'Loaded latest video from server.',
            endpointUrl: baseUrl,
            videoUrl: bestUrl,
            videoPath: bestPath,
            params: {
              ...params,
              scene: sceneText,
            },
            hasStartFrame: false,
            hasEndFrame: false,
            referenceCount: 0,
            voiceCount: 0,
          };
          setSelectedJobId(recoveredId);
          setJobs((prev) => [recovered, ...prev]);
          void pullCompletedVideoToServer(bestUrl, bestPath, sceneText, recoveredId);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load latest video.';
      setStatusMessage(msg);
      appendLog('error', msg);
    }
  }, [params, resolveCompletedArtifacts, appendLog, updateJob, pullCompletedVideoToServer]);

  const handleSelectJob = useCallback((job: JobRecord) => {
    setSelectedJobId(job.id);
    setStatus(job.status);
    setStatusMessage(job.statusMessage);
    setVideoUrl(job.serverVideoUrl || job.videoUrl);
    setVideoPath(job.videoPath);
    setElapsedMs(job.durationMs ?? 0);
  }, []);

  const handleWatchJob = useCallback(
    (job: JobRecord) => {
      handleSelectJob(job);
      setActiveTab('monitor');
    },
    [handleSelectJob]
  );

  const handleWatchServerVideo = useCallback((video: ServerVideoRecord) => {
    setSelectedJobId(null);
    setStatus('completed');
    setStatusMessage(video.prompt || `Loaded ${video.name} from /videos.`);
    setVideoUrl(video.url);
    setVideoPath(video.name);
    setElapsedMs(0);
    setActiveTab('monitor');
  }, []);

  const handleDeleteServerVideo = useCallback(async (name: string) => {
    await deleteServerVideo(name);
    setServerVideos((prev) => prev.filter((v) => v.name !== name));
  }, []);

  const handleServerThumbnailSaved = useCallback((name: string, thumbnailUrl: string) => {
    setServerVideos((prev) =>
      prev.map((v) => (v.name === name ? { ...v, thumbnailUrl } : v))
    );
  }, []);

  const handleRemixJob = useCallback(
    async (job: JobRecord) => {
      setParams({ ...job.params });
      setActiveTab('compose');

      let restored: GenerationMedia | null = null;
      const inMem = mediaByJobIdRef.current.get(job.id);
      if (inMem && hasRemixableMedia(inMem)) {
        restored = cloneMediaWithFreshUrls(inMem);
      }

      if (!restored) {
        const fromDb = await loadJobMediaFromDb(job.id);
        if (fromDb && hasRemixableMedia(fromDb)) {
          restored = fromDb;
        }
      }

      if (!restored) {
        const serverMatch = job.serverVideoUrl
          ? serverVideos.find((v) => v.url === job.serverVideoUrl)
          : undefined;
        const archiveRefs = job.archivedRefs || serverMatch?.refs || null;
        if (archiveRefs) {
          restored = await hydrateArchivedMedia(archiveRefs);
        }
      }

      const nextMedia = restored ?? createEmptyMedia();
      setMedia(nextMedia);

      const imgCount =
        (nextMedia.startFrame ? 1 : 0) +
        (nextMedia.endFrame ? 1 : 0) +
        nextMedia.references.filter(Boolean).length;
      const audioCount = nextMedia.voices.filter(Boolean).length;
      const expectedAny =
        job.hasStartFrame || job.hasEndFrame || job.referenceCount > 0 || job.voiceCount > 0;

      if (imgCount > 0 || audioCount > 0) {
        appendLog(
          'system',
          `Remixed job: loaded ${imgCount} image${imgCount === 1 ? '' : 's'} and ${audioCount} audio clip${audioCount === 1 ? '' : 's'} into Compose.`
        );
      } else if (expectedAny) {
        appendLog(
          'system',
          'Remixed job settings. Original reference files were not archived for this older run.'
        );
      }
    },
    [serverVideos, appendLog]
  );

  const handleRemixServerVideo = useCallback(
    async (video: ServerVideoRecord) => {
      if (video.params) {
        setParams({ ...DEFAULT_PARAMS, ...video.params });
      } else if (video.prompt) {
        setParams((prev) => ({
          ...prev,
          scene: video.prompt,
          finalPromptEdited: false,
        }));
      }
      setActiveTab('compose');

      const restored = await hydrateArchivedMedia(video.refs);
      setMedia(restored);

      const imgCount =
        (restored.startFrame ? 1 : 0) +
        (restored.endFrame ? 1 : 0) +
        restored.references.filter(Boolean).length;
      const audioCount = restored.voices.filter(Boolean).length;
      if (imgCount > 0 || audioCount > 0) {
        appendLog(
          'system',
          `Remixed ${video.name}: loaded ${imgCount} image${imgCount === 1 ? '' : 's'} and ${audioCount} audio clip${audioCount === 1 ? '' : 's'}.`
        );
      } else {
        appendLog(
          'system',
          `Remixed ${video.name} prompt into Compose (no archived reference media on this video).`
        );
      }
    },
    [appendLog]
  );

  const handleDeleteJob = useCallback((id: string) => {
    mediaByJobIdRef.current.delete(id);
    void deleteJobMediaFromDb(id);
    setQueuedJobIds((prev) => prev.filter((qid) => qid !== id));
    setJobs((prev) => prev.filter((j) => j.id !== id));
    if (selectedJobIdRef.current === id) {
      setSelectedJobId(null);
    }
    if (runningJobIdRef.current === id) {
      runningJobIdRef.current = null;
      activeJobFinalizedRef.current = true;
    }
  }, []);

  const handleSaveEndpoint = useCallback(
    (config: { provider: ApiProvider; baseUrl: string; prunaModel: PrunaModelChoice }) => {
      pollStateRef.current = 0;
      setProgress(null);
      providerRef.current = config.provider;
      prunaModelRef.current = config.prunaModel;
      baseUrlRef.current = config.baseUrl;
      runConnectionCheck(config);
    },
    [runConnectionCheck]
  );

  const handleToggleAutoRunQueue = useCallback(() => {
    setAutoRunQueue((prev) => {
      const next = !prev;
      if (next && !runningJobIdRef.current && !dispatchingRef.current && queuedJobIdsRef.current.length > 0) {
        // Let the user trigger manually or start when resuming if previous job already completed
        if (status === 'completed') {
          window.setTimeout(() => {
            if (autoRunQueueRef.current && !runningJobIdRef.current && !dispatchingRef.current) {
              const nextId = queuedJobIdsRef.current[0];
              if (nextId) runQueuedByIdRef.current(nextId);
            }
          }, 300);
        }
      } else if (!next) {
        clearAdvanceTimer();
      }
      return next;
    });
  }, [status, clearAdvanceTimer]);

  const handleToggleChainQueue = useCallback((enabled: boolean) => {
    setChainQueue(enabled);
    appendLog(
      'queue',
      enabled
        ? 'Chain enabled: previous video last frame will be used as first frame for queued jobs.'
        : 'Chain disabled.'
    );
  }, [appendLog]);

  const hasInMemoryMedia = useCallback((jobId: string) => {
    return mediaByJobIdRef.current.has(jobId);
  }, []);

  const queuedJobs = useMemo(() => {
    const byId = new Map(jobs.map((j) => [j.id, j]));
    return queuedJobIds
      .map((id) => byId.get(id))
      .filter((j): j is JobRecord => Boolean(j && j.status === 'queued'));
  }, [jobs, queuedJobIds]);

  const recentJobs = useMemo(() => jobs.filter((j) => j.status !== 'queued'), [jobs]);

  const activeJob = jobs.find((j) => j.id === selectedJobId) ?? null;
  const serverActive = Boolean(runningJobIdRef.current) || dispatchingRef.current;
  const isBusy = serverActive && (status === 'uploading' || status === 'submitting');
  const isRunning = serverActive && !isBusy;

  return (
    <div className="min-h-screen bg-[#0B0D10] text-[#F1F3F7] flex flex-col">
      <TopBar
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          if (tab === 'library' || tab === 'timeline') {
            refreshServerVideos();
          }
        }}
        connection={connection}
        isRunning={serverActive}
        queueCount={queuedJobs.length}
        charactersCount={characters.length}
        setsCount={sets.length}
        libraryCount={serverVideos.length > 0 ? serverVideos.length : jobs.length}
        timelineCount={timelineClips.length}
        onOpenEndpointModal={() => setEndpointModalOpen(true)}
      />

      <main className="flex-1">
        {activeTab === 'compose' && (
          <div className="mx-auto grid max-w-[1440px] grid-cols-1 lg:grid-cols-12 items-start">
            <div className="lg:col-span-7">
              <ComposerPanel
                params={params}
                media={media}
                connection={connection}
                sessionHash={sessionHash}
                isBusy={isBusy}
                isRunning={isRunning}
                submitLabel={submitLabel}
                queueCount={queuedJobs.length}
                queueNotice={queueNotice}
                characters={characters}
                sets={sets}
                startFrameToken={startFrameToken}
                startFrameNotice={startFrameNotice}
                latestVideoUrl={videoUrl}
                onParamsChange={handleParamsChange}
                onMediaChange={handleMediaChange}
                onApplyExample={handleApplyExample}
                onApplyCharacter={handleApplyCharacter}
                onOpenCharacters={() => setActiveTab('characters')}
                onApplySet={handleApplySet}
                onAddSetToOtherRef={handleAddSetToOtherRef}
                onOpenSets={() => setActiveTab('sets')}
                onReset={handleReset}
                onSubmit={handleSubmit}
                onEnqueue={enqueueCurrent}
                chainQueue={chainQueue}
                onToggleChainQueue={handleToggleChainQueue}
                onStop={handleStop}
              />
            </div>

            <div className="lg:col-span-5">
              <MonitorPanel
                mode="sidebar"
                status={status}
                statusMessage={statusMessage}
                progress={progress}
                videoUrl={videoUrl}
                videoPath={videoPath}
                activeJob={activeJob}
                elapsedMs={elapsedMs}
                autoPoll={autoPoll}
                isPolling={isPolling}
                logs={logs}
                queuedJobs={queuedJobs}
                autoRunQueue={autoRunQueue}
                chainQueue={chainQueue}
                hasInMemoryMedia={hasInMemoryMedia}
                recentJobs={recentJobs}
                onToggleAutoPoll={() => setAutoPoll((v) => !v)}
                onPollNow={runPoll}
                onStop={handleStop}
                onLoadLatest={handleLoadLatest}
                onSelectJob={handleSelectJob}
                onRemixJob={handleRemixJob}
                onClearLogs={() => setLogs([])}
                isPruna={connection.provider === 'pruna'}
                prunaDebug={prunaDebug}
                onTogglePrunaDebug={handleTogglePrunaDebug}
                onToggleAutoRunQueue={handleToggleAutoRunQueue}
                onToggleChainQueue={handleToggleChainQueue}
                onMoveQueueItem={handleMoveQueueItem}
                onRemoveQueueItem={handleRemoveQueueItem}
                onRunQueuedNow={handleRunQueuedJob}
                onClearQueue={handleClearQueue}
                onSnapshotStartFrame={handleSnapshotStartFrame}
                onPullToServerFolder={pullCompletedVideoToServer}
              />
            </div>
          </div>
        )}

        {activeTab === 'monitor' && (
          <MonitorPanel
            mode="full"
            status={status}
            statusMessage={statusMessage}
            progress={progress}
            videoUrl={videoUrl}
            videoPath={videoPath}
            activeJob={activeJob}
            elapsedMs={elapsedMs}
            autoPoll={autoPoll}
            isPolling={isPolling}
            logs={logs}
            queuedJobs={queuedJobs}
            autoRunQueue={autoRunQueue}
            chainQueue={chainQueue}
            hasInMemoryMedia={hasInMemoryMedia}
            recentJobs={recentJobs}
            onToggleAutoPoll={() => setAutoPoll((v) => !v)}
            onPollNow={runPoll}
            onStop={handleStop}
            onLoadLatest={handleLoadLatest}
            onSelectJob={handleSelectJob}
            onRemixJob={handleRemixJob}
            onClearLogs={() => setLogs([])}
            isPruna={connection.provider === 'pruna'}
            prunaDebug={prunaDebug}
            onTogglePrunaDebug={handleTogglePrunaDebug}
            onToggleAutoRunQueue={handleToggleAutoRunQueue}
            onToggleChainQueue={handleToggleChainQueue}
            onMoveQueueItem={handleMoveQueueItem}
            onRemoveQueueItem={handleRemoveQueueItem}
            onRunQueuedNow={handleRunQueuedJob}
            onClearQueue={handleClearQueue}
            onSnapshotStartFrame={handleSnapshotStartFrame}
            onPullToServerFolder={pullCompletedVideoToServer}
          />
        )}

        {activeTab === 'characters' && (
          <CharactersView
            characters={characters}
            charactersLoading={charactersLoading}
            charactersError={charactersError}
            onRefreshCharacters={refreshCharacters}
            onSaveCharacter={handleSaveCharacter}
            onImportCharacters={handleImportCharacters}
            onDeleteCharacter={handleDeleteCharacter}
            onApplyCharacter={(char, imageIndex) => {
              const res = handleApplyCharacter(char, imageIndex);
              if (res.ok) {
                setActiveTab('compose');
              }
              return res;
            }}
            onGoToCompose={() => setActiveTab('compose')}
          />
        )}

        {activeTab === 'sets' && (
          <SetsView
            sets={sets}
            setsLoading={setsLoading}
            setsError={setsError}
            onRefreshSets={refreshSets}
            onSaveSet={handleSaveSet}
            onImportSets={handleImportSets}
            onDeleteSet={handleDeleteSet}
            onApplySet={(setItem) => {
              const res = handleApplySet(setItem);
              if (res.ok) {
                setActiveTab('compose');
              }
              return res;
            }}
            onAddToOtherRef={handleAddSetToOtherRef}
            onGoToCompose={() => setActiveTab('compose')}
          />
        )}

        {activeTab === 'library' && (
          <LibraryView
            jobs={jobs}
            serverVideos={serverVideos}
            serverVideosLoading={serverVideosLoading}
            serverVideosError={serverVideosError}
            onRefreshServerVideos={refreshServerVideos}
            onDeleteServerVideo={handleDeleteServerVideo}
            onServerThumbnailSaved={handleServerThumbnailSaved}
            onWatchServerVideo={handleWatchServerVideo}
            onRemixServerVideo={handleRemixServerVideo}
            onAddServerVideoToTimeline={handleAddServerVideoToTimeline}
            onAddJobToTimeline={handleAddJobVideoToTimeline}
            onOpenTimeline={() => setActiveTab('timeline')}
            onSnapshotStartFrame={handleSnapshotStartFrame}
            onWatch={handleWatchJob}
            onRemix={handleRemixJob}
            onDelete={handleDeleteJob}
            onClearAll={() => {
              clearAdvanceTimer();
              mediaByJobIdRef.current.clear();
              void clearJobMediaDb();
              setQueuedJobIds([]);
              setJobs([]);
              setSelectedJobId(null);
            }}
            onLoadLatest={handleLoadLatest}
            onStartCompose={() => setActiveTab('compose')}
          />
        )}

        {activeTab === 'timeline' && (
          <TimelineView
            clips={timelineClips}
            serverVideos={serverVideos}
            serverVideosLoading={serverVideosLoading}
            jobs={jobs}
            onRefreshServerVideos={refreshServerVideos}
            onAddServerVideo={handleAddServerVideoToTimeline}
            onAddJobVideo={handleAddJobVideoToTimeline}
            onUpdateClip={handleUpdateTimelineClip}
            onReorderClips={handleReorderTimelineClips}
            onDuplicateClip={handleDuplicateTimelineClip}
            onRemoveClip={handleRemoveTimelineClip}
            onClearTimeline={handleClearTimeline}
            onGoToLibrary={() => {
              refreshServerVideos();
              setActiveTab('library');
            }}
            onGoToCompose={() => setActiveTab('compose')}
          />
        )}

        {activeTab === 'schema' && (
          <SchemaView
            connection={connection}
            params={params}
            media={media}
            onTestConnection={() => runConnectionCheck()}
            onOpenEndpointModal={() => setEndpointModalOpen(true)}
          />
        )}
      </main>

      <EndpointModal
        open={endpointModalOpen}
        connection={connection}
        prunaDebug={prunaDebug}
        onTogglePrunaDebug={handleTogglePrunaDebug}
        onDebugLog={(msg) => appendLog('debug', msg)}
        onClose={() => setEndpointModalOpen(false)}
        onSaveEndpoint={handleSaveEndpoint}
      />
    </div>
  );
}
