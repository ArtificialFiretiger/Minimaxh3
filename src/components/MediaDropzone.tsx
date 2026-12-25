import { useRef, useState } from 'react';
import { FileAudio, FileCode2, ImagePlus, Link2, Loader2, X } from 'lucide-react';
import type { LocalMediaFile } from '../types';
import { fetchMediaFromUrl } from '../lib/mediaUrl';

interface MediaDropzoneProps {
  label: string;
  accept: string;
  kind: 'image' | 'audio' | 'file';
  value: LocalMediaFile | null;
  onChange: (next: LocalMediaFile | null) => void;
  compact?: boolean;
  hint?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaDropzone({
  label,
  accept,
  kind,
  value,
  onChange,
  compact = false,
  hint,
}: MediaDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);

  const supportsUrl = kind === 'image' || kind === 'audio';

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (value?.previewUrl) {
      URL.revokeObjectURL(value.previewUrl);
    }
    const previewUrl = kind === 'image' || kind === 'audio' ? URL.createObjectURL(file) : '';
    setUrlError(null);
    onChange({
      file,
      previewUrl,
      name: file.name,
      size: file.size,
      type: file.type,
    });
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (value?.previewUrl) {
      URL.revokeObjectURL(value.previewUrl);
    }
    onChange(null);
    setUrlError(null);
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const openPicker = () => {
    inputRef.current?.click();
  };

  const toggleUrlBox = () => {
    setUrlError(null);
    setUrlOpen((prev) => {
      const next = !prev;
      if (next) {
        window.setTimeout(() => urlInputRef.current?.focus(), 20);
      }
      return next;
    });
  };

  const handleFetchUrl = async () => {
    if (!supportsUrl || !urlDraft.trim() || fetchingUrl) return;
    setFetchingUrl(true);
    setUrlError(null);
    try {
      const fetched = await fetchMediaFromUrl(urlDraft, kind);
      if (value?.previewUrl) {
        URL.revokeObjectURL(value.previewUrl);
      }
      onChange(fetched);
      setUrlDraft('');
      setUrlOpen(false);
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'Unable to fetch URL.');
    } finally {
      setFetchingUrl(false);
    }
  };

  const Icon = kind === 'audio' ? FileAudio : kind === 'file' ? FileCode2 : ImagePlus;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#9BA3B4] truncate">{label}</span>
        <div className="flex items-center gap-2 shrink-0">
          {supportsUrl && (
            <button
              type="button"
              onClick={toggleUrlBox}
              className={`text-xs transition-colors flex items-center gap-1 whitespace-nowrap focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E59F3D] rounded-sm ${
                urlOpen ? 'text-[#E59F3D]' : 'text-[#6E7789] hover:text-[#F1F3F7]'
              }`}
              title={`Load ${label} from URL`}
              aria-label={`Load ${label} from URL`}
              aria-expanded={urlOpen}
            >
              <Link2 className="h-3 w-3" aria-hidden="true" />
              <span>URL</span>
            </button>
          )}
          {value && (
            <button
              type="button"
              onClick={handleClear}
              className="text-xs text-[#6E7789] hover:text-[#EF4444] transition-colors flex items-center gap-0.5 whitespace-nowrap focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E59F3D] rounded-sm"
              aria-label={`Remove ${label}`}
            >
              <X className="h-3 w-3" aria-hidden="true" />
              {!compact && 'Clear'}
            </button>
          )}
        </div>
      </div>

      {supportsUrl && urlOpen && (
        <div className="space-y-1">
          <div className="flex items-center gap-1">
            <input
              ref={urlInputRef}
              type="text"
              inputMode="url"
              value={urlDraft}
              onChange={(e) => {
                setUrlDraft(e.target.value);
                if (urlError) setUrlError(null);
              }}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items || []);
                const mediaItem = items.find((item) =>
                  kind === 'image' ? item.type.startsWith('image/') : item.type.startsWith('audio/')
                );
                if (mediaItem) {
                  const file = mediaItem.getAsFile();
                  if (file) {
                    e.preventDefault();
                    handleFile(file);
                    setUrlDraft('');
                    setUrlOpen(false);
                  }
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleFetchUrl();
                } else if (e.key === 'Escape') {
                  setUrlOpen(false);
                  setUrlError(null);
                }
              }}
              placeholder={
                kind === 'image'
                  ? 'URL or paste image (Ctrl+V)'
                  : 'https://.../voice.wav'
              }
              className={`min-w-0 flex-1 rounded-sm border border-[#2C3342] bg-[#0B0D10] font-mono text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none ${
                compact ? 'h-7 px-2 text-[10px]' : 'h-8 px-2.5 text-xs'
              }`}
            />
            <button
              type="button"
              onClick={handleFetchUrl}
              disabled={fetchingUrl || !urlDraft.trim()}
              className={`flex shrink-0 items-center justify-center rounded-sm bg-[#E59F3D] font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52] disabled:opacity-45 whitespace-nowrap ${
                compact ? 'h-7 px-2 text-[10px]' : 'h-8 px-2.5 text-xs'
              }`}
            >
              {fetchingUrl ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                'Load'
              )}
            </button>
          </div>
          {urlError && (
            <p className="text-[11px] leading-snug text-[#FCA5A5] break-words">{urlError}</p>
          )}
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      {value ? (
        kind === 'image' ? (
          <div
            onClick={openPicker}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openPicker();
              }
            }}
            className={`group relative overflow-hidden rounded-md border border-[#313847] bg-[#07080A] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] ${
              compact ? 'aspect-square' : 'aspect-[4/3]'
            }`}
          >
            <img
              src={value.previewUrl}
              alt={label}
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 py-2">
              <p className="truncate text-[11px] font-medium text-[#F1F3F7]">{value.name}</p>
              <p className="font-mono text-[10px] tabular-nums text-[#C4CBD8]">
                {formatBytes(value.size)}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-md border border-[#313847] bg-[#0B0D10] p-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Icon className="h-4 w-4 shrink-0 text-[#E59F3D]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-[#F1F3F7]">{value.name}</p>
                <p className="font-mono text-[11px] tabular-nums text-[#6E7789]">
                  {formatBytes(value.size)}
                </p>
              </div>
              <button
                type="button"
                onClick={openPicker}
                className="text-xs text-[#9BA3B4] hover:text-[#F1F3F7] whitespace-nowrap shrink-0"
              >
                Replace
              </button>
            </div>
            {kind === 'audio' && value.previewUrl && (
              <audio src={value.previewUrl} controls className="h-8 w-full" preload="metadata" />
            )}
          </div>
        )
      ) : (
        <button
          type="button"
          onClick={openPicker}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-md border border-dashed text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] ${
            dragging
              ? 'border-[#E59F3D] bg-[#E59F3D]/10 text-[#F1F3F7]'
              : 'border-[#2C3342] bg-[#0E1116] text-[#6E7789] hover:border-[#414B60] hover:text-[#9BA3B4]'
          } ${compact ? 'aspect-square p-2' : kind === 'image' ? 'aspect-video px-4' : 'py-3.5 px-4'}`}
        >
          <Icon className={compact ? 'h-4 w-4' : 'h-5 w-5'} aria-hidden="true" />
          <span className={compact ? 'text-[11px]' : 'text-xs font-medium'}>
            {compact ? 'Add image' : hint || 'Drop file or click to browse'}
          </span>
        </button>
      )}
    </div>
  );
}
