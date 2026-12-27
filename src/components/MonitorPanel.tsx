import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Film,
  FolderOpen,
  HardDriveUpload,
  ListOrdered,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Square,
  StopCircle,
  Trash2,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type { AiProgressPayload, JobRecord, JobStatus, LocalMediaFile, StatusLogEntry } from '../types';
import { formatElapsed, formatRelativeTime } from '../lib/gradioClient';
import { isAlreadyServerVideoUrl, toAbsoluteServerUrl } from '../lib/serverVideos';
import { captureVideoFrame } from '../lib/videoFrame';

interface MonitorPanelProps {
  mode: 'sidebar' | 'full';
  status: JobStatus;
  statusMessage: string;
  progress: AiProgressPayload | null;
  videoUrl: string | null;
  videoPath: string | null;
  activeJob: JobRecord | null;
  elapsedMs: number;
  autoPoll: boolean;
  isPolling: boolean;
  logs: StatusLogEntry[];
  queuedJobs: JobRecord[];
  autoRunQueue: boolean;
  chainQueue: boolean;
  hasInMemoryMedia: (jobId: string) => boolean;
  recentJobs: JobRecord[];
  onToggleAutoPoll: () => void;
  onPollNow: () => void;
  onStop: () => void;
  onLoadLatest: () => void;
  onSelectJob: (job: JobRecord) => void;
  onRemixJob: (job: JobRecord) => void;
  onClearLogs: () => void;
  isPruna?: boolean;
  prunaDebug: boolean;
  onTogglePrunaDebug: (enabled: boolean) => void;
  onToggleAutoRunQueue: () => void;
  onToggleChainQueue: (enabled: boolean) => void;
  onMoveQueueItem: (jobId: string, direction: 'up' | 'down') => void;
  onRemoveQueueItem: (jobId: string) => void;
  onRunQueuedNow: (jobId: string) => void;
  onClearQueue: () => void;
  onSnapshotStartFrame: (media: LocalMediaFile, info: string) => void;
  onPullToServerFolder: (url: string, pathHint?: string | null, prompt?: string, jobId?: string) => Promise<void>;
}

const STATUS_META: Record<JobStatus, { label: string; color: string; Icon: typeof Clock }> = {
  idle: { label: 'Idle', color: 'text-[#9BA3B4]', Icon: Clock },
  queued: { label: 'Queued', color: 'text-[#E59F3D]', Icon: ListOrdered },
  uploading: { label: 'Uploading media', color: 'text-[#E59F3D]', Icon: Loader2 },
  submitting: { label: 'Submitting job', color: 'text-[#E59F3D]', Icon: Loader2 },
  running: { label: 'Generating', color: 'text-[#E59F3D]', Icon: Loader2 },
  completed: { label: 'Completed', color: 'text-[#22C55E]', Icon: CheckCircle2 },
  stopped: { label: 'Stopped', color: 'text-[#9BA3B4]', Icon: StopCircle },
  error: { label: 'Error', color: 'text-[#EF4444]', Icon: AlertCircle },
};

