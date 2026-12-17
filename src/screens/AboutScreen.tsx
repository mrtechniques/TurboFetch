import React, { useEffect, useState } from 'react';
import { CheckCircle2, Code2, ExternalLink, Pencil, UserCheck } from 'lucide-react';
import { apiClient } from '../services/apiClient';
import type { AppSettings } from '../types/turbofetch';

interface AboutScreenProps {
  settings: AppSettings;
  onUpdated: (settings: AppSettings) => void;
}

function getSafeGithubUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname === 'www.github.com')) {
      return u.href;
    }
  } catch {
    return null;
  }
  return null;
}

export function AboutScreen({ settings, onUpdated }: AboutScreenProps) {
  const [openApiPreview, setOpenApiPreview] = useState<string>('');
  const [editingCredit, setEditingCredit] = useState(false);
  const [creatorName, setCreatorName] = useState(settings.creator_name || 'Shajith');
  const [githubUrl, setGithubUrl] = useState(settings.creator_github_url || '');
  const [saving, setSaving] = useState(false);
  const [creditError, setCreditError] = useState<string | null>(null);
  const [creditSaved, setCreditSaved] = useState(false);

  useEffect(() => {
    setCreatorName(settings.creator_name || 'Shajith');
    setGithubUrl(settings.creator_github_url || '');
  }, [settings.creator_name, settings.creator_github_url]);

  useEffect(() => {
    apiClient
      .getOpenApi()
      .then((data) => setOpenApiPreview(JSON.stringify(data, null, 2)))
      .catch(() => setOpenApiPreview('OpenAPI schema unavailable'));
  }, []);

  const verifiedGithub = getSafeGithubUrl(settings.creator_github_url);

  const handleSaveCredits = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreditError(null);
    setCreditSaved(false);
    setSaving(true);
    try {
      const res = await apiClient.updateSettings({
        creator_name: creatorName.trim() || 'Shajith',
        creator_github_url: githubUrl.trim(),
      });
      onUpdated(res.settings);
      setEditingCredit(false);
      setCreditSaved(true);
      setTimeout(() => setCreditSaved(false), 2000);
    } catch (err) {
      setCreditError(err instanceof Error ? err.message : 'Unable to save GitHub attribution');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-3">
        <h2 className="text-2xl font-bold text-[var(--tf-text)]">TURBOFETCH</h2>
        <p className="text-sm text-[var(--tf-accent)] font-medium">Download Faster. Go Further.</p>
        <p className="text-sm text-[var(--tf-text-secondary)] leading-relaxed max-w-2xl">
          TURBOFETCH is a cross-platform high-speed download manager designed around a strict direct-to-device transport architecture. Files travel directly from origin servers to your Windows, Android, or local Python engine without ever routing payloads through the central Instabox.sh synchronization server.
        </p>
      </section>

      {/* Creator Credits & GitHub Attribution */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[var(--tf-accent-soft)] border border-[var(--tf-border)] flex items-center justify-center shrink-0">
              <UserCheck className="w-5 h-5 text-[var(--tf-accent)]" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[var(--tf-text)]">
                Creator & Project Credits
              </h3>
              <p className="text-xs text-[var(--tf-text-secondary)]">
                Created and maintained by{' '}
                <span className="font-semibold text-[var(--tf-text)]">
                  {settings.creator_name || 'Shajith'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {verifiedGithub && (
              <a
                href={verifiedGithub}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>View on GitHub</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button
              type="button"
              onClick={() => setEditingCredit((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[var(--tf-bg-secondary)] hover:bg-[var(--tf-surface-hover)] border border-[var(--tf-border)] text-xs font-medium text-[var(--tf-text)] rounded-lg whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{verifiedGithub ? 'Edit Credits' : 'Link GitHub'}</span>
            </button>
          </div>
        </div>

        {!verifiedGithub && !editingCredit && (
          <p className="text-xs text-[var(--tf-text-secondary)] bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg p-3">
            No GitHub profile or repository URL is linked yet. Click <strong>Link GitHub</strong> to attach your verified{' '}
            <code className="text-[var(--tf-text)]">https://github.com/...</code> URL.
          </p>
        )}

        {creditSaved && (
          <div className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            <span>Creator attribution updated</span>
          </div>
        )}

        {editingCredit && (
          <form
            onSubmit={handleSaveCredits}
            className="pt-3 border-t border-[var(--tf-border)] grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            <div className="space-y-1.5">
              <label htmlFor="ab-creator" className="block text-xs font-medium text-[var(--tf-text)]">
                Creator Name
              </label>
              <input
                id="ab-creator"
                type="text"
                value={creatorName}
                onChange={(e) => setCreatorName(e.target.value)}
                placeholder="Shajith"
                className="w-full px-3 py-2 tf-input rounded-lg text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ab-github" className="block text-xs font-medium text-[var(--tf-text)]">
                GitHub Profile or Repository URL
              </label>
              <input
                id="ab-github"
                type="url"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                placeholder="https://github.com/your-username"
                className="w-full px-3 py-2 tf-input rounded-lg text-sm font-mono"
              />
            </div>
            {creditError && (
              <div className="sm:col-span-2 text-xs text-red-600 dark:text-red-400">
                {creditError}
              </div>
            )}
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingCredit(false)}
                className="px-3 py-1.5 text-xs text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-xs font-medium rounded-lg"
              >
                {saving ? 'Saving...' : 'Save Credits'}
              </button>
            </div>
          </form>
        )}
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">A. TurboFetch Core</h3>
          <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
            Python 3 + asyncio + aiohttp/httpx + SQLite local engine. Executes parallel HTTP Range requests, Content-Range validation, ETag/Last-Modified resume verification, adaptive 4–64 / 4–16 scaling, and SHA-256 verification.
          </p>
        </div>
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">B. TurboFetch Server</h3>
          <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
            FastAPI + SQLAlchemy (PostgreSQL-ready / SQLite dev) hosted on Instabox.sh VPS. Handles device Bearer tokens, SSRF-guarded URL inspection, WebSocket live updates, and queue synchronization.
          </p>
        </div>
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">C. TurboFetch Desktop</h3>
          <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
            Flutter Windows shell spawning the local Python TurboFetch Core daemon via loopback IPC (127.0.0.1:47820) with native file pickers and system notifications.
          </p>
        </div>
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">D. TurboFetch Mobile</h3>
          <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
            Flutter Android client backed by native Kotlin ForegroundService, WorkManager recovery, persistent progress notifications, and battery-aware Balanced profile execution.
          </p>
        </div>
      </div>

      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-[var(--tf-text)]">
            Live Control Plane OpenAPI 3.1 Specification
          </h3>
          <span className="text-xs font-mono text-[var(--tf-text-secondary)]">
            /api/v1/openapi.json
          </span>
        </div>
        <pre className="p-4 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] text-xs font-mono text-[var(--tf-text)] overflow-x-auto max-h-72">
          {openApiPreview}
        </pre>
      </section>
    </div>
  );
}
