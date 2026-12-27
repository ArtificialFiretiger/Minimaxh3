import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  ListOrdered,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  StopCircle,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  ArchivedAssetInfo,
  JobRecord,
  JobStatus,
  LocalMediaFile,
  ServerVideoRecord,
} from '../types';
import { formatElapsed, formatRelativeTime } from '../lib/gradioClient';
import {
  captureThumbnailDataUrl,
  getBrowsableVideosFolderUrl,
  toAbsoluteServerUrl,
  uploadServerVideoThumbnail,
} from '../lib/serverVideos';
import { captureVideoFrame } from '../lib/videoFrame';

interface LibraryViewProps {
  jobs: JobRecord[];
  serverVideos: ServerVideoRecord[];
  serverVideosLoading: boolean;
  serverVideosError: string | null;
  onRefreshServerVideos: () => void;
  onDeleteServerVideo: (name: string) => Promise<void>;
  onServerThumbnailSaved: (name: string, thumbnailUrl: string) => void;
  onWatchServerVideo: (video: ServerVideoRecord) => void;
  onRemixServerVideo: (video: ServerVideoRecord) => void;
  onAddServerVideoToTimeline: (video: ServerVideoRecord) => void;
  onAddJobToTimeline: (job: JobRecord) => void;
  onOpenTimeline: () => void;
  onSnapshotStartFrame: (media: LocalMediaFile, info: string) => void;
  onWatch: (job: JobRecord) => void;
  onRemix: (job: JobRecord) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onLoadLatest: () => void;
  onStartCompose: () => void;
}

type LibrarySubTab = 'server' | 'history';
type StatusFilter = 'all' | 'queued' | 'completed' | 'running' | 'stopped' | 'error';

const STATUS_BADGE: Record<JobStatus, { label: string; color: string; Icon: typeof Clock }> = {
  idle: { label: 'Idle', color: 'text-[#9BA3B4]', Icon: Clock },
  queued: { label: 'Queued', color: 'text-[#E59F3D]', Icon: ListOrdered },
  uploading: { label: 'Uploading', color: 'text-[#E59F3D]', Icon: Loader2 },
  submitting: { label: 'Submitting', color: 'text-[#E59F3D]', Icon: Loader2 },
  running: { label: 'Running', color: 'text-[#E59F3D]', Icon: Loader2 },
  completed: { label: 'Completed', color: 'text-[#22C55E]', Icon: CheckCircle2 },
  stopped: { label: 'Stopped', color: 'text-[#9BA3B4]', Icon: StopCircle },
  error: { label: 'Error', color: 'text-[#EF4444]', Icon: AlertCircle },
};

