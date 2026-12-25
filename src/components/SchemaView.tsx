import { useMemo, useState } from 'react';
import { Check, Copy, PlugZap, RefreshCw } from 'lucide-react';
import type { ConnectionInfo, GenerationMedia, GenerationParams } from '../types';
import { API_ENDPOINT_SPECS, PRUNA_MODELS } from '../lib/gradioConfig';
import { buildCurlSnippet } from '../lib/gradioClient';
import { buildPrunaCurlSnippet, resolvePrunaModel } from '../lib/prunaClient';

interface SchemaViewProps {
  connection: ConnectionInfo;
  params: GenerationParams;
  media: GenerationMedia;
  onTestConnection: () => void;
  onOpenEndpointModal: () => void;
}

const PRUNA_ROUTES = [
  {
    path: 'POST /v1/files',
    summary: 'Upload start/end keyframes, character reference images, and voice audio clips.',
    details: 'Multipart form field content=@file with header apikey: <PRUNA_API_KEY>. Returns urls.get.',
  },
  {
    path: 'POST /v1/predictions',
    summary: 'Create an H3 generation prediction for p-video-2-pro or p-video-2-pro-reference.',
    details: 'Headers: apikey + Model (<model>). Body: { input: { prompt, duration, resolution, aspect_ratio, mode, prompt_upsampler: "off", image, first_frame_image, last_frame_image, audio } }. Note: refs/voices auto-route to p-video-2-pro-reference; setting first_frame_image or last_frame_image triggers Pruna turbo upsampler.',
  },
  {
    path: 'GET /v1/predictions/status/{id}',
    summary: 'Poll generation status until succeeded or failed.',
    details: 'Returns status ("starting" | "processing" | "succeeded" | "failed") and generation_url on completion.',
  },
  {
    path: 'GET /v1/predictions/delivery/...',
    summary: 'Download completed MP4 output (proxied through /api/pruna/delivery and pulled into /videos).',
    details: 'Requires server PRUNA_API_KEY header; server automatically archives completed clips to /videos.',
  },
] as const;

