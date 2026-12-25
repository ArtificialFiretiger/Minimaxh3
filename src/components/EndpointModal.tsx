import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, X, AlertCircle } from 'lucide-react';
import type { ConnectionInfo } from '../types';
import { DEFAULT_ENDPOINT_URL } from '../lib/gradioConfig';
import { checkConnection, normalizeBaseUrl } from '../lib/gradioClient';

interface EndpointModalProps {
  open: boolean;
  connection: ConnectionInfo;
  onClose: () => void;
  onSaveUrl: (url: string) => void;
}

export function EndpointModal({ open, connection, onClose, onSaveUrl }: EndpointModalProps) {
  const [draftUrl, setDraftUrl] = useState(connection.baseUrl);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setDraftUrl(connection.baseUrl);
      setTestResult(null);
    }
  }, [open, connection.baseUrl]);

  if (!open) return null;

  const handleTest = async () => {
    const clean = normalizeBaseUrl(draftUrl);
    if (!clean) {
      setTestResult({ ok: false, message: 'Enter a valid http(s) URL.' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const info = await checkConnection(clean);
      setTestResult({
        ok: true,
        message: `Connected in ${info.latencyMs} ms · ${info.endpointCount} endpoints discovered.`,
      });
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
    const clean = normalizeBaseUrl(draftUrl);
    if (!clean) return;
    onSaveUrl(clean);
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
            Gradio Endpoint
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
          <div className="space-y-1.5">
            <label htmlFor="endpoint-url-input" className="block text-xs font-medium text-[#C4CBD8]">
              Server base URL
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
