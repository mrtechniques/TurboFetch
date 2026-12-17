import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, FolderOpen, ShieldCheck } from 'lucide-react';
import { apiClient, type InspectResponse } from '../services/apiClient';
import {
  dispatchToLocalPythonEngine,
  executeBrowserSingleStreamTransfer,
} from '../services/localEngineClient';
import { DownloadConfigurationPanel } from '../components/downloads/DownloadConfigurationPanel';
import type {
  AppSettings,
  DeviceRecord,
  DownloadConfigValues,
  DownloadProfileId,
  DuplicateAction,
  ExecutionTarget,
  FileCategory,
  QueuePriority,
  ScreenId,
} from '../types/turbofetch';

interface NewDownloadScreenProps {
  settings: AppSettings;
  devices: DeviceRecord[];
  activeProfile: DownloadProfileId;
  localEngineReachable: boolean;
  initialUrl?: string;
  onCheckClipboard?: () => Promise<{ ok: boolean; message: string }>;
  onCreated: () => void;
  onNavigate: (screen: ScreenId) => void;
}

const SAMPLE_PUBLIC_URLS = [
  { label: 'IETF RFC 9110 (HTTP Semantics Spec)', url: 'https://www.rfc-editor.org/rfc/rfc9110.txt' },
  { label: 'Ubuntu Server Netboot Checksums', url: 'https://releases.ubuntu.com/24.04/SHA256SUMS' },
];

