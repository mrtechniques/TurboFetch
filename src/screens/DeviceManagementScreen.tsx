import React, { useState } from 'react';
import { Copy, KeyRound, Laptop, Plus, Smartphone, Trash2, Globe } from 'lucide-react';
import { apiClient } from '../services/apiClient';
import { formatTimestamp, type DeviceRecord } from '../types/turbofetch';

interface DeviceManagementScreenProps {
  devices: DeviceRecord[];
  onRefresh: () => void;
}

export function DeviceManagementScreen({ devices, onRefresh }: DeviceManagementScreenProps) {
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<'windows' | 'android' | 'web'>('windows');
  const [engineVersion, setEngineVersion] = useState('1.0.0');
  const [creating, setCreating] = useState(false);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiClient.registerDevice({
        name: name.trim(),
        platform,
        engine_version: engineVersion.trim() || '1.0.0',
      });
      setIssuedToken(res.issuedTokenOnce);
      setName('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Device registration failed');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiClient.deleteDevice(id);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke device');
    }
  };

  const handleCopyToken = async () => {
    if (!issuedToken) return;
    await navigator.clipboard.writeText(issuedToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="max-w-5xl space-y-6">
      <form
        onSubmit={handleRegister}
        className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-5 space-y-4"
      >
        <div>
          <h2 className="font-display text-base font-semibold text-slate-100">
            Pair New Client Device
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Issues a device-specific Bearer token stored as a SHA-256 hash on the control server.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Workstation Windows 11"
            className="px-3.5 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
          />
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value as 'windows' | 'android' | 'web')}
            className="px-3.5 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
          >
            <option value="windows">Windows Desktop (Flutter + Python)</option>
            <option value="android">Android Mobile (Flutter + Kotlin)</option>
            <option value="web">Web Console</option>
          </select>
          <div className="flex gap-2">
            <input
              type="text"
              value={engineVersion}
              onChange={(e) => setEngineVersion(e.target.value)}
              placeholder="1.0.0"
              className="w-24 px-3 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={creating}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{creating ? 'Pairing...' : 'Issue Token'}</span>
            </button>
          </div>
        </div>

        {error && <div className="text-xs text-red-400">{error}</div>}

        {issuedToken && (
          <div className="p-4 rounded-lg bg-[#070D1A] border border-cyan-500/40 space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-cyan-300">
              <KeyRound className="w-4 h-4" />
              <span>One-time Device Bearer Token (copy now — only SHA-256 hash is retained)</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <code className="text-xs font-mono text-slate-100 break-all">{issuedToken}</code>
              <button
                type="button"
                onClick={handleCopyToken}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#152544] text-cyan-300 text-xs rounded-md whitespace-nowrap shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copied ? 'Copied' : 'Copy Token'}</span>
              </button>
            </div>
          </div>
        )}
      </form>

      <section className="bg-[#101A30] border border-[#1E2E4E] rounded-xl divide-y divide-[#1E2E4E]">
        {devices.map((dev) => {
          const Icon =
            dev.platform === 'windows' ? Laptop : dev.platform === 'android' ? Smartphone : Globe;
          return (
            <div
              key={dev.id}
              className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#070D1A] border border-[#1E2E4E] flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-cyan-400" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-100 truncate">{dev.name}</div>
                  <div className="text-xs text-slate-400 font-mono mt-0.5 flex flex-wrap items-center gap-2">
                    <span className="capitalize">{dev.platform}</span>
                    <span aria-hidden="true">·</span>
                    <span>Engine {dev.engine_version}</span>
                    <span aria-hidden="true">·</span>
                    <span>Prefix {dev.token_prefix}…</span>
                    <span aria-hidden="true">·</span>
                    <span>Last seen {formatTimestamp(dev.last_seen_at)}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span
                  className={`text-xs font-mono ${
                    dev.status === 'connected' ? 'text-emerald-400' : 'text-slate-300'
                  }`}
                >
                  {dev.status}
                </span>
                {dev.id !== 'dev-web-console' && (
                  <button
                    type="button"
                    onClick={() => handleDelete(dev.id)}
                    className="p-2 text-slate-400 hover:text-red-400 bg-[#070D1A] border border-[#1E2E4E] rounded-lg"
                    title="Revoke device token"
                    aria-label={`Revoke ${dev.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
