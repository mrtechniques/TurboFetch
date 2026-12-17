import React, { useState } from 'react';
import { ArrowDownToLine, LockKeyhole, ShieldCheck, Sun, Moon, Monitor } from 'lucide-react';
import { apiClient, setAuthToken } from '../../services/apiClient';
import { useTheme } from '../../theme/ThemeProvider';

interface OperatorAuthGateProps {
  mode: 'env_passcode' | 'claimed' | 'setup_required';
  onAuthenticated: () => void;
}

export function OperatorAuthGate({ mode, onAuthenticated }: OperatorAuthGateProps) {
  const { mode: themeMode, cycleMode } = useTheme();
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetup = mode === 'setup_required';
  const ThemeIcon = themeMode === 'dark' ? Moon : themeMode === 'system' ? Monitor : Sun;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSetup) {
      if (passcode.length < 8) {
        setError('Operator passcode must be at least 8 characters.');
        return;
      }
      if (passcode !== confirmPasscode) {
        setError('Passcodes do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = isSetup
        ? await apiClient.setupOperator(passcode, email.trim() || undefined)
        : await apiClient.loginOperator(passcode);
      setAuthToken(res.token);
      setPasscode('');
      setConfirmPasscode('');
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--tf-bg-secondary)] text-[var(--tf-text)] flex flex-col">
      <header className="h-16 px-6 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[var(--tf-accent)] flex items-center justify-center">
            <ArrowDownToLine className="w-4 h-4 text-white" />
          </div>
          <span className="text-base font-bold tracking-tight text-[var(--tf-text)]">TURBOFETCH</span>
        </div>

        <button
          type="button"
          onClick={cycleMode}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg text-xs font-medium text-[var(--tf-text)] hover:bg-[var(--tf-surface-hover)]"
        >
          <ThemeIcon className="w-3.5 h-3.5" />
          <span className="capitalize">{themeMode}</span>
        </button>
      </header>

      <div className="flex-1 flex items-center justify-center p-4">
        <form
          onSubmit={handleSubmit}
          className="w-full max-w-md bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-5 shadow-xs"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-[var(--tf-accent-soft)] border border-[var(--tf-border)] flex items-center justify-center shrink-0">
              {isSetup ? (
                <ShieldCheck className="w-5 h-5 text-[var(--tf-accent)]" />
              ) : (
                <LockKeyhole className="w-5 h-5 text-[var(--tf-accent)]" />
              )}
            </div>
            <div>
              <h1 className="text-lg font-semibold text-[var(--tf-text)]">
                {isSetup ? 'Claim Operator Access' : 'Sign In to Control Plane'}
              </h1>
              <p className="text-xs text-[var(--tf-text-secondary)] mt-1 leading-relaxed">
                {isSetup
                  ? 'First-run setup: set an operator passcode (hashed on the server) to lock job controls, device pairing, and settings.'
                  : mode === 'env_passcode'
                    ? 'Enter your configured TURBOFETCH_ADMIN_PASSCODE to open an authenticated session.'
                    : 'Enter your operator passcode to manage transfers, queues, and paired devices.'}
              </p>
            </div>
          </div>

          {isSetup && (
            <div className="space-y-1.5">
              <label htmlFor="op-email" className="block text-xs font-medium text-[var(--tf-text)]">
                Operator Email (Optional)
              </label>
              <input
                id="op-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="operator@example.com"
                className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="op-passcode" className="block text-xs font-medium text-[var(--tf-text)]">
              Operator Passcode
            </label>
            <input
              id="op-passcode"
              type="password"
              required
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={isSetup ? 'Minimum 8 characters' : 'Enter operator passcode'}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
            />
          </div>

          {isSetup && (
            <div className="space-y-1.5">
              <label
                htmlFor="op-passcode-confirm"
                className="block text-xs font-medium text-[var(--tf-text)]"
              >
                Confirm Passcode
              </label>
              <input
                id="op-passcode-confirm"
                type="password"
                required
                autoComplete="new-password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                placeholder="Re-enter passcode"
                className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
              />
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-[var(--tf-error-soft)] border border-red-300 dark:border-red-500/40 text-xs text-red-700 dark:text-red-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-50"
          >
            {submitting
              ? isSetup
                ? 'Securing Control Plane...'
                : 'Signing In...'
              : isSetup
                ? 'Set Passcode & Continue'
                : 'Unlock Control Plane'}
          </button>

          <p className="text-[11px] text-[var(--tf-text-secondary)] text-center leading-relaxed">
            Session tokens stay strictly in memory and expire automatically. Files always transfer directly to your device without server proxying.
          </p>
        </form>
      </div>
    </div>
  );
}
