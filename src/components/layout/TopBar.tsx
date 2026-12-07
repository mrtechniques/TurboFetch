import React from 'react';
import { Menu, Plus } from 'lucide-react';
import type { DownloadProfileId, ScreenId } from '../../types/turbofetch';

const SCREEN_TITLES: Record<ScreenId, { section: string; title: string }> = {
  dashboard: { section: 'Overview', title: 'Dashboard' },
  'new-download': { section: 'Transfers', title: 'New Download' },
  'active-downloads': { section: 'Transfers', title: 'Active Downloads' },
  'download-queue': { section: 'Transfers', title: 'Download Queue' },
  'completed-downloads': { section: 'Transfers', title: 'Completed Downloads' },
  'download-history': { section: 'Transfers', title: 'Download History' },
  'download-analytics': { section: 'Telemetry', title: 'Download Analytics' },
  'download-profiles': { section: 'Engine', title: 'Download Profiles' },
  'connection-settings': { section: 'Engine', title: 'Connection Settings' },
  'device-management': { section: 'Fleet', title: 'Device Management' },
  'application-settings': { section: 'System', title: 'Application Settings' },
  about: { section: 'System', title: 'About TurboFetch' },
};

interface TopBarProps {
  activeScreen: ScreenId;
  activeProfile: DownloadProfileId;
  onChangeProfile: (profile: DownloadProfileId) => void;
  onOpenNewDownload: () => void;
  onOpenMobileMenu: () => void;
}

export function TopBar({
  activeScreen,
  activeProfile,
  onChangeProfile,
  onOpenNewDownload,
  onOpenMobileMenu,
}: TopBarProps) {
  const meta = SCREEN_TITLES[activeScreen];

  return (
    <header className="h-16 px-4 sm:px-6 border-b border-[#1E2E4E] bg-[#0B1325] flex items-center justify-between gap-4 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="p-2 -ml-1 text-slate-300 hover:text-white lg:hidden rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-slate-400 hidden sm:inline whitespace-nowrap">{meta.section}</span>
          <span className="text-slate-600 hidden sm:inline" aria-hidden="true">/</span>
          <h1 className="font-display text-base sm:text-lg font-semibold text-slate-100 truncate">
            {meta.title}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <div
          className="hidden md:flex items-center p-1 bg-[#070D1A] border border-[#1E2E4E] rounded-lg"
          role="group"
          aria-label="Active Download Profile"
        >
          <button
            type="button"
            onClick={() => onChangeProfile('max_speed')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeProfile === 'max_speed'
                ? 'bg-[#152544] text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Maximum Speed
          </button>
          <button
            type="button"
            onClick={() => onChangeProfile('balanced')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeProfile === 'balanced'
                ? 'bg-[#152544] text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Balanced
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenNewDownload}
          className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>New Download</span>
        </button>
      </div>
    </header>
  );
}