export function MonitorPanel({
  mode,
  status,
  statusMessage,
  progress,
  videoUrl,
  videoPath,
  activeJob,
  elapsedMs,
  autoPoll,
  isPolling,
  logs,
  queuedJobs,
  autoRunQueue,
  chainQueue,
  hasInMemoryMedia,
  recentJobs,
  onToggleAutoPoll,
  onPollNow,
  onStop,
  onLoadLatest,
  onSelectJob,
  onRemixJob,
  onClearLogs,
  isPruna = false,
  prunaDebug,
  onTogglePrunaDebug,
  onToggleAutoRunQueue,
  onToggleChainQueue,
  onMoveQueueItem,
  onRemoveQueueItem,
  onRunQueuedNow,
  onClearQueue,
  onSnapshotStartFrame,
  onPullToServerFolder,
}: MonitorPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [copiedLogId, setCopiedLogId] = useState<string | null>(null);
  const [copiedVideoUrl, setCopiedVideoUrl] = useState(false);
  const [savingToFolder, setSavingToFolder] = useState(false);
  const [capturingMode, setCapturingMode] = useState<'last' | 'current' | null>(null);
  const [captureNotice, setCaptureNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const meta = STATUS_META[status];
  const StatusIcon = meta.Icon;
  const isSpinning = status === 'uploading' || status === 'submitting' || status === 'running';
  const resolvedCopyUrl = activeJob?.serverVideoUrl
    ? toAbsoluteServerUrl(activeJob.serverVideoUrl)
    : videoUrl
      ? toAbsoluteServerUrl(videoUrl)
      : null;
  const isSavedOnServer = Boolean(
    activeJob?.serverVideoUrl || (videoUrl && isAlreadyServerVideoUrl(videoUrl))
  );

  const handleCaptureFrame = async (captureMode: 'last' | 'current') => {
    if (!videoUrl || capturingMode) return;
    setCapturingMode(captureMode);
    setCaptureNotice(null);
    try {
      const captured = await captureVideoFrame({
        videoUrl,
        mode: captureMode,
        videoElement: videoRef.current,
      });
      const label = `${captureMode === 'last' ? 'Last' : 'Current'} frame (${captured.width}×${captured.height}) → Start frame`;
      onSnapshotStartFrame(captured.media, label);
      setCaptureNotice({ ok: true, text: label });
      window.setTimeout(() => setCaptureNotice(null), 3500);
    } catch (err) {
      setCaptureNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to capture video frame.',
      });
    } finally {
      setCapturingMode(null);
    }
  };

  const handleCopyLogs = async () => {
    const text = logs
      .map((l) => `[${new Date(l.timestamp).toLocaleTimeString()}] [${l.source}] ${l.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const handleCopySingleLog = async (entry: StatusLogEntry) => {
    try {
      await navigator.clipboard.writeText(entry.message);
      setCopiedLogId(entry.id);
      window.setTimeout(() => {
        setCopiedLogId((cur) => (cur === entry.id ? null : cur));
      }, 1500);
    } catch {
      // clipboard blocked
    }
  };

  const handleCopyVideoUrl = async () => {
    if (!resolvedCopyUrl) return;
    try {
      await navigator.clipboard.writeText(resolvedCopyUrl);
      setCopiedVideoUrl(true);
      window.setTimeout(() => setCopiedVideoUrl(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const handleManualPull = async () => {
    if (!videoUrl || savingToFolder) return;
    setSavingToFolder(true);
    setCaptureNotice(null);
    try {
      await onPullToServerFolder(
        videoUrl,
        videoPath,
        activeJob?.params.scene,
        activeJob?.id
      );
      setCaptureNotice({ ok: true, text: 'Saved video to server /videos folder.' });
      window.setTimeout(() => setCaptureNotice(null), 3200);
    } catch (err) {
      setCaptureNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to save video to server folder.',
      });
    } finally {
      setSavingToFolder(false);
    }
  };

  return (
    <div
      className={
        mode === 'full'
          ? 'mx-auto max-w-[1440px] px-4 py-6 sm:px-6 space-y-6'
          : 'flex flex-col divide-y divide-[#222732] lg:sticky lg:top-14 lg:max-h-[calc(100vh-3.5rem)] lg:overflow-y-auto'
      }
    >
      {mode === 'full' && (
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222732] pb-5">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F1F3F7]">
              Generation Monitor
            </h1>
            <p className="mt-1 text-sm text-[#9BA3B4]">
              Live video playback, backend status polling, and server output recovery.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleAutoPoll}
              className={`flex h-9 items-center gap-2 rounded-md border px-3 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] ${
                autoPoll
                  ? 'border-[#E59F3D]/60 bg-[#E59F3D]/10 text-[#FDE6B8]'
                  : 'border-[#2C3342] bg-[#12151B] text-[#9BA3B4] hover:text-[#F1F3F7]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  autoPoll ? 'bg-[#E59F3D] animate-pulse' : 'bg-[#6E7789]'
                }`}
                aria-hidden="true"
              />
              <span>Auto-poll (2s)</span>
            </button>
            <button
              type="button"
              onClick={onPollNow}
              disabled={isPolling}
              className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isPolling ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Poll now
            </button>
            <button
              type="button"
              onClick={onLoadLatest}
              className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Load latest
            </button>
          </div>
        </div>
      )}

      {/* Main layout: 2-column in full mode, stacked in sidebar mode */}
      <div
        className={
          mode === 'full' ? 'grid grid-cols-1 gap-6 lg:grid-cols-12 items-start' : 'contents'
        }
      >
        <div className={mode === 'full' ? 'lg:col-span-7 space-y-5' : 'p-4 sm:p-6 space-y-4'}>
          {mode === 'sidebar' && (
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#F1F3F7]">Output Monitor</h2>
              <button
                type="button"
                onClick={onToggleAutoPoll}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] ${
                  autoPoll
                    ? 'border-[#E59F3D]/50 bg-[#E59F3D]/10 text-[#FDE6B8]'
                    : 'border-[#2C3342] bg-[#12151B] text-[#9BA3B4] hover:text-[#F1F3F7]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    autoPoll ? 'bg-[#E59F3D] animate-pulse' : 'bg-[#6E7789]'
                  }`}
                  aria-hidden="true"
                />
                <span>Poll 2s</span>
              </button>
            </div>
          )}

          {/* Video Viewport */}
          <div className="relative overflow-hidden rounded-md border border-[#222732] bg-[#07080A] aspect-video flex items-center justify-center">
            {videoUrl ? (
              <video
                ref={videoRef}
                key={videoUrl}
                src={videoUrl}
                controls
                playsInline
                className="h-full w-full object-contain bg-black"
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 px-6 text-center">
                <Film className="h-8 w-8 text-[#3D4658]" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[#C4CBD8]">
                    {status === 'running' || status === 'submitting' || status === 'uploading'
                      ? 'Waiting for rendered video'
                      : 'No video loaded yet'}
                  </p>
                  <p className="text-xs text-[#6E7789] max-w-xs">
                    {status === 'running'
                      ? 'Polling /poll_job automatically. The finished MP4 with audio will appear here.'
                      : 'Submit a prompt to start rendering, or load the latest output from the server.'}
                  </p>
                </div>
                {status === 'idle' && (
                  <button
                    type="button"
                    onClick={onLoadLatest}
                    className="mt-1 flex h-8 items-center gap-1.5 rounded-md border border-[#313847] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#475066]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    Load latest from server
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Status Summary Block */}
          <div className="space-y-3 border-t border-[#222732] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className={`flex items-center gap-2 text-sm font-medium ${meta.color}`}>
                <StatusIcon
                  className={`h-4 w-4 ${isSpinning ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{meta.label}</span>
              </div>

              {(status === 'running' || elapsedMs > 0) && (
                <span className="font-mono text-xs tabular-nums text-[#9BA3B4]">
                  Elapsed {formatElapsed(elapsedMs)}
                </span>
              )}
            </div>

            {progress && (progress.active || status === 'running') && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate text-[#C4CBD8]">
                    {progress.text || 'Working...'}
                  </span>
                  <span className="font-mono tabular-nums text-[#E59F3D] shrink-0">
                    {Math.round(Math.max(0, Math.min(1, progress.fraction)) * 100)}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[#1C212B]">
                  <div
                    className="h-full bg-[#E59F3D] transition-all duration-300"
                    style={{
                      width: `${Math.round(Math.max(0.02, Math.min(1, progress.fraction)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="rounded-md border border-[#222732] bg-[#12151B] px-3 py-2.5 font-mono text-xs leading-relaxed text-[#C4CBD8] whitespace-pre-line break-words min-h-[2.75rem]">
              {statusMessage || 'Ready. Server status messages will appear here verbatim.'}
            </div>

            {/* Action buttons */}
            <div className="flex flex-wrap items-center gap-2">
              {mode === 'sidebar' && (
                <>
                  <button
                    type="button"
                    onClick={onPollNow}
                    disabled={isPolling}
                    className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isPolling ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    Poll now
                  </button>
                  <button
                    type="button"
                    onClick={onLoadLatest}
                    className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    Load latest
                  </button>
                </>
              )}

              {(status === 'running' || status === 'submitting') && (
                <button
                  type="button"
                  onClick={onStop}
                  className="flex h-9 items-center gap-1.5 rounded-md border border-[#DC2626]/60 bg-[#DC2626]/15 px-3 text-xs font-medium text-[#FCA5A5] transition-colors hover:bg-[#DC2626]/25 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF4444]"
                >
                  <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                  Stop
                </button>
              )}

              {videoUrl && (
                <>
                  <button
                    type="button"
                    onClick={() => handleCaptureFrame('last')}
                    disabled={capturingMode !== null}
                    className="flex h-9 items-center gap-1.5 rounded-md border border-[#313847] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#E59F3D]/70 hover:text-[#FDE6B8] disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                    title="Capture the final frame of this video and set it as Start frame in Compose"
                  >
                    {capturingMode === 'last' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Camera className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                    )}
                    Last frame → Start
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCaptureFrame('current')}
                    disabled={capturingMode !== null}
                    className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#C4CBD8] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                    title="Capture the paused/current video frame as Start frame"
                  >
                    {capturingMode === 'current' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Current frame
                  </button>
                  {resolvedCopyUrl && (
                    <button
                      type="button"
                      onClick={handleCopyVideoUrl}
                      className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#C4CBD8] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                      title={resolvedCopyUrl}
                    >
                      {copiedVideoUrl ? (
                        <Check className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {copiedVideoUrl ? 'Copied URL' : 'Copy URL'}
                    </button>
                  )}
                  {!isSavedOnServer && (
                    <button
                      type="button"
                      onClick={handleManualPull}
                      disabled={savingToFolder}
                      className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#C4CBD8] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                      title="Download this video into the server /videos folder"
                    >
                      {savingToFolder ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <HardDriveUpload className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Save to /videos
                    </button>
                  )}
                  <a
                    href={activeJob?.serverVideoUrl || videoUrl}
                    download={videoPath ? videoPath.split('/').pop() : 'h3-generation.mp4'}
                    target="_blank"
                    rel="noreferrer"
                    className="flex h-9 items-center gap-1.5 rounded-md bg-[#E59F3D] px-3.5 text-xs font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download MP4
                  </a>
                </>
              )}
            </div>

            {captureNotice && (
              <p
                className={`text-xs ${
                  captureNotice.ok ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                }`}
              >
                {captureNotice.text}
              </p>
            )}
          </div>

          {/* Active job parameter snapshot (full mode) */}
          {mode === 'full' && activeJob && (
            <div className="border-t border-[#222732] pt-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#F1F3F7]">Loaded Job Parameters</h2>
                <button
                  type="button"
                  onClick={() => onRemixJob(activeJob)}
                  className="text-xs font-medium text-[#E59F3D] hover:text-[#F0AF52] transition-colors whitespace-nowrap"
                >
                  Load into composer
                </button>
              </div>
              <p className="text-sm text-[#C4CBD8] leading-relaxed">
                {activeJob.params.scene || 'Image-only generation'}
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs tabular-nums text-[#6E7789]">
                <span>{activeJob.params.resolution}</span>
                <span aria-hidden="true">·</span>
                <span>{activeJob.params.aspectRatio}</span>
                <span aria-hidden="true">·</span>
                <span>{activeJob.params.duration}</span>
                <span aria-hidden="true">·</span>
                <span>{activeJob.params.sampler}</span>
                <span aria-hidden="true">·</span>
                <span>shift {activeJob.params.flowShift}</span>
                <span aria-hidden="true">·</span>
                <span>seed {activeJob.params.seed}</span>
              </div>
            </div>
          )}
        </div>

        {/* Right column in full mode / stacked below in sidebar: Event Log + Recent Jobs */}
        <div
          className={
            mode === 'full'
              ? 'lg:col-span-5 divide-y divide-[#222732] border border-[#222732] rounded-md bg-[#12151B]'
              : 'contents'
          }
        >
          {/* Status Event Log */}
          <div className="p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-sm font-semibold text-[#F1F3F7]">Event Log</h2>
                {(isPruna || prunaDebug) && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[11px] text-[#9BA3B4] hover:text-[#F1F3F7]">
                    <input
                      type="checkbox"
                      checked={prunaDebug}
                      onChange={(e) => onTogglePrunaDebug(e.target.checked)}
                      className="h-3.5 w-3.5 rounded-sm border border-[#3B4457] bg-[#0B0D10] accent-[#E59F3D] cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E59F3D]"
                    />
                    <span>Debug mode (log cURL, dry run)</span>
                  </label>
                )}
              </div>
              {logs.length > 0 && (
                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={handleCopyLogs}
                    className="flex items-center gap-1 text-[#9BA3B4] hover:text-[#F1F3F7] transition-colors whitespace-nowrap"
                  >
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    {copiedLogs ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={onClearLogs}
                    className="text-[#6E7789] hover:text-[#F1F3F7] transition-colors whitespace-nowrap"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>

            {logs.length === 0 ? (
              <p className="text-xs text-[#6E7789] py-2">
                {prunaDebug
                  ? 'Pruna AI debug mode is ON. Uploads and cURL commands will be logged here, and the final prediction request will NOT be sent (API key redacted).'
                  : 'No backend events recorded in this session yet.'}
              </p>
            ) : (
              <div
                className={`overflow-y-auto space-y-1.5 font-mono text-[11px] leading-relaxed pr-1 ${
                  mode === 'full'
                    ? prunaDebug || logs.some((l) => l.source === 'debug')
                      ? 'max-h-[34rem]'
                      : 'max-h-72'
                    : prunaDebug || logs.some((l) => l.source === 'debug')
                      ? 'max-h-96'
                      : 'max-h-44'
                }`}
              >
                {logs.map((entry) => {
                  const timeLabel = new Date(entry.timestamp).toLocaleTimeString([], {
                    hour12: false,
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  });
                  if (entry.source === 'debug') {
                    return (
                      <div
                        key={entry.id}
                        className="rounded-sm border border-[#2C3649] bg-[#0B0D10] p-2 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="flex items-center gap-2 text-[#6E7789] tabular-nums">
                            <span>{timeLabel}</span>
                            <span className="font-semibold uppercase tracking-wider text-[#38BDF8]">
                              cURL
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopySingleLog(entry)}
                            className="flex items-center gap-1 text-[#9BA3B4] hover:text-[#F1F3F7] transition-colors whitespace-nowrap"
                          >
                            {copiedLogId === entry.id ? (
                              <>
                                <Check className="h-3 w-3 text-[#22C55E]" aria-hidden="true" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                Copy cURL
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="m-0 overflow-x-auto whitespace-pre-wrap break-all text-[10.5px] leading-relaxed text-[#CBD5E1]">
                          {entry.message}
                        </pre>
                      </div>
                    );
                  }
                  return (
                    <div
                      key={entry.id}
                      className="grid grid-cols-[64px_1fr] gap-2 border-b border-[#1D222D] pb-1.5 last:border-b-0"
                    >
                      <span className="tabular-nums text-[#6E7789]">{timeLabel}</span>
                      <span
                        className={`break-words ${
                          entry.source === 'error'
                            ? 'text-[#FCA5A5]'
                            : entry.source === 'submit'
                              ? 'text-[#FDE6B8]'
                              : entry.source === 'latest'
                                ? 'text-[#86EFAC]'
                                : 'text-[#C4CBD8]'
                        }`}
                      >
                        {entry.message}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Up Next Queue */}
          <div className="p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[#F1F3F7]">Up Next Queue</h2>
                <span className="font-mono text-xs tabular-nums text-[#6E7789]">
                  {queuedJobs.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label
                  title="Use the previous video's last frame as the first frame of the next queued video. Completed queue items auto-add to Timeline."
                  className={`flex h-7 cursor-pointer items-center gap-1.5 rounded-sm border px-2 text-[11px] font-medium transition-colors whitespace-nowrap select-none ${
                    chainQueue
                      ? 'border-[#E59F3D]/50 bg-[#E59F3D]/10 text-[#FDE6B8]'
                      : 'border-[#2C3342] bg-[#0B0D10] text-[#9BA3B4] hover:text-[#F1F3F7]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={chainQueue}
                    onChange={(e) => onToggleChainQueue(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#E59F3D] cursor-pointer"
                  />
                  <span>Chain last frame</span>
                </label>
                <button
                  type="button"
                  onClick={onToggleAutoRunQueue}
                  className={`flex h-7 items-center gap-1 rounded-sm border px-2 text-[11px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E59F3D] ${
                    autoRunQueue
                      ? 'border-[#E59F3D]/50 bg-[#E59F3D]/10 text-[#FDE6B8]'
                      : 'border-[#2C3342] bg-[#0B0D10] text-[#9BA3B4] hover:text-[#F1F3F7]'
                  }`}
                >
                  {autoRunQueue ? (
                    <>
                      <Pause className="h-3 w-3" aria-hidden="true" />
                      Auto-run
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3" aria-hidden="true" />
                      Paused
                    </>
                  )}
                </button>
                {queuedJobs.length > 1 && (
                  <button
                    type="button"
                    onClick={onClearQueue}
                    className="text-[11px] text-[#6E7789] hover:text-[#FCA5A5] transition-colors whitespace-nowrap"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {queuedJobs.length === 0 ? (
              <p className="text-xs text-[#6E7789] py-1">
                Queue multiple prompts from Compose. Completed queued videos auto-add to the Timeline. Enable <span className="text-[#C4CBD8]">Chain last frame</span> to pass each video&apos;s final frame as the next video&apos;s first frame.
              </p>
            ) : (
              <div className="divide-y divide-[#1D222D]">
                {queuedJobs.map((job, idx) => {
                  const needsMedia =
                    job.hasStartFrame ||
                    job.hasEndFrame ||
                    job.referenceCount > 0 ||
                    job.voiceCount > 0 ||
                    Boolean(job.hasCustomLoraFile);
                  const mediaLost = needsMedia && !hasInMemoryMedia(job.id);
                  const canRunNow =
                    status !== 'running' && status !== 'uploading' && status !== 'submitting';

                  return (
                    <div key={job.id} className="flex items-start gap-2.5 py-2.5">
                      <span className="mt-0.5 w-5 shrink-0 font-mono text-[11px] tabular-nums text-[#E59F3D]">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[#F1F3F7]">
                          {job.params.scene || 'Queued generation'}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#6E7789]">
                          <span>{job.params.resolution.split(' ')[0]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{job.params.duration}</span>
                          {job.params.seed !== -1 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>seed {job.params.seed}</span>
                            </>
                          )}
                          {needsMedia && !mediaLost && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#9BA3B4]">media ready</span>
                            </>
                          )}
                          {chainQueue && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#E59F3D]">chained</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="text-[#9BA3B4]">auto-timeline</span>
                        </p>
                        {mediaLost && (
                          <p className="mt-1 text-[11px] text-[#FCA5A5]">
                            Attached files were cleared by page reload. Remix to re-attach.
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {canRunNow && idx === 0 && (
                          <button
                            type="button"
                            onClick={() => onRunQueuedNow(job.id)}
                            title="Run now"
                            aria-label="Run now"
                            className="flex h-7 w-7 items-center justify-center rounded-sm text-[#E59F3D] hover:bg-[#E59F3D]/15"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onMoveQueueItem(job.id, 'up')}
                          disabled={idx === 0}
                          title="Move up"
                          aria-label="Move up"
                          className="flex h-7 w-7 items-center justify-center rounded-sm text-[#9BA3B4] hover:text-[#F1F3F7] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onMoveQueueItem(job.id, 'down')}
                          disabled={idx === queuedJobs.length - 1}
                          title="Move down"
                          aria-label="Move down"
                          className="flex h-7 w-7 items-center justify-center rounded-sm text-[#9BA3B4] hover:text-[#F1F3F7] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveQueueItem(job.id)}
                          title="Remove from queue"
                          aria-label="Remove from queue"
                          className="flex h-7 w-7 items-center justify-center rounded-sm text-[#6E7789] hover:text-[#EF4444]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Recent Submissions */}
          <div className="p-4 sm:p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#F1F3F7]">Recent Submissions</h2>
            {recentJobs.length === 0 ? (
              <p className="text-xs text-[#6E7789] py-1">
                Submitted jobs are stored locally in this browser for quick replay and monitoring.
              </p>
            ) : (
              <div className="divide-y divide-[#1D222D]">
                {recentJobs.slice(0, mode === 'full' ? 10 : 4).map((job) => {
                  const jm = STATUS_META[job.status];
                  const isSelected = activeJob?.id === job.id;
                  return (
                    <div
                      key={job.id}
                      className={`flex items-start justify-between gap-3 py-2.5 ${
                        isSelected ? 'text-[#F1F3F7]' : 'text-[#C4CBD8]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectJob(job)}
                        className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E59F3D] rounded-sm"
                      >
                        <p className="truncate text-xs font-medium hover:text-[#E59F3D] transition-colors">
                          {job.params.scene || 'Image-to-video job'}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#6E7789]">
                          <span className={jm.color}>{jm.label}</span>
                          <span aria-hidden="true">·</span>
                          <span>{job.params.resolution.split(' ')[0]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{job.params.duration}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatRelativeTime(job.createdAt)}</span>
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => onRemixJob(job)}
                        className="text-xs text-[#9BA3B4] hover:text-[#F1F3F7] whitespace-nowrap shrink-0 mt-0.5"
                      >
                        Remix
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
