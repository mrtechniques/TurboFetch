import React, { useState } from 'react';
import { ArrowRight, KeyRound, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  apiClient,
  setControlPlaneToken,
  type AuthStatusResponse,
} from '../../services/apiClient';

interface OperatorAccessGateProps {
  authStatus: AuthStatusResponse | null;
  statusError: string | null;
  onRetryStatus: () => void;
  onAuthenticated: () => void;
}

export function OperatorAccessGate({
  authStatus,
  statusError,
  onRetryStatus,
  onAuthenticated,
}: OperatorAccessGateProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [operatorEmail, setOperatorEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetup = authStatus?.mode === 'unclaimed';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSetup) {
      if (passcode.length < 8) {
        setError('Passcode must be at least 8 characters long.');
        return;
      }
      if (passcode !== confirmPasscode) {
        setError('Passcodes do not match.');
        return;
      }
    } else if (!passcode) {
      setError('Enter your operator passcode.');
      return;
    }

    setSubmitting(true);
    try {
      const res = isSetup
        ? await apiClient.setupOperator(passcode, operatorEmail)
        : await apiClient.loginOperator(passcode);

      setControlPlaneToken(res.token);
      setPasscode('');
      setConfirmPasscode('');
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--tf-bg-secondary)] text-[var(--tf-text)] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-2xl shadow-sm p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--tf-accent-soft)] border border-[var(--tf-accent)]/25 flex items-center justify-center shrink-0">
            {isSetup ? (
              <ShieldCheck className="w-5 h-5 text-[var(--tf-accent)]" />
            ) : (
              <Lock className="w-5 h-5 text-[var(--tf-accent)]" />
            )}
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[var(--tf-text)]">
              {isSetup ? 'Initialize TurboFetch Control Plane' : 'Unlock TurboFetch Control Plane'}
            </h1>
            <p className="text-xs text-[var(--tf-text-secondary)]">
              {isSetup
                ? 'First-run operator claim — sets a hashed passcode for control plane access.'
                : authStatus?.mode === 'env'
                  ? 'Authenticated via server operator passcode.'
                  : 'Enter your operator passcode to manage devices, queue, and settings.'}
            </p>
          </div>
        </div>

        {statusError && (
          <div className="p-3.5 rounded-xl bg-[var(--tf-error-soft)] border border-red-300 dark:border-red-500/40 text-xs text-red-700 dark:text-red-200 flex items-center justify-between gap-3">
            <span>{statusError}</span>
            <button
              type="button"
              onClick={onRetryStatus}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--tf-surface)] border border-[var(--tf-border)] text-[var(--tf-text)] shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {authStatus && (
          <form onSubmit={handleSubmit} className="space-y-4">
            {isSetup && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--tf-text-secondary)]">
                  Operator Label / Email (optional)
                </label>
                <input
                  type="email"
                  value={operatorEmail}
                  onChange={(e) => setOperatorEmail(e.target.value)}
                  placeholder="operator@example.com"
                  autoComplete="email"
                  className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--tf-text-secondary)]">
                {isSetup ? 'Create Operator Passcode (min. 8 characters)' : 'Operator Passcode'}
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[var(--tf-text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder={isSetup ? 'Minimum 8 characters' : 'Enter operator passcode'}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  className="w-full pl-10 pr-3.5 py-2.5 tf-input rounded-lg text-sm"
                />
              </div>
            </div>

            {isSetup && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--tf-text-secondary)]">
                  Confirm Operator Passcode
                </label>
                <input
                  type="password"
                  required
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Re-enter passcode"
                  autoComplete="new-password"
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
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-60"
            >
              <span>
                {submitting
                  ? 'Verifying...'
                  : isSetup
                    ? 'Claim Operator Access'
                    : 'Unlock Control Plane'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        )}

        <div className="pt-2 border-t border-[var(--tf-border)] text-[11px] text-[var(--tf-text-secondary)] leading-relaxed">
          Session tokens stay in browser memory only and expire after 12 hours. Paired Windows and
          Android engines continue using their scoped device Bearer tokens.
        </div>
      </div>
    </div>
  );
}
