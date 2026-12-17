import React from 'react';
import { ClipboardCheck, Download, Globe, SlidersHorizontal, X } from 'lucide-react';

export interface CapturedLinkOffer {
  url: string;
  source: 'clipboard' | 'browser_drop' | 'browser_handoff';
}

interface ClipboardCaptureBannerProps {
  offer: CapturedLinkOffer;
  busy: boolean;
  onDownloadNow: (url: string) => void;
  onConfigure: (url: string) => void;
  onDismiss: (url: string) => void;
}

export function ClipboardCaptureBanner({
  offer,
  busy,
  onDownloadNow,
  onConfigure,
  onDismiss,
}: ClipboardCaptureBannerProps) {
  const sourceLabel =
    offer.source === 'clipboard'
      ? 'Copied link detected'
      : offer.source === 'browser_drop'
        ? 'Dropped browser link captured'
        : 'Browser download handoff';

  const Icon = offer.source === 'clipboard' ? ClipboardCheck : Globe;

  return (
    <div
      role="region"
      aria-label="Captured download link"
      className="mb-4 bg-[var(--tf-surface)] border border-[var(--tf-accent)] rounded-xl p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs"
    >
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-lg bg-[var(--tf-accent-soft)] border border-[var(--tf-border)] flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4 text-[var(--tf-accent)]" />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[var(--tf-text)]">{sourceLabel}</div>
          <div className="text-xs font-mono text-[var(--tf-text-secondary)] truncate max-w-xl">
            {offer.url}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDownloadNow(offer.url)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-xs font-medium rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{busy ? 'Starting...' : 'Download Now'}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onConfigure(offer.url)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] hover:bg-[var(--tf-surface-hover)] border border-[var(--tf-border)] text-xs font-medium text-[var(--tf-text)] rounded-lg whitespace-nowrap"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Configure</span>
        </button>
        <button
          type="button"
          onClick={() => onDismiss(offer.url)}
          title="Dismiss"
          aria-label="Dismiss detected link"
          className="p-1.5 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface-hover)] rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
