import React, { useState } from 'react';
import { CheckCircle2, ClipboardCheck, Globe, Monitor, Moon, Sun } from 'lucide-react';
import { apiClient } from '../services/apiClient';
import { useTheme } from '../theme/ThemeProvider';
import type { AppSettings, ThemeMode } from '../types/turbofetch';

interface ApplicationSettingsScreenProps {
  settings: AppSettings;
  onUpdated: (settings: AppSettings) => void;
  onCheckClipboard?: () => Promise<{ ok: boolean; message: string }>;
}

const THEME_MODES: Array<{
  id: ThemeMode;
  title: string;
  description: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'light',
    title: 'Light',
    description: 'Clean white workspace with high-contrast dark slate typography.',
    Icon: Sun,
  },
  {
    id: 'dark',
    title: 'Dark',
    description: 'Low-glare charcoal surface palette with clear blue accents.',
    Icon: Moon,
  },
  {
    id: 'system',
    title: 'System',
    description: 'Follows your operating system light or dark appearance automatically.',
    Icon: Monitor,
  },
];

export function ApplicationSettingsScreen({
  settings,
  onUpdated,
  onCheckClipboard,
}: ApplicationSettingsScreenProps) {
  const { mode, resolvedTheme, setMode } = useTheme();
  const [defaultDir, setDefaultDir] = useState(settings.default_download_dir);
  const [verifySha256, setVerifySha256] = useState(Boolean(settings.verify_sha256));
  const [detectDuplicates, setDetectDuplicates] = useState(Boolean(settings.detect_duplicates));
  const [ffmpegEnabled, setFfmpegEnabled] = useState(Boolean(settings.ffmpeg_enabled));
  const [scheduleEnabled, setScheduleEnabled] = useState(Boolean(settings.schedule_enabled));
  const [scheduleStart, setScheduleStart] = useState(settings.schedule_start_hhmm);
  const [scheduleEnd, setScheduleEnd] = useState(settings.schedule_end_hhmm);
  const [creatorName, setCreatorName] = useState(settings.creator_name || 'Shajith');
  const [creatorGithubUrl, setCreatorGithubUrl] = useState(settings.creator_github_url || '');
  const [clipboardWatch, setClipboardWatch] = useState(Boolean(settings.clipboard_watch_enabled));
  const [browserCapture, setBrowserCapture] = useState(Boolean(settings.browser_capture_enabled));
  const [clipboardPermMsg, setClipboardPermMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleToggleCapturePref = async (
    field: 'clipboard_watch_enabled' | 'browser_capture_enabled',
    enabled: boolean
  ) => {
    setError(null);
    setClipboardPermMsg(null);
    if (field === 'clipboard_watch_enabled') {
      setClipboardWatch(enabled);
      if (enabled && navigator.clipboard?.readText) {
        try {
          await navigator.clipboard.readText();
          setClipboardPermMsg('Clipboard access granted.');
        } catch {
          setClipboardPermMsg(
            'Browser clipboard read requires focus or permission approval when you switch back to this tab.'
          );
        }
      }
    } else {
      setBrowserCapture(enabled);
    }

    try {
      const res = await apiClient.updateSettings({ [field]: enabled });
      onUpdated(res.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update capture preference');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const res = await apiClient.updateSettings({
        default_download_dir: defaultDir,
        verify_sha256: verifySha256,
        detect_duplicates: detectDuplicates,
        ffmpeg_enabled: ffmpegEnabled,
        schedule_enabled: scheduleEnabled,
        schedule_start_hhmm: scheduleStart,
        schedule_end_hhmm: scheduleEnd,
        theme_mode: mode,
        creator_name: creatorName.trim() || 'Shajith',
        creator_github_url: creatorGithubUrl.trim(),
        clipboard_watch_enabled: clipboardWatch,
        browser_capture_enabled: browserCapture,
      });
      onUpdated(res.settings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save application settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      {/* Appearance & Theme Selector */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--tf-text)]">Appearance & Theme</h2>
            <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
              Changes apply immediately and persist locally as well as in synced server preferences.
            </p>
          </div>
          <span className="text-xs font-mono text-[var(--tf-text-secondary)]">
            Active render: {resolvedTheme === 'dark' ? 'Dark' : 'Light'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="radiogroup" aria-label="Appearance mode">
          {THEME_MODES.map(({ id, title, description, Icon }) => {
            const selected = mode === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setMode(id)}
                className={`text-left p-4 rounded-xl border transition-colors ${
                  selected
                    ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
                    : 'border-[var(--tf-border)] bg-[var(--tf-bg-secondary)] hover:bg-[var(--tf-surface-hover)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon
                      className={`w-4 h-4 ${
                        selected ? 'text-[var(--tf-accent)]' : 'text-[var(--tf-text-secondary)]'
                      }`}
                    />
                    <span className="text-sm font-semibold text-[var(--tf-text)]">{title}</span>
                  </div>
                  {selected && (
                    <span className="w-2 h-2 rounded-full bg-[var(--tf-accent)]" aria-hidden="true" />
                  )}
                </div>
                <p className="mt-2 text-xs text-[var(--tf-text-secondary)] leading-relaxed">
                  {description}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      <form
        onSubmit={handleSave}
        className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-6"
      >
        <div className="space-y-2">
          <label htmlFor="as-dir" className="block text-sm font-medium text-[var(--tf-text)]">
            Default Download Directory
          </label>
          <input
            id="as-dir"
            type="text"
            value={defaultDir}
            onChange={(e) => setDefaultDir(e.target.value)}
            className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--tf-border)]">
          <div className="space-y-1.5">
            <label htmlFor="as-creator" className="block text-sm font-medium text-[var(--tf-text)]">
              Creator Attribution Name
            </label>
            <input
              id="as-creator"
              type="text"
              value={creatorName}
              onChange={(e) => setCreatorName(e.target.value)}
              placeholder="Shajith"
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="as-github" className="block text-sm font-medium text-[var(--tf-text)]">
              GitHub Profile / Repo Link
            </label>
            <input
              id="as-github"
              type="url"
              value={creatorGithubUrl}
              onChange={(e) => setCreatorGithubUrl(e.target.value)}
              placeholder="https://github.com/your-username"
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-[var(--tf-border)]">
          <label className="flex items-center gap-3 text-sm text-[var(--tf-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={verifySha256}
              onChange={(e) => setVerifySha256(e.target.checked)}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span>Compute SHA-256 digest upon completion and enforce expected checksum validation</span>
          </label>

          <label className="flex items-center gap-3 text-sm text-[var(--tf-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={detectDuplicates}
              onChange={(e) => setDetectDuplicates(e.target.checked)}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span>Detect duplicate URLs across queued and active transfers</span>
          </label>

          <label className="flex items-center gap-3 text-sm text-[var(--tf-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={ffmpegEnabled}
              onChange={(e) => setFfmpegEnabled(e.target.checked)}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span>Enable FFmpeg remuxing for non-DRM HLS (.m3u8) and DASH (.mpd) streams in native engine</span>
          </label>

          <label className="flex items-center gap-3 text-sm text-[var(--tf-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={scheduleEnabled}
              onChange={(e) => setScheduleEnabled(e.target.checked)}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span>Enable off-peak download scheduling window</span>
          </label>
        </div>

        {scheduleEnabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="space-y-1.5">
              <label htmlFor="as-start" className="block text-xs text-[var(--tf-text-secondary)]">
                Window Start (24h)
              </label>
              <input
                id="as-start"
                type="time"
                value={scheduleStart}
                onChange={(e) => setScheduleStart(e.target.value)}
                className="w-full px-3.5 py-2 tf-input rounded-lg text-sm font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="as-end" className="block text-xs text-[var(--tf-text-secondary)]">
                Window End (24h)
              </label>
              <input
                id="as-end"
                type="time"
                value={scheduleEnd}
                onChange={(e) => setScheduleEnd(e.target.value)}
                className="w-full px-3.5 py-2 tf-input rounded-lg text-sm font-mono"
              />
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-[var(--tf-error-soft)] border border-red-300 dark:border-red-500/40 text-xs text-red-700 dark:text-red-200">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between pt-4 border-t border-[var(--tf-border)]">
          <div className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
            {saved && (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>Application settings updated</span>
              </>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            {saving ? 'Saving...' : 'Save Application Settings'}
          </button>
        </div>
      </form>

      {/* Clipboard & Browser Download Capture */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--tf-text)]">
            Link & Browser Download Detection
          </h2>
          <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
            Optional user-controlled capture features. Both stay disabled until you turn them on.
          </p>
        </div>

        <div className="space-y-3">
          <div className="p-4 rounded-xl bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <ClipboardCheck className="w-4 h-4 text-[var(--tf-accent)] mt-0.5 shrink-0" />
              <div className="space-y-1">
                <div className="text-sm font-medium text-[var(--tf-text)]">
                  Detect Copied Download Links (Smart Clipboard Watch)
                </div>
                <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
                  Classifies copied <code className="text-[var(--tf-text)]">http(s)://</code> links locally (ignoring webpages, passwords, private IPs, and unrelated text). Auth query tokens are redacted in previews and logs.
                </p>
                <div className="pt-1 flex flex-wrap items-center gap-2.5">
                  {onCheckClipboard && (
                    <button
                      type="button"
                      onClick={() => {
                        void onCheckClipboard().then((res) => setClipboardPermMsg(res.message));
                      }}
                      className="px-2.5 py-1 rounded-md text-xs font-medium bg-[var(--tf-surface)] border border-[var(--tf-border)] text-[var(--tf-text)] hover:bg-[var(--tf-surface-hover)]"
                    >
                      Check Clipboard Now
                    </button>
                  )}
                  {clipboardPermMsg && (
                    <p className="text-[11px] text-[var(--tf-accent)]">{clipboardPermMsg}</p>
                  )}
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={clipboardWatch}
              onClick={() => void handleToggleCapturePref('clipboard_watch_enabled', !clipboardWatch)}
              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                clipboardWatch
                  ? 'bg-[var(--tf-accent)] border-[var(--tf-accent)] text-white'
                  : 'bg-[var(--tf-surface)] border-[var(--tf-border)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
              }`}
            >
              {clipboardWatch ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="p-4 rounded-xl bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Globe className="w-4 h-4 text-[var(--tf-accent)] mt-0.5 shrink-0" />
              <div className="space-y-1">
                <div className="text-sm font-medium text-[var(--tf-text)]">
                  Capture Browser Downloads & Drag-and-Drop Links
                </div>
                <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
                  Enables drag-and-drop URL capture anywhere in TurboFetch, <code className="text-[var(--tf-text)]">?capture=</code> handoff links, and interception via the Chrome/Edge Manifest V3 companion extension in{' '}
                  <code className="text-[var(--tf-text)]">clients/browser_extension/</code>.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={browserCapture}
              onClick={() => void handleToggleCapturePref('browser_capture_enabled', !browserCapture)}
              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                browserCapture
                  ? 'bg-[var(--tf-accent)] border-[var(--tf-accent)] text-white'
                  : 'bg-[var(--tf-surface)] border-[var(--tf-border)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
              }`}
            >
              {browserCapture ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>
      </section>

      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-3">
        <h2 className="text-base font-semibold text-[var(--tf-text)]">
          Implementation Scope & Platform Boundaries
        </h2>
        <div className="text-xs text-[var(--tf-text-secondary)] space-y-2 leading-relaxed">
          <p>
            <strong className="text-[var(--tf-accent)]">Implemented in Live Web Control Plane:</strong> Operator passcode authentication, SQLite-backed job queue, SSRF-protected URL validation, WebSocket live synchronization, device token pairing, profile & theme persistence, and real single-stream browser transfer fallback.
          </p>
          <p>
            <strong className="text-[var(--tf-accent)]">Implemented in Python Engine & Server Modules:</strong> Adaptive 4–64 / 4–16 HTTP Range controller, Content-Range validator, ETag/Last-Modified chunk invalidation, atomic SQLite chunk storage, Bearer-authenticated localhost IPC bridge, and FastAPI Instabox.sh backend foundation.
          </p>
          <p>
            <strong className="text-amber-600 dark:text-amber-400">Native Client Scaffolds:</strong> Flutter Windows Desktop file picker & child process launcher and Android Kotlin ForegroundService / WorkManager channels live in{' '}
            <code className="text-[var(--tf-text)]">clients/desktop</code> and{' '}
            <code className="text-[var(--tf-text)]">clients/mobile</code> for native SDK compilation.
          </p>
        </div>
      </section>
    </div>
  );
}
