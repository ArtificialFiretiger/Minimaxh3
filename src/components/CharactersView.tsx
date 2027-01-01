import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Edit3,
  ImagePlus,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type { CharacterProfile, LocalMediaFile } from '../types';
import {
  MAX_CHARACTER_DESCRIPTION_CHARS,
  MAX_CHARACTER_IMAGES,
  cloneLocalMedia,
  exportCharactersToBundle,
  getCharacterImages,
  parseAndImportCharacters,
} from '../lib/characterStore';
import { fetchMediaFromUrl } from '../lib/mediaUrl';
import { MediaDropzone } from './MediaDropzone';

interface CharactersViewProps {
  characters: CharacterProfile[];
  charactersLoading?: boolean;
  charactersError?: string | null;
  onRefreshCharacters?: () => Promise<void>;
  onSaveCharacter: (profile: CharacterProfile) => Promise<void>;
  onImportCharacters: (profiles: CharacterProfile[]) => Promise<void>;
  onDeleteCharacter: (id: string) => Promise<void>;
  onApplyCharacter: (profile: CharacterProfile, imageIndex?: number) => { ok: boolean; message: string };
  onGoToCompose: () => void;
}

const MAX_CLIENT_IMAGE_BYTES = 25 * 1024 * 1024;

export function CharactersView({
  characters,
  charactersLoading = false,
  charactersError = null,
  onRefreshCharacters,
  onSaveCharacter,
  onImportCharacters,
  onDeleteCharacter,
  onApplyCharacter,
  onGoToCompose,
}: CharactersViewProps) {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [images, setImages] = useState<LocalMediaFile[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [imageUrlOpen, setImageUrlOpen] = useState(false);
  const [loadingImageUrl, setLoadingImageUrl] = useState(false);
  const [imageDropActive, setImageDropActive] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [audio, setAudio] = useState<LocalMediaFile | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [ioFeedback, setIoFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [activePreviewByChar, setActivePreviewByChar] = useState<Record<string, number>>({});
  const [applyFeedback, setApplyFeedback] = useState<{
    id: string;
    ok: boolean;
    message: string;
  } | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setImages([]);
    setImageUrlInput('');
    setImageUrlOpen(false);
    setImageError(null);
    setAudio(null);
    setFormError(null);
  };

  const handleEdit = (char: CharacterProfile) => {
    setEditingId(char.id);
    setName(char.name);
    setDescription(char.description);
    const clonedImgs = getCharacterImages(char)
      .map((img) => cloneLocalMedia(img))
      .filter((img): img is LocalMediaFile => Boolean(img));
    setImages(clonedImgs);
    setImageUrlInput('');
    setImageUrlOpen(false);
    setImageError(null);
    setAudio(cloneLocalMedia(char.audio));
    setFormError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const appendImageFiles = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setImageError(null);
    setFormError(null);

    const remaining = MAX_CHARACTER_IMAGES - images.length;
    if (remaining <= 0) {
      setImageError(`You can attach up to ${MAX_CHARACTER_IMAGES} reference images per character.`);
      return;
    }

    const added: LocalMediaFile[] = [];
    const errors: string[] = [];

    for (const file of files) {
      if (added.length >= remaining) {
        errors.push(`Limit reached (${MAX_CHARACTER_IMAGES} images max). Extra files were skipped.`);
        break;
      }
      if (!file.type.startsWith('image/')) {
        errors.push(`"${file.name}" is not an image file.`);
        continue;
      }
      if (file.size === 0) {
        errors.push(`"${file.name}" is empty.`);
        continue;
      }
      if (file.size > MAX_CLIENT_IMAGE_BYTES) {
        errors.push(`"${file.name}" exceeds the 25 MB limit.`);
        continue;
      }
      added.push({
        file,
        previewUrl: URL.createObjectURL(file),
        name: file.name,
        size: file.size,
        type: file.type || 'image/png',
      });
    }

    if (added.length > 0) {
      setImages((prev) => [...prev, ...added].slice(0, MAX_CHARACTER_IMAGES));
    }
    if (errors.length > 0) {
      setImageError(errors[0]);
    }
  };

  const handleAddImageUrl = async () => {
    const trimmed = imageUrlInput.trim();
    if (!trimmed) {
      setImageError('Enter an image URL.');
      return;
    }
    if (images.length >= MAX_CHARACTER_IMAGES) {
      setImageError(`You can attach up to ${MAX_CHARACTER_IMAGES} reference images per character.`);
      return;
    }

    setLoadingImageUrl(true);
    setImageError(null);
    setFormError(null);
    try {
      const loaded = await fetchMediaFromUrl(trimmed, 'image');
      setImages((prev) => (prev.length >= MAX_CHARACTER_IMAGES ? prev : [...prev, loaded]));
      setImageUrlInput('');
      setImageUrlOpen(false);
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Unable to load image from URL.');
    } finally {
      setLoadingImageUrl(false);
    }
  };

  const moveImage = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= images.length || fromIndex === toIndex) return;
    setImages((prev) => {
      const next = [...prev];
      const [item] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, item);
      return next;
    });
  };

  const promotePrimaryImage = (index: number) => {
    if (index <= 0 || index >= images.length) return;
    setImages((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      return [item, ...next];
    });
  };

  const removeImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
    setImageError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Enter a character name.');
      return;
    }
    if (images.length === 0 && !audio) {
      setFormError('Add at least one reference image or a voice WAV/audio clip.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const existing = editingId ? characters.find((c) => c.id === editingId) : null;
      const now = new Date().toISOString();
      const clonedImages = images
        .slice(0, MAX_CHARACTER_IMAGES)
        .map((img) => cloneLocalMedia(img))
        .filter((img): img is LocalMediaFile => Boolean(img));
      const profile: CharacterProfile = {
        id: existing ? existing.id : `char-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmedName,
        description: description.trim().slice(0, MAX_CHARACTER_DESCRIPTION_CHARS),
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
        image: clonedImages[0] ?? null,
        images: clonedImages,
        audio: cloneLocalMedia(audio),
      };
      await onSaveCharacter(profile);
      resetForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save character.');
    } finally {
      setSaving(false);
    }
  };

  const handleApply = (char: CharacterProfile, imageIndex = 0) => {
    const res = onApplyCharacter(char, imageIndex);
    setApplyFeedback({ id: char.id, ok: res.ok, message: res.message });
    if (res.ok) {
      window.setTimeout(() => {
        setApplyFeedback((prev) => (prev?.id === char.id ? null : prev));
      }, 3000);
    }
  };

  const handleExport = async (targets: CharacterProfile[], opId: string) => {
    if (targets.length === 0 || exportingId) return;
    setExportingId(opId);
    setIoFeedback(null);
    try {
      const { blob, filename } = await exportCharactersToBundle(targets);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setIoFeedback({
        ok: true,
        message:
          targets.length === 1
            ? `Exported ${targets[0].name} (${filename}).`
            : `Exported ${targets.length} characters (${filename}).`,
      });
      window.setTimeout(() => setIoFeedback(null), 4000);
    } catch (err) {
      setIoFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to export character bundle.',
      });
    } finally {
      setExportingId(null);
    }
  };

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || importing) return;
    setImporting(true);
    setIoFeedback(null);
    try {
      const existingIds = new Set(characters.map((c) => c.id));
      const allImported: CharacterProfile[] = [];
      for (const file of Array.from(fileList)) {
        const parsed = await parseAndImportCharacters(file, existingIds);
        for (const char of parsed) {
          existingIds.add(char.id);
          allImported.push(char);
        }
      }
      await onImportCharacters(allImported);
      setIoFeedback({
        ok: true,
        message: `Imported ${allImported.length} character${allImported.length === 1 ? '' : 's'}.`,
      });
      window.setTimeout(() => setIoFeedback(null), 4000);
    } catch (err) {
      setIoFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to import character file.',
      });
    } finally {
      setImporting(false);
      if (importInputRef.current) {
        importInputRef.current.value = '';
      }
    }
  };

  const handleDelete = async (char: CharacterProfile) => {
    if (deletingId) return;
    setDeletingId(char.id);
    setIoFeedback(null);
    try {
      await onDeleteCharacter(char.id);
      if (editingId === char.id) {
        resetForm();
      }
    } catch (err) {
      setIoFeedback({
        ok: false,
        message: err instanceof Error ? err.message : `Unable to delete ${char.name}.`,
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222732] pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F1F3F7]">
            Character Library
          </h1>
          <p className="mt-1 text-sm text-[#9BA3B4]">
            Save characters with up to {MAX_CHARACTER_IMAGES} reference images, a description, and
            an optional WAV voice clip on your server. Pick any single image to load into Compose.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRefreshCharacters && (
            <button
              type="button"
              onClick={() => {
                void onRefreshCharacters();
              }}
              disabled={charactersLoading}
              className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3.5 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${charactersLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          )}
          <input
            ref={importInputRef}
            type="file"
            accept=".json,.h3char.json,application/json"
            multiple
            className="sr-only"
            onChange={(e) => handleImportFiles(e.target.files)}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            disabled={importing}
            className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3.5 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] disabled:opacity-50 whitespace-nowrap"
          >
            {importing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Import
          </button>
          <button
            type="button"
            onClick={() => handleExport(characters, '__all__')}
            disabled={characters.length === 0 || exportingId !== null}
            className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3.5 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] disabled:opacity-45 whitespace-nowrap"
          >
            {exportingId === '__all__' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Export all
          </button>
          <button
            type="button"
            onClick={onGoToCompose}
            className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3.5 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] whitespace-nowrap"
          >
            Back to Compose
          </button>
        </div>
      </div>

      {charactersError && (
        <div className="rounded-md border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
          {charactersError}
        </div>
      )}

      {ioFeedback && (
        <div
          className={`rounded-md border px-3.5 py-2.5 text-xs ${
            ioFeedback.ok
              ? 'border-[#22C55E]/30 bg-[#22C55E]/10 text-[#86EFAC]'
              : 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#FCA5A5]'
          }`}
        >
          {ioFeedback.message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Character Editor Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-md border border-[#222732] bg-[#12151B] p-5 space-y-5"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#222732] pb-3.5">
            <div className="flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-[#E59F3D]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#F1F3F7]">
                {editingId ? 'Edit Character' : 'New Character'}
              </h2>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-[#9BA3B4] hover:text-[#F1F3F7]"
              >
                Cancel edit
              </button>
            )}
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="char-name" className="block text-xs font-medium text-[#C4CBD8]">
                Character name
              </label>
              <input
                id="char-name"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="e.g. Elena, Detective Vance, Robot Dog"
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#0B0D10] px-3 text-sm text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="char-desc" className="block text-xs font-medium text-[#C4CBD8]">
                  Description
                </label>
                <span className="font-mono text-[11px] tabular-nums text-[#6E7789]">
                  {description.length.toLocaleString()}/{MAX_CHARACTER_DESCRIPTION_CHARS.toLocaleString()}
                </span>
              </div>
              <textarea
                id="char-desc"
                rows={6}
                maxLength={MAX_CHARACTER_DESCRIPTION_CHARS}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe appearance, wardrobe, personality, or visual notes (first line is also used when auto-filling reference labels)"
                className="w-full resize-y rounded-md border border-[#2C3342] bg-[#0B0D10] px-3 py-2.5 text-sm leading-relaxed text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              />
            </div>

            {/* Multi-image uploader */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#C4CBD8]">
                  Reference images{' '}
                  <span className="ml-1 font-mono text-[11px] tabular-nums text-[#6E7789]">
                    {images.length}/{MAX_CHARACTER_IMAGES}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setImageUrlOpen((v) => !v);
                    setImageError(null);
                  }}
                  disabled={images.length >= MAX_CHARACTER_IMAGES}
                  className="flex items-center gap-1 text-xs font-medium text-[#E59F3D] hover:text-[#F0AF52] disabled:opacity-40 whitespace-nowrap"
                >
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {imageUrlOpen ? 'Hide URL input' : 'Add from URL'}
                </button>
              </div>

              {imageUrlOpen && (
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={imageUrlInput}
                    onChange={(e) => {
                      setImageUrlInput(e.target.value);
                      if (imageError) setImageError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddImageUrl();
                      }
                    }}
                    placeholder="https://example.com/character-angle.png"
                    className="h-9 min-w-0 flex-1 rounded-md border border-[#2C3342] bg-[#0B0D10] px-3 text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void handleAddImageUrl();
                    }}
                    disabled={loadingImageUrl || images.length >= MAX_CHARACTER_IMAGES}
                    className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#171B23] px-3 text-xs font-medium text-[#F1F3F7] hover:border-[#E59F3D]/70 disabled:opacity-50 whitespace-nowrap"
                  >
                    {loadingImageUrl ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Add
                  </button>
                </div>
              )}

              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files) {
                    appendImageFiles(e.target.files);
                  }
                  e.target.value = '';
                }}
              />

              {images.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {images.map((img, idx) => (
                    <div
                      key={`${img.previewUrl}-${idx}`}
                      className="group relative aspect-square overflow-hidden rounded-md border border-[#2C3342] bg-[#07080A]"
                    >
                      <img
                        src={img.previewUrl}
                        alt={img.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain"
                      />
                      {idx === 0 && (
                        <span className="absolute left-1 top-1 flex items-center gap-0.5 rounded-sm bg-[#E59F3D] px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-[#0B0D10]">
                          Primary
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => removeImage(idx)}
                        title="Remove image"
                        aria-label={`Remove ${img.name}`}
                        className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-sm bg-[#0B0D10]/85 text-[#C4CBD8] hover:bg-[#EF4444] hover:text-white"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                      {images.length > 1 && (
                        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-0.5 bg-[#0B0D10]/85 px-1 py-0.5">
                          <button
                            type="button"
                            onClick={() => moveImage(idx, idx - 1)}
                            disabled={idx === 0}
                            title="Move left"
                            aria-label={`Move ${img.name} left`}
                            className="flex h-5 w-5 items-center justify-center rounded-sm text-[#C4CBD8] hover:text-[#F1F3F7] disabled:opacity-25"
                          >
                            <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                          </button>
                          {idx > 0 ? (
                            <button
                              type="button"
                              onClick={() => promotePrimaryImage(idx)}
                              title="Set as primary image"
                              aria-label={`Set ${img.name} as primary image`}
                              className="flex h-5 items-center gap-0.5 rounded-sm px-1 text-[10px] text-[#E59F3D] hover:bg-[#E59F3D]/20"
                            >
                              <Star className="h-2.5 w-2.5" aria-hidden="true" />
                            </button>
                          ) : (
                            <span className="font-mono text-[9px] text-[#6E7789]">#1</span>
                          )}
                          <button
                            type="button"
                            onClick={() => moveImage(idx, idx + 1)}
                            disabled={idx === images.length - 1}
                            title="Move right"
                            aria-label={`Move ${img.name} right`}
                            className="flex h-5 w-5 items-center justify-center rounded-sm text-[#C4CBD8] hover:text-[#F1F3F7] disabled:opacity-25"
                          >
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {images.length < MAX_CHARACTER_IMAGES && (
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setImageDropActive(true);
                  }}
                  onDragLeave={() => setImageDropActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setImageDropActive(false);
                    if (e.dataTransfer.files?.length) {
                      appendImageFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-md border border-dashed px-4 py-5 text-center transition-colors ${
                    imageDropActive
                      ? 'border-[#E59F3D] bg-[#E59F3D]/10 text-[#FDE6B8]'
                      : 'border-[#2C3342] bg-[#0B0D10] text-[#9BA3B4] hover:border-[#414B60] hover:text-[#F1F3F7]'
                  }`}
                >
                  <ImagePlus className="h-5 w-5 text-[#E59F3D]" aria-hidden="true" />
                  <span className="text-xs font-medium">
                    {images.length === 0
                      ? 'Drop images here or click to upload'
                      : `Add more images (${MAX_CHARACTER_IMAGES - images.length} remaining)`}
                  </span>
                  <span className="text-[11px] text-[#6E7789]">
                    Select multiple angles, outfits, or close-ups · PNG, JPG, WebP, GIF, AVIF
                  </span>
                </button>
              )}

              {imageError && <p className="text-xs text-[#FCA5A5]">{imageError}</p>}
            </div>

            <MediaDropzone
              label="Voice clip (WAV / audio, 2–15 s)"
              accept="audio/*,.wav"
              kind="audio"
              value={audio}
              onChange={(next) => {
                setAudio(next);
                if (formError) setFormError(null);
              }}
              hint="Drop WAV / audio clip, or load from URL"
            />
          </div>

          {formError && (
            <p className="rounded-sm border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {formError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#222732]">
            {(name || description || images.length > 0 || audio) && (
              <button
                type="button"
                onClick={resetForm}
                className="h-10 rounded-md border border-[#2C3342] bg-[#0B0D10] px-3.5 text-xs font-medium text-[#9BA3B4] hover:text-[#F1F3F7]"
              >
                Clear
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="flex h-10 items-center gap-2 rounded-md bg-[#E59F3D] px-5 text-sm font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52] disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{saving ? 'Saving...' : editingId ? 'Update Character' : 'Save Character'}</span>
            </button>
          </div>
        </form>

        {/* Right: Saved Characters Roster */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#F1F3F7]">
              Saved Characters{' '}
              <span className="ml-1 font-mono text-xs tabular-nums text-[#6E7789]">
                {characters.length}
              </span>
            </h2>
          </div>

          {charactersLoading && characters.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-md border border-[#222732] bg-[#12151B] py-16 px-6 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-[#E59F3D]" aria-hidden="true" />
              <p className="text-sm font-medium text-[#F1F3F7]">Loading characters from server...</p>
            </div>
          ) : characters.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-md border border-[#222732] bg-[#12151B] py-16 px-6 text-center">
              <Users className="h-8 w-8 text-[#3D4658]" aria-hidden="true" />
              <p className="font-display text-base font-semibold text-[#F1F3F7]">
                No characters saved yet
              </p>
              <p className="max-w-sm text-xs leading-relaxed text-[#9BA3B4]">
                Add a character with one or more reference images, a description, and an optional
                2–15 s WAV voice sample on the left. Saved characters are stored on your server and
                populate Reference + Voice slots in one click.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {characters.map((char) => {
                const feedback = applyFeedback?.id === char.id ? applyFeedback : null;
                const charImages = getCharacterImages(char);
                const selectedIdx = Math.min(
                  activePreviewByChar[char.id] ?? 0,
                  Math.max(0, charImages.length - 1)
                );
                const activeImage = charImages[selectedIdx] ?? null;

                return (
                  <div
                    key={char.id}
                    className="flex flex-col justify-between rounded-md border border-[#222732] bg-[#12151B] overflow-hidden"
                  >
                    <div>
                      <div className="relative aspect-[4/3] bg-[#07080A] border-b border-[#222732] flex items-center justify-center overflow-hidden">
                        {activeImage ? (
                          <img
                            src={activeImage.previewUrl}
                            alt={`${char.name} (${selectedIdx + 1}/${charImages.length})`}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-1.5 text-[#6E7789]">
                            <Volume2 className="h-6 w-6" aria-hidden="true" />
                            <span className="text-xs">Voice-only character</span>
                          </div>
                        )}
                        {charImages.length > 1 && (
                          <span className="absolute right-2 top-2 rounded-sm border border-[#2C3342] bg-[#0B0D10]/85 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#F1F3F7]">
                            {selectedIdx + 1}/{charImages.length} imgs
                          </span>
                        )}
                      </div>

                      {charImages.length > 1 && (
                        <div className="border-b border-[#222732] bg-[#0B0D10] px-3 py-2 space-y-1.5">
                          <p className="text-[11px] text-[#6E7789]">
                            Select 1 image to load as reference:
                          </p>
                          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                            {charImages.map((img, idx) => (
                              <button
                                key={`${img.previewUrl}-${idx}`}
                                type="button"
                                onClick={() =>
                                  setActivePreviewByChar((prev) => ({
                                    ...prev,
                                    [char.id]: idx,
                                  }))
                                }
                                aria-pressed={idx === selectedIdx}
                                aria-label={`Select image ${idx + 1} for ${char.name}`}
                                className={`relative h-11 w-11 shrink-0 overflow-hidden rounded-sm border transition-colors ${
                                  idx === selectedIdx
                                    ? 'border-[#E59F3D] ring-1 ring-[#E59F3D]'
                                    : 'border-[#2C3342] opacity-70 hover:opacity-100'
                                }`}
                              >
                                <img
                                  src={img.previewUrl}
                                  alt={img.name}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                                <span
                                  className={`absolute bottom-0 right-0 rounded-tl-sm px-1 font-mono text-[9px] leading-tight ${
                                    idx === selectedIdx
                                      ? 'bg-[#E59F3D] font-semibold text-[#0B0D10]'
                                      : 'bg-[#0B0D10]/85 text-[#C4CBD8]'
                                  }`}
                                >
                                  {idx + 1}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="p-4 space-y-2.5">
                        <div>
                          <h3 className="font-display text-base font-semibold text-[#F1F3F7] truncate">
                            {char.name}
                          </h3>
                          <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-[#9BA3B4] line-clamp-3">
                            {char.description || 'No description set'}
                          </p>
                          <p className="mt-1.5 font-mono text-[11px] text-[#6E7789]">
                            {[
                              charImages.length > 1
                                ? `${charImages.length} images`
                                : charImages.length === 1
                                  ? '1 image'
                                  : null,
                              char.audio ? 'Voice WAV/Audio' : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>

                        {char.audio && (
                          <audio
                            src={char.audio.previewUrl}
                            controls
                            preload="metadata"
                            className="h-8 w-full"
                          />
                        )}

                        {feedback && (
                          <p
                            className={`text-xs ${
                              feedback.ok ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                            }`}
                          >
                            {feedback.message}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-[#222732] bg-[#0E1116] px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => handleApply(char, selectedIdx)}
                        className="flex h-8 items-center gap-1.5 rounded-sm bg-[#E59F3D] px-3 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52] whitespace-nowrap"
                      >
                        {feedback?.ok ? (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {charImages.length > 1
                          ? `Add #${selectedIdx + 1} to Compose`
                          : 'Add to Compose'}
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleExport([char], char.id)}
                          disabled={exportingId !== null}
                          title="Export character"
                          aria-label={`Export ${char.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-sm text-[#9BA3B4] hover:text-[#F1F3F7] disabled:opacity-45"
                        >
                          {exportingId === char.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEdit(char)}
                          title="Edit character"
                          aria-label={`Edit ${char.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-sm text-[#9BA3B4] hover:text-[#F1F3F7]"
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void handleDelete(char);
                          }}
                          disabled={deletingId === char.id}
                          title="Delete character"
                          aria-label={`Delete ${char.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-sm text-[#6E7789] hover:text-[#EF4444] disabled:opacity-45"
                        >
                          {deletingId === char.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
