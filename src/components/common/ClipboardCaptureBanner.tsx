import React from 'react';
import { ClipboardCheck, Download, Globe, Lock, SlidersHorizontal, X } from 'lucide-react';
import type { LinkDetectionReason } from '../../utils/smartLinkDetector';

export interface CapturedLinkOffer {
  url: string;
  redactedUrl: string;
  suggestedFilename?: string;
  hasAuthParams?: boolean;
  reason?: LinkDetectionReason;
  source: 'clipboard' | 'clipboard_manual' | 'browser_drop' | 'browser_handoff';
}

interface ClipboardCaptureBannerProps {
  offer: CapturedLinkOffer;
  busy: boolean;
  onDownloadNow: (url: string) => void;
  onConfigure: (url: string) => void;
  onDismiss: (url: string) => void;
}

const REASON_LABELS: Record<LinkDetectionReason, string> = {
  direct_extension: 'Direct downloadable file',
  download_query: 'Download query URL',
  release_or_cdn_path: 'Release / CDN download link',
  signed_download_url: 'Authenticated download URL (tokens redacted)',
  manual_url: 'Manual clipboard check',
};

export function ClipboardCaptureBanner({
  offer,
  busy,
  onDownloadNow,
  onConfigure,
  onDismiss,
}: ClipboardCaptureBannerProps) {
  const sourceLabel =
    offer.source === 'clipboard' || offer.source === 'clipboard_manual'
      ? 'Copied download link detected'
      : offer.source === 'browser_drop'
        ? 'Dropped browser link captured'
        : 'Browser download handoff';

  const Icon =
    offer.source === 'clipboard' || offer.source === 'clipboard_manual'
      ? ClipboardCheck
      : Globe;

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
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--tf-text)]">
            <span>{sourceLabel}</span>
            {offer.suggestedFilename && (
              <>
                <span aria-hidden="true" className="text-[var(--tf-text-secondary)]">·</span>
                <span className="font-mono text-[var(--tf-accent)]">{offer.suggestedFilename}</span>
              </>
            )}
            {offer.reason && (
              <>
                <span aria-hidden="true" className="text-[var(--tf-text-secondary)]">·</span>
                <span className="font-normal text-[var(--tf-text-secondary)]">
                  {REASON_LABELS[offer.reason]}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-xs font-mono text-[var(--tf-text-secondary)] truncate max-w-xl">
            {offer.hasAuthParams && (
              <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" aria-label="Authenticated link" />
            )}
            <span className="truncate">{offer.redactedUrl}</span>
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
