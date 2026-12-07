import React, { useCallback, useEffect, useState } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { DashboardScreen } from './screens/DashboardScreen';
import { NewDownloadScreen } from './screens/NewDownloadScreen';
import { ActiveDownloadsScreen } from './screens/ActiveDownloadsScreen';
import { DownloadQueueScreen } from './screens/DownloadQueueScreen';
import { CompletedDownloadsScreen } from './screens/CompletedDownloadsScreen';
import { DownloadHistoryScreen } from './screens/DownloadHistoryScreen';
import { DownloadAnalyticsScreen } from './screens/DownloadAnalyticsScreen';
import { ConnectionSettingsScreen } from './screens/ConnectionSettingsScreen';
import { DownloadProfilesScreen } from './screens/DownloadProfilesScreen';
import { DeviceManagementScreen } from './screens/DeviceManagementScreen';
import { ApplicationSettingsScreen } from './screens/ApplicationSettingsScreen';
import { AboutScreen } from './screens/AboutScreen';
import { apiClient } from './services/apiClient';
import {
  abortBrowserTransfer,
  checkLocalPythonEngine,
  controlLocalPythonEngine,
  executeBrowserSingleStreamTransfer,
  type LocalEngineHealth,
} from './services/localEngineClient';
import type {
  AnalyticsSummary,
  AppSettings,
  ChunkRecord,
  DeviceRecord,
  DownloadEventRecord,
  DownloadJob,
  DownloadProfileId,
  HistoryRecord,
  ScreenId,
  SpeedSampleRecord,
  TelemetryPoint,
} from './types/turbofetch';

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ScreenId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const [chunksByJob, setChunksByJob] = useState<Record<string, ChunkRecord[]>>({});
  const [eventsByJob, setEventsByJob] = useState<Record<string, DownloadEventRecord[]>>({});
  const [samplesByJob, setSamplesByJob] = useState<Record<string, SpeedSampleRecord[]>>({});
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [localEngineHealth, setLocalEngineHealth] = useState<LocalEngineHealth>({
    reachable: false,
    checkedAt: new Date().toISOString(),
  });

  const refreshData = useCallback(async () => {
    try {
      const [boot, stats] = await Promise.all([apiClient.bootstrap(), apiClient.getAnalytics()]);
      setSettings(boot.settings);
      setDevices(boot.devices);
      setJobs(boot.jobs);
      setChunksByJob(boot.chunksByJob || {});
      setEventsByJob(boot.eventsByJob || {});
      setSamplesByJob(boot.samplesByJob || {});
      setHistory(boot.history);
      setAnalytics(stats);
      setLoadError(null);

      const running = boot.jobs.filter((j) => j.status === 'downloading');
      const totalSpeed = running.reduce((acc, j) => acc + (j.speed_bps || 0), 0);
      const totalConns = running.reduce((acc, j) => acc + (j.active_connections || 0), 0);
      setTelemetry((prev) => [
        ...prev.slice(-29),
        {
          timestamp: new Date().toISOString(),
          speedBps: totalSpeed,
          activeConnections: totalConns,
        },
      ]);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load control plane state');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  useEffect(() => {
    if (!settings?.local_engine_url) return;
    let active = true;
    const probe = async () => {
      const res = await checkLocalPythonEngine(settings.local_engine_url);
      if (active) setLocalEngineHealth(res);
    };
    void probe();
    const timer = setInterval(() => void probe(), 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [settings?.local_engine_url]);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      ws = new WebSocket(wsUrl);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!unmounted) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
      ws.onmessage = () => {
        void refreshData();
      };
    };

    connect();
    return () => {
      unmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [refreshData]);

  const handleProfileChange = async (profile: DownloadProfileId) => {
    try {
      const res = await apiClient.updateSettings({ default_profile: profile });
      setSettings(res.settings);
    } catch {
      // ignore transient error
    }
  };

  const handleJobAction = async (
    id: string,
    action: 'pause' | 'resume' | 'cancel' | 'retry' | 'restart' | 'move_up' | 'move_down'
  ) => {
    const job = jobs.find((j) => j.id === id);
    if (action === 'pause' || action === 'cancel' || action === 'restart') {
      abortBrowserTransfer(id);
    }

    if (
      job?.execution_target === 'local_python_engine' &&
      localEngineHealth.reachable &&
      settings?.local_engine_url &&
      action !== 'move_up' &&
      action !== 'move_down'
    ) {
      const ipcAction = action === 'retry' ? 'retry-chunks' : action;
      await controlLocalPythonEngine(settings.local_engine_url, id, ipcAction);
    }

    await apiClient.jobAction(id, action);

    if (
      job?.execution_target === 'browser_single_stream' &&
      (action === 'resume' || action === 'retry' || action === 'restart')
    ) {
      void executeBrowserSingleStreamTransfer(job.id, job.url, job.filename, job.expected_sha256);
    }

    await refreshData();
  };

  const handleDeleteJob = async (id: string) => {
    abortBrowserTransfer(id);
    await apiClient.deleteJob(id);
    await refreshData();
  };

  const handleRequeueJob = async (job: DownloadJob) => {
    await apiClient.createJob({
      url: job.url,
      filename: job.filename,
      destination_dir: job.destination_dir,
      profile: job.profile,
      execution_target: job.execution_target,
      device_id: job.device_id || undefined,
      chunk_mode: job.chunk_mode,
      requested_chunks: job.requested_chunks,
      chunk_size_mode: job.chunk_size_mode,
      manual_chunk_size_kb: job.manual_chunk_size_kb,
      max_retries: job.max_retries,
      connection_timeout_seconds: job.connection_timeout_seconds,
      speed_limit_kbps: job.speed_limit_kbps,
      auto_adjust_connections: Boolean(job.auto_adjust_connections),
      expected_sha256: job.expected_sha256 || undefined,
      allow_duplicate: true,
    });
    await refreshData();
    setActiveScreen('download-queue');
  };

  const handleClearHistory = async () => {
    await apiClient.clearHistory();
    await refreshData();
  };

  const activeCount = jobs.filter((j) =>
    ['downloading', 'probing', 'verifying'].includes(j.status)
  ).length;
  const queueCount = jobs.filter((j) => j.status === 'queued' || j.status === 'paused').length;
  const completedCount = jobs.filter((j) => j.status === 'completed').length;

  const activeProfile: DownloadProfileId = settings?.default_profile || 'max_speed';

  return (
    <div className="min-h-screen bg-[#070D1A] text-slate-100 flex">
      <Sidebar
        activeScreen={activeScreen}
        onSelectScreen={setActiveScreen}
        activeCount={activeCount}
        queueCount={queueCount}
        completedCount={completedCount}
        wsConnected={wsConnected}
        localEngineReachable={localEngineHealth.reachable}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeScreen={activeScreen}
          activeProfile={activeProfile}
          onChangeProfile={handleProfileChange}
          onOpenNewDownload={() => setActiveScreen('new-download')}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-6 overflow-y-auto">
          {loading && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-24 rounded-xl bg-[#101A30] border border-[#1E2E4E] animate-pulse"
                  />
                ))}
              </div>
              <div className="h-56 rounded-xl bg-[#101A30] border border-[#1E2E4E] animate-pulse" />
            </div>
          )}

          {!loading && loadError && (
            <div className="p-5 rounded-xl bg-red-950/30 border border-red-500/40 text-sm text-red-200">
              {loadError}
            </div>
          )}

          {!loading && !loadError && settings && (
            <>
              {activeScreen === 'dashboard' && (
                <DashboardScreen
                  jobs={jobs}
                  activeProfile={activeProfile}
                  localEngineReachable={localEngineHealth.reachable}
                  telemetry={telemetry}
                  onNavigate={setActiveScreen}
                  onJobAction={handleJobAction}
                />
              )}

              {activeScreen === 'new-download' && (
                <NewDownloadScreen
                  settings={settings}
                  devices={devices}
                  activeProfile={activeProfile}
                  localEngineReachable={localEngineHealth.reachable}
                  onCreated={() => void refreshData()}
                  onNavigate={setActiveScreen}
                />
              )}

              {activeScreen === 'active-downloads' && (
                <ActiveDownloadsScreen
                  jobs={jobs}
                  chunksByJob={chunksByJob}
                  eventsByJob={eventsByJob}
                  samplesByJob={samplesByJob}
                  localEngineReachable={localEngineHealth.reachable}
                  localEngineUrl={settings.local_engine_url}
                  onJobAction={handleJobAction}
                  onDeleteJob={handleDeleteJob}
                  onRefresh={() => void refreshData()}
                  onNavigate={setActiveScreen}
                />
              )}

              {activeScreen === 'download-queue' && (
                <DownloadQueueScreen
                  jobs={jobs}
                  onJobAction={handleJobAction}
                  onDeleteJob={handleDeleteJob}
                  onNavigate={setActiveScreen}
                />
              )}

              {activeScreen === 'completed-downloads' && (
                <CompletedDownloadsScreen
                  jobs={jobs}
                  localEngineReachable={localEngineHealth.reachable}
                  localEngineUrl={settings.local_engine_url}
                  onRequeue={handleRequeueJob}
                  onRestart={(id) => void handleJobAction(id, 'restart')}
                  onDeleteJob={handleDeleteJob}
                />
              )}

              {activeScreen === 'download-history' && (
                <DownloadHistoryScreen
                  history={history}
                  onClearHistory={handleClearHistory}
                />
              )}

              {activeScreen === 'download-analytics' && (
                <DownloadAnalyticsScreen analytics={analytics} />
              )}

              {activeScreen === 'download-profiles' && (
                <DownloadProfilesScreen
                  activeProfile={activeProfile}
                  onSelectProfile={handleProfileChange}
                />
              )}

              {activeScreen === 'connection-settings' && (
                <ConnectionSettingsScreen
                  settings={settings}
                  localEngineHealth={localEngineHealth}
                  onUpdated={setSettings}
                  onRefreshLocalEngine={setLocalEngineHealth}
                />
              )}

              {activeScreen === 'device-management' && (
                <DeviceManagementScreen
                  devices={devices}
                  onRefresh={() => void refreshData()}
                />
              )}

              {activeScreen === 'application-settings' && (
                <ApplicationSettingsScreen
                  settings={settings}
                  onUpdated={setSettings}
                />
              )}

              {activeScreen === 'about' && <AboutScreen />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
