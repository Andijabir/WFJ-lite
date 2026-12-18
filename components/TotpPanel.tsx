'use client';

import { useState } from 'react';
import { Shield, X } from 'lucide-react';

interface TotpPanelProps {
  sessionToken: string;
  totpEnabled: boolean;
  onStatusChanged: (enabled: boolean) => void;
  onClose: () => void;
}

export default function TotpPanel({
  sessionToken,
  totpEnabled,
  onStatusChanged,
  onClose,
}: TotpPanelProps) {
  const [secret, setSecret] = useState<string | null>(null);
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleStartSetup = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/admin/totp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ action: 'setup' }),
      });
      const data = (await res.json()) as {
        secret?: string;
        otpauthUri?: string;
        error?: string;
      };
      if (!res.ok || !data.secret) {
        setError(data.error || 'Could not initialize TOTP setup.');
        return;
      }
      setSecret(data.secret);
      setOtpauthUri(data.otpauthUri || null);
    } catch {
      setError('Network error initializing TOTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/admin/totp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ action: 'verify', code }),
      });
      const data = (await res.json()) as { totpEnabled?: boolean; error?: string };
      if (!res.ok || !data.totpEnabled) {
        setError(data.error || 'Invalid 6-digit code.');
        return;
      }
      setSecret(null);
      setOtpauthUri(null);
      setCode('');
      onStatusChanged(true);
    } catch {
      setError('Network error verifying TOTP code.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/admin/totp', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ password: disablePassword }),
      });
      const data = (await res.json()) as { totpEnabled?: boolean; error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to disable TOTP.');
        return;
      }
      setDisablePassword('');
      onStatusChanged(false);
    } catch {
      setError('Network error disabling TOTP.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Optional TOTP Two-Factor Security"
      className="rounded-lg border border-slate-200 bg-white p-6 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <Shield className="h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">
            Two-Factor Authentication (TOTP)
          </h2>
          <span className="text-xs text-slate-500 whitespace-nowrap">
            · {totpEnabled ? 'Enabled' : 'Disabled'}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close TOTP Security Panel"
          className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {!totpEnabled ? (
        !secret ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-slate-600">
              Require a 6-digit RFC 6238 authenticator code when signing in to{' '}
              <code className="text-xs">/admin123</code>.
            </p>
            <button
              type="button"
              onClick={handleStartSetup}
              disabled={busy}
              className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {busy ? 'Generating...' : 'Enable TOTP'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleVerify} className="space-y-4">
            <div className="space-y-1 text-sm">
              <p className="font-medium text-slate-900">
                Add this Base32 secret to your authenticator app:
              </p>
              <pre className="overflow-x-auto rounded bg-slate-900 px-3 py-2 text-xs text-slate-100">
                <code>{secret}</code>
              </pre>
              {otpauthUri && (
                <p className="break-all font-mono text-xs text-slate-500">{otpauthUri}</p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
              <div className="flex-1 space-y-1">
                <label htmlFor="totp-verify-code" className="block text-sm font-medium text-slate-700">
                  6-Digit Verification Code
                </label>
                <input
                  id="totp-verify-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="123456"
                  required
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                Verify &amp; Activate
              </button>
            </div>
          </form>
        )
      ) : (
        <form onSubmit={handleDisable} className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
          <div className="flex-1 space-y-1">
            <label htmlFor="totp-disable-pw" className="block text-sm font-medium text-slate-700">
              Confirm Password to Disable TOTP
            </label>
            <input
              id="totp-disable-pw"
              type="password"
              value={disablePassword}
              onChange={(e) => setDisablePassword(e.target.value)}
              required
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-md border border-red-300 bg-white px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Disable TOTP
          </button>
        </form>
      )}
    </section>
  );
}
