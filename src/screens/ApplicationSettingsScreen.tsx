import React, { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { apiClient } from '../services/apiClient';
import type { AppSettings } from '../types/turbofetch';

interface ApplicationSettingsScreenProps {
  settings: AppSettings;
  onUpdated: (settings: AppSettings) => void;
}

export function ApplicationSettingsScreen({
  settings,
  onUpdated,
}: ApplicationSettingsScreenProps) {
  const [defaultDir, setDefaultDir] = useState(settings.default_download_dir);
  const [verifySha256, setVerifySha256] = useState(Boolean(settings.verify_sha256));
  const [detectDuplicates, setDetectDuplicates] = useState(Boolean(settings.detect_duplicates));
  const [ffmpegEnabled, setFfmpegEnabled] = useState(Boolean(settings.ffmpeg_enabled));
  const [scheduleEnabled, setScheduleEnabled] = useState(Boolean(settings.schedule_enabled));
  const [scheduleStart, setScheduleStart] = useState(settings.schedule_start_hhmm);
  const [scheduleEnd, setScheduleEnd] = useState(settings.schedule_end_hhmm);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    try {
      const res = await apiClient.updateSettings({
        default_download_dir: defaultDir,
        verify_sha256: verifySha256,
        detect_duplicates: detectDuplicates,
        ffmpeg_enabled: ffmpegEnabled,
        schedule_enabled: scheduleEnabled,
        schedule_start_hhmm: scheduleStart,
        schedule_end_hhmm: scheduleEnd,
      });
      onUpdated(res.settings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <form
        onSubmit={handleSave}
        className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-6 space-y-6"
      >
        <div className="space-y-2">
          <label htmlFor="as-dir" className="block text-sm font-medium text-slate-200">
            Default Download Directory
          </label>
          <input
            id="as-dir"
            type="text"
            value={defaultDir}
            onChange={(e) => setDefaultDir(e.target.value)}
            className="w-full px-3.5 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
          />
        </div>

        <div className="space-y-3 pt-2 border-t border-[#1E2E4E]">
          <label className="flex items-center gap-3 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={verifySha256}
              onChange={(e) => setVerifySha256(e.target.checked)}
              className="w-4 h-4 accent-cyan-400 rounded"
            />
            <span>Compute SHA-256 digest upon completion and enforce expected checksum validation</span>
          </label>

          <label className="flex items-center gap-3 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={detectDuplicates}
              onChange={(e) => setDetectDuplicates(e.target.checked)}
              className="w-4 h-4 accent-cyan-400 rounded"
            />
            <span>Detect duplicate URLs across queued and active transfers</span>
          </label>

          <label className="flex items-center gap-3 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={ffmpegEnabled}
              onChange={(e) => setFfmpegEnabled(e.target.checked)}
              className="w-4 h-4 accent-cyan-400 rounded"
            />
            <span>Enable FFmpeg remuxing for non-DRM HLS (.m3u8) and DASH (.mpd) streams in native engine</span>
          </label>

          <label className="flex items-center gap-3 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={scheduleEnabled}
              onChange={(e) => setScheduleEnabled(e.target.checked)}
              className="w-4 h-4 accent-cyan-400 rounded"
            />
            <span>Enable off-peak download scheduling window</span>
          </label>
        </div>

        {scheduleEnabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="space-y-1.5">
              <label htmlFor="as-start" className="block text-xs text-slate-400">
                Window Start (24h)
              </label>
              <input
                id="as-start"
                type="time"
                value={scheduleStart}
                onChange={(e) => setScheduleStart(e.target.value)}
                className="w-full px-3.5 py-2 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono text-slate-100"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="as-end" className="block text-xs text-slate-400">
                Window End (24h)
              </label>
              <input
                id="as-end"
                type="time"
                value={scheduleEnd}
                onChange={(e) => setScheduleEnd(e.target.value)}
                className="w-full px-3.5 py-2 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono text-slate-100"
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-4 border-t border-[#1E2E4E]">
          <div className="text-xs text-emerald-400 flex items-center gap-1.5">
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
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            {saving ? 'Saving...' : 'Save Application Settings'}
          </button>
        </div>
      </form>

      <section className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-6 space-y-3">
        <h2 className="font-display text-base font-semibold text-slate-100">
          Implementation Scope & Platform Boundaries
        </h2>
        <div className="text-xs text-slate-300 space-y-2 leading-relaxed">
          <p>
            <strong className="text-cyan-300">Implemented in Live Web Control Plane:</strong> SQLite-backed job queue, SSRF-protected URL validation, WebSocket live synchronization, device token pairing, profile persistence, and real single-stream browser transfer fallback.
          </p>
          <p>
            <strong className="text-cyan-300">Implemented in Python Engine & Server Modules:</strong> Adaptive 4–64 / 4–16 HTTP Range controller, Content-Range validator, ETag/Last-Modified chunk invalidation, atomic SQLite chunk storage, localhost IPC bridge, and FastAPI Instabox.sh backend foundation.
          </p>
          <p>
            <strong className="text-amber-300">Native Client Scaffolds (Next Build Phase):</strong> Flutter Windows Desktop file picker & child process launcher and Android Kotlin ForegroundService / WorkManager channels live in <code className="text-slate-200">clients/desktop</code> and <code className="text-slate-200">clients/mobile</code> for native SDK compilation.
          </p>
        </div>
      </section>
    </div>
  );
}
