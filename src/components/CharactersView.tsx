import { useRef, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Volume2,
} from 'lucide-react';
import type { CharacterProfile, LocalMediaFile } from '../types';
import {
  cloneLocalMedia,
  exportCharactersToBundle,
  parseAndImportCharacters,
} from '../lib/characterStore';
import { MediaDropzone } from './MediaDropzone';

interface CharactersViewProps {
  characters: CharacterProfile[];
  charactersLoading?: boolean;
  charactersError?: string | null;
  onRefreshCharacters?: () => Promise<void>;
  onSaveCharacter: (profile: CharacterProfile) => Promise<void>;
  onImportCharacters: (profiles: CharacterProfile[]) => Promise<void>;
  onDeleteCharacter: (id: string) => Promise<void>;
  onApplyCharacter: (profile: CharacterProfile) => { ok: boolean; message: string };
  onGoToCompose: () => void;
}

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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState<LocalMediaFile | null>(null);
  const [audio, setAudio] = useState<LocalMediaFile | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [ioFeedback, setIoFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [applyFeedback, setApplyFeedback] = useState<{
    id: string;
    ok: boolean;
    message: string;
  } | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setImage(null);
    setAudio(null);
    setFormError(null);
  };

  const handleEdit = (char: CharacterProfile) => {
    setEditingId(char.id);
    setName(char.name);
    setDescription(char.description);
    setImage(cloneLocalMedia(char.image));
    setAudio(cloneLocalMedia(char.audio));
    setFormError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Enter a character name.');
      return;
    }
    if (!image && !audio) {
      setFormError('Add at least a reference image or a voice WAV/audio clip.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const existing = editingId ? characters.find((c) => c.id === editingId) : null;
      const now = new Date().toISOString();
      const profile: CharacterProfile = {
        id: existing ? existing.id : `char-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmedName,
        description: description.trim(),
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
        image: cloneLocalMedia(image),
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

  const handleApply = (char: CharacterProfile) => {
    const res = onApplyCharacter(char);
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
            Save character reference images and WAV voice clips on your server, export/import
            bundles, and populate Compose slots in one click.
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
              <label htmlFor="char-desc" className="block text-xs font-medium text-[#9BA3B4]">
                Reference label (optional, auto-fills &ldquo;Who / what is in each reference&rdquo;)
              </label>
              <input
                id="char-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. the woman in the red trench coat"
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#0B0D10] px-3 text-sm text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              />
            </div>

            <MediaDropzone
              label="Character reference image"
              accept="image/*"
              kind="image"
              value={image}
              onChange={(next) => {
                setImage(next);
                if (formError) setFormError(null);
              }}
              hint="Drop image, click to upload, or use URL"
            />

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
            {(name || description || image || audio) && (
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
                Add a character with a reference portrait and a 2–15 s WAV voice sample on the left.
                Saved characters are stored on your server and populate Reference + Voice slots in
                one click.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {characters.map((char) => {
                const feedback = applyFeedback?.id === char.id ? applyFeedback : null;
                return (
                  <div
                    key={char.id}
                    className="flex flex-col justify-between rounded-md border border-[#222732] bg-[#12151B] overflow-hidden"
                  >
                    <div>
                      <div className="relative aspect-[4/3] bg-[#07080A] border-b border-[#222732] flex items-center justify-center overflow-hidden">
                        {char.image ? (
                          <img
                            src={char.image.previewUrl}
                            alt={char.name}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-1.5 text-[#6E7789]">
                            <Volume2 className="h-6 w-6" aria-hidden="true" />
                            <span className="text-xs">Voice-only character</span>
                          </div>
                        )}
                      </div>

                      <div className="p-4 space-y-2.5">
                        <div>
                          <h3 className="font-display text-base font-semibold text-[#F1F3F7] truncate">
                            {char.name}
                          </h3>
                          <p className="mt-0.5 text-xs text-[#9BA3B4] line-clamp-2">
                            {char.description || 'No reference label set'}
                          </p>
                          <p className="mt-1 font-mono text-[11px] text-[#6E7789]">
                            {[char.image ? 'Image' : null, char.audio ? 'Voice WAV/Audio' : null]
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
                        onClick={() => handleApply(char)}
                        className="flex h-8 items-center gap-1.5 rounded-sm bg-[#E59F3D] px-3 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52] whitespace-nowrap"
                      >
                        {feedback?.ok ? (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Add to Compose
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
