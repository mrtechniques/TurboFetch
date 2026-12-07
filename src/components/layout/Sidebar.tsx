import React from 'react';
import {
  LayoutDashboard,
  PlusCircle,
  ArrowDownToLine,
  ListOrdered,
  CheckSquare,
  History,
  BarChart3,
  Sliders,
  Gauge,
  Laptop,
  Settings,
  Info,
  X,
} from 'lucide-react';
import type { ScreenId } from '../../types/turbofetch';

interface NavGroup {
  label: string;
  items: Array<{
    id: ScreenId;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }>;
}

interface SidebarProps {
  activeScreen: ScreenId;
  onSelectScreen: (screen: ScreenId) => void;
  activeCount: number;
  queueCount: number;
  completedCount: number;
  wsConnected: boolean;
  localEngineReachable: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeScreen,
  onSelectScreen,
  activeCount,
  queueCount,
  completedCount,
  wsConnected,
  localEngineReachable,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const groups: NavGroup[] = [
    {
      label: 'Transfers',
      items: [
        { id: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
        { id: 'new-download', label: 'New Download', Icon: PlusCircle },
        { id: 'active-downloads', label: 'Active Downloads', Icon: ArrowDownToLine, badge: activeCount },
        { id: 'download-queue', label: 'Download Queue', Icon: ListOrdered, badge: queueCount },
        { id: 'completed-downloads', label: 'Completed Downloads', Icon: CheckSquare, badge: completedCount },
        { id: 'download-history', label: 'Download History', Icon: History },
        { id: 'download-analytics', label: 'Download Analytics', Icon: BarChart3 },
      ],
    },
    {
      label: 'Engine & Fleet',
      items: [
        { id: 'download-profiles', label: 'Download Profiles', Icon: Gauge },
        { id: 'connection-settings', label: 'Connection Settings', Icon: Sliders },
        { id: 'device-management', label: 'Device Management', Icon: Laptop },
      ],
    },
    {
      label: 'System',
      items: [
        { id: 'application-settings', label: 'Application Settings', Icon: Settings },
        { id: 'about', label: 'About TurboFetch', Icon: Info },
      ],
    },
  ];

  const handleSelect = (id: ScreenId) => {
    onSelectScreen(id);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#0B1325] border-r border-[#1E2E4E] flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#1E2E4E]">
          <button
            type="button"
            onClick={() => handleSelect('dashboard')}
            className="flex items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-md"
          >
            <svg
              width="28"
              height="28"
              viewBox="0 0 28 28"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect width="28" height="28" rx="6" fill="#0F1F3D" stroke="#22D3EE" strokeWidth="1.25" />
              <path
                d="M7 9.5H21M14 9.5V20M14 20L9.5 15.5M14 20L18.5 15.5"
                stroke="#22D3EE"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="font-display text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap">
              TURBOFETCH
            </span>
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            className="p-2 text-slate-400 hover:text-slate-100 lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Main navigation">
          {groups.map((group) => (
            <div key={group.label}>
              <div className="px-3 mb-2 text-xs font-medium text-slate-400">{group.label}</div>
              <ul className="space-y-0.5">
                {group.items.map(({ id, label, Icon, badge }) => {
                  const isActive = activeScreen === id;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => handleSelect(id)}
                        className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                          isActive
                            ? 'bg-[#152544] text-cyan-300 border border-cyan-500/30'
                            : 'text-slate-300 hover:text-slate-100 hover:bg-[#101A30] border border-transparent'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-cyan-400' : 'text-slate-400'}`} />
                          <span className="truncate whitespace-nowrap">{label}</span>
                        </span>
                        {typeof badge === 'number' && badge > 0 && (
                          <span className="font-mono tabular-nums text-xs text-slate-400 shrink-0">
                            {badge}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="px-4 py-3.5 border-t border-[#1E2E4E] text-xs space-y-1.5 bg-[#091020]">
          <div className="flex items-center justify-between text-slate-400">
            <span>Control Plane Sync</span>
            <span className={`font-mono ${wsConnected ? 'text-emerald-400' : 'text-amber-400'}`}>
              {wsConnected ? 'WebSocket Live' : 'Reconnecting'}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-400">
            <span>Local Python Engine</span>
            <span className={`font-mono ${localEngineReachable ? 'text-cyan-400' : 'text-slate-400'}`}>
              {localEngineReachable ? 'Connected' : 'Not Detected'}
            </span>
          </div>
        </div>
      </aside>
    </>
  );
}
