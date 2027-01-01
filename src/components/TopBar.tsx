import { Plug, PlugZap } from 'lucide-react';
import type { ActiveTab, ConnectionInfo } from '../types';

interface TopBarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  connection: ConnectionInfo;
  isRunning: boolean;
  queueCount: number;
  charactersCount: number;
  setsCount: number;
  libraryCount: number;
  timelineCount: number;
  onOpenEndpointModal: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'compose', label: 'Compose' },
  { id: 'monitor', label: 'Monitor' },
  { id: 'characters', label: 'Characters' },
  { id: 'sets', label: 'References' },
  { id: 'library', label: 'Library' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'schema', label: 'API Schema' },
];

export function TopBar({
  activeTab,
  onTabChange,
  connection,
  isRunning,
  queueCount,
  charactersCount,
  setsCount,
  libraryCount,
  timelineCount,
  onOpenEndpointModal,
}: TopBarProps) {
  const isConnected = connection.status === 'connected';
  const isError = connection.status === 'error';

  return (
    <header className="sticky top-0 z-30 border-b border-[#222732] bg-[#0B0D10]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-8 px-4 sm:px-6">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => onTabChange('compose')}
          className="font-display text-lg font-bold tracking-tight text-[#F1F3F7] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] rounded-sm"
        >
          H3 Studio
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto no-scrollbar" aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            const showCount =
              (item.id === 'library' && libraryCount > 0) ||
              (item.id === 'timeline' && timelineCount > 0) ||
              (item.id === 'characters' && charactersCount > 0) ||
              (item.id === 'sets' && setsCount > 0) ||
              (item.id === 'monitor' && queueCount > 0);
            const countVal =
              item.id === 'monitor'
                ? queueCount
                : item.id === 'characters'
                  ? charactersCount
                  : item.id === 'sets'
                    ? setsCount
                    : item.id === 'timeline'
                      ? timelineCount
                      : libraryCount;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`relative flex h-14 items-center gap-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D] focus-visible:ring-inset ${
                  active ? 'text-[#F1F3F7]' : 'text-[#9BA3B4] hover:text-[#F1F3F7]'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                <span>{item.label}</span>
                {showCount && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      item.id === 'monitor' ? 'text-[#E59F3D]' : 'text-[#6E7789]'
                    }`}
                  >
                    {countVal}
                  </span>
                )}
                {item.id === 'monitor' && isRunning && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[#E59F3D] animate-pulse"
                    aria-label="Job active"
                  />
                )}
                {active && (
                  <span
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E59F3D]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action button */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenEndpointModal}
            className="flex h-9 items-center gap-2 rounded-md border border-[#313847] bg-[#12151B] px-3.5 text-xs font-medium text-[#F1F3F7] transition-colors hover:border-[#475066] hover:bg-[#171B23] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59F3D]"
            title={
              connection.provider === 'pruna'
                ? `Pruna AI · ${connection.prunaModel} (${connection.baseUrl})`
                : connection.baseUrl
            }
          >
            {isConnected ? (
              <PlugZap className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
            ) : (
              <Plug
                className={`h-3.5 w-3.5 ${isError ? 'text-[#EF4444]' : 'text-[#9BA3B4]'}`}
                aria-hidden="true"
              />
            )}
            <span>
              {connection.status === 'checking'
                ? 'Checking'
                : connection.provider === 'pruna'
                  ? isConnected
                    ? 'Pruna AI'
                    : isError
                      ? 'Pruna Offline'
                      : 'Pruna AI'
                  : isConnected
                    ? 'Connected'
                    : isError
                      ? 'Offline'
                      : 'Endpoint'}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
