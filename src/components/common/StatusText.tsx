import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  PauseCircle,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { DownloadStatus } from '../../types/turbofetch';

const STATUS_META: Record<
  DownloadStatus,
  { label: string; colorClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  downloading: {
    label: 'Downloading',
    colorClass: 'text-blue-600 dark:text-blue-400',
    Icon: Download,
  },
  probing: {
    label: 'Probing Headers',
    colorClass: 'text-sky-600 dark:text-sky-400',
    Icon: Search,
  },
  verifying: {
    label: 'Verifying SHA-256',
    colorClass: 'text-blue-600 dark:text-blue-400',
    Icon: ShieldCheck,
  },
  queued: {
    label: 'Queued',
    colorClass: 'text-gray-600 dark:text-gray-400',
    Icon: Clock,
  },
  paused: {
    label: 'Paused',
    colorClass: 'text-amber-600 dark:text-amber-400',
    Icon: PauseCircle,
  },
  completed: {
    label: 'Completed',
    colorClass: 'text-emerald-600 dark:text-emerald-400',
    Icon: CheckCircle2,
  },
  failed: {
    label: 'Failed',
    colorClass: 'text-red-600 dark:text-red-400',
    Icon: AlertTriangle,
  },
  cancelled: {
    label: 'Cancelled',
    colorClass: 'text-gray-500 dark:text-gray-400',
    Icon: XCircle,
  },
};

export function StatusText({ status }: { status: DownloadStatus }) {
  const meta = STATUS_META[status] || STATUS_META.queued;
  const Icon = meta.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${meta.colorClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{meta.label}</span>
    </span>
  );
}
