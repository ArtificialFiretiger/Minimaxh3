import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Dices,
  Film,
  Layers,
  Link2,
  ListPlus,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
  Users,
  Volume2,
} from 'lucide-react';
import type {
  CharacterProfile,
  ConnectionInfo,
  DialogueTurn,
  ExamplePrompt,
  GenerationMedia,
  GenerationParams,
  LocalMediaFile,
  SetProfile,
} from '../types';
import {
  ASPECT_RATIOS,
  DURATIONS,
  EXAMPLE_PROMPTS,
  LANGUAGES,
  LORA_OPTIONS,
  QUALITY_PRESETS,
  RESOLUTIONS,
  SAMPLERS,
  getComputeGuidance,
  getDisplayLabel,
} from '../lib/gradioConfig';
import { fetchLoraInfo } from '../lib/gradioClient';
import {
  CAMERA_AND_ACTION_PROMPTS,
  type CameraActionPromptPreset,
  DELIVERY_EXPRESSION_PRESETS,
  DELIVERY_PRESETS,
  SPEAKING_ACTION_PRESETS,
  buildH3FinalPrompt,
  compactReferenceLabelsAfterRefChange,
  getCastSpeakers,
  getDurationStats,
  getReferenceLabelForSlot,
  getSubjectLabelMap,
  parseQuickDialogueScript,
  resolveCastAndVoiceBindings,
  updateReferenceLabelForSlot,
} from '../lib/h3PromptBuilder';
import { getCharacterImages } from '../lib/characterStore';
import { fetchMediaFromUrl } from '../lib/mediaUrl';
import { captureVideoFrame } from '../lib/videoFrame';
import { MediaDropzone } from './MediaDropzone';
import {
  ScenePromptInput,
  type SceneInsertRequest,
  isCameraPresetInScene,
  removeCameraPresetFromScene,
} from './ScenePromptInput';

interface ComposerPanelProps {
  params: GenerationParams;
  media: GenerationMedia;
  connection: ConnectionInfo;
  sessionHash: string;
  isBusy: boolean;
  isRunning: boolean;
  submitLabel: string;
  queueCount: number;
  queueNotice: string | null;
  characters: CharacterProfile[];
  sets: SetProfile[];
  startFrameToken: number;
  startFrameNotice?: string | null;
  latestVideoUrl: string | null;
  onParamsChange: (patch: Partial<GenerationParams>) => void;
  onMediaChange: (patch: Partial<GenerationMedia>) => void;
  onApplyExample: (example: ExamplePrompt) => void;
  onApplyCharacter: (character: CharacterProfile, imageIndex?: number) => { ok: boolean; message: string };
  onOpenCharacters: () => void;
  onApplySet: (setItem: SetProfile) => { ok: boolean; message: string };
  onAddSetToOtherRef: (setItem: SetProfile) => { ok: boolean; message: string };
  onOpenSets: () => void;
  onReset: () => void;
  onSubmit: () => void;
  onEnqueue: () => void;
  chainQueue: boolean;
  onToggleChainQueue: (enabled: boolean) => void;
  onStop: () => void;
}