export function NewDownloadScreen({
  settings,
  devices,
  activeProfile,
  localEngineReachable,
  initialUrl = '',
  onCheckClipboard,
  onCreated,
  onNavigate,
}: NewDownloadScreenProps) {
  const [url, setUrl] = useState(initialUrl);
  const [filename, setFilename] = useState('');
  const [destinationDir, setDestinationDir] = useState(settings.default_download_dir);
  const [config, setConfig] = useState<DownloadConfigValues>({
    profile: activeProfile,
    chunk_mode: settings.chunk_mode || 'automatic',
    requested_chunks:
      settings.chunk_mode === 'manual'
        ? settings.manual_chunk_count || 8
        : activeProfile === 'max_speed'
          ? 8
          : 4,
    chunk_size_mode: settings.chunk_size_mode || 'automatic',
    manual_chunk_size_kb: settings.manual_chunk_size_kb || 1024,
    max_concurrent_downloads: settings.max_concurrent_downloads || 3,
    max_retries: settings.max_retries ?? 5,
    connection_timeout_seconds: settings.connection_timeout_seconds ?? 15,
    speed_limit_kbps: settings.speed_limit_kbps ?? 0,
    auto_adjust_connections: Boolean(settings.auto_adjust_connections ?? 1),
  });
  const [executionTarget, setExecutionTarget] = useState<ExecutionTarget>(
    localEngineReachable ? 'local_python_engine' : 'device_queue'
  );
  const [deviceId, setDeviceId] = useState(devices[0]?.id || 'dev-web-console');
  const [priority, setPriority] = useState<QueuePriority>(settings.default_priority || 'normal');
  const [categoryOverride, setCategoryOverride] = useState<string>('auto');
  const [duplicateAction, setDuplicateAction] = useState<DuplicateAction>(
    settings.duplicate_policy || 'rename'
  );
  const [expectedSha256, setExpectedSha256] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [inspectResult, setInspectResult] = useState<InspectResponse | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialUrl) {
      setUrl(initialUrl);
    }
  }, [initialUrl]);

  const browserConstraintNotice =
    executionTarget === 'browser_single_stream' && config.requested_chunks > 1
      ? `Browser Single-Stream fallback executes 1 connection due to browser Fetch API limits (${config.requested_chunks} requested connections will apply when dispatched to the local Python or native engine).`
      : null;

  const handleInspect = async (targetUrl = url) => {
    if (!targetUrl.trim()) {
      setError('Enter a valid http:// or https:// download URL.');
      return;
    }
    setError(null);
    setNotice(null);
    setInspecting(true);
    try {
      const res = await apiClient.inspectUrl(targetUrl.trim());
      setInspectResult(res);
      if (!filename.trim()) {
        setFilename(res.suggestedFilename);
      }
    } catch (err) {
      setInspectResult(null);
      setError(err instanceof Error ? err.message : 'URL validation failed');
    } finally {
      setInspecting(false);
    }
  };

  const handleStartDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!url.trim()) {
      setError('A download URL is required.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await apiClient.createJob({
        url: url.trim(),
        filename: filename.trim() || inspectResult?.suggestedFilename || 'download.bin',
        destination_dir: destinationDir.trim() || settings.default_download_dir,
        profile: config.profile,
        execution_target: executionTarget,
        device_id: deviceId,
        expected_sha256: expectedSha256.trim() || undefined,
        scheduled_for: scheduledFor || undefined,
        chunk_mode: config.chunk_mode,
        requested_chunks: config.requested_chunks,
        chunk_size_mode: config.chunk_size_mode,
        manual_chunk_size_kb: config.manual_chunk_size_kb,
        max_retries: config.max_retries,
        connection_timeout_seconds: config.connection_timeout_seconds,
        speed_limit_kbps: config.speed_limit_kbps,
        auto_adjust_connections: config.auto_adjust_connections,
        priority,
        category: categoryOverride !== 'auto' ? (categoryOverride as FileCategory) : undefined,
        duplicate_action: duplicateAction,
      });

      if (executionTarget === 'local_python_engine') {
        const dispatch = await dispatchToLocalPythonEngine(settings.local_engine_url, {
          id: created.job.id,
          url: created.job.url,
          filename: created.job.filename,
          destination_dir: created.job.destination_dir,
          profile: config.profile,
          chunk_mode: config.chunk_mode,
          requested_chunks: config.requested_chunks,
          chunk_size_mode: config.chunk_size_mode,
          manual_chunk_size_kb: config.manual_chunk_size_kb,
          max_retries: config.max_retries,
          connection_timeout_seconds: config.connection_timeout_seconds,
          speed_limit_kbps: config.speed_limit_kbps,
          auto_adjust_connections: config.auto_adjust_connections,
          expected_sha256: created.job.expected_sha256,
          priority,
          category: categoryOverride !== 'auto' ? (categoryOverride as FileCategory) : undefined,
          duplicate_action: duplicateAction,
        });
        if (!dispatch.ok) {
          setNotice(
            `Job queued in database (${created.job.id}). Local Python engine was unreachable: ${dispatch.error}`
          );
          onCreated();
          return;
        }
      } else if (executionTarget === 'browser_single_stream') {
        void executeBrowserSingleStreamTransfer(
          created.job.id,
          created.job.url,
          created.job.filename,
          created.job.expected_sha256,
          {
            perJobLimitKbps: config.speed_limit_kbps,
            globalLimitKbps: settings.speed_limit_kbps || 0,
          }
        );
      }

      onCreated();
      onNavigate(executionTarget === 'device_queue' ? 'download-queue' : 'active-downloads');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create download job');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <form
        onSubmit={handleStartDownload}
        className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-6"
      >
        <div>
          <h2 className="text-lg font-semibold text-[var(--tf-text)]">
            Configure Direct Transfer
          </h2>
          <p className="text-xs text-[var(--tf-text-secondary)] mt-1">
            Downloads travel directly from the origin server to your device. The control plane validates URLs for SSRF safety and coordinates state without proxying file bytes.
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="tf-url" className="block text-sm font-medium text-[var(--tf-text)]">
            Download URL
          </label>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              id="tf-url"
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://releases.example.org/bundle-v2.tar.zst"
              className="flex-1 px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
            <button
              type="button"
              onClick={() => handleInspect()}
              disabled={inspecting}
              className="px-4 py-2.5 bg-[var(--tf-surface)] hover:bg-[var(--tf-surface-hover)] border border-[var(--tf-border)] text-[var(--tf-accent)] text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {inspecting ? 'Validating...' : 'Validate URL'}
            </button>
            {onCheckClipboard && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  void onCheckClipboard().then((res) => {
                    if (res.ok) setNotice(res.message);
                    else setError(res.message);
                  });
                }}
                className="px-3.5 py-2.5 bg-[var(--tf-bg-secondary)] hover:bg-[var(--tf-surface-hover)] border border-[var(--tf-border)] text-[var(--tf-text)] text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Check Clipboard
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--tf-text-secondary)] pt-1">
            <span>Public test endpoints:</span>
            {SAMPLE_PUBLIC_URLS.map((sample) => (
              <button
                key={sample.url}
                type="button"
                onClick={() => {
                  setUrl(sample.url);
                  setFilename('');
                  void handleInspect(sample.url);
                }}
                className="text-[var(--tf-accent)] hover:text-[var(--tf-accent-hover)] underline underline-offset-2"
              >
                {sample.label}
              </button>
            ))}
          </div>
        </div>

        {inspectResult && (
          <div className="p-3.5 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] flex items-start gap-3 text-xs">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1 text-[var(--tf-text)]">
              <div className="font-medium text-emerald-700 dark:text-emerald-300">
                SSRF Guard Passed · Protocol: {inspectResult.mediaProtocol.toUpperCase()}
              </div>
              <div className="text-[var(--tf-text-secondary)]">{inspectResult.note}</div>
              {inspectResult.duplicateJob && (
                <div className="text-amber-700 dark:text-amber-300">
                  Existing job detected: {inspectResult.duplicateJob.filename} ({inspectResult.duplicateJob.status})
                </div>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label htmlFor="tf-filename" className="block text-sm font-medium text-[var(--tf-text)]">
              Filename
            </label>
            <input
              id="tf-filename"
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder="Auto-detected from URL"
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="tf-dest" className="block text-sm font-medium text-[var(--tf-text)]">
              Destination Directory
            </label>
            <div className="relative">
              <FolderOpen className="w-4 h-4 text-[var(--tf-text-secondary)] absolute left-3.5 top-3" />
              <input
                id="tf-dest"
                type="text"
                value={destinationDir}
                onChange={(e) => setDestinationDir(e.target.value)}
                className="w-full pl-10 pr-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
              />
            </div>
          </div>
        </div>

        <DownloadConfigurationPanel
          value={config}
          onChange={setConfig}
          constraintNotice={browserConstraintNotice}
          hideMaxConcurrent
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label htmlFor="tf-exec" className="block text-sm font-medium text-[var(--tf-text)]">
              Execution Engine Target
            </label>
            <select
              id="tf-exec"
              value={executionTarget}
              onChange={(e) => setExecutionTarget(e.target.value as ExecutionTarget)}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
            >
              <option value="local_python_engine">
                Local Python Engine ({localEngineReachable ? 'Connected' : 'Local Device Offline'})
              </option>
              <option value="device_queue">Queue for Paired Desktop / Android Device</option>
              <option value="browser_single_stream">Direct Browser Fetch (Single-Stream Fallback)</option>
            </select>
            <p className="text-xs text-[var(--tf-text-secondary)]">
              Browser transfers are single-stream and subject to host CORS; native 1–64 connection Range chunking runs in Python TurboFetch Core.
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="tf-device" className="block text-sm font-medium text-[var(--tf-text)]">
              Target Device
            </label>
            <select
              id="tf-device"
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
            >
              {devices.map((dev) => (
                <option key={dev.id} value={dev.id}>
                  {dev.name} ({dev.platform})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-2">
            <label htmlFor="tf-prio" className="block text-sm font-medium text-[var(--tf-text)]">
              Queue Priority
            </label>
            <select
              id="tf-prio"
              value={priority}
              onChange={(e) => setPriority(e.target.value as QueuePriority)}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
            >
              <option value="high">High Priority</option>
              <option value="normal">Normal Priority</option>
              <option value="low">Low Priority (Anti-starvation aging)</option>
            </select>
          </div>
          <div className="space-y-2">
            <label htmlFor="tf-cat" className="block text-sm font-medium text-[var(--tf-text)]">
              Organization Category
            </label>
            <select
              id="tf-cat"
              value={categoryOverride}
              onChange={(e) => setCategoryOverride(e.target.value)}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
            >
              <option value="auto">Auto-detect (Magic Bytes + MIME)</option>
              <option value="Documents">Documents</option>
              <option value="Images">Images</option>
              <option value="Videos">Videos</option>
              <option value="Audio">Audio</option>
              <option value="Software">Software</option>
              <option value="Archives">Archives</option>
              <option value="Other">Other</option>
            </select>
          </div>
          <div className="space-y-2">
            <label htmlFor="tf-dup-act" className="block text-sm font-medium text-[var(--tf-text)]">
              If File Exists
            </label>
            <select
              id="tf-dup-act"
              value={duplicateAction}
              onChange={(e) => setDuplicateAction(e.target.value as DuplicateAction)}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
            >
              <option value="rename">Rename automatically</option>
              <option value="keep_both">Keep both</option>
              <option value="ask">Ask before replacing</option>
              <option value="skip">Skip duplicate</option>
              <option value="replace">Replace existing</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label htmlFor="tf-sha" className="block text-sm font-medium text-[var(--tf-text)]">
              Expected SHA-256 Checksum (Optional)
            </label>
            <input
              id="tf-sha"
              type="text"
              value={expectedSha256}
              onChange={(e) => setExpectedSha256(e.target.value)}
              placeholder="64-character hex digest"
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="tf-sched" className="block text-sm font-medium text-[var(--tf-text)]">
              Schedule Start Time (Optional)
            </label>
            <input
              id="tf-sched"
              type="datetime-local"
              value={scheduledFor}
              onChange={(e) => setScheduledFor(e.target.value)}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-lg bg-[var(--tf-error-soft)] border border-red-300 dark:border-red-500/40 text-xs text-red-700 dark:text-red-200 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="p-3.5 rounded-lg bg-[var(--tf-warning-soft)] border border-amber-300 dark:border-amber-500/40 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-[var(--tf-border)]">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="px-4 py-2.5 text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-lg transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {submitting ? 'Dispatching...' : 'Start Download'}
          </button>
        </div>
      </form>
    </div>
  );
}