export function SchemaView({
  connection,
  params,
  media,
  onTestConnection,
  onOpenEndpointModal,
}: SchemaViewProps) {
  const [selectedPath, setSelectedPath] = useState<string>('/start_generation');
  const [copiedCurl, setCopiedCurl] = useState(false);

  const isPruna = connection.provider === 'pruna';
  const resolvedPrunaModel = resolvePrunaModel(connection.prunaModel, media);

  const selectedSpec = useMemo(
    () => API_ENDPOINT_SPECS.find((s) => s.path === selectedPath) ?? API_ENDPOINT_SPECS[0],
    [selectedPath]
  );

  const curlSnippet = useMemo(
    () =>
      isPruna
        ? buildPrunaCurlSnippet(params, media, connection.prunaModel)
        : buildCurlSnippet(connection.baseUrl, params),
    [isPruna, params, media, connection.prunaModel, connection.baseUrl]
  );

  const handleCopyCurl = async () => {
    try {
      await navigator.clipboard.writeText(curlSnippet);
      setCopiedCurl(true);
      window.setTimeout(() => setCopiedCurl(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222732] pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F1F3F7]">
            {isPruna ? 'Pruna AI API Schema' : 'Gradio API Schema'}
          </h1>
          <p className="mt-1 text-sm text-[#9BA3B4]">
            {isPruna
              ? 'Server-proxied integration for api.pruna.ai (p-video-2-pro / p-video-2-pro-reference).'
              : 'Live specification for the MiniMax H3 Turbo Gradio 5.29.0 backend.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTestConnection}
            disabled={connection.status === 'checking'}
            className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3342] bg-[#12151B] px-3 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#414B60] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${connection.status === 'checking' ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isPruna ? 'Check api.pruna.ai' : 'Probe /gradio_api/info'}
          </button>
          <button
            type="button"
            onClick={onOpenEndpointModal}
            className="flex h-9 items-center gap-1.5 rounded-md bg-[#E59F3D] px-3.5 text-xs font-semibold text-[#0B0D10] transition-colors hover:bg-[#F0AF52] whitespace-nowrap"
          >
            <PlugZap className="h-3.5 w-3.5" aria-hidden="true" />
            Change endpoint
          </button>
        </div>
      </div>

      {/* Live Endpoint Summary Row */}
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-md border border-[#222732] bg-[#222732] sm:grid-cols-4">
        <div className="bg-[#12151B] p-4">
          <p className="text-xs text-[#6E7789]">Server origin</p>
          <p className="mt-1 truncate font-mono text-xs text-[#F1F3F7]" title={connection.baseUrl}>
            {connection.baseUrl}
          </p>
        </div>
        <div className="bg-[#12151B] p-4">
          <p className="text-xs text-[#6E7789]">Reachability</p>
          <p
            className={`mt-1 font-mono text-xs font-medium ${
              connection.status === 'connected'
                ? 'text-[#22C55E]'
                : connection.status === 'error'
                  ? 'text-[#EF4444]'
                  : 'text-[#9BA3B4]'
            }`}
          >
            {connection.status === 'connected'
              ? `Connected (${connection.latencyMs ?? 0} ms)`
              : connection.status === 'checking'
                ? 'Checking...'
                : connection.status === 'error'
                  ? 'Unreachable'
                  : 'Not checked'}
          </p>
        </div>
        <div className="bg-[#12151B] p-4">
          <p className="text-xs text-[#6E7789]">{isPruna ? 'Active model' : 'API prefix'}</p>
          <p className="mt-1 font-mono text-xs text-[#F1F3F7]">
            {isPruna
              ? connection.prunaModel === 'auto'
                ? `auto -> ${resolvedPrunaModel}`
                : connection.prunaModel
              : '/gradio_api'}
          </p>
        </div>
        <div className="bg-[#12151B] p-4">
          <p className="text-xs text-[#6E7789]">{isPruna ? 'Server proxy' : 'Named endpoints'}</p>
          <p className="mt-1 font-mono text-xs tabular-nums text-[#F1F3F7]">
            {isPruna
              ? '/api/pruna/*'
              : `${connection.endpointCount ?? API_ENDPOINT_SPECS.length} discovered`}
          </p>
        </div>
      </div>

      {isPruna ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-md border border-[#222732] bg-[#12151B] divide-y divide-[#1D222D]">
              <div className="px-4 py-3 text-xs font-medium text-[#6E7789]">Pruna AI Endpoints</div>
              {PRUNA_ROUTES.map((route) => (
                <div key={route.path} className="p-4 space-y-1">
                  <p className="font-mono text-xs font-semibold text-[#E59F3D]">{route.path}</p>
                  <p className="text-xs text-[#F1F3F7] leading-relaxed">{route.summary}</p>
                  <p className="font-mono text-[11px] text-[#6E7789] leading-relaxed">
                    {route.details}
                  </p>
                </div>
              ))}
            </div>

            <div className="rounded-md border border-[#222732] bg-[#12151B] p-4 space-y-2">
              <p className="text-xs font-semibold text-[#F1F3F7]">Supported Models</p>
              <div className="space-y-2">
                {PRUNA_MODELS.map((m) => (
                  <div key={m.value} className="text-xs">
                    <span className="font-mono text-[#E59F3D]">{m.value}</span>
                    <span className="text-[#9BA3B4]"> — {m.description}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-md border border-[#222732] bg-[#12151B]">
              <div className="flex items-center justify-between gap-3 border-b border-[#222732] px-4 py-3">
                <div>
                  <h3 className="text-xs font-semibold text-[#F1F3F7]">
                    cURL Snippet (synced to your Compose settings)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCurl}
                  className="flex h-8 items-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs font-medium text-[#C4CBD8] hover:border-[#414B60] hover:text-[#F1F3F7] whitespace-nowrap"
                >
                  {copiedCurl ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy cURL
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-96 overflow-auto bg-[#07080A] p-4 font-mono text-[11px] leading-relaxed text-[#C4CBD8]">
                {curlSnippet}
              </pre>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-4 rounded-md border border-[#222732] bg-[#12151B] divide-y divide-[#1D222D]">
            <div className="px-4 py-3 text-xs font-medium text-[#6E7789]">Endpoints</div>
            {API_ENDPOINT_SPECS.map((ep) => {
              const active = ep.path === selectedSpec.path;
              return (
                <button
                  key={ep.path}
                  type="button"
                  onClick={() => setSelectedPath(ep.path)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                    active ? 'bg-[#1A202B] text-[#F1F3F7]' : 'text-[#C4CBD8] hover:bg-[#161B24]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-medium truncate">
                      <span className={active ? 'text-[#E59F3D]' : ''}>{ep.path}</span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#6E7789] truncate">
                      fn_index {ep.fnIndex} · {ep.paramsCount} inputs
                    </p>
                  </div>
                </button>
              );
            })}
            <div className="px-4 py-3 space-y-1.5 text-[11px] text-[#6E7789]">
              <p className="font-medium text-[#9BA3B4]">File &amp; direct routes</p>
              <p className="font-mono">POST /gradio_api/upload</p>
              <p className="font-mono">GET /gradio_api/file=&lt;path&gt;</p>
              <p className="font-mono text-[#E59F3D]/90">GET /aiq_progress</p>
              <p className="font-mono text-[#E59F3D]/90">GET /aiq_video</p>
            </div>
          </div>

          <div className="lg:col-span-8 space-y-5">
            <div className="rounded-md border border-[#222732] bg-[#12151B]">
              <div className="border-b border-[#222732] p-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-mono text-base font-semibold text-[#F1F3F7]">
                    {selectedSpec.path}
                  </h2>
                  <span className="font-mono text-xs tabular-nums text-[#6E7789]">
                    {selectedSpec.method} · fn_index={selectedSpec.fnIndex}
                  </span>
                </div>
                <p className="text-sm text-[#9BA3B4] leading-relaxed">{selectedSpec.description}</p>
                <p className="text-xs text-[#6E7789]">
                  Returns:{' '}
                  <span className="font-mono text-[#C4CBD8]">
                    [{selectedSpec.returns.join(', ')}]
                  </span>
                </p>
              </div>

              {selectedSpec.parameters.length === 0 ? (
                <div className="p-5 text-xs text-[#6E7789]">
                  This endpoint takes an empty array:{' '}
                  <span className="font-mono text-[#C4CBD8]">{`"data": []`}</span>.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[600px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#222732] text-xs font-medium text-[#6E7789]">
                        <th className="py-2.5 pl-5 pr-3 text-right w-14">Index</th>
                        <th className="py-2.5 px-3">Label</th>
                        <th className="py-2.5 px-3">Type</th>
                        <th className="py-2.5 pl-3 pr-5">Default</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1D222D] text-xs">
                      {selectedSpec.parameters.map((p) => (
                        <tr key={p.index} className="hover:bg-[#171B23]">
                          <td className="py-2 pl-5 pr-3 text-right font-mono tabular-nums text-[#6E7789]">
                            {p.index}
                          </td>
                          <td className="py-2 px-3 text-[#F1F3F7]">
                            <span>{p.label}</span>
                            {p.notes && (
                              <span className="block text-[11px] text-[#6E7789]">{p.notes}</span>
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono text-[#E59F3D]">{p.type}</td>
                          <td className="py-2 pl-3 pr-5 font-mono text-[#9BA3B4]">
                            {p.defaultValue}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Live cURL Generator */}
            <div className="rounded-md border border-[#222732] bg-[#12151B]">
              <div className="flex items-center justify-between gap-3 border-b border-[#222732] px-4 py-3">
                <div>
                  <h3 className="text-xs font-semibold text-[#F1F3F7]">
                    cURL Snippet (synced to your Compose settings)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCurl}
                  className="flex h-8 items-center gap-1.5 rounded-sm border border-[#2C3342] bg-[#0B0D10] px-2.5 text-xs font-medium text-[#C4CBD8] hover:border-[#414B60] hover:text-[#F1F3F7] whitespace-nowrap"
                >
                  {copiedCurl ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy cURL
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-72 overflow-auto bg-[#07080A] p-4 font-mono text-[11px] leading-relaxed text-[#C4CBD8]">
                {curlSnippet}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