export function ComposerPanel({
  params,
  media,
  connection,
  sessionHash,
  isBusy,
  isRunning,
  submitLabel,
  queueCount,
  queueNotice,
  characters,
  sets,
  startFrameToken,
  startFrameNotice = null,
  latestVideoUrl,
  onParamsChange,
  onMediaChange,
  onApplyExample,
  onApplyCharacter,
  onOpenCharacters,
  onApplySet,
  onAddSetToOtherRef,
  onOpenSets,
  onReset,
  onSubmit,
  onEnqueue,
  chainQueue,
  onToggleChainQueue,
  onStop,
}: ComposerPanelProps) {
  const keyframesSectionRef = useRef<HTMLElement | null>(null);
  const [framesOpen, setFramesOpen] = useState(true);
  const [refsOpen, setRefsOpen] = useState(false);
  const [otherRefsOpen, setOtherRefsOpen] = useState(false);
  const [lorasOpen, setLorasOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [lora1RemoteInfo, setLora1RemoteInfo] = useState<string>('');
  const [lora2RemoteInfo, setLora2RemoteInfo] = useState<string>('');
  const [batchUrlsOpen, setBatchUrlsOpen] = useState(false);
  const [batchUrlsText, setBatchUrlsText] = useState('');
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState<string | null>(null);
  const [charFeedback, setCharFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [otherSetFeedback, setOtherSetFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [pickerCharId, setPickerCharId] = useState<string | null>(null);
  const [grabbingLastFrame, setGrabbingLastFrame] = useState(false);
  const [keyframeFeedback, setKeyframeFeedback] = useState<{ ok: boolean; message: string } | null>(
    null
  );
  const [shotsPickerOpen, setShotsPickerOpen] = useState(true);
  const [addedShotLabel, setAddedShotLabel] = useState<string | null>(null);
  const [copiedFinalPrompt, setCopiedFinalPrompt] = useState(false);
  const [customDeliveryIds, setCustomDeliveryIds] = useState<Set<string>>(() => new Set());
  const [quickDialogueText, setQuickDialogueText] = useState('');
  const [quickDialogueFeedback, setQuickDialogueFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [pendingLabels, setPendingLabels] = useState<Record<number, string>>({});
  const [sceneInsertReq, setSceneInsertReq] = useState<SceneInsertRequest | null>(null);
  const [addedSubjectNotice, setAddedSubjectNotice] = useState<{
    slotIdx: number;
    subjectNum: number;
  } | null>(null);

  const guidance = getComputeGuidance(params);
  const voiceBindings = resolveCastAndVoiceBindings(media);
  const refCount = voiceBindings.nRefs;
  const actorRefsCount = media.references.slice(0, 3).filter(Boolean).length;
  const otherRefsCount = media.references.slice(3, 9).filter(Boolean).length;
  const voiceCount = voiceBindings.nVoices;
  const castSpeakers = getCastSpeakers(media, params.referenceLabels);
  const subjectLabelsMap = useMemo(
    () => getSubjectLabelMap(media.references, params.referenceLabels),
    [media.references, params.referenceLabels]
  );
  const quickScriptPreview = useMemo(() => {
    if (!quickDialogueText.trim()) return null;
    return parseQuickDialogueScript(
      quickDialogueText,
      castSpeakers,
      params.language || 'English',
      LANGUAGES
    );
  }, [quickDialogueText, castSpeakers, params.language]);

  // Merge loaded cast speakers with any distinct named/indexed speakers in exploded dialogueLines
  const dialogueSpeakerOptions = useMemo(() => {
    const map = new Map<number, { speakerIndex: number; optionLabel: string }>();
    castSpeakers.forEach((sp) => {
      const hasRealCast = refCount > 0;
      map.set(sp.speakerIndex, {
        speakerIndex: sp.speakerIndex,
        optionLabel: hasRealCast
          ? `${sp.subjectTag} — ${sp.label}${sp.audioNum !== null ? ` (<Audio ${sp.audioNum}>)` : ''}`
          : `Main character${sp.audioNum !== null ? ` (<Audio ${sp.audioNum}>)` : ''}`,
      });
    });
    params.dialogueLines.forEach((line) => {
      const idx = Math.max(0, line.speakerIndex);
      const existing = map.get(idx);
      if (line.speakerName?.trim()) {
        if (!existing) {
          map.set(idx, {
            speakerIndex: idx,
            optionLabel: `${line.speakerName.trim()} (S${idx + 1})`,
          });
        } else if (refCount === 0 && existing.optionLabel.startsWith('Main character')) {
          const audioSuffix = existing.optionLabel.includes('(<Audio')
            ? ` ${existing.optionLabel.slice(existing.optionLabel.indexOf('(<Audio'))}`
            : '';
          map.set(idx, {
            speakerIndex: idx,
            optionLabel: `${line.speakerName.trim()} (S${idx + 1})${audioSuffix}`,
          });
        }
      } else if (!existing) {
        map.set(idx, {
          speakerIndex: idx,
          optionLabel: `Speaker ${idx + 1} (S${idx + 1})`,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.speakerIndex - b.speakerIndex);
  }, [castSpeakers, refCount, params.dialogueLines]);
  const durationStats = getDurationStats(params.duration);
  const filteredShotPresets = CAMERA_AND_ACTION_PROMPTS;
  const hasDialogueText = params.dialogueLines.some((d) => d.text.trim().length > 0);
  const canSubmit = Boolean(
    params.scene.trim() ||
      params.finalPrompt.trim() ||
      hasDialogueText ||
      media.startFrame ||
      refCount > 0
  );
  const activeLoraCount =
    (params.lora1 !== 'None' ? 1 : 0) +
    (params.lora2 !== 'None' ? 1 : 0) +
    (params.customLoraUrl.trim() || media.customLoraFile ? 1 : 0);

  // Auto-open & reveal Keyframes section whenever a video frame or saved set is loaded into Start frame
  useEffect(() => {
    if (startFrameToken > 0) {
      setFramesOpen(true);
      setKeyframeFeedback({
        ok: true,
        message: startFrameNotice || 'Captured video frame loaded into Start frame.',
      });
      window.requestAnimationFrame(() => {
        keyframesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      const timer = window.setTimeout(() => setKeyframeFeedback(null), 3500);
      return () => window.clearTimeout(timer);
    }
  }, [startFrameToken, startFrameNotice]);

  const handleGrabLastOutputFrame = async () => {
    if (!latestVideoUrl || grabbingLastFrame) return;
    setGrabbingLastFrame(true);
    setKeyframeFeedback(null);
    try {
      const captured = await captureVideoFrame({ videoUrl: latestVideoUrl, mode: 'last' });
      onMediaChange({ startFrame: captured.media });
      setKeyframeFeedback({
        ok: true,
        message: `Last frame (${captured.width}×${captured.height}) loaded into Start frame.`,
      });
      window.setTimeout(() => setKeyframeFeedback(null), 3500);
    } catch (err) {
      setKeyframeFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to capture last video frame.',
      });
    } finally {
      setGrabbingLastFrame(false);
    }
  };

  const isOrbitActive =
    params.lora1.includes('360° Orbit') || params.lora2.includes('360° Orbit');

  const lora1Meta = LORA_OPTIONS.find((l) => l.value === params.lora1);
  const lora2Meta = LORA_OPTIONS.find((l) => l.value === params.lora2);

  const activeTriggers = params.autoTriggerWords
    ? [lora1Meta?.triggerWord, lora2Meta?.triggerWord].filter((t): t is string => Boolean(t))
    : [];

  // Pull live recommended strength & description from /lora_info when connected to Gradio
  useEffect(() => {
    if (params.lora1 === 'None' || connection.provider !== 'gradio') {
      setLora1RemoteInfo('');
      return;
    }
    if (connection.status !== 'connected') {
      setLora1RemoteInfo('');
      return;
    }
    let cancelled = false;
    fetchLoraInfo(connection.baseUrl, 1, params.lora1, sessionHash)
      .then((res) => {
        if (cancelled) return;
        setLora1RemoteInfo(res.info.replace(/^ℹ️\s*/, ''));
        if (res.strength !== null) {
          onParamsChange({ lora1Strength: res.strength });
        }
      })
      .catch(() => {
        // Fallback silently to local verified metadata
      });
    return () => {
      cancelled = true;
    };
  }, [params.lora1, connection.provider, connection.status, connection.baseUrl, sessionHash]);

  useEffect(() => {
    if (params.lora2 === 'None' || connection.provider !== 'gradio') {
      setLora2RemoteInfo('');
      return;
    }
    if (connection.status !== 'connected') {
      setLora2RemoteInfo('');
      return;
    }
    let cancelled = false;
    fetchLoraInfo(connection.baseUrl, 2, params.lora2, sessionHash)
      .then((res) => {
        if (cancelled) return;
        setLora2RemoteInfo(res.info.replace(/^ℹ️\s*/, ''));
        if (res.strength !== null) {
          onParamsChange({ lora2Strength: res.strength });
        }
      })
      .catch(() => {
        // Fallback silently to local verified metadata
      });
    return () => {
      cancelled = true;
    };
  }, [params.lora2, connection.provider, connection.status, connection.baseUrl, sessionHash]);

  const handleSelectLora = (slot: 1 | 2, value: string) => {
    const meta = LORA_OPTIONS.find((l) => l.value === value);
    if (slot === 1) {
      onParamsChange({
        lora1: value,
        lora1Strength: meta ? meta.recommendedStrength : 1,
      });
    } else {
      onParamsChange({
        lora2: value,
        lora2Strength: meta ? meta.recommendedStrength : 1,
      });
    }
  };

  const handleReferenceChange = (index: number, next: LocalMediaFile | null) => {
    const copy = [...media.references];
    copy[index] = next;
    const nextLabels = compactReferenceLabelsAfterRefChange(
      media.references,
      copy,
      params.referenceLabels,
      pendingLabels
    );
    if (pendingLabels[index] !== undefined) {
      setPendingLabels((prev) => {
        const updated = { ...prev };
        delete updated[index];
        return updated;
      });
    }
    onMediaChange({ references: copy });
    if (nextLabels !== params.referenceLabels) {
      onParamsChange({ referenceLabels: nextLabels });
    }
  };

  const handleSlotLabelChange = (slotIdx: number, nextValue: string) => {
    if (media.references[slotIdx]) {
      const nextLabels = updateReferenceLabelForSlot(
        media.references,
        params.referenceLabels,
        slotIdx,
        nextValue
      );
      onParamsChange({ referenceLabels: nextLabels });
    } else {
      setPendingLabels((prev) => ({
        ...prev,
        [slotIdx]: nextValue.replace(/,/g, ' '),
      }));
    }
  };

  const handleAddSubjectToScene = (slotIdx: number, subjectNum: number) => {
    setSceneInsertReq((prev) => ({
      kind: 'subject',
      subjectNum,
      token: (prev?.token ?? 0) + 1,
    }));
    setAddedSubjectNotice({ slotIdx, subjectNum });
    window.setTimeout(() => {
      setAddedSubjectNotice((prev) =>
        prev?.slotIdx === slotIdx && prev?.subjectNum === subjectNum ? null : prev
      );
    }, 2400);
  };

  const handleVoiceChange = (index: number, next: LocalMediaFile | null) => {
    const copy = [...media.voices];
    copy[index] = next;
    onMediaChange({ voices: copy });
  };

  const handleCopyStartToEnd = () => {
    if (!media.startFrame) return;
    const clonedPreviewUrl = media.startFrame.file
      ? URL.createObjectURL(media.startFrame.file)
      : media.startFrame.previewUrl;
    onMediaChange({
      endFrame: {
        ...media.startFrame,
        previewUrl: clonedPreviewUrl,
      },
    });
  };

  const handleRandomSeed = () => {
    onParamsChange({ seed: Math.floor(Math.random() * 2147483647) });
  };

  const syncDialoguePatch = (nextLines: DialogueTurn[]) => {
    const firstWithText = nextLines.find((l) => l.text.trim());
    onParamsChange({
      dialogueLines: nextLines,
      spokenLine: firstWithText ? firstWithText.text : nextLines[0]?.text || '',
      language: firstWithText ? firstWithText.language : nextLines[0]?.language || params.language,
    });
  };

  const handleAddDialogueLine = (speakerIndex = 0) => {
    const nextLine: DialogueTurn = {
      id: `dlg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      speakerIndex,
      text: '',
      language: params.language || 'English',
      delivery: '',
    };
    syncDialoguePatch([...params.dialogueLines, nextLine]);
  };

  const handleUpdateDialogueLine = (id: string, patch: Partial<DialogueTurn>) => {
    const next = params.dialogueLines.map((line) =>
      line.id === id ? { ...line, ...patch } : line
    );
    syncDialoguePatch(next);
  };

  const handleMoveDialogueLine = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= params.dialogueLines.length) return;
    const copy = [...params.dialogueLines];
    [copy[index], copy[targetIdx]] = [copy[targetIdx], copy[index]];
    syncDialoguePatch(copy);
  };

  const handleRemoveDialogueLine = (id: string) => {
    syncDialoguePatch(params.dialogueLines.filter((line) => line.id !== id));
  };

  const handleExplodeDialogue = (mode: 'append' | 'replace') => {
    const result = parseQuickDialogueScript(
      quickDialogueText,
      castSpeakers,
      params.language || 'English',
      LANGUAGES
    );
    if (result.errors.length > 0) {
      const extraCount = result.errors.length - 1;
      setQuickDialogueFeedback({
        ok: false,
        message:
          result.errors[0] +
          (extraCount > 0 ? ` (+${extraCount} more line error${extraCount === 1 ? '' : 's'})` : ''),
      });
      return;
    }
    if (result.turns.length === 0) {
      setQuickDialogueFeedback({
        ok: false,
        message: 'Enter at least one line in character/delivery/language/dialogtext format.',
      });
      return;
    }

    const nextLines =
      mode === 'replace' ? result.turns : [...params.dialogueLines, ...result.turns];
    syncDialoguePatch(nextLines);
    setQuickDialogueText('');

    const warningNote =
      result.warnings.length > 0 ? ` Note: ${result.warnings[0]}` : '';
    setQuickDialogueFeedback({
      ok: true,
      message: `${mode === 'replace' ? 'Replaced dialogue with' : 'Exploded'} ${result.turns.length} line${result.turns.length === 1 ? '' : 's'}.${warningNote}`,
    });
    window.setTimeout(
      () => {
        setQuickDialogueFeedback((prev) => (prev?.ok ? null : prev));
      },
      result.warnings.length > 0 ? 6000 : 4000
    );
  };

  const handleToggleCameraShotPill = (preset: CameraActionPromptPreset) => {
    if (isCameraPresetInScene(params.scene, preset)) {
      onParamsChange({ scene: removeCameraPresetFromScene(params.scene, preset) });
      if (addedShotLabel === preset.label) {
        setAddedShotLabel(null);
      }
      return;
    }
    setSceneInsertReq((prev) => ({
      kind: 'camera',
      label: preset.label,
      snippet: preset.snippet,
      token: (prev?.token ?? 0) + 1,
    }));
    setAddedShotLabel(preset.label);
    window.setTimeout(() => {
      setAddedShotLabel((prev) => (prev === preset.label ? null : prev));
    }, 1800);
  };

  const handleRebuildFinalPrompt = () => {
    const rebuilt = buildH3FinalPrompt(params, media);
    onParamsChange({
      finalPrompt: rebuilt,
      finalPromptEdited: false,
    });
  };

  const handleCopyFinalPrompt = async () => {
    const text = params.finalPrompt.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFinalPrompt(true);
      window.setTimeout(() => setCopiedFinalPrompt(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const handleBatchLoadReferences = async () => {
    const urls = batchUrlsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!urls.length || batchLoading) return;

    const emptyIndices = [3, 4, 5, 6, 7, 8].filter((idx) => media.references[idx] === null);

    if (!emptyIndices.length) {
      setBatchFeedback('All 6 Other Reference slots (Ref 4–9) are already filled.');
      return;
    }

    setBatchLoading(true);
    setBatchFeedback(null);
    const updated = [...media.references];
    let loaded = 0;
    const errors: string[] = [];

    const targets = urls.slice(0, emptyIndices.length);
    for (let i = 0; i < targets.length; i++) {
      const slotIdx = emptyIndices[i];
      try {
        const fetched = await fetchMediaFromUrl(targets[i], 'image');
        updated[slotIdx] = fetched;
        loaded += 1;
      } catch (err) {
        errors.push(`Ref ${slotIdx + 1}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    const nextLabels = compactReferenceLabelsAfterRefChange(
      media.references,
      updated,
      params.referenceLabels,
      pendingLabels
    );
    onMediaChange({ references: updated });
    if (nextLabels !== params.referenceLabels) {
      onParamsChange({ referenceLabels: nextLabels });
    }
    setBatchLoading(false);

    const skipped =
      urls.length > emptyIndices.length
        ? ` (${urls.length - emptyIndices.length} skipped — max 6 Other slots)`
        : '';
    if (errors.length === 0) {
      setBatchFeedback(`Loaded ${loaded} reference image${loaded === 1 ? '' : 's'}${skipped}.`);
      setBatchUrlsText('');
    } else {
      setBatchFeedback(`Loaded ${loaded}${skipped}. ${errors.join(' · ')}`);
    }
  };

  return (
    <div className="flex flex-col border-b border-[#222732] lg:border-b-0 lg:border-r">
      <div className="flex-1 divide-y divide-[#222732] px-4 sm:px-6">
        {/* Section 1: Prompts & Audio */}
        <section className="py-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight text-[#F1F3F7]">
                New Generation
              </h1>
              <p className="mt-0.5 text-xs text-[#6E7789]">
                MiniMax H3 Turbo · 24 fps video + 32 kHz stereo audio
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-[#6E7789] mr-1">Examples:</span>
              {EXAMPLE_PROMPTS.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => onApplyExample(ex)}
                  className="rounded-md border border-[#2C3342] bg-[#12151B] px-2.5 py-1 text-xs font-medium text-[#C4CBD8] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                >
                  {ex.title}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="scene-input" className="block text-xs font-medium text-[#C4CBD8]">
                Scene and action
              </label>
              {castSpeakers.length > 0 && refCount > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#6E7789]">Insert pill:</span>
                  {castSpeakers.map((sp) => {
                    const subjectNum = sp.speakerIndex + 1;
                    const pillLabel = subjectLabelsMap.get(subjectNum);
                    return (
                      <button
                        key={`scene-pill-insert-${subjectNum}`}
                        type="button"
                        onClick={() =>
                          setSceneInsertReq((prev) => ({
                            kind: 'subject',
                            subjectNum,
                            token: (prev?.token ?? 0) + 1,
                          }))
                        }
                        title={`Insert <Subject ${subjectNum}> pill into Scene and action`}
                        className="flex items-center gap-1 rounded-sm border border-[#E59F3D]/40 bg-[#12151B] px-2 py-0.5 text-[11px] text-[#FDE6B8] transition-colors hover:border-[#E59F3D] hover:bg-[#171B23] whitespace-nowrap"
                      >
                        <span className="font-mono text-[#E59F3D]">{sp.subjectTag}</span>
                        {pillLabel && (
                          <span className="max-w-[110px] truncate text-[#C4CBD8]">
                            · {pillLabel}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <ScenePromptInput
              id="scene-input"
              value={params.scene}
              onChange={(next) => onParamsChange({ scene: next })}
              subjectLabels={subjectLabelsMap}
              insertRequest={sceneInsertReq}
              placeholder="Describe subject, action, camera movement, and lighting (or paste a full H3-structured prompt)."
            />
            {(/<Subject\s+\d+>/i.test(params.scene) ||
              CAMERA_AND_ACTION_PROMPTS.some((p) => isCameraPresetInScene(params.scene, p))) && (
              <p className="text-[11px] text-[#6E7789]">
                Inline pills render as clean tags &amp; camera directions in Final Prompt.
              </p>
            )}
            {activeTriggers.length > 0 && (
              <p className="text-xs text-[#9BA3B4]">
                Auto-added trigger words:{' '}
                <span className="font-mono text-[#E59F3D]">{activeTriggers.join(' · ')}</span>
              </p>
            )}
          </div>

          {/* Camera Shots */}
          <div className="border-t border-[#1D222D] pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShotsPickerOpen((v) => !v)}
                className="flex items-center gap-1.5 text-left text-xs font-semibold text-[#F1F3F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] rounded-sm"
                aria-expanded={shotsPickerOpen}
              >
                {shotsPickerOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#6E7789]" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#6E7789]" aria-hidden="true" />
                )}
                <Film className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                <span>Camera Shots</span>
                <span className="font-mono text-[11px] tabular-nums text-[#6E7789]">
                  {CAMERA_AND_ACTION_PROMPTS.length}
                </span>
              </button>
            </div>

            {shotsPickerOpen && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {filteredShotPresets.map((preset) => {
                    const isActive = isCameraPresetInScene(params.scene, preset);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleToggleCameraShotPill(preset)}
                        title={
                          isActive
                            ? `Remove ${preset.label} pill from Scene & action`
                            : `${preset.snippet} (click to insert pill into Scene & action)`
                        }
                        aria-pressed={isActive}
                        className={`group inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] whitespace-nowrap ${
                          isActive
                            ? 'border-[#38BDF8]/70 bg-[#38BDF8]/15 text-[#E0F2FE]'
                            : 'border-[#262C39] bg-[#12151B] text-[#C4CBD8] hover:border-[#38BDF8]/60 hover:bg-[#171B23] hover:text-[#F1F3F7]'
                        }`}
                      >
                        <Camera
                          className={`h-3 w-3 shrink-0 ${
                            isActive ? 'text-[#38BDF8]' : 'text-[#6E7789] group-hover:text-[#38BDF8]'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{preset.label}</span>
                        {isActive ? (
                          <Check className="h-3 w-3 shrink-0 text-[#38BDF8]" aria-hidden="true" />
                        ) : (
                          <Plus
                            className="h-3 w-3 shrink-0 text-[#6E7789] group-hover:text-[#38BDF8]"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#6E7789]">
                  <span>
                    Click any camera shot pill to insert or remove it in Scene &amp; action.
                  </span>
                  {addedShotLabel && (
                    <span className="font-medium text-[#7DD3FC]">
                      Added pill: {addedShotLabel}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Character Dialogue Editor */}
          <div className="border-t border-[#1D222D] pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                <h2 className="text-xs font-semibold text-[#F1F3F7]">Character Dialogue Editor</h2>
                <span className="font-mono text-[11px] tabular-nums text-[#6E7789]">
                  {refCount > 0
                    ? `${refCount} cast ${refCount === 1 ? 'character' : 'characters'}`
                    : 'Main speaker'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {refCount > 0 &&
                  castSpeakers.map((sp) => (
                    <button
                      key={`quick-spk-${sp.speakerIndex}`}
                      type="button"
                      onClick={() => handleAddDialogueLine(sp.speakerIndex)}
                      className="flex h-7 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] pl-1.5 pr-2.5 text-[11px] font-medium text-[#F1F3F7] transition-colors hover:border-[#E59F3D]/70 hover:bg-[#171B23] whitespace-nowrap"
                    >
                      {sp.previewUrl && (
                        <img
                          src={sp.previewUrl}
                          alt={sp.label}
                          referrerPolicy="no-referrer"
                          className="h-4 w-4 rounded-sm bg-[#07080A] object-contain"
                        />
                      )}
                      <span>+ {sp.label}</span>
                      {sp.hasVoice && (
                        <Volume2 className="h-3 w-3 text-[#E59F3D]" aria-hidden="true" />
                      )}
                    </button>
                  ))}

                <button
                  type="button"
                  onClick={() => handleAddDialogueLine(0)}
                  className="flex h-7 items-center gap-1 rounded-md border border-[#2C3342] bg-[#12151B] px-2.5 text-[11px] font-medium text-[#C4CBD8] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] whitespace-nowrap"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Add dialogue line
                </button>
                {params.dialogueLines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => syncDialoguePatch([])}
                    title="Clear all dialogue turns"
                    className="flex h-7 items-center gap-1 rounded-md border border-[#2C3342] bg-[#12151B] px-2.5 text-[11px] font-medium text-[#9BA3B4] transition-colors hover:border-[#EF4444]/60 hover:text-[#FCA5A5] whitespace-nowrap"
                  >
                    Clear all ({params.dialogueLines.length})
                  </button>
                )}
              </div>
            </div>

            {/* Quick character/delivery/language/dialogtext Explode Input */}
            <div className="rounded-md border border-[#222732] bg-[#0E1116] p-3 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label
                  htmlFor="quick-dialogue-script"
                  className="block text-[11px] font-medium text-[#C4CBD8]"
                >
                  Quick Dialogue Explode{' '}
                  <span className="ml-1 font-mono text-[#E59F3D]">
                    character / delivery / language / dialogtext
                  </span>
                </label>
                <div className="flex items-center gap-2">
                  {quickScriptPreview && quickScriptPreview.turns.length > 0 && (
                    <span className="font-mono text-[11px] text-[#86EFAC]">
                      {quickScriptPreview.turns.length}{' '}
                      {quickScriptPreview.turns.length === 1 ? 'line' : 'lines'} ready
                      {quickScriptPreview.speakerNames.length > 0
                        ? ` (${quickScriptPreview.speakerNames.join(', ')})`
                        : ''}
                    </span>
                  )}
                  <span className="text-[11px] text-[#6E7789]">Multi-line paste supported</span>
                </div>
              </div>

              <textarea
                id="quick-dialogue-script"
                rows={Math.min(
                  12,
                  Math.max(4, quickDialogueText ? quickDialogueText.split(/\r?\n/).length : 4)
                )}
                value={quickDialogueText}
                onChange={(e) => {
                  setQuickDialogueText(e.target.value);
                  if (quickDialogueFeedback) setQuickDialogueFeedback(null);
                }}
                placeholder={
                  "SOREN / crisp, practical, glacially polite / English / You have called it a music show.\n\nJAX / quiet authority, understated dry humour / English / The musicians are paying themselves."
                }
                className="w-full resize-y rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 py-2 font-mono text-xs leading-relaxed text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none"
              />

              {quickDialogueFeedback && (
                <p
                  className={`text-[11px] ${
                    quickDialogueFeedback.ok ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                  }`}
                >
                  {quickDialogueFeedback.message}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[#6E7789]">
                  Paste blank-line separated or stacked entries; multi-word delivery notes stay
                  intact.
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {quickDialogueText.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickDialogueText('');
                        setQuickDialogueFeedback(null);
                      }}
                      className="flex h-8 items-center rounded-sm border border-[#2C3342] bg-[#12151B] px-2.5 text-xs font-medium text-[#9BA3B4] transition-colors hover:text-[#F1F3F7] whitespace-nowrap"
                    >
                      Clear
                    </button>
                  )}
                  {params.dialogueLines.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleExplodeDialogue('replace')}
                      disabled={!quickDialogueText.trim()}
                      title="Replace all existing dialogue turns with these exploded lines"
                      className="flex h-8 items-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#C4CBD8] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-45 whitespace-nowrap"
                    >
                      Replace existing
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleExplodeDialogue('append')}
                    disabled={!quickDialogueText.trim()}
                    className="flex h-8 items-center gap-1.5 rounded-sm bg-[#E59F3D] px-3 text-xs font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52] disabled:opacity-45 whitespace-nowrap"
                  >
                    <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    Explode to new dialog
                  </button>
                </div>
              </div>
            </div>

            {params.dialogueLines.length === 0 ? (
              <p className="text-xs text-[#6E7789]">
                No spoken lines added. Unscripted shots enforce closed-mouth silence so characters do
                not improvise speech. Add dialogue turns above to assign exact spoken words and
                voices.
              </p>
            ) : (
              <div className="space-y-2.5">
                {params.dialogueLines.map((line, idx) => {
                  const safeSpeakerIdx = dialogueSpeakerOptions.some(
                    (opt) => opt.speakerIndex === line.speakerIndex
                  )
                    ? line.speakerIndex
                    : (dialogueSpeakerOptions[0]?.speakerIndex ?? 0);
                  return (
                    <div
                      key={line.id}
                      className="rounded-md border border-[#222732] bg-[#12151B] p-3 space-y-2.5"
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                        <div className="sm:col-span-4 space-y-1">
                          <label
                            htmlFor={`dlg-speaker-${line.id}`}
                            className="block text-[11px] text-[#9BA3B4]"
                          >
                            Speaker {idx + 1}
                            {line.speakerName ? ` · ${line.speakerName}` : ''}
                          </label>
                          <select
                            id={`dlg-speaker-${line.id}`}
                            value={safeSpeakerIdx}
                            onChange={(e) => {
                              const nextIdx = parseInt(e.target.value, 10) || 0;
                              const matchingLineName = params.dialogueLines.find(
                                (d) => d.speakerIndex === nextIdx && d.speakerName
                              )?.speakerName;
                              handleUpdateDialogueLine(line.id, {
                                speakerIndex: nextIdx,
                                speakerName: matchingLineName,
                              });
                            }}
                            className="h-9 w-full rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none"
                          >
                            {dialogueSpeakerOptions.map((opt) => (
                              <option key={opt.speakerIndex} value={opt.speakerIndex}>
                                {opt.optionLabel}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-4 space-y-1">
                          <label
                            htmlFor={`dlg-delivery-${line.id}`}
                            className="block text-[11px] text-[#9BA3B4]"
                          >
                            Delivery / expression
                          </label>
                          {(() => {
                            const currentVal = line.delivery || '';
                            const isKnownPreset =
                              currentVal === '' ||
                              (DELIVERY_PRESETS as readonly string[]).includes(currentVal);
                            const isCustomMode =
                              customDeliveryIds.has(line.id) || (currentVal !== '' && !isKnownPreset);
                            const selectVal = isCustomMode ? '__custom__' : currentVal;
                            return (
                              <div className="space-y-1.5">
                                <select
                                  id={`dlg-delivery-${line.id}`}
                                  value={selectVal}
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    if (nextVal === '__custom__') {
                                      setCustomDeliveryIds((prev) => {
                                        const next = new Set(prev);
                                        next.add(line.id);
                                        return next;
                                      });
                                    } else {
                                      setCustomDeliveryIds((prev) => {
                                        if (!prev.has(line.id)) return prev;
                                        const next = new Set(prev);
                                        next.delete(line.id);
                                        return next;
                                      });
                                      handleUpdateDialogueLine(line.id, { delivery: nextVal });
                                    }
                                  }}
                                  className="h-9 w-full rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2 text-xs text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none"
                                >
                                  <option value="">Natural / default</option>
                                  <optgroup label="Delivery &amp; Expression">
                                    {DELIVERY_EXPRESSION_PRESETS.map((opt) => (
                                      <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </optgroup>
                                  <optgroup label="Actions While Speaking (20)">
                                    {SPEAKING_ACTION_PRESETS.map((opt) => (
                                      <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </optgroup>
                                  <option value="__custom__">Custom delivery / action...</option>
                                </select>
                                {isCustomMode && (
                                  <input
                                    type="text"
                                    value={currentVal}
                                    onChange={(e) =>
                                      handleUpdateDialogueLine(line.id, { delivery: e.target.value })
                                    }
                                    placeholder="Describe delivery or speaking action..."
                                    aria-label={`Custom delivery for line ${idx + 1}`}
                                    className="h-8 w-full rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none"
                                  />
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        <div className="sm:col-span-2 space-y-1">
                          <label
                            htmlFor={`dlg-lang-${line.id}`}
                            className="block text-[11px] text-[#9BA3B4]"
                          >
                            Language
                          </label>
                          <select
                            id={`dlg-lang-${line.id}`}
                            value={line.language}
                            onChange={(e) =>
                              handleUpdateDialogueLine(line.id, { language: e.target.value })
                            }
                            className="h-9 w-full rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2 text-xs text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none"
                          >
                            {LANGUAGES.map((lang) => (
                              <option key={lang} value={lang}>
                                {lang}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-2 flex items-end justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleMoveDialogueLine(idx, 'up')}
                            disabled={idx === 0}
                            title="Move line up"
                            aria-label="Move line up"
                            className="flex h-9 w-8 items-center justify-center rounded-sm border border-[#2C3342] bg-[#0B0D10] text-[#9BA3B4] hover:text-[#F1F3F7] disabled:opacity-35"
                          >
                            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveDialogueLine(idx, 'down')}
                            disabled={idx === params.dialogueLines.length - 1}
                            title="Move line down"
                            aria-label="Move line down"
                            className="flex h-9 w-8 items-center justify-center rounded-sm border border-[#2C3342] bg-[#0B0D10] text-[#9BA3B4] hover:text-[#F1F3F7] disabled:opacity-35"
                          >
                            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveDialogueLine(line.id)}
                            title="Remove dialogue line"
                            aria-label="Remove dialogue line"
                            className="flex h-9 w-8 items-center justify-center rounded-sm border border-[#2C3342] bg-[#0B0D10] text-[#6E7789] hover:text-[#EF4444]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <textarea
                        rows={line.text.length > 100 ? 3 : 2}
                        value={line.text}
                        onChange={(e) =>
                          handleUpdateDialogueLine(line.id, { text: e.target.value })
                        }
                        placeholder="Exact words spoken by this character..."
                        aria-label={`Dialogue line ${idx + 1} text`}
                        className="w-full resize-y rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 py-2 text-sm leading-relaxed text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none"
                      />
                    </div>
                  );
                })}
                <p className="text-[11px] text-[#6E7789]">
                  Strict verbatim mode: lines are normalized inside &lt;d&gt;[Language] ...&lt;/d&gt; tags with timbre-only audio constraints and closed-mouth silence bounds.
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-[#1D222D] pt-4">
            <div className="space-y-1.5">
              <label htmlFor="sfx-input" className="block text-xs font-medium text-[#9BA3B4]">
                Sound effects and ambience (optional)
              </label>
              <input
                id="sfx-input"
                type="text"
                value={params.soundEffects}
                onChange={(e) => onParamsChange({ soundEffects: e.target.value })}
                placeholder="Rain on pavement, distant traffic..."
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-sm text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="bgm-input" className="block text-xs font-medium text-[#9BA3B4]">
                Background music (optional)
              </label>
              <input
                id="bgm-input"
                type="text"
                value={params.backgroundMusic}
                onChange={(e) => onParamsChange({ backgroundMusic: e.target.value })}
                placeholder="Soft lo-fi jazz, sustained cellos..."
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-sm text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              />
            </div>
          </div>

          {/* Client-Built Final H3 Prompt */}
          <div className="border-t border-[#1D222D] pt-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="final-prompt-input"
                  className="text-xs font-semibold text-[#F1F3F7]"
                >
                  Final Prompt (H3 Best Practice)
                </label>
                <span className="font-mono text-[11px] text-[#6E7789]">
                  {params.finalPromptEdited ? 'Manual edit' : 'Auto-synced'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRebuildFinalPrompt}
                  className="flex h-7 items-center gap-1 rounded-sm border border-[#2C3342] bg-[#12151B] px-2.5 text-[11px] font-medium text-[#C4CBD8] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] whitespace-nowrap"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Rebuild
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleCopyFinalPrompt();
                  }}
                  disabled={!params.finalPrompt.trim()}
                  className="flex h-7 items-center gap-1 rounded-sm border border-[#2C3342] bg-[#12151B] px-2.5 text-[11px] font-medium text-[#C4CBD8] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-45 whitespace-nowrap"
                >
                  {copiedFinalPrompt ? (
                    <Check className="h-3 w-3 text-[#86EFAC]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  {copiedFinalPrompt ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <textarea
              id="final-prompt-input"
              rows={7}
              value={params.finalPrompt}
              onChange={(e) =>
                onParamsChange({
                  finalPrompt: e.target.value,
                  finalPromptEdited: true,
                })
              }
              placeholder="Built automatically from your scene, camera/action presets, added characters, dialogue turns, frames, LoRA triggers, sound effects, and music..."
              className="w-full resize-y rounded-md border border-[#2C3342] bg-[#0B0D10] px-3 py-2.5 font-mono text-xs leading-relaxed text-[#E2E6EE] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E7789]">
              <span className="font-mono tabular-nums">
                {durationStats.secsLabel}s · {durationStats.frames} frames
                {media.startFrame ? ' · Start frame' : ''}
                {media.endFrame ? ' · End frame' : ''}
                {refCount > 0 ? ` · ${refCount} ref${refCount === 1 ? '' : 's'}` : ''}
                {voiceCount > 0 ? ` · ${voiceCount} voice${voiceCount === 1 ? '' : 's'}` : ''}
              </span>
              {connection.provider === 'pruna' && voiceCount > 0 && refCount === 0 && !media.startFrame ? (
                <span className="text-[#E59F3D]">
                  Pruna voice references need at least one reference image or start frame.
                </span>
              ) : voiceCount > 0 && !hasDialogueText && !params.spokenLine.trim() ? (
                <span className="text-[#E59F3D]">
                  Voice audio attached with no dialogue lines — add dialogue above to hear that voice.
                </span>
              ) : connection.provider === 'pruna' && ((media.startFrame && refCount > 0) || media.endFrame) ? (
                <span className="text-[#E59F3D]">
                  Start/end frames trigger Pruna turbo upsampler; remove them for strict verbatim H3 prompt.
                </span>
              ) : (
                <span>
                  {connection.provider === 'pruna'
                    ? 'Sent as H3 prompt with prompt_upsampler=off.'
                    : 'Sent verbatim to H3 as your structured prompt.'}
                </span>
              )}
            </div>
          </div>
        </section>

        {/* Section 2: Core Output Settings */}
        <section className="py-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[#F1F3F7]">Output Settings</h2>
            <span
              className={`flex items-center gap-1.5 font-mono text-xs tabular-nums ${
                guidance.lowVramRisk ? 'text-[#E59F3D]' : 'text-[#6E7789]'
              }`}
            >
              {guidance.lowVramRisk && <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
              {guidance.label}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-1.5">
              <label htmlFor="resolution-select" className="block text-xs font-medium text-[#9BA3B4]">
                Resolution
              </label>
              <select
                id="resolution-select"
                value={params.resolution}
                onChange={(e) => onParamsChange({ resolution: e.target.value })}
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-sm text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              >
                {RESOLUTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="aspect-select" className="block text-xs font-medium text-[#9BA3B4]">
                Aspect ratio
              </label>
              <select
                id="aspect-select"
                value={params.aspectRatio}
                onChange={(e) => onParamsChange({ aspectRatio: e.target.value })}
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-sm text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              >
                {ASPECT_RATIOS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="duration-select" className="block text-xs font-medium text-[#9BA3B4]">
                Duration
              </label>
              <select
                id="duration-select"
                value={params.duration}
                onChange={(e) => onParamsChange({ duration: e.target.value })}
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 font-mono text-sm tabular-nums text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              >
                {DURATIONS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="quality-select" className="block text-xs font-medium text-[#9BA3B4]">
                Quality preset
              </label>
              <select
                id="quality-select"
                value={params.qualityPreset}
                onChange={(e) => onParamsChange({ qualityPreset: e.target.value })}
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-sm text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              >
                {QUALITY_PRESETS.map((q) => (
                  <option key={q} value={q}>
                    {getDisplayLabel(q)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-4">
            <div className="w-full sm:w-52 space-y-1.5">
              <label htmlFor="seed-input" className="block text-xs font-medium text-[#9BA3B4]">
                Seed (-1 for random)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="seed-input"
                  type="number"
                  step={1}
                  value={params.seed}
                  onChange={(e) =>
                    onParamsChange({
                      seed: Number.isNaN(parseInt(e.target.value, 10))
                        ? -1
                        : parseInt(e.target.value, 10),
                    })
                  }
                  className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 font-mono text-sm tabular-nums text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
                />
                <button
                  type="button"
                  onClick={handleRandomSeed}
                  title="Pick random fixed seed"
                  aria-label="Pick random fixed seed"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[#2C3342] bg-[#12151B] text-[#9BA3B4] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                >
                  <Dices className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onParamsChange({ seed: -1 })}
                  className="h-10 shrink-0 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#9BA3B4] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                >
                  Random
                </button>
              </div>
            </div>
            <p className="text-xs text-[#6E7789] pb-2">
              480p + 5 s is the T4 sweet spot; time grows with the square of length × resolution.
            </p>
          </div>
        </section>

        {/* Section 3: Start / End Frames */}
        <section ref={keyframesSectionRef} className="py-4">
          <button
            type="button"
            onClick={() => setFramesOpen((v) => !v)}
            className="flex w-full items-center justify-between py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] rounded-sm"
            aria-expanded={framesOpen}
          >
            <div className="flex items-center gap-2">
              {framesOpen ? (
                <ChevronDown className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              )}
              <span className="text-sm font-semibold text-[#F1F3F7]">Keyframes</span>
              <span className="text-xs text-[#6E7789]">
                {media.startFrame || media.endFrame
                  ? [media.startFrame ? 'Start' : null, media.endFrame ? 'End' : null]
                      .filter(Boolean)
                      .join(' + ')
                  : 'Optional image-to-video or interpolation'}
              </span>
            </div>
          </button>

          {framesOpen && (
            <div className="mt-4 space-y-3 pb-2">
              {/* Sets Library Quick Picker */}
              <div className="space-y-2.5 rounded-md border border-[#222732] bg-[#0E1116] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                    <span className="text-xs font-semibold text-[#F1F3F7]">References Library</span>
                    <span className="font-mono text-[11px] tabular-nums text-[#6E7789]">
                      {sets.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenSets}
                    className="flex items-center gap-1 text-xs font-medium text-[#E59F3D] hover:text-[#F0AF52] whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    {sets.length > 0 ? 'Manage references' : 'Add reference'}
                  </button>
                </div>

                {sets.length === 0 ? (
                  <p className="text-xs text-[#6E7789]">
                    Save reusable reference images in the References tab to populate the first frame
                    in one click.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {sets.map((setItem) => (
                      <button
                        key={setItem.id}
                        type="button"
                        onClick={() => {
                          const res = onApplySet(setItem);
                          setKeyframeFeedback(res);
                          window.setTimeout(() => setKeyframeFeedback(null), 3200);
                        }}
                        title={`Use ${setItem.name} as Start frame`}
                        className="group flex items-center gap-2 rounded-md border border-[#2C3342] bg-[#12151B] p-1.5 pr-3 text-left transition-colors hover:border-[#E59F3D]/70 hover:bg-[#171B23] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                      >
                        <div className="h-8 w-12 shrink-0 overflow-hidden rounded-sm bg-[#07080A] border border-[#222732] flex items-center justify-center">
                          {setItem.image ? (
                            <img
                              src={setItem.image.previewUrl}
                              alt={setItem.name}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-contain"
                            />
                          ) : (
                            <Layers className="h-3.5 w-3.5 text-[#9BA3B4]" aria-hidden="true" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#F1F3F7] group-hover:text-[#FDE6B8] truncate max-w-[140px]">
                            {setItem.name}
                          </p>
                          <p className="font-mono text-[10px] text-[#6E7789]">First frame</p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <MediaDropzone
                  label="Start frame (optional)"
                  accept="image/*"
                  kind="image"
                  value={media.startFrame}
                  onChange={(next) => onMediaChange({ startFrame: next })}
                  hint="Drop start frame or click to upload"
                />
                <MediaDropzone
                  label="End frame (optional)"
                  accept="image/*"
                  kind="image"
                  value={media.endFrame}
                  onChange={(next) => onMediaChange({ endFrame: next })}
                  hint="Drop end frame for interpolation"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E7789]">
                <span>Start only animates the image; start + end interpolates between both frames.</span>
                <div className="flex flex-wrap items-center gap-3">
                  {latestVideoUrl && (
                    <button
                      type="button"
                      onClick={handleGrabLastOutputFrame}
                      disabled={grabbingLastFrame}
                      className="flex items-center gap-1.5 font-medium text-[#E59F3D] hover:text-[#F0AF52] disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      {grabbingLastFrame ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Use last output frame
                    </button>
                  )}
                  {media.startFrame && (
                    <button
                      type="button"
                      onClick={handleCopyStartToEnd}
                      className={`flex items-center gap-1.5 font-medium transition-colors whitespace-nowrap ${
                        isOrbitActive
                          ? 'text-[#E59F3D] hover:text-[#F0AF52]'
                          : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
                      }`}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Mirror start frame to end
                    </button>
                  )}
                </div>
              </div>
              {keyframeFeedback && (
                <p
                  className={`text-xs ${
                    keyframeFeedback.ok ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                  }`}
                >
                  {keyframeFeedback.message}
                </p>
              )}
            </div>
          )}
        </section>

        {/* Section 4: Actor References (Image + Audio) */}
        <section className="py-4">
          <button
            type="button"
            onClick={() => setRefsOpen((v) => !v)}
            className="flex w-full items-center justify-between py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] rounded-sm"
            aria-expanded={refsOpen}
          >
            <div className="flex flex-wrap items-center gap-2">
              {refsOpen ? (
                <ChevronDown className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              )}
              <span className="text-sm font-semibold text-[#F1F3F7]">Actor References</span>
              <span className="rounded-sm border border-[#2C3342] bg-[#12151B] px-1.5 py-0.5 font-mono text-[10px] text-[#E59F3D]">
                Image + audio
              </span>
              <span className="text-xs font-mono tabular-nums text-[#6E7789]">
                {actorRefsCount > 0 || voiceCount > 0
                  ? `${actorRefsCount}/3 images · ${voiceCount}/3 voices`
                  : 'Up to 3 actors'}
              </span>
            </div>
          </button>

          {refsOpen && (
            <div className="mt-4 space-y-4 pb-2">
              <p className="text-xs text-[#6E7789]">
                Pair each actor&apos;s appearance image with a 2–15 s voice sample. Voice N clones the
                voice of Actor N.
              </p>

              {/* Character Library Quick Cast Bar */}
              <div className="space-y-2.5 rounded-md border border-[#222732] bg-[#0E1116] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                    <span className="text-xs font-semibold text-[#F1F3F7]">
                      Character Library
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#6E7789]">
                      {characters.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenCharacters}
                    className="flex items-center gap-1 text-xs font-medium text-[#E59F3D] hover:text-[#F0AF52] whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    {characters.length > 0 ? 'Manage characters' : 'Create character'}
                  </button>
                </div>

                {characters.length === 0 ? (
                  <p className="text-xs text-[#6E7789]">
                    Save reusable characters (reference image + voice WAV) in the Characters tab to
                    populate actor slots in one click.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {characters.map((char) => {
                        const charImages = getCharacterImages(char);
                        const imgCount = charImages.length;
                        const primaryImage = charImages[0] ?? null;
                        const isPickerOpen = pickerCharId === char.id && imgCount > 1;
                        const summaryLabel =
                          imgCount > 1 && char.audio
                            ? `Pick 1 of ${imgCount} + Voice`
                            : imgCount > 1
                              ? `Pick 1 of ${imgCount} imgs`
                              : imgCount === 1 && char.audio
                                ? 'Image + Voice'
                                : imgCount === 1
                                  ? 'Image'
                                  : 'Voice';
                        return (
                          <button
                            key={char.id}
                            type="button"
                            onClick={() => {
                              if (imgCount > 1) {
                                setPickerCharId((prev) => (prev === char.id ? null : char.id));
                                setCharFeedback(null);
                              } else {
                                setPickerCharId(null);
                                const res = onApplyCharacter(char, 0);
                                setCharFeedback(res);
                                window.setTimeout(() => setCharFeedback(null), 3200);
                              }
                            }}
                            aria-expanded={imgCount > 1 ? isPickerOpen : undefined}
                            className={`group flex items-center gap-2 rounded-md border p-1.5 pr-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] ${
                              isPickerOpen
                                ? 'border-[#E59F3D] bg-[#171B23]'
                                : 'border-[#2C3342] bg-[#12151B] hover:border-[#E59F3D]/70 hover:bg-[#171B23]'
                            }`}
                          >
                            <div className="h-8 w-8 shrink-0 overflow-hidden rounded-sm bg-[#07080A] border border-[#222732] flex items-center justify-center">
                              {primaryImage ? (
                                <img
                                  src={primaryImage.previewUrl}
                                  alt={char.name}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-contain"
                                />
                              ) : (
                                <Volume2 className="h-3.5 w-3.5 text-[#9BA3B4]" aria-hidden="true" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-[#F1F3F7] group-hover:text-[#FDE6B8] truncate max-w-[130px]">
                                + {char.name}
                              </p>
                              <p className="font-mono text-[10px] text-[#6E7789]">{summaryLabel}</p>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {(() => {
                      const activePickerChar = characters.find((c) => c.id === pickerCharId);
                      if (!activePickerChar) return null;
                      const pickerImages = getCharacterImages(activePickerChar);
                      if (pickerImages.length <= 1) return null;
                      return (
                        <div className="rounded-md border border-[#E59F3D]/40 bg-[#12151B] p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs text-[#C4CBD8]">
                              Pick 1 image for{' '}
                              <span className="font-semibold text-[#F1F3F7]">
                                {activePickerChar.name}
                              </span>
                              {activePickerChar.audio ? ' (loads with paired voice)' : ''}:
                            </p>
                            <button
                              type="button"
                              onClick={() => setPickerCharId(null)}
                              className="text-[11px] text-[#9BA3B4] hover:text-[#F1F3F7]"
                            >
                              Cancel
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {pickerImages.map((img, idx) => (
                              <button
                                key={`${img.previewUrl}-${idx}`}
                                type="button"
                                onClick={() => {
                                  const res = onApplyCharacter(activePickerChar, idx);
                                  setCharFeedback(res);
                                  setPickerCharId(null);
                                  window.setTimeout(() => setCharFeedback(null), 3200);
                                }}
                                title={`Use image #${idx + 1}: ${img.name}`}
                                aria-label={`Use image ${idx + 1} for ${activePickerChar.name}`}
                                className="group relative h-14 w-14 overflow-hidden rounded-sm border border-[#2C3342] bg-[#07080A] transition-colors hover:border-[#E59F3D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                              >
                                <img
                                  src={img.previewUrl}
                                  alt={img.name}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                                <span className="absolute bottom-0 right-0 rounded-tl-sm bg-[#0B0D10]/85 px-1 font-mono text-[9px] text-[#F1F3F7] group-hover:bg-[#E59F3D] group-hover:font-semibold group-hover:text-[#0B0D10]">
                                  #{idx + 1}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                  </>
                )}

                {charFeedback && (
                  <p
                    className={`text-xs ${
                      charFeedback.ok ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                    }`}
                  >
                    {charFeedback.message}
                  </p>
                )}
              </div>

              {/* 3 Paired Actor Slots (Ref 1-3 + Voice 1-3) */}
              <div className="space-y-3">
                {[0, 1, 2].map((idx) => {
                  const refFile = media.references[idx];
                  const voiceFile = media.voices[idx];
                  const subjectNum = voiceBindings.rawRefIdxToSubjectNum.get(idx);
                  const binding = voiceBindings.voiceSlotToBinding.get(idx);
                  const slotLabel = refFile
                    ? getReferenceLabelForSlot(media.references, params.referenceLabels, idx)
                    : pendingLabels[idx] || '';
                  const justAdded =
                    addedSubjectNotice?.slotIdx === idx &&
                    addedSubjectNotice?.subjectNum === subjectNum;
                  return (
                    <div
                      key={`actor-slot-${idx}`}
                      className="rounded-md border border-[#222732] bg-[#0E1116] p-3 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[#F1F3F7]">
                            Actor {idx + 1}
                          </span>
                          <span className="font-mono text-[10px] text-[#6E7789]">
                            Ref {idx + 1} + Voice {idx + 1}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                          {subjectNum && (
                            <span className="text-[#9BA3B4]">&lt;Subject {subjectNum}&gt;</span>
                          )}
                          {binding && (
                            <span className="text-[#E59F3D]">
                              &lt;Audio {binding.audioNum}&gt; → &lt;Subject {binding.targetSubjectNum}&gt;
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[136px_minmax(0,1fr)] items-start">
                        <MediaDropzone
                          label={`Actor ${idx + 1} image`}
                          accept="image/*"
                          kind="image"
                          compact
                          value={refFile}
                          onChange={(next) => handleReferenceChange(idx, next)}
                        />
                        <MediaDropzone
                          label={
                            binding
                              ? `Voice ${idx + 1} · <Audio ${binding.audioNum}>`
                              : `Voice ${idx + 1} (2–15 s)`
                          }
                          accept="audio/*"
                          kind="audio"
                          value={voiceFile}
                          onChange={(next) => handleVoiceChange(idx, next)}
                          hint="Upload voice clip (2–15 s)"
                        />
                      </div>

                      <div className="flex flex-col gap-2 border-t border-[#1A1F29] pt-2.5 sm:flex-row sm:items-end">
                        <div className="min-w-0 flex-1 space-y-1">
                          <label
                            htmlFor={`ref-slot-label-${idx}`}
                            className="block text-[11px] font-medium text-[#9BA3B4]"
                          >
                            Label (optional)
                          </label>
                          <input
                            id={`ref-slot-label-${idx}`}
                            type="text"
                            value={slotLabel}
                            onChange={(e) => handleSlotLabelChange(idx, e.target.value)}
                            placeholder={
                              refFile
                                ? 'e.g. Elena in red coat'
                                : 'Label for this actor (upload image to bind)'
                            }
                            className="h-8 w-full rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={!subjectNum}
                          onClick={() => subjectNum && handleAddSubjectToScene(idx, subjectNum)}
                          title={
                            subjectNum
                              ? `Insert <Subject ${subjectNum}> pill into Scene and Action`
                              : 'Upload an image in this slot first'
                          }
                          className={`flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-sm border px-2.5 text-xs font-medium transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 ${
                            justAdded
                              ? 'border-[#86EFAC]/60 bg-[#86EFAC]/10 text-[#86EFAC]'
                              : 'border-[#E59F3D]/50 bg-[#12151B] text-[#FDE6B8] hover:border-[#E59F3D] hover:bg-[#171B23]'
                          }`}
                        >
                          {justAdded ? (
                            <>
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Added &lt;Subject {subjectNum}&gt;</span>
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                              <span>Add to Scene and Action</span>
                              {subjectNum && (
                                <span className="font-mono text-[10px] text-[#E59F3D]">
                                  &lt;Subject {subjectNum}&gt;
                                </span>
                              )}
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {voiceCount > refCount && (
                <div className="flex items-start gap-2 rounded-md border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Each voice reference requires a reference image on the backend (currently{' '}
                    {voiceCount} {voiceCount === 1 ? 'voice' : 'voices'} and {refCount} ref{' '}
                    {refCount === 1 ? 'image' : 'images'}). Add a matching actor image above.
                  </span>
                </div>
              )}

              {voiceCount > 1 && (
                <div className="flex items-start gap-2 rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs text-[#FDE68A]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Backend note: <span className="font-mono">run_h3.py</span> currently sends{' '}
                    <span className="font-mono">audio_prompt_type=&quot;A&quot;</span>, which causes
                    MiniMax H3 to ignore Voice 2 &amp; 3 (<span className="font-mono">audio_guide2</span>/
                    <span className="font-mono">3</span>). In{' '}
                    <span className="font-mono">run_h3.py</span>, set{' '}
                    <span className="font-mono">
                      audio_prompt_type=&quot;&quot;.join(t for t, _ in zip(&quot;ABD&quot;, voice_paths))
                    </span>{' '}
                    so <span className="font-mono">&quot;AB&quot;</span> /{' '}
                    <span className="font-mono">&quot;ABD&quot;</span> enables all voices.
                  </span>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section 5: Other References (Image only: costumes, sets, props) */}
        <section className="py-4">
          <button
            type="button"
            onClick={() => setOtherRefsOpen((v) => !v)}
            className="flex w-full items-center justify-between py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] rounded-sm"
            aria-expanded={otherRefsOpen}
          >
            <div className="flex flex-wrap items-center gap-2">
              {otherRefsOpen ? (
                <ChevronDown className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              )}
              <span className="text-sm font-semibold text-[#F1F3F7]">Other References</span>
              <span className="rounded-sm border border-[#2C3342] bg-[#12151B] px-1.5 py-0.5 font-mono text-[10px] text-[#9BA3B4]">
                Image
              </span>
              <span className="text-xs font-mono tabular-nums text-[#6E7789]">
                {otherRefsCount > 0
                  ? `${otherRefsCount}/6 images`
                  : 'Costumes, sets, props (up to 6 images)'}
              </span>
            </div>
          </button>

          {otherRefsOpen && (
            <div className="mt-4 space-y-4 pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[#6E7789]">
                  Image-only references for costumes, sets, locations, objects, or props.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setBatchUrlsOpen((v) => !v);
                    setBatchFeedback(null);
                  }}
                  className={`flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    batchUrlsOpen ? 'text-[#E59F3D]' : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Paste multiple URLs
                </button>
              </div>

              {batchUrlsOpen && (
                <div className="space-y-2 rounded-md border border-[#2C3342] bg-[#12151B] p-3">
                  <textarea
                    rows={3}
                    value={batchUrlsText}
                    onChange={(e) => setBatchUrlsText(e.target.value)}
                    placeholder={
                      'Paste one image URL per line to fill open Other Reference slots (Ref 4–9):\nhttps://.../costume.png\nhttps://.../prop.jpg'
                    }
                    className="w-full resize-y rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 py-2 font-mono text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[#9BA3B4]">
                      {batchFeedback ||
                        `${media.references.slice(3, 9).filter((r) => !r).length} empty Other slots available`}
                    </span>
                    <button
                      type="button"
                      onClick={handleBatchLoadReferences}
                      disabled={batchLoading || !batchUrlsText.trim()}
                      className="flex h-8 items-center gap-1.5 rounded-sm bg-[#E59F3D] px-3 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52] disabled:opacity-45 whitespace-nowrap"
                    >
                      {batchLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                      Load URLs
                    </button>
                  </div>
                </div>
              )}

              {sets.length > 0 && (
                <div className="space-y-2 rounded-md border border-[#222732] bg-[#0E1116] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Layers className="h-3.5 w-3.5 text-[#E59F3D]" aria-hidden="true" />
                      <span className="text-xs font-semibold text-[#F1F3F7]">
                        Quick Add Saved Reference
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenSets}
                      className="text-xs font-medium text-[#E59F3D] hover:text-[#F0AF52] whitespace-nowrap"
                    >
                      Manage references
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {sets.map((setItem) => (
                      <button
                        key={`other-set-${setItem.id}`}
                        type="button"
                        onClick={() => {
                          const res = onAddSetToOtherRef(setItem);
                          setOtherSetFeedback(res);
                          window.setTimeout(() => setOtherSetFeedback(null), 3200);
                        }}
                        title={`Add ${setItem.name} to Other References (Ref 4–9)`}
                        className="group flex items-center gap-2 rounded-md border border-[#2C3342] bg-[#12151B] p-1.5 pr-3 text-left transition-colors hover:border-[#E59F3D]/70 hover:bg-[#171B23] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
                      >
                        <div className="h-7 w-10 shrink-0 overflow-hidden rounded-sm bg-[#07080A] border border-[#222732] flex items-center justify-center">
                          {setItem.image ? (
                            <img
                              src={setItem.image.previewUrl}
                              alt={setItem.name}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-contain"
                            />
                          ) : (
                            <Layers className="h-3 w-3 text-[#9BA3B4]" aria-hidden="true" />
                          )}
                        </div>
                        <span className="text-xs font-medium text-[#F1F3F7] group-hover:text-[#FDE6B8] truncate max-w-[140px]">
                          + {setItem.name}
                        </span>
                      </button>
                    ))}
                  </div>
                  {otherSetFeedback && (
                    <p
                      className={`text-xs ${
                        otherSetFeedback.ok ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                      }`}
                    >
                      {otherSetFeedback.message}
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {media.references.slice(3, 9).map((refFile, localIdx) => {
                  const slotIdx = localIdx + 3;
                  const subjectNum = voiceBindings.rawRefIdxToSubjectNum.get(slotIdx);
                  const dropLabel = subjectNum
                    ? `Ref ${slotIdx + 1} · <Subject ${subjectNum}>`
                    : `Ref ${slotIdx + 1} · Other ${localIdx + 1}`;
                  const slotLabel = refFile
                    ? getReferenceLabelForSlot(media.references, params.referenceLabels, slotIdx)
                    : pendingLabels[slotIdx] || '';
                  const justAdded =
                    addedSubjectNotice?.slotIdx === slotIdx &&
                    addedSubjectNotice?.subjectNum === subjectNum;
                  return (
                    <div
                      key={`other-ref-${slotIdx}`}
                      className="rounded-md border border-[#222732] bg-[#0E1116] p-2.5 space-y-2"
                    >
                      <MediaDropzone
                        label={dropLabel}
                        accept="image/*"
                        kind="image"
                        compact
                        value={refFile}
                        onChange={(next) => handleReferenceChange(slotIdx, next)}
                      />

                      <div className="space-y-1">
                        <label
                          htmlFor={`ref-slot-label-${slotIdx}`}
                          className="block text-[11px] font-medium text-[#9BA3B4]"
                        >
                          Label (optional)
                        </label>
                        <input
                          id={`ref-slot-label-${slotIdx}`}
                          type="text"
                          value={slotLabel}
                          onChange={(e) => handleSlotLabelChange(slotIdx, e.target.value)}
                          placeholder="e.g. velvet coat, prop..."
                          className="h-8 w-full rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2 text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={!subjectNum}
                        onClick={() => subjectNum && handleAddSubjectToScene(slotIdx, subjectNum)}
                        title={
                          subjectNum
                            ? `Insert <Subject ${subjectNum}> pill into Scene and Action`
                            : 'Upload an image in this slot first'
                        }
                        className={`flex h-8 w-full items-center justify-center gap-1.5 rounded-sm border px-2 text-[11px] font-medium transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 ${
                          justAdded
                            ? 'border-[#86EFAC]/60 bg-[#86EFAC]/10 text-[#86EFAC]'
                            : 'border-[#E59F3D]/50 bg-[#12151B] text-[#FDE6B8] hover:border-[#E59F3D] hover:bg-[#171B23]'
                        }`}
                      >
                        {justAdded ? (
                          <>
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Added &lt;Subject {subjectNum}&gt;</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3 w-3 text-[#E59F3D]" aria-hidden="true" />
                            <span>Add to Scene and Action</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {(refsOpen || otherRefsOpen || params.referenceLabels.trim().length > 0) && (
            <div className="mt-3 space-y-1.5 rounded-md border border-[#222732] bg-[#0E1116] p-3">
              <label htmlFor="ref-labels" className="block text-xs font-medium text-[#9BA3B4]">
                Who or what is in each reference (comma separated, optional)
              </label>
              <input
                id="ref-labels"
                type="text"
                value={params.referenceLabels}
                onChange={(e) => onParamsChange({ referenceLabels: e.target.value })}
                placeholder="e.g. Elena (Actor 1), Victorian parlor (Ref 4), leather briefcase (Ref 5)"
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-sm text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              />
              <p className="text-[11px] text-[#6E7789]">
                Labels map in order across active Actor and Other reference images (&lt;Subject 1&gt;,
                &lt;Subject 2&gt;, …).
              </p>
            </div>
          )}
        </section>

        {/* Section 6: LoRAs */}
        <section className="py-4">
          <button
            type="button"
            onClick={() => setLorasOpen((v) => !v)}
            className="flex w-full items-center justify-between py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] rounded-sm"
            aria-expanded={lorasOpen}
          >
            <div className="flex items-center gap-2">
              {lorasOpen ? (
                <ChevronDown className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              )}
              <span className="text-sm font-semibold text-[#F1F3F7]">LoRA Adapters</span>
              <span className="text-xs font-mono tabular-nums text-[#6E7789]">
                {connection.provider === 'pruna'
                  ? 'Gradio only'
                  : activeLoraCount > 0
                    ? `${activeLoraCount} active`
                    : 'None active'}
              </span>
            </div>
          </button>

          {lorasOpen && (
            <div className="mt-4 space-y-5 pb-2">
              {/* LoRA 1 */}
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                  <div className="space-y-1.5 sm:col-span-8">
                    <label htmlFor="lora1-select" className="block text-xs font-medium text-[#9BA3B4]">
                      LoRA 1
                    </label>
                    <select
                      id="lora1-select"
                      value={params.lora1}
                      onChange={(e) => handleSelectLora(1, e.target.value)}
                      className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-sm text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
                    >
                      {LORA_OPTIONS.map((l) => (
                        <option key={l.value} value={l.value}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5 sm:col-span-4">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="lora1-strength" className="font-medium text-[#9BA3B4]">
                        Strength 1
                      </label>
                      <span className="font-mono tabular-nums text-[#F1F3F7]">
                        {params.lora1Strength.toFixed(2)}
                      </span>
                    </div>
                    <input
                      id="lora1-strength"
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={params.lora1Strength}
                      onChange={(e) => onParamsChange({ lora1Strength: parseFloat(e.target.value) })}
                      className="w-full h-10 cursor-pointer"
                    />
                  </div>
                </div>
                {(lora1RemoteInfo || lora1Meta?.description) && (
                  <p className="text-xs text-[#6E7789]">
                    {lora1RemoteInfo || lora1Meta?.description}
                    {!lora1RemoteInfo && lora1Meta?.triggerWord && (
                      <>
                        {' '}
                        Trigger:{' '}
                        <span className="font-mono text-[#E59F3D]">{lora1Meta.triggerWord}</span>
                      </>
                    )}
                  </p>
                )}
              </div>

              {/* LoRA 2 */}
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                  <div className="space-y-1.5 sm:col-span-8">
                    <label htmlFor="lora2-select" className="block text-xs font-medium text-[#9BA3B4]">
                      LoRA 2
                    </label>
                    <select
                      id="lora2-select"
                      value={params.lora2}
                      onChange={(e) => handleSelectLora(2, e.target.value)}
                      className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-sm text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
                    >
                      {LORA_OPTIONS.map((l) => (
                        <option key={l.value} value={l.value}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5 sm:col-span-4">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="lora2-strength" className="font-medium text-[#9BA3B4]">
                        Strength 2
                      </label>
                      <span className="font-mono tabular-nums text-[#F1F3F7]">
                        {params.lora2Strength.toFixed(2)}
                      </span>
                    </div>
                    <input
                      id="lora2-strength"
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={params.lora2Strength}
                      onChange={(e) => onParamsChange({ lora2Strength: parseFloat(e.target.value) })}
                      className="w-full h-10 cursor-pointer"
                    />
                  </div>
                </div>
                {(lora2RemoteInfo || lora2Meta?.description) && (
                  <p className="text-xs text-[#6E7789]">
                    {lora2RemoteInfo || lora2Meta?.description}
                    {!lora2RemoteInfo && lora2Meta?.triggerWord && (
                      <>
                        {' '}
                        Trigger:{' '}
                        <span className="font-mono text-[#E59F3D]">{lora2Meta.triggerWord}</span>
                      </>
                    )}
                  </p>
                )}
              </div>

              {/* Custom LoRA */}
              <div className="space-y-3 border-t border-[#1D222D] pt-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                  <div className="space-y-1.5 sm:col-span-8">
                    <label htmlFor="custom-lora-url" className="block text-xs font-medium text-[#9BA3B4]">
                      Custom LoRA URL (Hugging Face .safetensors)
                    </label>
                    <input
                      id="custom-lora-url"
                      type="url"
                      value={params.customLoraUrl}
                      onChange={(e) => onParamsChange({ customLoraUrl: e.target.value })}
                      placeholder="https://huggingface.co/user/repo/resolve/main/lora.safetensors"
                      className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 font-mono text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
                    />
                  </div>

                  <div className="space-y-1.5 sm:col-span-4">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="custom-lora-strength" className="font-medium text-[#9BA3B4]">
                        Custom strength
                      </label>
                      <span className="font-mono tabular-nums text-[#F1F3F7]">
                        {params.customLoraStrength.toFixed(2)}
                      </span>
                    </div>
                    <input
                      id="custom-lora-strength"
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={params.customLoraStrength}
                      onChange={(e) =>
                        onParamsChange({ customLoraStrength: parseFloat(e.target.value) })
                      }
                      className="w-full h-10 cursor-pointer"
                    />
                  </div>
                </div>

                <MediaDropzone
                  label="Or upload a local .safetensors file"
                  accept=".safetensors"
                  kind="file"
                  value={media.customLoraFile}
                  onChange={(next) => onMediaChange({ customLoraFile: next })}
                  hint="Select a .safetensors adapter"
                />

                <label className="flex items-center gap-2.5 text-xs text-[#C4CBD8] cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={params.autoTriggerWords}
                    onChange={(e) => onParamsChange({ autoTriggerWords: e.target.checked })}
                    className="h-4 w-4 rounded border-[#313847] bg-[#12151B] accent-[#E59F3D]"
                  />
                  <span>Automatically add each LoRA&apos;s trigger words to the prompt</span>
                </label>
              </div>
            </div>
          )}
        </section>

        {/* Section 6: Advanced Sampler */}
        <section className="py-4">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="flex w-full items-center justify-between py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] rounded-sm"
            aria-expanded={advancedOpen}
          >
            <div className="flex items-center gap-2">
              {advancedOpen ? (
                <ChevronDown className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#6E7789]" aria-hidden="true" />
              )}
              <span className="text-sm font-semibold text-[#F1F3F7]">Sampler &amp; Schedule</span>
              <span className="font-mono text-xs tabular-nums text-[#6E7789]">
                {params.sampler} · shift {params.flowShift} · {guidance.steps} steps
              </span>
            </div>
          </button>

          {advancedOpen && (
            <div className="mt-4 grid grid-cols-1 gap-5 pb-2 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label htmlFor="sampler-select" className="block text-xs font-medium text-[#9BA3B4]">
                  Sampler
                </label>
                <select
                  id="sampler-select"
                  value={params.sampler}
                  onChange={(e) => onParamsChange({ sampler: e.target.value })}
                  className="h-10 w-full rounded-md border border-[#2C3342] bg-[#12151B] px-3 font-mono text-sm text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
                >
                  {SAMPLERS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#6E7789]">
                  {SAMPLERS.find((s) => s.value === params.sampler)?.description}
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="flow-shift" className="font-medium text-[#9BA3B4]">
                    Flow shift (video)
                  </label>
                  <span className="font-mono tabular-nums text-[#F1F3F7]">
                    {params.flowShift.toFixed(1)}
                  </span>
                </div>
                <input
                  id="flow-shift"
                  type="range"
                  min={1}
                  max={16}
                  step={0.5}
                  value={params.flowShift}
                  onChange={(e) => onParamsChange({ flowShift: parseFloat(e.target.value) })}
                  className="w-full h-10 cursor-pointer"
                />
                <p className="text-[11px] text-[#6E7789]">Range 1.0–16.0 (default 12.0)</p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="custom-steps" className="font-medium text-[#9BA3B4]">
                    Custom steps
                  </label>
                  <span className="font-mono tabular-nums text-[#F1F3F7]">
                    {params.customSteps === 0 ? 'Preset' : params.customSteps}
                  </span>
                </div>
                <input
                  id="custom-steps"
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={params.customSteps}
                  onChange={(e) => onParamsChange({ customSteps: parseInt(e.target.value, 10) })}
                  className="w-full h-10 cursor-pointer"
                />
                <p className="text-[11px] text-[#6E7789]">Set 0 to follow the quality preset</p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Sticky Submission Bar */}
      <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 border-t border-[#222732] bg-[#0B0D10]/95 px-4 py-3.5 backdrop-blur-sm sm:px-6">
        <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-[#9BA3B4] min-w-0 truncate">
          {queueNotice ? (
            <span className="font-sans text-xs font-medium text-[#E59F3D]">{queueNotice}</span>
          ) : (
            <>
              {connection.provider === 'pruna' && (
                <>
                  <span className="text-[#E59F3D]">Pruna AI</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>{params.resolution.split(' ')[0]}</span>
              <span aria-hidden="true">·</span>
              <span>{params.duration}</span>
              <span aria-hidden="true">·</span>
              <span>{guidance.steps} steps</span>
              <span aria-hidden="true">·</span>
              <span className="hidden sm:inline">{params.sampler}</span>
              {params.seed !== -1 && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline">·</span>
                  <span className="hidden sm:inline">seed {params.seed}</span>
                </>
              )}
              {queueCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E59F3D]">{queueCount} queued</span>
                </>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label
            title="Chain queued videos: use the previous video's last frame as the first frame of the next queued video. Queued items auto-add to Timeline."
            className={`flex h-10 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap select-none ${
              chainQueue
                ? 'border-[#E59F3D]/60 bg-[#E59F3D]/10 text-[#FDE6B8]'
                : 'border-[#2C3342] bg-[#12151B] text-[#9BA3B4] hover:text-[#F1F3F7]'
            }`}
          >
            <input
              type="checkbox"
              checked={chainQueue}
              onChange={(e) => onToggleChainQueue(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#E59F3D] cursor-pointer"
            />
            <span>Chain</span>
          </label>
          <button
            type="button"
            onClick={onReset}
            disabled={isBusy}
            className="flex h-10 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#C4CBD8] transition-colors hover:border-[#414B60] hover:text-[#F1F3F7] disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Reset</span>
          </button>

          {isRunning || isBusy ? (
            <>
              {isRunning && (
                <button
                  type="button"
                  onClick={onStop}
                  className="flex h-10 items-center gap-1.5 rounded-md border border-[#DC2626]/60 bg-[#DC2626]/15 px-3.5 text-xs font-semibold text-[#FCA5A5] transition-colors hover:bg-[#DC2626]/25 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF4444]"
                >
                  <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                  Stop
                </button>
              )}
              <button
                type="button"
                onClick={onEnqueue}
                disabled={!canSubmit}
                className="flex h-10 items-center gap-2 rounded-md bg-[#E59F3D] px-4 text-sm font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0D10]"
              >
                <ListPlus className="h-4 w-4" aria-hidden="true" />
                <span>Add to Queue</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onEnqueue}
                disabled={!canSubmit}
                className="flex h-10 items-center gap-1.5 rounded-md border border-[#313847] bg-[#12151B] px-3.5 text-xs font-semibold text-[#F1F3F7] transition-colors hover:border-[#475066] hover:bg-[#171B23] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
              >
                <ListPlus className="h-4 w-4" aria-hidden="true" />
                <span>Queue</span>
              </button>
              <button
                type="button"
                onClick={onSubmit}
                disabled={!canSubmit}
                className="flex h-10 items-center gap-2 rounded-md bg-[#E59F3D] px-5 text-sm font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0D10]"
              >
                {isBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                )}
                <span>{isBusy ? submitLabel : 'Generate Video'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
