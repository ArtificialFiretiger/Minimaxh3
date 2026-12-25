import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import type { ApiProvider, ConnectionInfo, PrunaModelChoice } from '../types';
import {
  DEFAULT_ENDPOINT_URL,
  PRUNA_ENDPOINT_URL,
  PRUNA_MODELS,
} from '../lib/gradioConfig';
import { checkConnection, normalizeBaseUrl } from '../lib/gradioClient';
import { checkPrunaConnection } from '../lib/prunaClient';

interface EndpointModalProps {
  open: boolean;
  connection: ConnectionInfo;
  prunaDebug: boolean;
  onTogglePrunaDebug: (enabled: boolean) => void;
  onDebugLog?: (message: string) => void;
  onClose: () => void;
  onSaveEndpoint: (config: {
    provider: ApiProvider;
    baseUrl: string;
    prunaModel: PrunaModelChoice;
  }) => void;
}

export function EndpointModal({
  open,
  connection,
  prunaDebug,
  onTogglePrunaDebug,
  onDebugLog,
  onClose,
  onSaveEndpoint,
}: EndpointModalProps) {
  const [draftProvider, setDraftProvider] = useState<ApiProvider>(connection.provider);
  const [draftUrl, setDraftUrl] = useState(
    connection.provider === 'gradio' ? connection.baseUrl : DEFAULT_ENDPOINT_URL
  );
  const [draftPrunaModel, setDraftPrunaModel] = useState<PrunaModelChoice>(connection.prunaModel);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setDraftProvider(connection.provider);
      setDraftUrl(
        connection.provider === 'gradio'
          ? connection.baseUrl || DEFAULT_ENDPOINT_URL
          : DEFAULT_ENDPOINT_URL
      );
      setDraftPrunaModel(connection.prunaModel || 'auto');
      setTestResult(null);
    }
  }, [open, connection.provider, connection.baseUrl, connection.prunaModel]);

  if (!open) return null;

  const selectedModelMeta =
    PRUNA_MODELS.find((m) => m.value === draftPrunaModel) ?? PRUNA_MODELS[0];

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      if (draftProvider === 'pruna') {
        const res = await checkPrunaConnection({
          debug: prunaDebug,
          onDebugLog,
        });
        setTestResult({
          ok: true,
          message: `Connected to Pruna AI (api.pruna.ai) in ${res.latencyMs} ms · Server API key verified.`,
        });
      } else {
        const clean = normalizeBaseUrl(draftUrl);
        if (!clean) {
          setTestResult({ ok: false, message: 'Enter a valid http(s) URL.' });
          return;
        }
        const info = await checkConnection(clean);
        setTestResult({
          ok: true,
          message: `Connected in ${info.latencyMs} ms · ${info.endpointCount} Gradio endpoints discovered.`,
        });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to reach endpoint.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (draftProvider === 'pruna') {
      onSaveEndpoint({
        provider: 'pruna',
        baseUrl: PRUNA_ENDPOINT_URL,
        prunaModel: draftPrunaModel,
      });
      onClose();
      return;
    }

    const clean = normalizeBaseUrl(draftUrl);
    if (!clean) return;
    onSaveEndpoint({
      provider: 'gradio',
      baseUrl: clean,
      prunaModel: draftPrunaModel,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="endpoint-dialog-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-md border border-[#313847] bg-[#12151B] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#222732] px-5 py-4">
          <h2 id="endpoint-dialog-title" className="font-display text-lg font-semibold text-[#F1F3F7]">
            API Endpoint
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-sm p-1 text-[#9BA3B4] hover:text-[#F1F3F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4">
          {/* Provider Switcher */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-[#C4CBD8]">API Provider</span>
            <div className="grid grid-cols-2 gap-2 rounded-md border border-[#222732] bg-[#0B0D10] p-1">
              <button
                type="button"
                onClick={() => {
                  setDraftProvider('gradio');
                  setTestResult(null);
                }}
                className={`rounded-sm px-3 py-2 text-left transition-colors ${
                  draftProvider === 'gradio'
                    ? 'bg-[#1D2330] text-[#F1F3F7] ring-1 ring-[#E59F3D]/60'
                    : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
                }`}
              >
                <span className="block text-xs font-semibold">Gradio / Kaggle H3</span>
                <span className="block text-[10px] text-[#6E7789]">Cloudflare tunnel URL</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDraftProvider('pruna');
                  setTestResult(null);
                }}
                className={`rounded-sm px-3 py-2 text-left transition-colors ${
                  draftProvider === 'pruna'
                    ? 'bg-[#1D2330] text-[#F1F3F7] ring-1 ring-[#E59F3D]/60'
                    : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
                }`}
              >
                <span className="block text-xs font-semibold">Pruna AI</span>
                <span className="block font-mono text-[10px] text-[#6E7789]">api.pruna.ai</span>
              </button>
            </div>
          </div>

          {draftProvider === 'gradio' ? (
            <div className="space-y-1.5">
              <label htmlFor="endpoint-url-input" className="block text-xs font-medium text-[#C4CBD8]">
                Gradio server base URL
              </label>
              <input
                id="endpoint-url-input"
                type="url"
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                placeholder={DEFAULT_ENDPOINT_URL}
                className="h-10 w-full rounded-md border border-[#2C3342] bg-[#0B0D10] px-3 font-mono text-xs text-[#F1F3F7] placeholder:text-[#555E70] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
              />
              <p className="text-[11px] text-[#6E7789]">
                Query parameters like <span className="font-mono">?view=api</span> are stripped automatically.
                Update this if your Cloudflare tunnel restarts with a new URL.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#C4CBD8]">Pruna API endpoint</label>
                <div className="flex h-10 items-center justify-between rounded-md border border-[#222732] bg-[#0B0D10] px-3 font-mono text-xs text-[#C4CBD8]">
                  <span>{PRUNA_ENDPOINT_URL}</span>
                  <span className="text-[10px] uppercase tracking-wider text-[#6E7789]">
                    Server proxy
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="pruna-model-select" className="block text-xs font-medium text-[#C4CBD8]">
                  Pruna model
                </label>
                <select
                  id="pruna-model-select"
                  value={draftPrunaModel}
                  onChange={(e) => setDraftPrunaModel(e.target.value as PrunaModelChoice)}
                  className="h-10 w-full rounded-md border border-[#2C3342] bg-[#0B0D10] px-3 text-xs text-[#F1F3F7] focus:border-[#E59F3D] focus:outline-none focus:ring-1 focus:ring-[#E59F3D]"
                >
                  {PRUNA_MODELS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#6E7789] leading-relaxed">
                  {selectedModelMeta.description}
                </p>
              </div>

              <label className="flex items-start gap-2.5 rounded-md border border-[#222732] bg-[#0B0D10] px-3 py-2.5 cursor-pointer select-none hover:border-[#313847]">
                <input
                  type="checkbox"
                  checked={prunaDebug}
                  onChange={(e) => onTogglePrunaDebug(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded-sm border border-[#3B4457] bg-[#12151B] accent-[#E59F3D] cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E59F3D]"
                />
                <span className="text-xs leading-relaxed">
                  <span className="block font-medium text-[#F1F3F7]">Debug mode (log cURL, dry run)</span>
                  <span className="block text-[11px] text-[#6E7789]">
                    Logs every Pruna request as a copy-pasteable cURL command in the Event Log and <strong className="font-semibold text-[#C4CBD8]">skips sending the final prediction request</strong> (uploads still run so real file URLs appear). The server API key is always redacted as <span className="font-mono text-[#9BA3B4]">$PRUNA_API_KEY</span>.
                  </span>
                </span>
              </label>

              <div className="flex items-start gap-2 rounded-md border border-[#222732] bg-[#0B0D10] px-3 py-2.5 text-[11px] text-[#9BA3B4]">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#E59F3D]" aria-hidden="true" />
                <span className="leading-relaxed">
                  Authentication uses the server-side <span className="font-mono text-[#F1F3F7]">PRUNA_API_KEY</span>{' '}
                  environment variable in <span className="font-mono">.env</span>. All uploads, jobs, and video
                  streams stay routed through the server.
                </span>
              </div>
            </div>
          )}

          {testResult && (
            <div
              className={`flex items-start gap-2 rounded-md border px-3 py-2.5 text-xs ${
                testResult.ok
                  ? 'border-[#22C55E]/35 bg-[#22C55E]/10 text-[#86EFAC]'
                  : 'border-[#EF4444]/35 bg-[#EF4444]/10 text-[#FCA5A5]'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span className="leading-relaxed">{testResult.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#222732]">
            {draftProvider === 'gradio' ? (
              <button
                type="button"
                onClick={() => {
                  setDraftUrl(DEFAULT_ENDPOINT_URL);
                  setTestResult(null);
                }}
                className="text-xs text-[#9BA3B4] hover:text-[#F1F3F7] transition-colors"
              >
                Reset default
              </button>
            ) : (
              <span className="text-[11px] text-[#6E7789]">
                Supports H3 Pro text, frames, refs &amp; voices
              </span>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="flex h-9 items-center gap-1.5 rounded-md border border-[#313847] bg-[#0B0D10] px-3.5 text-xs font-medium text-[#F1F3F7] hover:border-[#475066] disabled:opacity-50 whitespace-nowrap"
              >
                {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                Test connection
              </button>
              <button
                type="submit"
                className="h-9 rounded-md bg-[#E59F3D] px-4 text-xs font-semibold text-[#0B0D10] hover:bg-[#F0AF52] whitespace-nowrap"
              >
                Save &amp; Connect
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
