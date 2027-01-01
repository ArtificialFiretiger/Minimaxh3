import { useRef, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { LocalMediaFile, SetProfile } from '../types';
import { cloneLocalMedia } from '../lib/characterStore';
import { exportSetsToBundle, parseAndImportSets } from '../lib/setStore';
import { MediaDropzone } from './MediaDropzone';

interface SetsViewProps {
  sets: SetProfile[];
  setsLoading?: boolean;
  setsError?: string | null;
  onRefreshSets?: () => Promise<void>;
  onSaveSet: (profile: SetProfile) => Promise<void>;
  onImportSets: (profiles: SetProfile[]) => Promise<void>;
  onDeleteSet: (id: string) => Promise<void>;
  onApplySet: (profile: SetProfile) => { ok: boolean; message: string };
  onAddToOtherRef: (profile: SetProfile) => { ok: boolean; message: string };
  onGoToCompose: () => void;
}

export function SetsView({
  sets,
  setsLoading = false,
  setsError = null,
  onRefreshSets,
  onSaveSet,
  onImportSets,
  onDeleteSet,
  onApplySet,
  onAddToOtherRef,
  onGoToCompose,
}: SetsViewProps) {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState<LocalMediaFile | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [ioFeedback, setIoFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [applyFeedback, setApplyFeedback] = useState<{
    id: string;
    action: 'frame' | 'slot';
    ok: boolean;
    message: string;
  } | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setImage(null);
    setFormError(null);
  };

  const handleEdit = (setItem: SetProfile) => {
    setEditingId(setItem.id);
    setName(setItem.name);
    setDescription(setItem.description);
    setImage(cloneLocalMedia(setItem.image));
    setFormError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Enter a reference name.');
      return;
    }
    if (!image) {
      setFormError('Upload a reference image.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const existing = editingId ? sets.find((s) => s.id === editingId) : null;
      const now = new Date().toISOString();
      const profile: SetProfile = {
        id: existing ? existing.id : `set-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmedName,
        description: description.trim(),
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
        image: cloneLocalMedia(image),
      };
      await onSaveSet(profile);
      resetForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save reference.');
    } finally {
      setSaving(false);
    }
  };

  const handleApply = (setItem: SetProfile) => {
    const res = onApplySet(setItem);
    setApplyFeedback({ id: setItem.id, action: 'frame', ok: res.ok, message: res.message });
    if (res.ok) {
      window.setTimeout(() => {
        setApplyFeedback((prev) => (prev?.id === setItem.id ? null : prev));
      }, 3000);
    }
  };

  const handleAddToSlot = (setItem: SetProfile) => {
    const res = onAddToOtherRef(setItem);
    setApplyFeedback({ id: setItem.id, action: 'slot', ok: res.ok, message: res.message });
    if (res.ok) {
      window.setTimeout(() => {
        setApplyFeedback((prev) => (prev?.id === setItem.id ? null : prev));
      }, 3500);
    }
  };

  const handleExport = async (targets: SetProfile[], opId: string) => {
    if (targets.length === 0 || exportingId) return;
    setExportingId(opId);
    setIoFeedback(null);
    try {
      const { blob, filename } = await exportSetsToBundle(targets);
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
            : `Exported ${targets.length} references (${filename}).`,
      });
      window.setTimeout(() => setIoFeedback(null), 4000);
    } catch (err) {
      setIoFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to export reference bundle.',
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
      const existingIds = new Set(sets.map((s) => s.id));
      const allImported: SetProfile[] = [];
      for (const file of Array.from(fileList)) {
        const parsed = await parseAndImportSets(file, existingIds);
        for (const setItem of parsed) {
          existingIds.add(setItem.id);
          allImported.push(setItem);
        }
      }
      await onImportSets(allImported);
      setIoFeedback({
        ok: true,
        message: `Imported ${allImported.length} reference${allImported.length === 1 ? '' : 's'}.`,
      });
      window.setTimeout(() => setIoFeedback(null), 4000);
    } catch (err) {
      setIoFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to import reference file.',
      });
    } finally {
      setImporting(false);
      if (importInputRef.current) {
        importInputRef.current.value = '';
      }
    }
  };

  const handleDelete = async (setItem: SetProfile) => {
    if (deletingId) return;
    setDeletingId(setItem.id);
    setIoFeedback(null);
    try {
      await onDeleteSet(setItem.id);
      if (editingId === setItem.id) {
        resetForm();
      }
    } catch (err) {
      setIoFeedback({
        ok: false,
        message: err instanceof Error ? err.message : `Unable to delete ${setItem.name}.`,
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
            References Library
          </h1>
          <p className="mt-1 text-sm text-[#9BA3B4]">
            Save reusable reference images (sets, locations, costumes, props) on your server,
            export/import bundles, load them as the First Frame, or add them directly to the next
            available Other References slot in Compose.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRefreshSets && (
            <button
              type="button"
              onClick={() => {
                void onRefreshSets();
              }}
              disabled={setsLoading}
              className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3.5 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${setsLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          )}
          <input
            ref={importInputRef}
            type="file"
            accept=".json,.h3set.json,application/json"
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
            onClick={() => handleExport(sets, '__all__')}
            disabled={sets.length === 0 || exportingId !== null}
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

      {setsError && (
        <div className="rounded-md border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
          {setsError}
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
        {/* Left: Set Editor Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-md border border-[#222732] bg-[#12151B] p-5 space-y-5"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#222732] pb-3.5">
            <div className="flex items-center gap-2">
              <ImagePlus className="h-4 w-4 text-[#E59F3D]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#F1F3F7]">
                {editingId ? 'Edit Reference' : 'New Reference'}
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
              <label htmlFor="set-name" className="block text-xs font-medium text-[#C4CBD8]">
                Reference name
              </label>
              <input
                id="set-name"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="e.g. Rainy Alley, Velvet Coat, Diner Booth"
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#0B0D10] px-3 text-sm text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="set-desc" className="block text-xs font-medium text-[#9BA3B4]">
                Notes / description (optional)
              </label>
              <input
                id="set-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Wide establishing shot, warm tungsten lighting"
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#0B0D10] px-3 text-sm text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              />
            </div>

            <MediaDropzone
              label="Reference image (first frame)"
              accept="image/*"
              kind="image"
              value={image}
              onChange={(next) => {
                setImage(next);
                if (formError) setFormError(null);
              }}
              hint="Drop reference image, click to upload, or use URL"
            />
          </div>

          {formError && (
            <p className="rounded-sm border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {formError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#222732]">
            {(name || description || image) && (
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
              <span>{saving ? 'Saving...' : editingId ? 'Update Reference' : 'Save Reference'}</span>
            </button>
          </div>
        </form>

        {/* Right: Saved References Grid */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#F1F3F7]">
              Saved References{' '}
              <span className="ml-1 font-mono text-xs tabular-nums text-[#6E7789]">
                {sets.length}
              </span>
            </h2>
          </div>

          {setsLoading && sets.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-md border border-[#222732] bg-[#12151B] py-16 px-6 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-[#E59F3D]" aria-hidden="true" />
              <p className="text-sm font-medium text-[#F1F3F7]">Loading references from server...</p>
            </div>
          ) : sets.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-md border border-[#222732] bg-[#12151B] py-16 px-6 text-center">
              <Layers className="h-8 w-8 text-[#3D4658]" aria-hidden="true" />
              <p className="font-display text-base font-semibold text-[#F1F3F7]">
                No references saved yet
              </p>
              <p className="max-w-sm text-xs leading-relaxed text-[#9BA3B4]">
                Upload a set, location, costume, or prop image on the left. Saved references are
                stored on your server and populate the First Frame in Compose when clicked.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {sets.map((setItem) => {
                const feedback = applyFeedback?.id === setItem.id ? applyFeedback : null;
                return (
                  <div
                    key={setItem.id}
                    className="flex flex-col justify-between rounded-md border border-[#222732] bg-[#12151B] overflow-hidden"
                  >
                    <div>
                      <button
                        type="button"
                        onClick={() => handleApply(setItem)}
                        title={`Use ${setItem.name} as First Frame`}
                        aria-label={`Use ${setItem.name} as First Frame`}
                        className="group relative block w-full aspect-[16/9] bg-[#07080A] border-b border-[#222732] overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#E59F3D]"
                      >
                        {setItem.image ? (
                          <img
                            src={setItem.image.previewUrl}
                            alt={setItem.name}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-[#6E7789]">
                            <Layers className="h-6 w-6" aria-hidden="true" />
                            <span className="text-xs">Image missing</span>
                          </div>
                        )}
                      </button>

                      <div className="p-4 space-y-2">
                        <div>
                          <h3 className="font-display text-base font-semibold text-[#F1F3F7] truncate">
                            {setItem.name}
                          </h3>
                          <p className="mt-0.5 text-xs text-[#9BA3B4] line-clamp-2">
                            {setItem.description || 'No description set'}
                          </p>
                          <p className="mt-1 font-mono text-[11px] text-[#6E7789]">
                            {setItem.image
                              ? setItem.image.name
                              : 'No image'}
                          </p>
                        </div>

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

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#222732] bg-[#0E1116] px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleApply(setItem)}
                          className="flex h-8 items-center gap-1.5 rounded-sm bg-[#E59F3D] px-2.5 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52] whitespace-nowrap"
                        >
                          {feedback?.action === 'frame' && feedback.ok ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          Use as First Frame
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddToSlot(setItem)}
                          title="Load into next available Other References slot (Ref 4–9)"
                          className="flex h-8 items-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#171B23] px-2.5 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#E59F3D]/70 hover:text-[#E59F3D] whitespace-nowrap"
                        >
                          {feedback?.action === 'slot' && feedback.ok ? (
                            <Check className="h-3.5 w-3.5 text-[#86EFAC]" aria-hidden="true" />
                          ) : (
                            <Layers className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                          )}
                          Add to slot
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleExport([setItem], setItem.id)}
                          disabled={exportingId !== null}
                          title="Export reference"
                          aria-label={`Export ${setItem.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-sm text-[#9BA3B4] hover:text-[#F1F3F7] disabled:opacity-45"
                        >
                          {exportingId === setItem.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEdit(setItem)}
                          title="Edit reference"
                          aria-label={`Edit ${setItem.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-sm text-[#9BA3B4] hover:text-[#F1F3F7]"
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void handleDelete(setItem);
                          }}
                          disabled={deletingId === setItem.id}
                          title="Delete reference"
                          aria-label={`Delete ${setItem.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-sm text-[#6E7789] hover:text-[#EF4444] disabled:opacity-45"
                        >
                          {deletingId === setItem.id ? (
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