const FILTERS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'queued', label: 'Queued' },
  { id: 'running', label: 'Active' },
  { id: 'completed', label: 'Completed' },
  { id: 'stopped', label: 'Stopped' },
  { id: 'error', label: 'Error' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function LibraryView({
  jobs,
  serverVideos,
  serverVideosLoading,
  serverVideosError,
  onRefreshServerVideos,
  onDeleteServerVideo,
  onServerThumbnailSaved,
  onWatchServerVideo,
  onRemixServerVideo,
  onAddServerVideoToTimeline,
  onAddJobToTimeline,
  onOpenTimeline,
  onSnapshotStartFrame,
  onWatch,
  onRemix,
  onDelete,
  onClearAll,
  onLoadLatest,
  onStartCompose,
}: LibraryViewProps) {
  const [subTab, setSubTab] = useState<LibrarySubTab>('server');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);
  const [capturingName, setCapturingName] = useState<string | null>(null);
  const [deletingName, setDeletingName] = useState<string | null>(null);
  const [previewVideo, setPreviewVideo] = useState<ServerVideoRecord | null>(null);
  const [actionNotice, setActionNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const browsableFolderUrl = getBrowsableVideosFolderUrl();

  // Lazily generate & save JPEG thumbnails for any server videos missing one
  useEffect(() => {
    if (subTab !== 'server') return;
    const missing = serverVideos.filter((v) => !v.thumbnailUrl).slice(0, 4);
    if (missing.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const vid of missing) {
        if (cancelled) break;
        const absUrl = toAbsoluteServerUrl(vid.url);
        const dataUrl = await captureThumbnailDataUrl(absUrl);
        if (cancelled || !dataUrl) continue;
        const savedThumb = await uploadServerVideoThumbnail(vid.name, dataUrl);
        if (!cancelled && savedThumb) {
          onServerThumbnailSaved(vid.name, savedThumb);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [subTab, serverVideos, onServerThumbnailSaved]);

  const filteredVideos = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return serverVideos;
    return serverVideos.filter(
      (v) => v.name.toLowerCase().includes(q) || v.prompt.toLowerCase().includes(q)
    );
  }, [serverVideos, query]);

  const filteredJobs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return jobs.filter((job) => {
      if (filter === 'running') {
        if (job.status !== 'running' && job.status !== 'submitting' && job.status !== 'uploading') {
          return false;
        }
      } else if (filter !== 'all' && job.status !== filter) {
        return false;
      }
      if (!q) return true;
      return (
        job.params.scene.toLowerCase().includes(q) ||
        job.params.spokenLine.toLowerCase().includes(q) ||
        job.params.resolution.toLowerCase().includes(q) ||
        job.params.sampler.toLowerCase().includes(q) ||
        job.statusMessage.toLowerCase().includes(q)
      );
    });
  }, [jobs, query, filter]);

  const handleCopyUrl = async (key: string, rawUrl: string) => {
    const abs = toAbsoluteServerUrl(rawUrl);
    try {
      await navigator.clipboard.writeText(abs);
      setCopiedTarget(key);
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      setActionNotice({ ok: false, text: `URL: ${abs}` });
    }
  };

  const handleGrabLastFrame = async (vid: ServerVideoRecord) => {
    if (capturingName) return;
    setCapturingName(vid.name);
    setActionNotice(null);
    try {
      const captured = await captureVideoFrame({
        videoUrl: toAbsoluteServerUrl(vid.url),
        mode: 'last',
      });
      const label = `Last frame of ${vid.name} (${captured.width}×${captured.height}) → Start frame`;
      onSnapshotStartFrame(captured.media, label);
      setActionNotice({ ok: true, text: label });
      window.setTimeout(() => setActionNotice(null), 3200);
    } catch (err) {
      setActionNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to capture last video frame.',
      });
    } finally {
      setCapturingName(null);
    }
  };

  const handleDeleteVideo = async (name: string) => {
    if (deletingName) return;
    setDeletingName(name);
    setActionNotice(null);
    try {
      await onDeleteServerVideo(name);
      if (previewVideo?.name === name) {
        setPreviewVideo(null);
      }
    } catch (err) {
      setActionNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to delete video.',
      });
    } finally {
      setDeletingName(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222732] pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F1F3F7]">
            Videos &amp; Library
          </h1>
          <p className="mt-1 text-sm text-[#9BA3B4]">
            Completed generations are pulled into <code className="font-mono text-xs text-[#F1F3F7]">/videos</code> on the server with thumbnails and shareable URLs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={browsableFolderUrl}
            target="_blank"
            rel="noreferrer"
            className="flex h-9 items-center gap-1.5 rounded-md border border-[#313847] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#E59F3D]/60 hover:text-[#FDE6B8] whitespace-nowrap"
          >
            <ExternalLink className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
            Browse /videos/
          </a>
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
            Refresh
          </button>
          <button
            type="button"
            onClick={onLoadLatest}
            className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] whitespace-nowrap"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Pull latest
          </button>
          {subTab === 'history' && jobs.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#9BA3B4] transition-colors hover:border-[#DC2626]/50 hover:text-[#FCA5A5] whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear history
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md border border-[#222732] bg-[#12151B] p-1">
            <button
              type="button"
              onClick={() => setSubTab('server')}
              className={`flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                subTab === 'server'
                  ? 'bg-[#222732] text-[#F1F3F7]'
                  : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
              }`}
            >
              <span>Server /videos</span>
              <span className="font-mono text-[11px] tabular-nums text-[#E59F3D]">
                {serverVideos.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('history')}
              className={`flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                subTab === 'history'
                  ? 'bg-[#222732] text-[#F1F3F7]'
                  : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
              }`}
            >
              <span>Run History</span>
              <span className="font-mono text-[11px] tabular-nums text-[#6E7789]">
                {jobs.length}
              </span>
            </button>
          </div>

          {subTab === 'history' && (
            <div className="flex items-center gap-1 rounded-md border border-[#222732] bg-[#12151B] p-1">
              {FILTERS.map((f) => {
                const active = filter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`rounded-sm px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#222732] text-[#F1F3F7]'
                        : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7789]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              subTab === 'server'
                ? 'Filter by filename or prompt...'
                : 'Filter by prompt, sampler, status...'
            }
            className="h-9 w-full rounded-md border border-[#2C3342] bg-[#12151B] pl-9 pr-3 text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
          />
        </div>
      </div>

      {(actionNotice || serverVideosError) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3.5 py-2.5 text-xs ${
            serverVideosError || (actionNotice && !actionNotice.ok)
              ? 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#FCA5A5]'
              : 'border-[#22C55E]/30 bg-[#22C55E]/10 text-[#86EFAC]'
          }`}
        >
          <span>{serverVideosError || actionNotice?.text}</span>
          {!serverVideosError && actionNotice?.ok && actionNotice.text.includes('Timeline') && (
            <button
              type="button"
              onClick={onOpenTimeline}
              className="font-semibold underline underline-offset-2 hover:text-white whitespace-nowrap"
            >
              Open Timeline
            </button>
          )}
        </div>
      )}

      {subTab === 'server' ? (
        serverVideosLoading && serverVideos.length === 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-md border border-[#222732] bg-[#12151B] py-20 text-sm text-[#9BA3B4]">
            <Loader2 className="h-4 w-4 animate-spin text-[#E59F3D]" aria-hidden="true" />
            <span>Loading server /videos folder...</span>
          </div>
        ) : serverVideos.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-[#222732] bg-[#12151B] py-20 px-6 text-center">
            <Film className="h-8 w-8 text-[#3D4658]" aria-hidden="true" />
            <p className="font-display text-lg font-semibold text-[#F1F3F7]">
              No videos in /videos yet
            </p>
            <p className="max-w-md text-sm text-[#9BA3B4]">
              Completed video generations are automatically pulled into the server{' '}
              <code className="font-mono text-xs text-[#F1F3F7]">videos/</code> folder with
              thumbnails and copyable links.
            </p>
            <div className="mt-2 flex items-center gap-2.5">
              <button
                type="button"
                onClick={onStartCompose}
                className="flex h-10 items-center gap-2 rounded-md bg-[#E59F3D] px-4 text-sm font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52]"
              >
                Generate first video
              </button>
              <button
                type="button"
                onClick={onLoadLatest}
                className="flex h-10 items-center gap-2 rounded-md border border-[#313847] bg-[#0B0D10] px-4 text-sm font-medium text-[#F1F3F7] transition-colors hover:border-[#475066]"
              >
                Pull latest from backend
              </button>
            </div>
          </div>
        ) : filteredVideos.length === 0 ? (
          <div className="rounded-md border border-[#222732] bg-[#12151B] py-12 px-6 text-center">
            <p className="text-sm text-[#9BA3B4]">No server videos match your search.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredVideos.map((vid) => {
              const absUrl = toAbsoluteServerUrl(vid.url);
              const isCopied = copiedTarget === `srv:${vid.name}`;
              return (
                <article
                  key={vid.name}
                  className="flex flex-col justify-between overflow-hidden rounded-md border border-[#222732] bg-[#12151B]"
                >
                  <div>
                    <button
                      type="button"
                      onClick={() => setPreviewVideo(vid)}
                      className="group relative block aspect-video w-full overflow-hidden border-b border-[#222732] bg-[#07080A] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                    >
                      {vid.thumbnailUrl ? (
                        <img
                          src={vid.thumbnailUrl}
                          alt={vid.name}
                          loading="lazy"
                          className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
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
                      <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#E59F3D] text-[#0B0D10]">
                          <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                        </span>
                      </span>
                    </button>

                    <div className="p-4 space-y-2">
                      <p className="truncate font-mono text-xs font-medium text-[#F1F3F7]" title={vid.name}>
                        {vid.name}
                      </p>
                      {vid.prompt ? (
                        <p className="line-clamp-2 text-xs leading-relaxed text-[#9BA3B4]">
                          {vid.prompt}
                        </p>
                      ) : (
                        <p className="text-xs text-[#6E7789]">No prompt metadata</p>
                      )}
                      <p className="font-mono text-[11px] tabular-nums text-[#6E7789]">
                        {formatBytes(vid.size)} · {formatRelativeTime(vid.modifiedAt)}
                      </p>

                      {vid.refs && (() => {
                        const refImages: Array<{ label: string; asset: ArchivedAssetInfo }> = [];
                        if (vid.refs.startFrame) {
                          refImages.push({ label: 'Start', asset: vid.refs.startFrame });
                        }
                        if (vid.refs.endFrame) {
                          refImages.push({ label: 'End', asset: vid.refs.endFrame });
                        }
                        (vid.refs.references || []).forEach((img, idx) => {
                          if (img) refImages.push({ label: `Ref ${idx + 1}`, asset: img });
                        });
                        const refAudios: Array<{ label: string; asset: ArchivedAssetInfo }> = [];
                        (vid.refs.voices || []).forEach((aud, idx) => {
                          if (aud) refAudios.push({ label: `Audio ${idx + 1}`, asset: aud });
                        });

                        if (refImages.length === 0 && refAudios.length === 0) return null;

                        return (
                          <div className="space-y-2 pt-2 border-t border-[#1D222D]">
                            {refImages.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {refImages.map((item) => (
                                  <a
                                    key={`${item.label}:${item.asset.url}`}
                                    href={item.asset.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    title={`${item.label}: ${item.asset.name}`}
                                    className="group relative h-10 w-10 overflow-hidden rounded-sm border border-[#2C3342] bg-[#07080A] hover:border-[#E59F3D]/70"
                                  >
                                    <img
                                      src={item.asset.url}
                                      alt={`${item.label} reference`}
                                      loading="lazy"
                                      className="h-full w-full object-contain"
                                    />
                                    <span className="sr-only">{item.label}</span>
                                  </a>
                                ))}
                              </div>
                            )}
                            {refAudios.length > 0 && (
                              <div className="space-y-1.5">
                                {refAudios.map((item) => (
                                  <div
                                    key={`${item.label}:${item.asset.url}`}
                                    className="rounded-sm border border-[#222732] bg-[#0B0D10] p-1.5 space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-[#9BA3B4]">
                                      <span className="flex items-center gap-1 truncate font-mono">
                                        <Volume2 className="h-3 w-3 shrink-0 text-[#E59F3D]" aria-hidden="true" />
                                        <span className="truncate">{item.label}: {item.asset.name}</span>
                                      </span>
                                    </div>
                                    <audio
                                      src={item.asset.url}
                                      controls
                                      preload="metadata"
                                      className="h-7 w-full"
                                    />
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#222732] bg-[#0E1116] px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleCopyUrl(`srv:${vid.name}`, vid.url)}
                        title={absUrl}
                        className="flex h-8 items-center gap-1.5 rounded-sm bg-[#E59F3D] px-2.5 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52] whitespace-nowrap"
                      >
                        {isCopied ? (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {isCopied ? 'Copied!' : 'Copy URL'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemixServerVideo(vid)}
                        className="flex h-8 items-center gap-1 rounded-sm border border-[#2C3342] bg-[#12151B] px-2.5 text-xs font-medium text-[#C4CBD8] hover:border-[#E59F3D]/70 hover:text-[#F1F3F7] whitespace-nowrap"
                        title="Load prompt, images, and audio into Compose"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        Remix
                      </button>
                      <button
                        type="button"
                        onClick={() => onWatchServerVideo(vid)}
                        className="flex h-8 items-center gap-1 rounded-sm border border-[#2C3342] bg-[#12151B] px-2.5 text-xs font-medium text-[#F1F3F7] hover:border-[#414B60] whitespace-nowrap"
                        title="Open in Monitor"
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                        Monitor
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAddServerVideoToTimeline(vid);
                          setActionNotice({ ok: true, text: `Added "${vid.name}" to Timeline.` });
                          window.setTimeout(() => setActionNotice(null), 3500);
                        }}
                        className="flex h-8 items-center gap-1 rounded-sm border border-[#2C3342] bg-[#12151B] px-2.5 text-xs font-medium text-[#C4CBD8] hover:border-[#E59F3D]/70 hover:text-[#FDE6B8] whitespace-nowrap"
                        title="Add video to Timeline"
                      >
                        <Plus className="h-3 w-3 text-[#E59F3D]" aria-hidden="true" />
                        Timeline
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleGrabLastFrame(vid)}
                        disabled={capturingName !== null}
                        title="Last frame → Start frame"
                        aria-label={`Use last frame of ${vid.name} as Start frame`}
                        className="flex h-8 w-8 items-center justify-center rounded-sm text-[#9BA3B4] hover:text-[#E59F3D] disabled:opacity-45"
                      >
                        {capturingName === vid.name ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <a
                        href={vid.url}
                        download={vid.name}
                        title="Download MP4"
                        aria-label={`Download ${vid.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-sm text-[#9BA3B4] hover:text-[#F1F3F7]"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleDeleteVideo(vid.name)}
                        disabled={deletingName === vid.name}
                        title="Delete from server /videos"
                        aria-label={`Delete ${vid.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-sm text-[#6E7789] hover:text-[#EF4444] disabled:opacity-45"
                      >
                        {deletingName === vid.name ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : jobs.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-[#222732] bg-[#12151B] py-20 px-6 text-center">
          <p className="font-display text-lg font-semibold text-[#F1F3F7]">No generations recorded</p>
          <p className="max-w-md text-sm text-[#9BA3B4]">
            Once you submit a video job or pull the latest output from the server, its prompt,
            parameters, and link will be listed here.
          </p>
          <div className="mt-2 flex items-center gap-2.5">
            <button
              type="button"
              onClick={onStartCompose}
              className="flex h-10 items-center gap-2 rounded-md bg-[#E59F3D] px-4 text-sm font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52]"
            >
              Compose first video
            </button>
            <button
              type="button"
              onClick={onLoadLatest}
              className="flex h-10 items-center gap-2 rounded-md border border-[#313847] bg-[#0B0D10] px-4 text-sm font-medium text-[#F1F3F7] transition-colors hover:border-[#475066]"
            >
              Load latest video
            </button>
          </div>
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="rounded-md border border-[#222732] bg-[#12151B] py-12 px-6 text-center">
          <p className="text-sm text-[#9BA3B4]">No runs match the current search or filter.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-[#222732] bg-[#12151B]">
          <table className="w-full min-w-[820px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[#222732] text-xs font-medium text-[#6E7789]">
                <th className="py-3 pl-4 pr-3">Prompt</th>
                <th className="py-3 px-3">Settings</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right">Time</th>
                <th className="py-3 pl-3 pr-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D222D]">
              {filteredJobs.map((job) => {
                const sb = STATUS_BADGE[job.status];
                const Icon = sb.Icon;
                const spin =
                  job.status === 'running' ||
                  job.status === 'submitting' ||
                  job.status === 'uploading';
                const bestHref = job.serverVideoUrl || job.videoUrl;
                const isCopied = copiedTarget === `job:${job.id}`;
                return (
                  <tr key={job.id} className="hover:bg-[#171B23] transition-colors">
                    <td className="py-3 pl-4 pr-3 max-w-md">
                      <p className="truncate text-sm font-medium text-[#F1F3F7]">
                        {job.params.scene || 'Image-to-video generation'}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-[#6E7789]">
                        {job.params.spokenLine
                          ? `“${job.params.spokenLine}”`
                          : job.statusMessage || 'No status message'}
                      </p>
                    </td>
                    <td className="py-3 px-3 font-mono text-xs tabular-nums text-[#9BA3B4] whitespace-nowrap">
                      {job.params.resolution.split(' ')[0]} · {job.params.duration} ·{' '}
                      {job.params.sampler}
                      {(job.hasStartFrame || job.hasEndFrame || job.referenceCount > 0 || job.voiceCount > 0) && (
                        <span className="text-[#6E7789]">
                          {' '}
                          · {[
                            job.hasStartFrame ? 'Start' : null,
                            job.hasEndFrame ? 'End' : null,
                            job.referenceCount > 0 ? `${job.referenceCount} img` : null,
                            job.voiceCount > 0 ? `${job.voiceCount} audio` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${sb.color}`}>
                        <Icon className={`h-3.5 w-3.5 ${spin ? 'animate-spin' : ''}`} aria-hidden="true" />
                        {sb.label}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-[#9BA3B4] whitespace-nowrap">
                      <div>{formatRelativeTime(job.createdAt)}</div>
                      {job.durationMs && job.durationMs > 1000 && (
                        <div className="text-[11px] text-[#6E7789]">
                          {formatElapsed(job.durationMs)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onWatch(job)}
                          className="flex h-8 items-center gap-1 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs font-medium text-[#F1F3F7] hover:border-[#414B60]"
                        >
                          <Play className="h-3 w-3" aria-hidden="true" />
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemix(job)}
                          className="flex h-8 items-center gap-1 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs font-medium text-[#C4CBD8] hover:border-[#414B60] hover:text-[#F1F3F7]"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          Remix
                        </button>
                        {bestHref && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onAddJobToTimeline(job);
                                setActionNotice({
                                  ok: true,
                                  text: `Added "${job.params.scene?.slice(0, 40) || 'clip'}" to Timeline.`,
                                });
                                window.setTimeout(() => setActionNotice(null), 3500);
                              }}
                              className="flex h-8 items-center gap-1 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2 text-xs font-medium text-[#C4CBD8] hover:border-[#E59F3D]/70 hover:text-[#FDE6B8]"
                              title="Add to Timeline"
                            >
                              <Plus className="h-3 w-3 text-[#E59F3D]" aria-hidden="true" />
                              Timeline
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyUrl(`job:${job.id}`, bestHref)}
                              className="flex h-8 w-8 items-center justify-center rounded-sm border border-[#2C3342] bg-[#0B0D10] text-[#9BA3B4] hover:border-[#414B60] hover:text-[#F1F3F7]"
                              title="Copy video URL"
                              aria-label="Copy video URL"
                            >
                              {isCopied ? (
                                <Check className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                            <a
                              href={bestHref}
                              download={job.videoPath ? job.videoPath.split('/').pop() : 'h3-video.mp4'}
                              target="_blank"
                              rel="noreferrer"
                              className="flex h-8 w-8 items-center justify-center rounded-sm border border-[#2C3342] bg-[#0B0D10] text-[#E59F3D] hover:border-[#E59F3D]/60"
                              title="Download MP4"
                              aria-label="Download MP4"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            </a>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => onDelete(job.id)}
                          className="flex h-8 w-8 items-center justify-center rounded-sm text-[#6E7789] hover:text-[#EF4444]"
                          title="Remove from history"
                          aria-label="Remove from history"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Inline Video Player Modal */}
      {previewVideo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewVideo(null);
          }}
        >
          <div className="w-full max-w-4xl overflow-hidden rounded-md border border-[#313847] bg-[#12151B]">
            <div className="flex items-center justify-between gap-3 border-b border-[#222732] px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs font-medium text-[#F1F3F7]">
                  {previewVideo.name}
                </p>
                {previewVideo.prompt && (
                  <p className="truncate text-xs text-[#9BA3B4]">{previewVideo.prompt}</p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const target = previewVideo;
                    setPreviewVideo(null);
                    onAddServerVideoToTimeline(target);
                    onOpenTimeline();
                  }}
                  className="flex h-8 items-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-3 text-xs font-medium text-[#F1F3F7] hover:border-[#E59F3D]/70"
                >
                  <Plus className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                  Add to Timeline
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = previewVideo;
                    setPreviewVideo(null);
                    onRemixServerVideo(target);
                  }}
                  className="flex h-8 items-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-3 text-xs font-medium text-[#F1F3F7] hover:border-[#E59F3D]/70"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Remix
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyUrl(`modal:${previewVideo.name}`, previewVideo.url)}
                  className="flex h-8 items-center gap-1.5 rounded-sm bg-[#E59F3D] px-3 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52]"
                >
                  {copiedTarget === `modal:${previewVideo.name}` ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {copiedTarget === `modal:${previewVideo.name}` ? 'Copied!' : 'Copy URL'}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewVideo(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-sm border border-[#2C3342] text-[#9BA3B4] hover:text-[#F1F3F7]"
                  aria-label="Close video preview"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <video
              key={previewVideo.url}
              src={previewVideo.url}
              controls
              autoPlay
              playsInline
              className="max-h-[75vh] w-full bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
}
