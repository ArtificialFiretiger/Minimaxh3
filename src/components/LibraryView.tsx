import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FolderOpen,
  ListOrdered,
  Loader2,
  Play,
  RotateCcw,
  Search,
  StopCircle,
  Trash2,
} from 'lucide-react';
import type { JobRecord, JobStatus } from '../types';
import { formatElapsed, formatRelativeTime } from '../lib/gradioClient';

interface LibraryViewProps {
  jobs: JobRecord[];
  onWatch: (job: JobRecord) => void;
  onRemix: (job: JobRecord) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onLoadLatest: () => void;
  onStartCompose: () => void;
}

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

export function LibraryView({
  jobs,
  onWatch,
  onRemix,
  onDelete,
  onClearAll,
  onLoadLatest,
  onStartCompose,
}: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');

  const filtered = useMemo(() => {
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

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222732] pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F1F3F7]">
            Generation Library
          </h1>
          <p className="mt-1 text-sm text-[#9BA3B4]">
            Local browser history of submitted runs. Videos stream from the connected Gradio server.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onLoadLatest}
            className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Load latest from server
          </button>
          {jobs.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#9BA3B4] transition-colors hover:border-[#DC2626]/50 hover:text-[#FCA5A5] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF4444]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear history
            </button>
          )}
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-md border border-[#222732] bg-[#12151B] p-1">
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`rounded-sm px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] ${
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

        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7789]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by prompt, sampler, status..."
            className="h-9 w-full rounded-md border border-[#2C3342] bg-[#12151B] pl-9 pr-3 text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
          />
        </div>
      </div>

      {/* Table / Empty State */}
      {jobs.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-[#222732] bg-[#12151B] py-20 px-6 text-center">
          <p className="font-display text-lg font-semibold text-[#F1F3F7]">No generations recorded</p>
          <p className="max-w-md text-sm text-[#9BA3B4]">
            Once you submit a video job or pull the latest output from the server, its prompt,
            parameters, and stream link will be listed here.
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
      ) : filtered.length === 0 ? (
        <div className="rounded-md border border-[#222732] bg-[#12151B] py-12 px-6 text-center">
          <p className="text-sm text-[#9BA3B4]">No runs match the current search or filter.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-[#222732] bg-[#12151B]">
          <table className="w-full min-w-[780px] border-collapse text-left">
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
              {filtered.map((job) => {
                const sb = STATUS_BADGE[job.status];
                const Icon = sb.Icon;
                const spin =
                  job.status === 'running' ||
                  job.status === 'submitting' ||
                  job.status === 'uploading';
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
                      {(job.hasStartFrame || job.referenceCount > 0) && (
                        <span className="text-[#6E7789]">
                          {' '}
                          · {job.hasStartFrame ? 'I2V' : ''}
                          {job.referenceCount > 0 ? ` ${job.referenceCount} ref` : ''}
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
                        {job.videoUrl && (
                          <a
                            href={job.videoUrl}
                            download={job.videoPath ? job.videoPath.split('/').pop() : 'h3-video.mp4'}
                            target="_blank"
                            rel="noreferrer"
                            className="flex h-8 w-8 items-center justify-center rounded-sm border border-[#2C3342] bg-[#0B0D10] text-[#E59F3D] hover:border-[#E59F3D]/60"
                            title="Download MP4"
                            aria-label="Download MP4"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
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
    </div>
  );
}
