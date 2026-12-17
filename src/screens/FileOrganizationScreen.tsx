import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderKanban,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  formatTimestamp,
  type AppSettings,
  type DownloadJob,
  type DuplicateAction,
  type FileCategory,
  type OrganizationHistoryRecord,
  type OrganizationRule,
} from '../types/turbofetch';
import { apiClient } from '../services/apiClient';
import {
  resolveLocalPythonDuplicate,
  undoLocalPythonOrganization,
  updateLocalPythonSettings,
} from '../services/localEngineClient';

interface FileOrganizationScreenProps {
  settings: AppSettings;
  jobs: DownloadJob[];
  organizationHistory: OrganizationHistoryRecord[];
  localEngineReachable: boolean;
  onUpdated: (settings: AppSettings) => void;
  onRefresh: () => void;
}

const CATEGORIES: FileCategory[] = [
  'Documents',
  'Images',
  'Videos',
  'Audio',
  'Software',
  'Archives',
  'Other',
];

const DEFAULT_FOLDERS: Record<FileCategory, string> = {
  Documents: 'Documents',
  Images: 'Images',
  Videos: 'Videos',
  Audio: 'Audio',
  Software: 'Software',
  Archives: 'Archives',
  Other: 'Other',
};

export function FileOrganizationScreen({
  settings,
  jobs,
  organizationHistory,
  localEngineReachable,
  onUpdated,
  onRefresh,
}: FileOrganizationScreenProps) {
  const [autoOrganize, setAutoOrganize] = useState(Boolean(settings.auto_organize_enabled ?? 1));
  const [namingPattern, setNamingPattern] = useState(
    settings.organization_naming_pattern || '{filename}'
  );
  const [duplicatePolicy, setDuplicatePolicy] = useState<DuplicateAction>(
    settings.duplicate_policy || 'rename'
  );
  const [categoryFolders, setCategoryFolders] = useState<Record<FileCategory, string>>(() => {
    try {
      const parsed = JSON.parse(settings.category_folders_json || '{}');
      return { ...DEFAULT_FOLDERS, ...parsed };
    } catch {
      return DEFAULT_FOLDERS;
    }
  });
  const [rules, setRules] = useState<OrganizationRule[]>(() => {
    try {
      const parsed = JSON.parse(settings.organization_rules_json || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pendingDuplicates = useMemo(
    () => jobs.filter((j) => j.duplicate_status === 'detected'),
    [jobs]
  );

  const namingPreview = useMemo(() => {
    const today = new Date();
    const yyyy = String(today.getFullYear());
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return (namingPattern || '{filename}')
      .replace(/\{filename\}/g, 'ubuntu-24.04.iso')
      .replace(/\{name\}/g, 'ubuntu-24.04')
      .replace(/\{ext\}/g, 'iso')
      .replace(/\{category\}/g, 'Software')
      .replace(/\{domain\}/g, 'releases.ubuntu.com')
      .replace(/\{date\}/g, `${yyyy}-${mm}-${dd}`)
      .replace(/\{year\}/g, yyyy)
      .replace(/\{month\}/g, mm);
  }, [namingPattern]);

  const handleAddRule = () => {
    setRules((prev) => [
      ...prev,
      {
        id: `org_rule_${Date.now()}`,
        name: 'Custom Rule',
        match_type: 'extension',
        pattern: '.iso',
        target_category: 'Software',
        target_subfolder: 'Software/ISOs',
        enabled: true,
        priority: prev.length + 1,
      },
    ]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const res = await apiClient.updateSettings({
        auto_organize_enabled: autoOrganize,
        organization_naming_pattern: namingPattern.trim() || '{filename}',
        duplicate_policy: duplicatePolicy,
        category_folders: categoryFolders,
        organization_rules: rules,
      });
      if (localEngineReachable && settings.local_engine_url) {
        await updateLocalPythonSettings(settings.local_engine_url, {
          auto_organize_enabled: autoOrganize,
          naming_pattern: namingPattern.trim() || '{filename}',
          duplicate_policy: duplicatePolicy,
          category_folders: categoryFolders,
          organization_rules: rules,
        });
      }
      onUpdated(res.settings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save organization settings');
    } finally {
      setSaving(false);
    }
  };

  const handleResolveDuplicate = async (
    jobId: string,
    action: 'skip' | 'rename' | 'replace' | 'keep_both'
  ) => {
    await apiClient.resolveDuplicate(jobId, action);
    if (localEngineReachable && settings.local_engine_url) {
      await resolveLocalPythonDuplicate(settings.local_engine_url, jobId, action);
    }
    onRefresh();
  };

  const handleUndo = async (jobId: string) => {
    await apiClient.undoOrganization(jobId);
    if (localEngineReachable && settings.local_engine_url) {
      await undoLocalPythonOrganization(settings.local_engine_url, jobId);
    }
    onRefresh();
  };

  return (
    <form onSubmit={handleSave} className="max-w-5xl space-y-6">
      {/* Pending Duplicate Conflicts */}
      {pendingDuplicates.length > 0 && (
        <section className="bg-[var(--tf-warning-soft)] border border-amber-300 dark:border-amber-500/40 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Duplicate Files Awaiting Confirmation ({pendingDuplicates.length})</span>
          </div>
          <div className="space-y-2.5">
            {pendingDuplicates.map((job) => (
              <div
                key={job.id}
                className="p-3 rounded-lg bg-[var(--tf-surface)] border border-[var(--tf-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--tf-text)] truncate">{job.filename}</div>
                  <div className="text-[11px] text-[var(--tf-text-secondary)]">
                    {job.constraint_notice || 'Matching file already exists at organized destination.'}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {(['rename', 'keep_both', 'skip', 'replace'] as const).map((action) => (
                    <button
                      key={action}
                      type="button"
                      onClick={() => void handleResolveDuplicate(job.id, action)}
                      className={`px-2.5 py-1 rounded text-xs font-medium border capitalize ${
                        action === 'replace'
                          ? 'border-red-300 dark:border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10'
                          : 'border-[var(--tf-border)] bg-[var(--tf-bg-secondary)] text-[var(--tf-text)] hover:bg-[var(--tf-surface-hover)]'
                      }`}
                    >
                      {action.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Core Organization & Naming Rules */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <FolderKanban className="w-4 h-4 text-[var(--tf-accent)] mt-0.5 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-[var(--tf-text)]">
                Automatic File Classification & Safe Move
              </h2>
              <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
                Detects file type using binary magic-byte headers, MIME types, and extensions—moving verified files safely after SHA-256 & container checks pass.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoOrganize}
            onClick={() => setAutoOrganize((v) => !v)}
            className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium border ${
              autoOrganize
                ? 'bg-[var(--tf-accent)] border-[var(--tf-accent)] text-white'
                : 'bg-[var(--tf-surface)] border-[var(--tf-border)] text-[var(--tf-text-secondary)]'
            }`}
          >
            {autoOrganize ? 'Enabled' : 'Disabled'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-[var(--tf-border)]">
          <div className="space-y-1.5">
            <label htmlFor="org-pattern" className="block text-xs font-medium text-[var(--tf-text)]">
              Filename Pattern
            </label>
            <input
              id="org-pattern"
              type="text"
              value={namingPattern}
              onChange={(e) => setNamingPattern(e.target.value)}
              placeholder="{filename}"
              className="w-full px-3 py-2 tf-input rounded-lg text-xs font-mono"
            />
            <p className="text-[11px] text-[var(--tf-text-secondary)]">
              Variables: <code className="text-[var(--tf-text)]">{'{filename} {name} {ext} {category} {domain} {date}'}</code>
            </p>
            <p className="text-[11px] font-mono text-[var(--tf-accent)]">Preview: {namingPreview}</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="org-dup" className="block text-xs font-medium text-[var(--tf-text)]">
              Duplicate File Conflict Policy
            </label>
            <select
              id="org-dup"
              value={duplicatePolicy}
              onChange={(e) => setDuplicatePolicy(e.target.value as DuplicateAction)}
              className="w-full px-3 py-2 tf-input rounded-lg text-sm"
            >
              <option value="rename">Rename automatically (e.g. file (1).ext)</option>
              <option value="keep_both">Keep both files safely</option>
              <option value="ask">Ask before replacing (never silent overwrite)</option>
              <option value="skip">Skip duplicate download</option>
              <option value="replace">Replace existing file explicitly</option>
            </select>
            <p className="text-[11px] text-[var(--tf-text-secondary)]">
              Checks destination filename, file size, and SHA-256 checksums before moving.
            </p>
          </div>
        </div>

        {/* 7 Category Folders */}
        <div className="pt-3 border-t border-[var(--tf-border)] space-y-2.5">
          <div className="text-xs font-medium text-[var(--tf-text)]">
            Category Destination Folders (Relative to {settings.default_download_dir})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {CATEGORIES.map((cat) => (
              <div key={cat} className="space-y-1">
                <label
                  htmlFor={`cat-${cat}`}
                  className="block text-[11px] font-medium text-[var(--tf-text-secondary)]"
                >
                  {cat}
                </label>
                <input
                  id={`cat-${cat}`}
                  type="text"
                  value={categoryFolders[cat] || cat}
                  onChange={(e) =>
                    setCategoryFolders((prev) => ({ ...prev, [cat]: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 tf-input rounded text-xs font-mono"
                />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Deterministic Custom Rules */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--tf-text)]">Custom Routing Rules</h3>
            <p className="text-xs text-[var(--tf-text-secondary)]">
              Evaluated deterministically in priority order by file extension, filename keyword, or source domain.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddRule}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--tf-border)] bg-[var(--tf-bg-secondary)] hover:bg-[var(--tf-surface-hover)] text-xs font-medium text-[var(--tf-text)]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Rule</span>
          </button>
        </div>

        {rules.length === 0 ? (
          <p className="text-xs text-[var(--tf-text-secondary)]">
            No custom rules added. Magic-byte and MIME classification routes files into the 7 category folders above.
          </p>
        ) : (
          <div className="space-y-2.5">
            {rules.map((rule, idx) => (
              <div
                key={rule.id}
                className="p-3 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] flex flex-wrap items-center gap-2.5"
              >
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, enabled: e.target.checked } : r))
                    )
                  }
                  className="w-4 h-4 accent-[var(--tf-accent)] rounded"
                />
                <select
                  value={rule.match_type}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((r, i) =>
                        i === idx
                          ? { ...r, match_type: e.target.value as OrganizationRule['match_type'] }
                          : r
                      )
                    )
                  }
                  className="px-2 py-1 tf-input rounded text-xs"
                >
                  <option value="extension">Extension</option>
                  <option value="keyword">Filename Keyword</option>
                  <option value="domain">Source Domain</option>
                </select>
                <input
                  type="text"
                  value={rule.pattern}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, pattern: e.target.value } : r))
                    )
                  }
                  placeholder=".iso or releases.ubuntu.com"
                  className="w-40 px-2.5 py-1 tf-input rounded text-xs font-mono"
                />
                <select
                  value={rule.target_category}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((r, i) =>
                        i === idx ? { ...r, target_category: e.target.value as FileCategory } : r
                      )
                    )
                  }
                  className="px-2 py-1 tf-input rounded text-xs"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={rule.target_subfolder || ''}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, target_subfolder: e.target.value } : r))
                    )
                  }
                  placeholder="Subfolder (e.g. Software/ISOs)"
                  className="flex-1 min-w-36 px-2.5 py-1 tf-input rounded text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => setRules((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-1.5 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400"
                  aria-label="Delete organization rule"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div className="p-3 rounded-lg bg-[var(--tf-error-soft)] border border-red-300 dark:border-red-500/40 text-xs text-red-700 dark:text-red-200">
          {error}
        </div>
      )}

      <div className="flex items-center justify-between">
        <div className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
          {saved && (
            <>
              <CheckCircle2 className="w-4 h-4" />
              <span>Organization rules saved</span>
            </>
          )}
        </div>
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg whitespace-nowrap"
        >
          {saving ? 'Saving...' : 'Save Organization Settings'}
        </button>
      </div>

      {/* Organization History & Undo */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-bg-secondary)]">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">
            Recent Automatic Organization Log
          </h3>
        </div>
        {organizationHistory.length === 0 ? (
          <div className="px-5 py-8 text-xs text-[var(--tf-text-secondary)] text-center">
            Completed files moved by Automatic File Organization appear here with one-click Undo.
          </div>
        ) : (
          <div className="divide-y divide-[var(--tf-border)]">
            {organizationHistory.map((item) => (
              <div
                key={item.id}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--tf-text)] truncate">
                    {item.filename} · <span className="text-[var(--tf-accent)]">{item.category}</span>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--tf-text-secondary)] truncate">
                    {item.original_path} → {item.organized_path}
                  </div>
                  <div className="text-[11px] text-[var(--tf-text-secondary)]">
                    {formatTimestamp(item.moved_at)}
                    {item.matched_rule ? ` · Rule: ${item.matched_rule}` : ''}
                    {item.undone ? ' · Undone' : ''}
                  </div>
                </div>
                {!item.undone && (
                  <button
                    type="button"
                    onClick={() => void handleUndo(item.job_id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--tf-border)] bg-[var(--tf-bg-secondary)] hover:bg-[var(--tf-surface-hover)] text-xs font-medium text-[var(--tf-text)] shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Undo Move</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </form>
  );
}
