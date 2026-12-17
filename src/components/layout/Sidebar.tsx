import React from 'react';
import {
  ArrowDownToLine,
  BarChart3,
  CheckSquare,
  ExternalLink,
  Gauge,
  History,
  Info,
  Laptop,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  Settings,
  Sliders,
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
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  creatorName?: string;
  creatorGithubUrl?: string;
  onSignOut: () => void;
}

function isSafeGithubHref(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname === 'www.github.com')) {
      return u.href;
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}

export function Sidebar({
  activeScreen,
  onSelectScreen,
  activeCount,
  queueCount,
  completedCount,
  wsConnected,
  localEngineReachable,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  creatorName,
  creatorGithubUrl,
  onSignOut,
}: SidebarProps) {
  const safeGithub = isSafeGithubHref(creatorGithubUrl);
  const groups: NavGroup[] = [
    {
      label: 'Transfers',
      items: [
        { id: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
        { id: 'new-download', label: 'New Download', Icon: PlusCircle },
        { id: 'active-downloads', label: 'Active Downloads', Icon: ArrowDownToLine, badge: activeCount },
        { id: 'download-queue', label: 'Download Queue', Icon: ListOrdered, badge: queueCount },
        { id: 'completed-downloads', label: 'Completed', Icon: CheckSquare, badge: completedCount },
        { id: 'download-history', label: 'History', Icon: History },
        { id: 'download-analytics', label: 'Analytics', Icon: BarChart3 },
      ],
    },
    {
      label: 'Engine & Fleet',
      items: [
        { id: 'download-profiles', label: 'Download Profiles', Icon: Gauge },
        { id: 'connection-settings', label: 'Connection Settings', Icon: Sliders },
        { id: 'device-management', label: 'Devices', Icon: Laptop },
      ],
    },
    {
      label: 'System',
      items: [
        { id: 'application-settings', label: 'Settings', Icon: Settings },
        { id: 'about', label: 'About', Icon: Info },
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
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 bg-[var(--tf-surface)] border-r border-[var(--tf-border)] flex flex-col transition-all duration-150 lg:static lg:translate-x-0 ${
          collapsed ? 'w-[72px]' : 'w-64'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div
          className={`h-16 flex items-center ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          } border-b border-[var(--tf-border)] shrink-0`}
        >
          <button
            type="button"
            onClick={() => handleSelect('dashboard')}
            title="TURBOFETCH"
            className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)] rounded-md"
          >
            <div className="w-8 h-8 rounded-lg bg-[var(--tf-accent)] flex items-center justify-center shrink-0">
              <ArrowDownToLine className="w-4 h-4 text-white" />
            </div>
            {!collapsed && (
              <span className="text-base font-bold tracking-tight text-[var(--tf-text)] whitespace-nowrap">
                TURBOFETCH
              </span>
            )}
          </button>

          {!collapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="hidden lg:inline-flex p-1.5 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface-hover)] rounded-md"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onCloseMobile}
            className="p-2 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {collapsed && (
          <div className="hidden lg:flex justify-center py-2 border-b border-[var(--tf-border)]">
            <button
              type="button"
              onClick={onToggleCollapse}
              className="p-1.5 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface-hover)] rounded-md"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5" aria-label="Main navigation">
          {groups.map((group) => (
            <div key={group.label}>
              {!collapsed && (
                <div className="px-2.5 mb-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--tf-text-secondary)]">
                  {group.label}
                </div>
              )}
              <ul className="space-y-0.5">
                {group.items.map(({ id, label, Icon, badge }) => {
                  const isActive = activeScreen === id;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => handleSelect(id)}
                        title={collapsed ? label : undefined}
                        aria-label={label}
                        className={`w-full flex items-center ${
                          collapsed ? 'justify-center px-2' : 'justify-between px-2.5'
                        } gap-2.5 py-2 rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)] ${
                          isActive
                            ? 'bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)]'
                            : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface-hover)]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-[var(--tf-accent)]' : 'text-[var(--tf-text-secondary)]'
                            }`}
                          />
                          {!collapsed && <span className="truncate whitespace-nowrap">{label}</span>}
                        </span>
                        {!collapsed && typeof badge === 'number' && badge > 0 && (
                          <span className="font-mono tabular-nums text-xs text-[var(--tf-text-secondary)] shrink-0">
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

        <div className="px-3 py-3 border-t border-[var(--tf-border)] text-xs space-y-2 bg-[var(--tf-bg-secondary)]">
          {!collapsed && (
            <>
              <div className="flex items-center justify-between text-[var(--tf-text-secondary)] px-1">
                <span>Server Sync</span>
                <span
                  className={`font-mono ${
                    wsConnected ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {wsConnected ? 'Connected' : 'Reconnecting'}
                </span>
              </div>
              <div className="flex items-center justify-between text-[var(--tf-text-secondary)] px-1">
                <span>Local Engine</span>
                <span
                  className={`font-mono ${
                    localEngineReachable ? 'text-[var(--tf-accent)]' : 'text-[var(--tf-text-secondary)]'
                  }`}
                >
                  {localEngineReachable ? 'Ready' : 'Standby'}
                </span>
              </div>

              <div className="pt-1.5 border-t border-[var(--tf-border)] flex items-center justify-between gap-2 px-1">
                <div className="min-w-0">
                  <div className="text-[11px] text-[var(--tf-text-secondary)] truncate">
                    Built by <span className="font-medium text-[var(--tf-text)]">{creatorName || 'Shajith'}</span>
                  </div>
                  {safeGithub ? (
                    <a
                      href={safeGithub}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--tf-accent)] hover:text-[var(--tf-accent-hover)]"
                    >
                      <span>GitHub</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSelect('about')}
                      className="text-[11px] text-[var(--tf-accent)] hover:text-[var(--tf-accent-hover)]"
                    >
                      Link GitHub
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  title="Sign out"
                  aria-label="Sign out"
                  className="p-1.5 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400 hover:bg-[var(--tf-surface-hover)] rounded-md"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}
          {collapsed && (
            <button
              type="button"
              onClick={onSignOut}
              title="Sign out"
              aria-label="Sign out"
              className="w-full flex justify-center p-1.5 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400 hover:bg-[var(--tf-surface-hover)] rounded-md"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
