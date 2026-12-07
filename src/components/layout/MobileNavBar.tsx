import React from 'react';
import {
  ArrowDownToLine,
  LayoutDashboard,
  ListOrdered,
  PlusCircle,
  Settings,
} from 'lucide-react';
import type { ScreenId } from '../../types/turbofetch';

interface MobileNavBarProps {
  activeScreen: ScreenId;
  activeCount: number;
  queueCount: number;
  onSelectScreen: (screen: ScreenId) => void;
}

export function MobileNavBar({
  activeScreen,
  activeCount,
  queueCount,
  onSelectScreen,
}: MobileNavBarProps) {
  const items: Array<{
    id: ScreenId;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'dashboard', label: 'Home', Icon: LayoutDashboard },
    { id: 'new-download', label: 'Add', Icon: PlusCircle },
    { id: 'active-downloads', label: 'Active', Icon: ArrowDownToLine, badge: activeCount },
    { id: 'download-queue', label: 'Queue', Icon: ListOrdered, badge: queueCount },
    { id: 'application-settings', label: 'Settings', Icon: Settings },
  ];

  return (
    <nav
      aria-label="Mobile quick navigation"
      className="lg:hidden sticky bottom-0 z-30 bg-[var(--tf-surface)] border-t border-[var(--tf-border)] grid grid-cols-5"
    >
      {items.map(({ id, label, Icon, badge }) => {
        const active = activeScreen === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelectScreen(id)}
            className={`min-h-[54px] flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-medium transition-colors ${
              active
                ? 'text-[var(--tf-accent)]'
                : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
            }`}
          >
            <div className="relative">
              <Icon className="w-4 h-4" />
              {typeof badge === 'number' && badge > 0 && (
                <span className="absolute -top-1.5 -right-2.5 text-[10px] font-mono font-semibold text-[var(--tf-accent)]">
                  {badge}
                </span>
              )}
            </div>
            <span className="truncate">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
