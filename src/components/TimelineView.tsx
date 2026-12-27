import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
  GripVertical,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  Scissors,
  Search,
  SkipBack,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { JobRecord, ServerVideoRecord, TimelineClip } from '../types';
import { formatRelativeTime } from '../lib/gradioClient';
import { toAbsoluteServerUrl } from '../lib/serverVideos';

interface TimelineViewProps {
  clips: TimelineClip[];
  serverVideos: ServerVideoRecord[];
  serverVideosLoading: boolean;
  jobs: JobRecord[];
  onRefreshServerVideos: () => void;
  onAddServerVideo: (video: ServerVideoRecord) => void;
  onAddJobVideo: (job: JobRecord) => void;
  onUpdateClip: (id: string, patch: Partial<TimelineClip>) => void;
  onReorderClips: (fromIndex: number, toIndex: number) => void;
  onDuplicateClip: (id: string) => void;
  onRemoveClip: (id: string) => void;
  onClearTimeline: () => void;
  onGoToLibrary: () => void;
  onGoToCompose: () => void;
}

type BinSource = 'server' | 'history';

const SPEED_OPTIONS = [0.5, 1, 1.5, 2] as const;

function isSafeMediaUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function getClipStart(clip: TimelineClip): number {
  const dur = Math.max(0.1, Number.isFinite(clip.durationSec) ? clip.durationSec : 5);
  return Math.max(0, Math.min(clip.trimStart || 0, Math.max(0, dur - 0.1)));
}

function getClipEnd(clip: TimelineClip): number {
  const dur = Math.max(0.1, Number.isFinite(clip.durationSec) ? clip.durationSec : 5);
  const start = getClipStart(clip);
  if (clip.trimEnd === null || !Number.isFinite(clip.trimEnd)) return dur;
  return Math.max(start + 0.1, Math.min(clip.trimEnd, dur));
}

function getClipEffectiveDuration(clip: TimelineClip): number {
  return Math.max(0.1, getClipEnd(clip) - getClipStart(clip));
}

