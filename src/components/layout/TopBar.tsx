import React from 'react';
import { LogOut, Menu, Monitor, Moon, Plus, Sun } from 'lucide-react';
import { useTheme } from '../../theme/ThemeProvider';
import type { DownloadProfileId, ScreenId, ThemeMode } from '../../types/turbofetch';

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
  'bandwidth-control': { section: 'Engine', title: 'Bandwidth Control' },
  'file-organization': { section: 'Engine', title: 'File Organization' },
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
  onLockSession?: () => void;
}

const THEME_OPTIONS: Array<{ mode: ThemeMode; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { mode: 'light', label: 'Light', Icon: Sun },
  { mode: 'dark', label: 'Dark', Icon: Moon },
  { mode: 'system', label: 'System', Icon: Monitor },
];

export function TopBar({
  activeScreen,
  activeProfile,
  onChangeProfile,
  onOpenNewDownload,
  onOpenMobileMenu,
  onLockSession,
}: TopBarProps) {
  const meta = SCREEN_TITLES[activeScreen];
  const { mode, setMode, cycleMode } = useTheme();
  const currentTheme = THEME_OPTIONS.find((t) => t.mode === mode) || THEME_OPTIONS[0];
  const CurrentThemeIcon = currentTheme.Icon;

  return (
    <header className="h-16 px-4 sm:px-6 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-3 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="p-2 -ml-1 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] lg:hidden rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)]"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-[var(--tf-text-secondary)] hidden sm:inline whitespace-nowrap">
            {meta.section}
          </span>
          <span className="text-[var(--tf-border)] hidden sm:inline" aria-hidden="true">
            /
          </span>
          <h1 className="text-base sm:text-lg font-semibold text-[var(--tf-text)] truncate">
            {meta.title}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        {/* Profile Toggle */}
        <div
          className="hidden md:flex items-center p-1 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg"
          role="group"
          aria-label="Active Download Profile"
        >
          <button
            type="button"
            onClick={() => onChangeProfile('max_speed')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeProfile === 'max_speed'
                ? 'bg-[var(--tf-surface)] text-[var(--tf-accent-text)] shadow-xs border border-[var(--tf-border)]'
                : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] border border-transparent'
            }`}
          >
            Maximum Speed
          </button>
          <button
            type="button"
            onClick={() => onChangeProfile('balanced')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeProfile === 'balanced'
                ? 'bg-[var(--tf-surface)] text-[var(--tf-accent-text)] shadow-xs border border-[var(--tf-border)]'
                : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] border border-transparent'
            }`}
          >
            Balanced
          </button>
        </div>

        {/* Desktop 3-way Theme Selector */}
        <div
          className="hidden sm:flex items-center p-1 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg"
          role="group"
          aria-label="Theme Mode"
        >
          {THEME_OPTIONS.map(({ mode: itemMode, label, Icon }) => {
            const active = mode === itemMode;
            return (
              <button
                key={itemMode}
                type="button"
                onClick={() => setMode(itemMode)}
                title={`${label} theme`}
                aria-label={`${label} theme`}
                aria-pressed={active}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--tf-surface)] text-[var(--tf-text)] shadow-xs border border-[var(--tf-border)]'
                    : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Mobile Quick Theme Cycle */}
        <button
          type="button"
          onClick={cycleMode}
          className="sm:hidden p-2 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] text-[var(--tf-text)] rounded-lg"
          title={`Theme: ${currentTheme.label} (tap to switch)`}
          aria-label={`Switch theme, current ${currentTheme.label}`}
        >
          <CurrentThemeIcon className="w-4 h-4" />
        </button>

        {onLockSession && (
          <button
            type="button"
            onClick={onLockSession}
            title="Lock operator session"
            aria-label="Lock operator session"
            className="p-2 bg-[var(--tf-bg-secondary)] hover:bg-[var(--tf-surface-hover)] border border-[var(--tf-border)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenNewDownload}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)]"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">New Download</span>
          <span className="sm:hidden">Add</span>
        </button>
      </div>
    </header>
  );
}
