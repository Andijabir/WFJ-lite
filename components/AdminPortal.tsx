'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { LogOut, Shield } from 'lucide-react';
import type { ApiKeyRecord } from '@/lib/db';
import ApiKeysPanel from './ApiKeysPanel';
import McpConfigPanel from './McpConfigPanel';
import TotpPanel from './TotpPanel';

type PortalView = 'loading' | 'claim' | 'login' | 'dashboard';
type DashboardTab = 'api' | 'mcp';

interface StatusResponse {
  claimed: boolean;
  authenticated: boolean;
  email?: string | null;
  totpEnabled?: boolean;
}

export default function AdminPortal() {
  const [view, setView] = useState<PortalView>('loading');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [ownerEmail, setOwnerEmail] = useState<string>('');
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [activeTab, setActiveTab] = useState<DashboardTab>('api');
  const [showTotpPanel, setShowTotpPanel] = useState(false);

  // Claim form state
  const [claimEmail, setClaimEmail] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [claimConfirm, setClaimConfirm] = useState('');
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimBusy, setClaimBusy] = useState(false);

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginTotp, setLoginTotp] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);

  // Dashboard data
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [latestRawKey, setLatestRawKey] = useState<string | null>(null);

  const loadKeys = useCallback(async (token: string) => {
    const res = await fetch('/api/admin/keys', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { keys: ApiKeyRecord[] };
      setKeys(data.keys || []);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const headers: HeadersInit = sessionToken
      ? { Authorization: `Bearer ${sessionToken}` }
      : {};
    fetch('/api/admin/status', { headers, cache: 'no-store' })
      .then((res) => res.json() as Promise<StatusResponse>)
      .then(async (data) => {
        if (!active) return;
        setTotpEnabled(Boolean(data.totpEnabled));
        if (!data.claimed) {
          setView('claim');
          return;
        }
        if (!data.authenticated || !sessionToken) {
          setView('login');
          return;
        }
        setOwnerEmail(data.email || '');
        await loadKeys(sessionToken);
        if (active) setView('dashboard');
      })
      .catch(() => {
        if (active) setView('login');
      });
    return () => {
      active = false;
    };
  }, [loadKeys, sessionToken]);

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaimError(null);

    const trimmedEmail = claimEmail.trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(trimmedEmail)) {
      setClaimError('Email must contain "@" with characters before and after it.');
      return;
    }
    if (claimPassword.length < 6) {
      setClaimError('Password must be at least 6 characters.');
      return;
    }
    if (claimPassword !== claimConfirm) {
      setClaimError('Passwords do not match.');
      return;
    }

    setClaimBusy(true);
    try {
      const res = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: trimmedEmail,
          password: claimPassword,
          confirmPassword: claimConfirm,
        }),
      });
      const data = (await res.json()) as { claimed?: boolean; error?: string };
      if (!res.ok) {
        setClaimError(data.error || 'Could not claim ownership.');
        return;
      }

      setLoginEmail(trimmedEmail);
      setClaimPassword('');
      setClaimConfirm('');
      setLoginNotice('Ownership claimed. Sign in with your email and password.');
      setView('login');
    } catch {
      setClaimError('Network error while claiming ownership.');
    } finally {
      setClaimBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginNotice(null);
    setLoginBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail.trim(),
          password: loginPassword,
          totpCode: totpEnabled ? loginTotp.trim() : undefined,
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        email?: string;
        totpEnabled?: boolean;
        totpRequired?: boolean;
        error?: string;
      };
      if (!res.ok || !data.token) {
        if (data.totpRequired) {
          setTotpEnabled(true);
        }
        setLoginError(data.error || 'Invalid credentials.');
        return;
      }

      setLoginPassword('');
      setLoginTotp('');
      setOwnerEmail(data.email || loginEmail.trim());
      setTotpEnabled(Boolean(data.totpEnabled));
      setSessionToken(data.token);
      await loadKeys(data.token);
      setView('dashboard');
    } catch {
      setLoginError('Network error while signing in.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    if (sessionToken) {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` },
      }).catch(() => {});
    }
    setSessionToken(null);
    setKeys([]);
    setLatestRawKey(null);
    setShowTotpPanel(false);
    setView('login');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-6 px-6 py-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              WJF-lite
            </Link>
            {view === 'dashboard' && ownerEmail && (
              <span className="hidden sm:inline text-xs text-slate-500 truncate max-w-[240px]">
                · {ownerEmail}
              </span>
            )}
          </div>

          {view === 'dashboard' ? (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowTotpPanel((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                {totpEnabled ? 'TOTP Active' : 'Security (TOTP)'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign Out
              </button>
            </div>
          ) : (
            <Link
              href="/"
              className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
            >
              Back to Installer
            </Link>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-10">
        {view === 'loading' && (
          <div className="mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-8 space-y-4">
            <div className="h-6 w-40 rounded bg-slate-200 animate-pulse" />
            <div className="h-10 w-full rounded bg-slate-100 animate-pulse" />
            <div className="h-10 w-full rounded bg-slate-100 animate-pulse" />
          </div>
        )}

        {view === 'claim' && (
          <section className="mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-8 space-y-6">
            <div className="space-y-1.5">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Claim Ownership
              </h1>
              <p className="text-sm text-slate-600">
                Set your owner email and password to lock this WJF-lite instance.
              </p>
            </div>

            {claimError && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
              >
                {claimError}
              </div>
            )}

            <form onSubmit={handleClaim} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <label htmlFor="claim-email" className="block text-sm font-medium text-slate-700">
                  Email
                </label>
                <input
                  id="claim-email"
                  type="text"
                  inputMode="email"
                  autoComplete="email"
                  value={claimEmail}
                  onChange={(e) => setClaimEmail(e.target.value)}
                  placeholder="you@domain.com"
                  required
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="claim-password" className="block text-sm font-medium text-slate-700">
                  Password
                </label>
                <input
                  id="claim-password"
                  type="password"
                  autoComplete="new-password"
                  value={claimPassword}
                  onChange={(e) => setClaimPassword(e.target.value)}
                  required
                  minLength={6}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="claim-confirm" className="block text-sm font-medium text-slate-700">
                  Confirm Password
                </label>
                <input
                  id="claim-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={claimConfirm}
                  onChange={(e) => setClaimConfirm(e.target.value)}
                  required
                  minLength={6}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              <button
                type="submit"
                disabled={claimBusy}
                className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {claimBusy ? 'Claiming...' : 'Claim Ownership'}
              </button>
            </form>
          </section>
        )}

        {view === 'login' && (
          <section className="mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-8 space-y-6">
            <div className="space-y-1.5">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Sign in to WJF-lite
              </h1>
              <p className="text-sm text-slate-600">
                Enter your owner credentials to manage API keys and MCP settings.
              </p>
            </div>

            {loginNotice && (
              <div
                role="status"
                className="rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800"
              >
                {loginNotice}
              </div>
            )}

            {loginError && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
              >
                {loginError}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="login-email" className="block text-sm font-medium text-slate-700">
                  Email
                </label>
                <input
                  id="login-email"
                  type="text"
                  inputMode="email"
                  autoComplete="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="you@domain.com"
                  required
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  required
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              {totpEnabled && (
                <div className="space-y-1.5">
                  <label htmlFor="login-totp" className="block text-sm font-medium text-slate-700">
                    Authenticator Code (TOTP)
                  </label>
                  <input
                    id="login-totp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={loginTotp}
                    onChange={(e) => setLoginTotp(e.target.value)}
                    placeholder="123456"
                    required
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loginBusy}
                className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {loginBusy ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          </section>
        )}

        {view === 'dashboard' && sessionToken && (
          <div className="space-y-6">
            {showTotpPanel && (
              <TotpPanel
                sessionToken={sessionToken}
                totpEnabled={totpEnabled}
                onStatusChanged={(enabled) => setTotpEnabled(enabled)}
                onClose={() => setShowTotpPanel(false)}
              />
            )}

            <div className="flex items-center justify-between gap-4">
              <div
                role="tablist"
                aria-label="WJF-lite sections"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'api'}
                  onClick={() => setActiveTab('api')}
                  className={`rounded px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'api'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  API
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'mcp'}
                  onClick={() => setActiveTab('mcp')}
                  className={`rounded px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'mcp'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  MCP
                </button>
              </div>
            </div>

            {activeTab === 'api' ? (
              <ApiKeysPanel
                sessionToken={sessionToken}
                keys={keys}
                latestRawKey={latestRawKey}
                onKeyCreated={(rawKey, created) => {
                  setLatestRawKey(rawKey);
                  setKeys((prev) => [created, ...prev]);
                }}
                onKeyRevoked={(id) => {
                  setKeys((prev) =>
                    prev.map((k) =>
                      k.id === id ? { ...k, revokedAt: new Date().toISOString() } : k
                    )
                  );
                }}
              />
            ) : (
              <McpConfigPanel
                sessionToken={sessionToken}
                latestRawKey={latestRawKey}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