function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function TimelineView({
  clips,
  serverVideos,
  serverVideosLoading,
  jobs,
  onRefreshServerVideos,
  onAddServerVideo,
  onAddJobVideo,
  onUpdateClip,
  onReorderClips,
  onDuplicateClip,
  onRemoveClip,
  onClearTimeline,
  onGoToLibrary,
  onGoToCompose,
}: TimelineViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoPlayOnSwitchRef = useRef(false);
  const pendingSeekOffsetRef = useRef<number | null>(null);

  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(clips[0]?.id ?? null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [clipLocalTime, setClipLocalTime] = useState(0);
  const [loop, setLoop] = useState(false);
  const [muteAll, setMuteAll] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<(typeof SPEED_OPTIONS)[number]>(1);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

  const [binSource, setBinSource] = useState<BinSource>('server');
  const [binQuery, setBinQuery] = useState('');

  // Keep activeIndex and selectedClipId valid when clips list changes
  useEffect(() => {
    if (clips.length === 0) {
      setActiveIndex(0);
      setSelectedClipId(null);
      setIsPlaying(false);
      setClipLocalTime(0);
      setMediaError(null);
      return;
    }
    if (activeIndex >= clips.length) {
      setActiveIndex(clips.length - 1);
    }
    if (!selectedClipId || !clips.some((c) => c.id === selectedClipId)) {
      setSelectedClipId(clips[Math.min(activeIndex, clips.length - 1)].id);
    }
  }, [clips, activeIndex, selectedClipId]);

  const clipSegments = useMemo(() => {
    let cursor = 0;
    return clips.map((clip, index) => {
      const inSec = getClipStart(clip);
      const outSec = getClipEnd(clip);
      const lengthSec = Math.max(0.1, outSec - inSec);
      const startOnTimeline = cursor;
      cursor += lengthSec;
      return {
        clip,
        index,
        inSec,
        outSec,
        lengthSec,
        startOnTimeline,
        endOnTimeline: cursor,
      };
    });
  }, [clips]);

  const totalDuration =
    clipSegments.length > 0 ? clipSegments[clipSegments.length - 1].endOnTimeline : 0;

  const safeActiveIndex = clips.length > 0 ? Math.min(activeIndex, clips.length - 1) : 0;
  const activeSegment = clipSegments[safeActiveIndex] ?? null;
  const activeClip = activeSegment?.clip ?? null;
  const nextClip = clips[safeActiveIndex + 1] ?? (loop && clips.length > 1 ? clips[0] : null);

  const selectedSegment =
    clipSegments.find((s) => s.clip.id === selectedClipId) ?? activeSegment ?? null;
  const selectedClip = selectedSegment?.clip ?? null;

  const activeOffsetWithinClip = activeSegment
    ? Math.max(0, Math.min(activeSegment.lengthSec, clipLocalTime - activeSegment.inSec))
    : 0;
  const sequenceTime = activeSegment
    ? activeSegment.startOnTimeline + activeOffsetWithinClip
    : 0;
  const playheadPercent =
    totalDuration > 0 ? Math.max(0, Math.min(100, (sequenceTime / totalDuration) * 100)) : 0;

  // Apply mute & playback speed to the active video element
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeClip) return;
    el.muted = muteAll || activeClip.muted;
    el.playbackRate = playbackRate;
  }, [muteAll, playbackRate, activeClip]);

  // Synchronize source/seek when active clip changes
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeClip || !activeSegment) return;
    setMediaError(null);
    const targetOffset =
      pendingSeekOffsetRef.current !== null ? pendingSeekOffsetRef.current : 0;
    pendingSeekOffsetRef.current = null;
    const targetTime = Math.max(
      activeSegment.inSec,
      Math.min(activeSegment.outSec - 0.05, activeSegment.inSec + targetOffset)
    );

    const applySeekAndPlay = () => {
      try {
        el.currentTime = targetTime;
      } catch {
        // Ignore seek before metadata ready
      }
      setClipLocalTime(targetTime);
      el.muted = muteAll || activeClip.muted;
      el.playbackRate = playbackRate;
      if (shouldAutoPlayOnSwitchRef.current) {
        shouldAutoPlayOnSwitchRef.current = false;
        void el.play().catch(() => {
          setIsPlaying(false);
        });
      }
    };

    if (el.readyState >= 1) {
      applySeekAndPlay();
    } else {
      const onReady = () => applySeekAndPlay();
      el.addEventListener('loadedmetadata', onReady, { once: true });
      return () => el.removeEventListener('loadedmetadata', onReady);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeClip?.id]);

  // Probe durations for clips that don't have a real metadata duration yet
  const probedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const candidates = clips.filter(
      (c) => !probedIdsRef.current.has(c.id) && isSafeMediaUrl(c.videoUrl)
    );
    if (candidates.length === 0) return;

    const created: HTMLVideoElement[] = [];
    for (const clip of candidates) {
      probedIdsRef.current.add(clip.id);
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.muted = true;
      probe.src = toAbsoluteServerUrl(clip.videoUrl);
      probe.onloadedmetadata = () => {
        if (Number.isFinite(probe.duration) && probe.duration > 0.1) {
          if (Math.abs(probe.duration - clip.durationSec) > 0.08) {
            onUpdateClip(clip.id, {
              durationSec: probe.duration,
              trimEnd:
                clip.trimEnd !== null && clip.trimEnd > probe.duration
                  ? probe.duration
                  : clip.trimEnd,
            });
          }
        }
        probe.removeAttribute('src');
        probe.load();
      };
      probe.onerror = () => {
        probe.removeAttribute('src');
      };
      created.push(probe);
    }
    return () => {
      for (const p of created) {
        p.onloadedmetadata = null;
        p.onerror = null;
      }
    };
  }, [clips, onUpdateClip]);

  const advanceToNextClip = useCallback(() => {
    if (clips.length === 0) return;
    if (safeActiveIndex + 1 < clips.length) {
      const nextIdx = safeActiveIndex + 1;
      shouldAutoPlayOnSwitchRef.current = true;
      pendingSeekOffsetRef.current = 0;
      setActiveIndex(nextIdx);
      setSelectedClipId(clips[nextIdx].id);
      setIsPlaying(true);
      return;
    }
    if (loop) {
      shouldAutoPlayOnSwitchRef.current = true;
      pendingSeekOffsetRef.current = 0;
      if (clips.length === 1 && videoRef.current && activeSegment) {
        videoRef.current.currentTime = activeSegment.inSec;
        setClipLocalTime(activeSegment.inSec);
        void videoRef.current.play().catch(() => setIsPlaying(false));
      } else {
        setActiveIndex(0);
        setSelectedClipId(clips[0].id);
      }
      setIsPlaying(true);
      return;
    }
    // Reached end of timeline
    setIsPlaying(false);
    if (activeSegment && videoRef.current) {
      videoRef.current.pause();
      setClipLocalTime(activeSegment.outSec);
    }
  }, [clips, safeActiveIndex, loop, activeSegment]);

  const handleTogglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el || !activeClip || !activeSegment) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
      return;
    }
    // If at end of sequence, restart from beginning
    if (
      safeActiveIndex === clips.length - 1 &&
      el.currentTime >= activeSegment.outSec - 0.08
    ) {
      if (clips.length > 1) {
        shouldAutoPlayOnSwitchRef.current = true;
        pendingSeekOffsetRef.current = 0;
        setActiveIndex(0);
        setSelectedClipId(clips[0].id);
        setIsPlaying(true);
        return;
      }
      el.currentTime = activeSegment.inSec;
      setClipLocalTime(activeSegment.inSec);
    } else if (el.currentTime < activeSegment.inSec || el.currentTime >= activeSegment.outSec) {
      el.currentTime = activeSegment.inSec;
      setClipLocalTime(activeSegment.inSec);
    }
    el.muted = muteAll || activeClip.muted;
    el.playbackRate = playbackRate;
    setIsPlaying(true);
    void el.play().catch(() => {
      setIsPlaying(false);
    });
  }, [activeClip, activeSegment, clips, isPlaying, muteAll, playbackRate, safeActiveIndex]);

  // Keyboard shortcut: Spacebar to play/pause
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || clips.length === 0) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') {
        return;
      }
      e.preventDefault();
      handleTogglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clips.length, handleTogglePlay]);

  const jumpToClip = (index: number, offsetSec = 0, autoPlay = isPlaying) => {
    if (index < 0 || index >= clips.length) return;
    const targetSeg = clipSegments[index];
    if (!targetSeg) return;
    setSelectedClipId(targetSeg.clip.id);
    if (index === safeActiveIndex && videoRef.current) {
      const targetTime = Math.max(
        targetSeg.inSec,
        Math.min(targetSeg.outSec - 0.05, targetSeg.inSec + offsetSec)
      );
      try {
        videoRef.current.currentTime = targetTime;
      } catch {
        // ignore
      }
      setClipLocalTime(targetTime);
      if (autoPlay) {
        void videoRef.current.play().catch(() => setIsPlaying(false));
      }
      return;
    }
    shouldAutoPlayOnSwitchRef.current = autoPlay;
    pendingSeekOffsetRef.current = offsetSec;
    setActiveIndex(index);
  };

  const seekSequenceTo = (targetTimelineSec: number) => {
    if (clipSegments.length === 0) return;
    const clamped = Math.max(0, Math.min(totalDuration, targetTimelineSec));
    const found =
      clipSegments.find((s) => clamped >= s.startOnTimeline && clamped <= s.endOnTimeline) ??
      clipSegments[clipSegments.length - 1];
    const offset = Math.max(0, clamped - found.startOnTimeline);
    jumpToClip(found.index, offset, isPlaying);
  };

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!trackRef.current || totalDuration <= 0) return;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekSequenceTo(ratio * totalDuration);
  };

  const handleVideoTimeUpdate = () => {
    const el = videoRef.current;
    if (!el || !activeSegment) return;
    const t = el.currentTime;
    setClipLocalTime(t);
    if (isPlaying && t >= activeSegment.outSec - 0.04) {
      advanceToNextClip();
    }
  };

  const handleVideoLoadedMetadata = () => {
    const el = videoRef.current;
    if (!el || !activeClip) return;
    if (Number.isFinite(el.duration) && el.duration > 0.1) {
      if (Math.abs(el.duration - activeClip.durationSec) > 0.08) {
        onUpdateClip(activeClip.id, {
          durationSec: el.duration,
          trimEnd:
            activeClip.trimEnd !== null && activeClip.trimEnd > el.duration
              ? el.duration
              : activeClip.trimEnd,
        });
      }
    }
  };

  const handleMoveSelected = (delta: -1 | 1) => {
    if (!selectedSegment) return;
    const from = selectedSegment.index;
    const to = from + delta;
    if (to < 0 || to >= clips.length) return;
    onReorderClips(from, to);
    if (safeActiveIndex === from) setActiveIndex(to);
    else if (safeActiveIndex === to) setActiveIndex(from);
  };

  // Filtered Library Media Bin items
  const filteredServerVideos = useMemo(() => {
    const q = binQuery.trim().toLowerCase();
    if (!q) return serverVideos;
    return serverVideos.filter(
      (v) => v.name.toLowerCase().includes(q) || v.prompt.toLowerCase().includes(q)
    );
  }, [serverVideos, binQuery]);

  const playableJobs = useMemo(
    () => jobs.filter((j) => isSafeMediaUrl(j.serverVideoUrl || j.videoUrl)),
    [jobs]
  );

  const filteredPlayableJobs = useMemo(() => {
    const q = binQuery.trim().toLowerCase();
    if (!q) return playableJobs;
    return playableJobs.filter(
      (j) =>
        j.params.scene.toLowerCase().includes(q) ||
        j.params.spokenLine.toLowerCase().includes(q) ||
        j.params.resolution.toLowerCase().includes(q)
    );
  }, [playableJobs, binQuery]);

  const countInTimelineBySource = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of clips) {
      counts.set(c.sourceKey, (counts.get(c.sourceKey) ?? 0) + 1);
    }
    return counts;
  }, [clips]);

  // Ruler ticks (roughly 6–10 evenly spaced markers)
  const rulerTicks = useMemo(() => {
    if (totalDuration <= 0) return [0];
    const targetSteps = totalDuration <= 12 ? 1 : totalDuration <= 30 ? 2 : totalDuration <= 60 ? 5 : 10;
    const ticks: number[] = [];
    for (let t = 0; t <= totalDuration; t += targetSteps) {
      ticks.push(t);
    }
    if (ticks[ticks.length - 1] < totalDuration - 0.5) {
      ticks.push(totalDuration);
    }
    return ticks;
  }, [totalDuration]);

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222732] pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F1F3F7]">
            Timeline
          </h1>
          <p className="mt-1 text-sm text-[#9BA3B4]">
            Assemble clips from your Library, trim in/out points, reorder with drag-and-drop, and
            play the full sequence back.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-9 items-center gap-3 rounded-md border border-[#222732] bg-[#12151B] px-3.5 font-mono text-xs tabular-nums">
            <span className="text-[#9BA3B4]">
              {clips.length} clip{clips.length === 1 ? '' : 's'}
            </span>
            <span className="h-3.5 w-px bg-[#2C3342]" aria-hidden="true" />
            <span className="text-[#E59F3D]">{formatTimecode(totalDuration)}</span>
          </div>
          <button
            type="button"
            onClick={onRefreshServerVideos}
            disabled={serverVideosLoading}
            className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${serverVideosLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh Library
          </button>
          <button
            type="button"
            onClick={onGoToLibrary}
            className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] whitespace-nowrap"
          >
            Open Library
          </button>
          {clips.length > 0 && (
            <button
              type="button"
              onClick={onClearTimeline}
              className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#9BA3B4] transition-colors hover:border-[#DC2626]/50 hover:text-[#FCA5A5] whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Main Stage: Sequence Preview Monitor + Clip Inspector */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        <section className="lg:col-span-8 overflow-hidden rounded-md border border-[#222732] bg-[#12151B]">
          <div className="relative aspect-video w-full bg-[#07080A] flex items-center justify-center overflow-hidden">
            {activeClip && isSafeMediaUrl(activeClip.videoUrl) ? (
              <>
                <video
                  ref={videoRef}
                  key={activeClip.id}
                  src={toAbsoluteServerUrl(activeClip.videoUrl)}
                  poster={activeClip.thumbnailUrl || undefined}
                  playsInline
                  preload="auto"
                  onLoadedMetadata={handleVideoLoadedMetadata}
                  onTimeUpdate={handleVideoTimeUpdate}
                  onEnded={advanceToNextClip}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onError={() =>
                    setMediaError('Unable to play this video. The file may have been moved or deleted.')
                  }
                  onClick={handleTogglePlay}
                  className="h-full w-full cursor-pointer object-contain bg-black"
                />
                {/* Hidden preloader for next clip to keep transitions snappy */}
                {nextClip && nextClip.id !== activeClip.id && isSafeMediaUrl(nextClip.videoUrl) && (
                  <video
                    key={`preload-${nextClip.id}`}
                    src={toAbsoluteServerUrl(nextClip.videoUrl)}
                    preload="auto"
                    muted
                    playsInline
                    className="sr-only"
                    aria-hidden="true"
                  />
                )}
                {activeClip && (
                  <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-sm border border-[#2C3342] bg-[#0B0D10]/85 px-2.5 py-1 text-[11px] font-mono text-[#F1F3F7]">
                    <span className="text-[#E59F3D]">
                      {safeActiveIndex + 1}/{clips.length}
                    </span>
                    <span className="max-w-[260px] truncate">{activeClip.title}</span>
                    {(muteAll || activeClip.muted) && (
                      <VolumeX className="h-3 w-3 text-[#9BA3B4]" aria-hidden="true" />
                    )}
                  </div>
                )}
                {mediaError && (
                  <div className="absolute inset-x-4 bottom-4 rounded-sm border border-[#EF4444]/40 bg-[#0B0D10]/95 px-3 py-2 text-xs text-[#FCA5A5]">
                    {mediaError}
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 px-6 text-center">
                <Film className="h-9 w-9 text-[#3D4658]" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-display text-base font-semibold text-[#F1F3F7]">
                    Your timeline is empty
                  </p>
                  <p className="max-w-sm text-xs leading-relaxed text-[#9BA3B4]">
                    Add videos from the Library Media Bin below (or click <strong className="text-[#C4CBD8]">+ Timeline</strong> on any video in the Library tab) to sequence and play them back.
                  </p>
                </div>
                {serverVideos.length === 0 && playableJobs.length === 0 && (
                  <button
                    type="button"
                    onClick={onGoToCompose}
                    className="mt-1 flex h-9 items-center gap-1.5 rounded-md bg-[#E59F3D] px-4 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52]"
                  >
                    Compose first video
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Transport Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#222732] bg-[#0E1116] px-4 py-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => jumpToClip(0, 0, isPlaying)}
                disabled={clips.length === 0}
                title="Jump to start"
                aria-label="Jump to start"
                className="flex h-9 w-9 items-center justify-center rounded-sm border border-[#2C3342] bg-[#12151B] text-[#C4CBD8] hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-40"
              >
                <SkipBack className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => jumpToClip(Math.max(0, safeActiveIndex - 1), 0, isPlaying)}
                disabled={clips.length === 0 || safeActiveIndex === 0}
                title="Previous clip"
                aria-label="Previous clip"
                className="flex h-9 w-9 items-center justify-center rounded-sm border border-[#2C3342] bg-[#12151B] text-[#C4CBD8] hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleTogglePlay}
                disabled={clips.length === 0}
                aria-label={isPlaying ? 'Pause sequence' : 'Play sequence'}
                className="flex h-9 items-center gap-2 rounded-sm bg-[#E59F3D] px-4 text-xs font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52] disabled:opacity-40"
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    Play
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  jumpToClip(Math.min(clips.length - 1, safeActiveIndex + 1), 0, isPlaying)
                }
                disabled={clips.length === 0 || safeActiveIndex >= clips.length - 1}
                title="Next clip"
                aria-label="Next clip"
                className="flex h-9 w-9 items-center justify-center rounded-sm border border-[#2C3342] bg-[#12151B] text-[#C4CBD8] hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="font-mono text-xs tabular-nums text-[#C4CBD8]">
              <span className="text-[#F1F3F7]">{formatTimecode(sequenceTime)}</span>
              <span className="mx-1.5 text-[#555E70]">/</span>
              <span className="text-[#9BA3B4]">{formatTimecode(totalDuration)}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <select
                value={playbackRate}
                onChange={(e) =>
                  setPlaybackRate(Number(e.target.value) as (typeof SPEED_OPTIONS)[number])
                }
                aria-label="Playback speed"
                className="h-8 rounded-sm border border-[#2C3342] bg-[#12151B] px-2 font-mono text-xs text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none"
              >
                {SPEED_OPTIONS.map((spd) => (
                  <option key={spd} value={spd}>
                    {spd}x
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setLoop((v) => !v)}
                aria-pressed={loop}
                title="Loop sequence"
                aria-label="Loop sequence"
                className={`flex h-8 w-8 items-center justify-center rounded-sm border transition-colors ${
                  loop
                    ? 'border-[#E59F3D] bg-[#E59F3D]/15 text-[#E59F3D]'
                    : 'border-[#2C3342] bg-[#12151B] text-[#9BA3B4] hover:text-[#F1F3F7]'
                }`}
              >
                <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setMuteAll((v) => !v)}
                aria-pressed={muteAll}
                title={muteAll ? 'Unmute sequence' : 'Mute sequence'}
                aria-label={muteAll ? 'Unmute sequence' : 'Mute sequence'}
                className={`flex h-8 w-8 items-center justify-center rounded-sm border transition-colors ${
                  muteAll
                    ? 'border-[#E59F3D] bg-[#E59F3D]/15 text-[#E59F3D]'
                    : 'border-[#2C3342] bg-[#12151B] text-[#9BA3B4] hover:text-[#F1F3F7]'
                }`}
              >
                {muteAll ? (
                  <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Selected Clip Inspector */}
        <aside className="lg:col-span-4 rounded-md border border-[#222732] bg-[#12151B] p-4 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#222732] pb-3">
            <div className="flex items-center gap-2">
              <Scissors className="h-4 w-4 text-[#E59F3D]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#F1F3F7]">Clip Inspector</h2>
            </div>
            {selectedSegment && (
              <span className="font-mono text-[11px] tabular-nums text-[#6E7789]">
                Clip #{selectedSegment.index + 1}
              </span>
            )}
          </div>

          {selectedClip && selectedSegment ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="h-14 w-24 shrink-0 overflow-hidden rounded-sm border border-[#2C3342] bg-[#07080A]">
                  {selectedClip.thumbnailUrl ? (
                    <img
                      src={selectedClip.thumbnailUrl}
                      alt={selectedClip.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <video
                      src={`${toAbsoluteServerUrl(selectedClip.videoUrl)}#t=0.25`}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className="truncate font-mono text-xs font-medium text-[#F1F3F7]"
                    title={selectedClip.title}
                  >
                    {selectedClip.title}
                  </p>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#9BA3B4]">
                    {selectedClip.prompt || 'No prompt metadata'}
                  </p>
                </div>
              </div>

              {/* Trim In / Out Controls */}
              <div className="space-y-3 rounded-md border border-[#222732] bg-[#0B0D10] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#C4CBD8]">Trim range</span>
                  <span className="font-mono text-[11px] tabular-nums text-[#E59F3D]">
                    {selectedSegment.lengthSec.toFixed(1)}s of {selectedClip.durationSec.toFixed(1)}s
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#9BA3B4]">
                    <label htmlFor="clip-trim-in">In point</label>
                    <span className="font-mono tabular-nums text-[#F1F3F7]">
                      {selectedSegment.inSec.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    id="clip-trim-in"
                    type="range"
                    min={0}
                    max={Math.max(0.1, selectedSegment.outSec - 0.1)}
                    step={0.1}
                    value={selectedSegment.inSec}
                    onChange={(e) => {
                      const nextIn = Math.max(
                        0,
                        Math.min(Number(e.target.value), selectedSegment.outSec - 0.1)
                      );
                      onUpdateClip(selectedClip.id, { trimStart: nextIn });
                      if (safeActiveIndex === selectedSegment.index && videoRef.current) {
                        videoRef.current.currentTime = nextIn;
                        setClipLocalTime(nextIn);
                      }
                    }}
                    className="w-full accent-[#E59F3D]"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#9BA3B4]">
                    <label htmlFor="clip-trim-out">Out point</label>
                    <span className="font-mono tabular-nums text-[#F1F3F7]">
                      {selectedSegment.outSec.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    id="clip-trim-out"
                    type="range"
                    min={Math.min(selectedClip.durationSec, selectedSegment.inSec + 0.1)}
                    max={Math.max(0.2, selectedClip.durationSec)}
                    step={0.1}
                    value={selectedSegment.outSec}
                    onChange={(e) => {
                      const nextOut = Math.max(
                        selectedSegment.inSec + 0.1,
                        Math.min(Number(e.target.value), selectedClip.durationSec)
                      );
                      onUpdateClip(selectedClip.id, {
                        trimEnd: nextOut >= selectedClip.durationSec - 0.05 ? null : nextOut,
                      });
                    }}
                    className="w-full accent-[#E59F3D]"
                  />
                </div>

                {(selectedSegment.inSec > 0.05 || selectedClip.trimEnd !== null) && (
                  <button
                    type="button"
                    onClick={() => onUpdateClip(selectedClip.id, { trimStart: 0, trimEnd: null })}
                    className="flex items-center gap-1 text-[11px] font-medium text-[#9BA3B4] hover:text-[#F1F3F7]"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    Reset trim to full clip
                  </button>
                )}
              </div>

              {/* Clip Actions */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => jumpToClip(selectedSegment.index, 0, true)}
                  className="flex h-9 items-center justify-center gap-1.5 rounded-sm bg-[#E59F3D] px-3 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52]"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Play clip
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateClip(selectedClip.id, { muted: !selectedClip.muted })}
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-sm border px-3 text-xs font-medium transition-colors ${
                    selectedClip.muted
                      ? 'border-[#E59F3D]/60 bg-[#E59F3D]/10 text-[#FDE6B8]'
                      : 'border-[#2C3342] bg-[#0B0D10] text-[#F1F3F7] hover:border-[#414B60]'
                  }`}
                >
                  {selectedClip.muted ? (
                    <>
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      Muted
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Audio on
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveSelected(-1)}
                  disabled={selectedSegment.index === 0}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs text-[#C4CBD8] hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-40"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Move left
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveSelected(1)}
                  disabled={selectedSegment.index >= clips.length - 1}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs text-[#C4CBD8] hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-40"
                >
                  Move right
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onDuplicateClip(selectedClip.id)}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs text-[#C4CBD8] hover:border-[#414B60] hover:text-[#F1F3F7]"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveClip(selectedClip.id)}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs text-[#9BA3B4] hover:border-[#EF4444]/60 hover:text-[#FCA5A5]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </button>
              </div>
            </div>
          ) : (
            <p className="py-6 text-xs leading-relaxed text-[#6E7789]">
              Add one or more videos from the Library Media Bin below, then click any clip on the
              track to trim, mute, reorder, or jump directly to it.
            </p>
          )}
        </aside>
      </div>

      {/* Horizontal Visual Timeline Track */}
      <section className="rounded-md border border-[#222732] bg-[#12151B] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222732] bg-[#0E1116] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[#F1F3F7]">Sequence Track</span>
            <span className="font-mono text-[11px] text-[#6E7789]">
              Click to seek · Drag clips to reorder
            </span>
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[#6E7789]">
            Space to play/pause
          </span>
        </div>

        <div className="p-4">
          {clips.length === 0 ? (
            <div className="flex h-28 items-center justify-center rounded-md border border-dashed border-[#2C3342] bg-[#0B0D10] px-4 text-center text-xs text-[#6E7789]">
              Timeline track is empty — add clips from the Library Media Bin below.
            </div>
          ) : (
            <div
              ref={trackRef}
              onClick={handleTrackClick}
              className="relative select-none space-y-2 cursor-pointer"
            >
              {/* Ruler ticks */}
              <div className="relative h-5 border-b border-[#222732]">
                {rulerTicks.map((t) => {
                  const leftPct = totalDuration > 0 ? (t / totalDuration) * 100 : 0;
                  return (
                    <div
                      key={t}
                      className="absolute top-0 flex flex-col items-start"
                      style={{ left: `${Math.min(leftPct, 99.5)}%` }}
                    >
                      <span className="font-mono text-[10px] tabular-nums text-[#6E7789] -translate-x-1/2">
                        {formatTimecode(t).replace(/\.0$/, '')}
                      </span>
                      <span className="mt-0.5 h-1.5 w-px bg-[#2C3342]" aria-hidden="true" />
                    </div>
                  );
                })}
              </div>

              {/* Clips Row */}
              <div className="relative flex min-h-[88px] w-full gap-1 rounded-md bg-[#0B0D10] p-1.5 border border-[#222732]">
                {clipSegments.map((seg) => {
                  const widthPct = totalDuration > 0 ? (seg.lengthSec / totalDuration) * 100 : 100;
                  const isActive = seg.index === safeActiveIndex;
                  const isSelected = seg.clip.id === selectedClip?.id;
                  const isDropTarget = dropTargetIndex === seg.index && dragIndex !== seg.index;
                  const isTrimmed = seg.inSec > 0.05 || seg.clip.trimEnd !== null;

                  return (
                    <div
                      key={seg.clip.id}
                      draggable
                      onDragStart={(e) => {
                        setDragIndex(seg.index);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dropTargetIndex !== seg.index) {
                          setDropTargetIndex(seg.index);
                        }
                      }}
                      onDragLeave={() => {
                        if (dropTargetIndex === seg.index) {
                          setDropTargetIndex(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (dragIndex !== null && dragIndex !== seg.index) {
                          onReorderClips(dragIndex, seg.index);
                          if (safeActiveIndex === dragIndex) setActiveIndex(seg.index);
                          else if (dragIndex < safeActiveIndex && seg.index >= safeActiveIndex) {
                            setActiveIndex(safeActiveIndex - 1);
                          } else if (dragIndex > safeActiveIndex && seg.index <= safeActiveIndex) {
                            setActiveIndex(safeActiveIndex + 1);
                          }
                        }
                        setDragIndex(null);
                        setDropTargetIndex(null);
                      }}
                      onDragEnd={() => {
                        setDragIndex(null);
                        setDropTargetIndex(null);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        jumpToClip(seg.index, ratio * seg.lengthSec, isPlaying);
                      }}
                      style={{ width: `${widthPct}%`, minWidth: '88px' }}
                      className={`group relative h-[76px] overflow-hidden rounded-sm border transition-colors ${
                        isDropTarget
                          ? 'border-[#E59F3D] ring-2 ring-[#E59F3D]/50'
                          : isActive
                            ? 'border-[#E59F3D] bg-[#1D222D]'
                            : isSelected
                              ? 'border-[#4A556E] bg-[#171B23]'
                              : 'border-[#2C3342] bg-[#12151B] hover:border-[#414B60]'
                      }`}
                    >
                      {/* Background thumbnail filmstrip feel */}
                      {seg.clip.thumbnailUrl && (
                        <img
                          src={seg.clip.thumbnailUrl}
                          alt=""
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-35"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D10]/90 via-[#0B0D10]/40 to-[#0B0D10]/70" />

                      <div className="relative flex h-full flex-col justify-between p-2">
                        <div className="flex items-center justify-between gap-1">
                          <span className="flex items-center gap-1 min-w-0">
                            <GripVertical
                              className="h-3 w-3 shrink-0 text-[#6E7789] cursor-grab"
                              aria-hidden="true"
                            />
                            <span
                              className={`font-mono text-[10px] font-semibold shrink-0 ${
                                isActive ? 'text-[#E59F3D]' : 'text-[#C4CBD8]'
                              }`}
                            >
                              #{seg.index + 1}
                            </span>
                            {isTrimmed && (
                              <Scissors
                                className="h-2.5 w-2.5 shrink-0 text-[#E59F3D]"
                                aria-label="Trimmed clip"
                              />
                            )}
                            {seg.clip.muted && (
                              <VolumeX
                                className="h-2.5 w-2.5 shrink-0 text-[#9BA3B4]"
                                aria-label="Muted clip"
                              />
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveClip(seg.clip.id);
                            }}
                            title="Remove clip"
                            aria-label={`Remove ${seg.clip.title} from timeline`}
                            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm bg-[#0B0D10]/80 text-[#9BA3B4] opacity-0 transition-opacity hover:bg-[#EF4444] hover:text-white group-hover:opacity-100"
                          >
                            ×
                          </button>
                        </div>

                        <div className="flex items-end justify-between gap-1">
                          <span className="truncate text-[11px] font-medium text-[#F1F3F7]">
                            {seg.clip.title}
                          </span>
                          <span className="font-mono text-[10px] tabular-nums text-[#C4CBD8] shrink-0">
                            {seg.lengthSec.toFixed(1)}s
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Playhead line spanning ruler + clips */}
              <div
                className="pointer-events-none absolute bottom-0 top-0 z-10 w-[2px] bg-[#E59F3D]"
                style={{ left: `${playheadPercent}%` }}
                aria-hidden="true"
              >
                <span className="absolute -top-0.5 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-[#E59F3D]" />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Library Media Bin */}
      <section className="rounded-md border border-[#222732] bg-[#12151B] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222732] bg-[#0E1116] px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold text-[#F1F3F7]">Library Media Bin</h2>
            <div className="flex items-center gap-1 rounded-sm border border-[#222732] bg-[#0B0D10] p-0.5">
              <button
                type="button"
                onClick={() => setBinSource('server')}
                className={`flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  binSource === 'server'
                    ? 'bg-[#222732] text-[#F1F3F7]'
                    : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
                }`}
              >
                Server /videos
                <span className="font-mono text-[10px] text-[#E59F3D]">{serverVideos.length}</span>
              </button>
              <button
                type="button"
                onClick={() => setBinSource('history')}
                className={`flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  binSource === 'history'
                    ? 'bg-[#222732] text-[#F1F3F7]'
                    : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
                }`}
              >
                Run History
                <span className="font-mono text-[10px] text-[#6E7789]">{playableJobs.length}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7789]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={binQuery}
                onChange={(e) => setBinQuery(e.target.value)}
                placeholder="Filter library clips..."
                className="h-8 w-full rounded-sm border border-[#2C3342] bg-[#0B0D10] pl-8 pr-2.5 text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none"
              />
            </div>

            {binSource === 'server' && filteredServerVideos.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  for (const vid of filteredServerVideos) {
                    onAddServerVideo(vid);
                  }
                }}
                className="flex h-8 items-center gap-1 rounded-sm border border-[#2C3342] bg-[#12151B] px-2.5 text-xs font-medium text-[#F1F3F7] hover:border-[#E59F3D]/70 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                Add all ({filteredServerVideos.length})
              </button>
            )}
          </div>
        </div>

        <div className="p-4">
          {binSource === 'server' ? (
            serverVideosLoading && serverVideos.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#9BA3B4]">
                <Loader2 className="h-4 w-4 animate-spin text-[#E59F3D]" aria-hidden="true" />
                Loading server /videos...
              </div>
            ) : filteredServerVideos.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#6E7789]">
                {serverVideos.length === 0
                  ? 'No videos in /videos yet. Completed generations appear here automatically.'
                  : 'No server videos match your filter.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {filteredServerVideos.map((vid) => {
                  const usedCount = countInTimelineBySource.get(`srv:${vid.name}`) ?? 0;
                  return (
                    <div
                      key={vid.name}
                      className="flex flex-col justify-between overflow-hidden rounded-md border border-[#222732] bg-[#0B0D10]"
                    >
                      <div>
                        <div className="relative aspect-video bg-[#07080A] border-b border-[#222732] overflow-hidden">
                          {vid.thumbnailUrl ? (
                            <img
                              src={vid.thumbnailUrl}
                              alt={vid.name}
                              loading="lazy"
                              className="h-full w-full object-contain"
                            />
                          ) : (
                            <video
                              src={`${vid.url}#t=0.25`}
                              muted
                              playsInline
                              preload="metadata"
                              className="h-full w-full object-contain"
                            />
                          )}
                          {usedCount > 0 && (
                            <span className="absolute right-1.5 top-1.5 rounded-sm bg-[#E59F3D] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B0D10]">
                              In timeline ×{usedCount}
                            </span>
                          )}
                        </div>
                        <div className="p-2.5 space-y-1">
                          <p
                            className="truncate font-mono text-[11px] font-medium text-[#F1F3F7]"
                            title={vid.name}
                          >
                            {vid.name}
                          </p>
                          <p className="font-mono text-[10px] tabular-nums text-[#6E7789]">
                            {formatBytes(vid.size)} · {formatRelativeTime(vid.modifiedAt)}
                          </p>
                        </div>
                      </div>
                      <div className="border-t border-[#1D222D] p-2">
                        <button
                          type="button"
                          onClick={() => onAddServerVideo(vid)}
                          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-sm bg-[#E59F3D] px-3 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52]"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          Add to Timeline
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : filteredPlayableJobs.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6E7789]">
              {playableJobs.length === 0
                ? 'No playable videos recorded in Run History yet.'
                : 'No history clips match your filter.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {filteredPlayableJobs.map((job) => {
                const usedCount = countInTimelineBySource.get(`job:${job.id}`) ?? 0;
                const bestUrl = job.serverVideoUrl || job.videoUrl || '';
                const label = job.params.scene?.trim() || 'Generated clip';
                return (
                  <div
                    key={job.id}
                    className="flex flex-col justify-between overflow-hidden rounded-md border border-[#222732] bg-[#0B0D10]"
                  >
                    <div>
                      <div className="relative aspect-video bg-[#07080A] border-b border-[#222732] overflow-hidden">
                        {job.thumbnailUrl ? (
                          <img
                            src={job.thumbnailUrl}
                            alt={label}
                            loading="lazy"
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <video
                            src={`${bestUrl}#t=0.25`}
                            muted
                            playsInline
                            preload="metadata"
                            className="h-full w-full object-contain"
                          />
                        )}
                        {usedCount > 0 && (
                          <span className="absolute right-1.5 top-1.5 rounded-sm bg-[#E59F3D] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B0D10]">
                            In timeline ×{usedCount}
                          </span>
                        )}
                      </div>
                      <div className="p-2.5 space-y-1">
                        <p className="truncate text-[11px] font-medium text-[#F1F3F7]" title={label}>
                          {label}
                        </p>
                        <p className="font-mono text-[10px] tabular-nums text-[#6E7789]">
                          {job.params.duration} · {formatRelativeTime(job.createdAt)}
                        </p>
                      </div>
                    </div>
                    <div className="border-t border-[#1D222D] p-2">
                      <button
                        type="button"
                        onClick={() => onAddJobVideo(job)}
                        className="flex h-8 w-full items-center justify-center gap-1.5 rounded-sm bg-[#E59F3D] px-3 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52]"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        Add to Timeline
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
