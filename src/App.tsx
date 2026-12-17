import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { MobileNavBar } from './components/layout/MobileNavBar';
import { ThemeProvider } from './theme/ThemeProvider';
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
import { OperatorAuthGate } from './components/auth/OperatorAuthGate';
import {
  ClipboardCaptureBanner,
  type CapturedLinkOffer,
} from './components/common/ClipboardCaptureBanner';
import { apiClient, getAuthToken, setAuthToken, setOnUnauthorized } from './services/apiClient';
import {
  abortBrowserTransfer,
  checkLocalPythonEngine,
  controlLocalPythonEngine,
  dispatchToLocalPythonEngine,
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
  ThemeMode,
} from './types/turbofetch';

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ScreenId>('dashboard');
  const [prefillUrl, setPrefillUrl] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('turbofetch_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [authState, setAuthState] = useState<{
    checked: boolean;
    authenticated: boolean;
    mode: 'env_passcode' | 'claimed' | 'setup_required';
  }>({
    checked: false,
    authenticated: false,
    mode: 'setup_required',
  });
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
  const [capturedOffer, setCapturedOffer] = useState<CapturedLinkOffer | null>(null);
  const [captureBusy, setCaptureBusy] = useState(false);
  const dismissedUrlsRef = useRef<Set<string>>(new Set());
  const [localEngineHealth, setLocalEngineHealth] = useState<LocalEngineHealth>({
    reachable: false,
    checkedAt: new Date().toISOString(),
  });

  const checkAuth = useCallback(async () => {
    try {
      const status = await apiClient.getAuthStatus();
      setAuthState({
        checked: true,
        authenticated: status.authenticated && Boolean(getAuthToken()),
        mode: status.mode,
      });
    } catch {
      setAuthState({
        checked: true,
        authenticated: false,
        mode: 'setup_required',
      });
    }
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      setAuthToken(null);
      setSettings(null);
      setJobs([]);
      setDevices([]);
      setHistory([]);
      setAnalytics(null);
      setWsConnected(false);
      void checkAuth();
    });
    void checkAuth();
    return () => setOnUnauthorized(null);
  }, [checkAuth]);

  const refreshData = useCallback(async () => {
    if (!getAuthToken()) return;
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
    if (!authState.authenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void refreshData();
  }, [authState.authenticated, refreshData]);

  useEffect(() => {
    if (!authState.authenticated || !settings?.local_engine_url) return;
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
  }, [authState.authenticated, settings?.local_engine_url]);

  useEffect(() => {
    const token = getAuthToken();
    if (!authState.authenticated || !token) {
      setWsConnected(false);
      return;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const connect = () => {
      if (unmounted || !getAuthToken()) return;
      ws = new WebSocket(wsUrl);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!unmounted && getAuthToken()) {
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
  }, [authState.authenticated, refreshData]);

  useEffect(() => {
    if (!authState.authenticated) return;

    const handleNetworkRecovered = () => {
      if (!navigator.onLine) return;
      void refreshData();
      for (const job of jobs) {
        const isNetInterrupted =
          job.status === 'failed' &&
          Boolean(job.error_message) &&
          /network|fetch|timeout|reset|disconnect|prematurely|offline/i.test(job.error_message || '');

        if (!isNetInterrupted) continue;

        if (
          job.execution_target === 'local_python_engine' &&
          localEngineHealth.reachable &&
          settings?.local_engine_url
        ) {
          void controlLocalPythonEngine(settings.local_engine_url, job.id, 'retry-chunks');
          void apiClient.jobAction(job.id, 'retry');
        } else if (job.execution_target === 'browser_single_stream') {
          void apiClient.jobAction(job.id, 'resume').then(() => {
            void executeBrowserSingleStreamTransfer(job.id, job.url, job.filename, job.expected_sha256);
          });
        }
      }
    };

    window.addEventListener('online', handleNetworkRecovered);
    const navConn = (navigator as Navigator & { connection?: EventTarget }).connection;
    navConn?.addEventListener?.('change', handleNetworkRecovered);
    return () => {
      window.removeEventListener('online', handleNetworkRecovered);
      navConn?.removeEventListener?.('change', handleNetworkRecovered);
    };
  }, [authState.authenticated, jobs, localEngineHealth.reachable, settings?.local_engine_url, refreshData]);

  const tryOfferCapturedUrl = useCallback(
    (rawText: string, source: CapturedLinkOffer['source']) => {
      const candidate = rawText.trim();
      if (!candidate || candidate.length > 2048 || /\s/.test(candidate)) return;
      try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
        const normalized = parsed.href;
        if (dismissedUrlsRef.current.has(normalized)) return;
        if (jobs.some((j) => j.url === normalized && !['completed', 'cancelled'].includes(j.status))) {
          return;
        }
        setCapturedOffer({ url: normalized, source });
      } catch {
        // Ignore non-URL clipboard/drop content safely
      }
    },
    [jobs]
  );

  // Optional Clipboard Link Detection (only runs when enabled by user in Settings)
  useEffect(() => {
    if (!authState.authenticated || !settings?.clipboard_watch_enabled) {
      setCapturedOffer((prev) => (prev?.source === 'clipboard' ? null : prev));
      return;
    }

    const inspectClipboard = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        if (!navigator.clipboard?.readText) return;
        const text = await navigator.clipboard.readText();
        tryOfferCapturedUrl(text, 'clipboard');
      } catch {
        // Browser denied clipboard read or tab not focused; ignore silently
      }
    };

    const handleCopy = () => {
      const selected = window.getSelection()?.toString() || '';
      if (selected) {
        tryOfferCapturedUrl(selected, 'clipboard');
      } else {
        setTimeout(() => void inspectClipboard(), 120);
      }
    };

    const handleFocus = () => {
      void inspectClipboard();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void inspectClipboard();
      }
    };

    void inspectClipboard();
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('copy', handleCopy);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('copy', handleCopy);
    };
  }, [authState.authenticated, settings?.clipboard_watch_enabled, tryOfferCapturedUrl]);

  // Optional Browser Download Capture (drag-and-drop links, ?capture= handoff, and anchor interception)
  useEffect(() => {
    if (!authState.authenticated || !settings?.browser_capture_enabled) {
      setCapturedOffer((prev) =>
        prev && prev.source !== 'clipboard' ? null : prev
      );
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const handoff = params.get('capture') || params.get('url');
    if (handoff) {
      tryOfferCapturedUrl(handoff, 'browser_handoff');
      params.delete('capture');
      params.delete('url');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }

    const handleDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('text/uri-list') || e.dataTransfer?.types?.includes('text/plain')) {
        e.preventDefault();
      }
    };

    const handleDrop = (e: DragEvent) => {
      const uriList = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '';
      const firstLine = uriList
        .split('\n')
        .map((s) => s.trim())
        .find((s) => s && !s.startsWith('#'));
      if (firstLine) {
        e.preventDefault();
        tryOfferCapturedUrl(firstLine, 'browser_drop');
      }
    };

    document.addEventListener('dragover', handleDragOver);
    document.addEventListener('drop', handleDrop);
    return () => {
      document.removeEventListener('dragover', handleDragOver);
      document.removeEventListener('drop', handleDrop);
    };
  }, [authState.authenticated, settings?.browser_capture_enabled, tryOfferCapturedUrl]);

  const handleToggleCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('turbofetch_sidebar_collapsed', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleSyncTheme = useCallback((theme_mode: ThemeMode) => {
    void apiClient
      .updateSettings({ theme_mode })
      .then((res) => setSettings(res.settings))
      .catch(() => {});
  }, []);

  const handleProfileChange = async (profile: DownloadProfileId) => {
    try {
      const res = await apiClient.updateSettings({ default_profile: profile });
      setSettings(res.settings);
    } catch {
      // ignore transient error
    }
  };

  const handleQuickAddUrl = async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    const inspect = await apiClient.inspectUrl(trimmed);
    const activeSettings = settings;
    const profile: DownloadProfileId = activeSettings?.default_profile || 'max_speed';
    const chunkMode = activeSettings?.chunk_mode || 'automatic';
    const requestedChunks =
      chunkMode === 'manual'
        ? activeSettings?.manual_chunk_count || 8
        : profile === 'max_speed'
          ? 8
          : 4;
    const target = localEngineHealth.reachable ? 'local_python_engine' : 'device_queue';

    const created = await apiClient.createJob({
      url: trimmed,
      filename: inspect.suggestedFilename || 'download.bin',
      destination_dir: activeSettings?.default_download_dir || '~/Downloads/TurboFetch',
      profile,
      execution_target: target,
      device_id: devices[0]?.id || 'dev-web-console',
      chunk_mode: chunkMode,
      requested_chunks: requestedChunks,
      chunk_size_mode: activeSettings?.chunk_size_mode || 'automatic',
      manual_chunk_size_kb: activeSettings?.manual_chunk_size_kb || 1024,
      max_retries: activeSettings?.max_retries ?? 5,
      connection_timeout_seconds: activeSettings?.connection_timeout_seconds ?? 15,
      speed_limit_kbps: activeSettings?.speed_limit_kbps ?? 0,
      auto_adjust_connections: Boolean(activeSettings?.auto_adjust_connections ?? 1),
    });

    if (target === 'local_python_engine' && activeSettings?.local_engine_url) {
      await dispatchToLocalPythonEngine(activeSettings.local_engine_url, {
        id: created.job.id,
        url: created.job.url,
        filename: created.job.filename,
        destination_dir: created.job.destination_dir,
        profile,
        chunk_mode: chunkMode,
        requested_chunks: requestedChunks,
        chunk_size_mode: activeSettings.chunk_size_mode,
        manual_chunk_size_kb: activeSettings.manual_chunk_size_kb,
        max_retries: activeSettings.max_retries,
        connection_timeout_seconds: activeSettings.connection_timeout_seconds,
        speed_limit_kbps: activeSettings.speed_limit_kbps,
        auto_adjust_connections: Boolean(activeSettings.auto_adjust_connections),
      });
    }

    await refreshData();
    setActiveScreen(target === 'device_queue' ? 'download-queue' : 'active-downloads');
  };

  const handleConfigureUrl = (rawUrl: string) => {
    setPrefillUrl(rawUrl.trim());
    setActiveScreen('new-download');
  };

  const handleJobAction = async (
    id: string,
    action: 'pause' | 'resume' | 'cancel' | 'retry' | 'restart' | 'move_up' | 'move_down'
  ) => {
    const job = jobs.find((j) => j.id === id);
    if (action === 'pause' || action === 'cancel' || action === 'restart') {
      abortBrowserTransfer(id, action === 'cancel' || action === 'restart');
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
    abortBrowserTransfer(id, true);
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

  const handleSignOut = async () => {
    try {
      await apiClient.logoutOperator();
    } catch {
      // ignore network error during sign-out
    }
    setAuthToken(null);
    setSettings(null);
    setJobs([]);
    setDevices([]);
    setHistory([]);
    setAnalytics(null);
    setWsConnected(false);
    setAuthState((prev) => ({ ...prev, authenticated: false }));
    void checkAuth();
  };

  const activeCount = jobs.filter((j) =>
    ['downloading', 'probing', 'verifying'].includes(j.status)
  ).length;
  const queueCount = jobs.filter((j) => j.status === 'queued' || j.status === 'paused').length;
  const completedCount = jobs.filter((j) => j.status === 'completed').length;

  const activeProfile: DownloadProfileId = settings?.default_profile || 'max_speed';

  if (!authState.checked) {
    return (
      <ThemeProvider initialServerTheme={settings?.theme_mode} onSyncTheme={handleSyncTheme}>
        <div className="min-h-screen bg-[var(--tf-bg-secondary)] flex items-center justify-center p-6">
          <div className="w-64 h-12 rounded-xl bg-[var(--tf-surface)] border border-[var(--tf-border)] animate-pulse" />
        </div>
      </ThemeProvider>
    );
  }

  if (!authState.authenticated) {
    return (
      <ThemeProvider initialServerTheme={settings?.theme_mode} onSyncTheme={handleSyncTheme}>
        <OperatorAuthGate
          mode={authState.mode}
          onAuthenticated={() => {
            setAuthState((prev) => ({ ...prev, authenticated: true }));
          }}
        />
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider initialServerTheme={settings?.theme_mode} onSyncTheme={handleSyncTheme}>
      <div className="min-h-screen bg-[var(--tf-bg-secondary)] text-[var(--tf-text)] flex">
        <Sidebar
          activeScreen={activeScreen}
          onSelectScreen={setActiveScreen}
          activeCount={activeCount}
          queueCount={queueCount}
          completedCount={completedCount}
          wsConnected={wsConnected}
          localEngineReachable={localEngineHealth.reachable}
          collapsed={sidebarCollapsed}
          onToggleCollapse={handleToggleCollapse}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          creatorName={settings?.creator_name}
          creatorGithubUrl={settings?.creator_github_url}
          onSignOut={() => void handleSignOut()}
        />

        <div className="flex-1 min-w-0 flex flex-col min-h-screen">
          <TopBar
            activeScreen={activeScreen}
            activeProfile={activeProfile}
            onChangeProfile={handleProfileChange}
            onOpenNewDownload={() => {
              setPrefillUrl('');
              setActiveScreen('new-download');
            }}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />

          <main className="flex-1 p-4 sm:p-6 pb-20 lg:pb-6 overflow-y-auto">
            {capturedOffer && (
              <ClipboardCaptureBanner
                offer={capturedOffer}
                busy={captureBusy}
                onDownloadNow={(url) => {
                  setCaptureBusy(true);
                  void handleQuickAddUrl(url)
                    .then(() => {
                      dismissedUrlsRef.current.add(url);
                      setCapturedOffer(null);
                    })
                    .catch((err) => {
                      setLoadError(err instanceof Error ? err.message : 'Unable to start captured download');
                    })
                    .finally(() => setCaptureBusy(false));
                }}
                onConfigure={(url) => {
                  dismissedUrlsRef.current.add(url);
                  setCapturedOffer(null);
                  handleConfigureUrl(url);
                }}
                onDismiss={(url) => {
                  dismissedUrlsRef.current.add(url);
                  setCapturedOffer(null);
                }}
              />
            )}

            {loading && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-24 rounded-xl bg-[var(--tf-surface)] border border-[var(--tf-border)] animate-pulse"
                    />
                  ))}
                </div>
                <div className="h-56 rounded-xl bg-[var(--tf-surface)] border border-[var(--tf-border)] animate-pulse" />
              </div>
            )}

            {!loading && loadError && (
              <div className="p-5 rounded-xl bg-[var(--tf-error-soft)] border border-red-300 dark:border-red-500/40 text-sm text-red-700 dark:text-red-200">
                {loadError}
              </div>
            )}

            {!loading && !loadError && settings && (
              <>
                {activeScreen === 'dashboard' && (
                  <DashboardScreen
                    jobs={jobs}
                    chunksByJob={chunksByJob}
                    eventsByJob={eventsByJob}
                    activeProfile={activeProfile}
                    localEngineReachable={localEngineHealth.reachable}
                    telemetry={telemetry}
                    onNavigate={setActiveScreen}
                    onJobAction={handleJobAction}
                    onQuickAddUrl={handleQuickAddUrl}
                    onConfigureUrl={handleConfigureUrl}
                  />
                )}

                {activeScreen === 'new-download' && (
                  <NewDownloadScreen
                    settings={settings}
                    devices={devices}
                    activeProfile={activeProfile}
                    localEngineReachable={localEngineHealth.reachable}
                    initialUrl={prefillUrl}
                    onCreated={() => {
                      setPrefillUrl('');
                      void refreshData();
                    }}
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

                {activeScreen === 'about' && (
                  <AboutScreen settings={settings} onUpdated={setSettings} />
                )}
              </>
            )}
          </main>

          <MobileNavBar
            activeScreen={activeScreen}
            activeCount={activeCount}
            queueCount={queueCount}
            onSelectScreen={setActiveScreen}
          />
        </div>
      </div>
    </ThemeProvider>
  );
}
