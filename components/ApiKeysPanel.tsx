'use client';

import { useState } from 'react';
import { Check, Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import type { ApiKeyRecord, ApiScope } from '@/lib/db';
import { copyTextToClipboard } from '@/lib/clipboard';

interface ApiKeysPanelProps {
  sessionToken: string;
  keys: ApiKeyRecord[];
  latestRawKey: string | null;
  onKeyCreated: (rawKey: string, key: ApiKeyRecord) => void;
  onKeyRevoked: (id: string) => void;
}

const AUTH_PRESETS: Array<{ value: string; label: string; scopes: ApiScope[] }> = [
  {
    value: 'full_access',
    label: 'Full Authorization (Recommended for AI Agent)',
    scopes: ['full_access'],
  },
  {
    value: 'files_only',
    label: 'Deploy public_html Only',
    scopes: ['files:read', 'files:write', 'system:read'],
  },
  {
    value: 'routes_only',
    label: 'Manage Routes & Modules',
    scopes: ['routes:manage', 'db:query', 'system:read'],
  },
  {
    value: 'read_only',
    label: 'Read-Only Inspection',
    scopes: ['system:read', 'db:query'],
  },
];

export default function ApiKeysPanel({
  sessionToken,
  keys,
  latestRawKey,
  onKeyCreated,
  onKeyRevoked,
}: ApiKeysPanelProps) {
  const [name, setName] = useState('');
  const [preset, setPreset] = useState('full_access');
  const [submitting, setSubmitting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a name for this API key.');
      return;
    }

    const chosen = AUTH_PRESETS.find((p) => p.value === preset) ?? AUTH_PRESETS[0];
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          name: trimmed,
          scopes: chosen.scopes,
        }),
      });
      const data = (await res.json()) as {
        rawKey?: string;
        key?: ApiKeyRecord;
        error?: string;
      };
      if (!res.ok || !data.rawKey || !data.key) {
        setError(data.error || 'Failed to create API key.');
        return;
      }
      setName('');
      onKeyCreated(data.rawKey, data.key);
    } catch {
      setError('Network error while creating API key.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (id: string) => {
    setError(null);
    setRevokingId(id);
    try {
      const res = await fetch('/api/admin/keys', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ id }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to revoke key.');
        return;
      }
      onKeyRevoked(id);
    } catch {
      setError('Network error while revoking key.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleCopyKey = async () => {
    if (!latestRawKey) return;
    const ok = await copyTextToClipboard(latestRawKey);
    if (ok) {
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 1800);
    }
  };

  return (
    <div className="space-y-8">
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Create API Key</h2>
          <p className="text-sm text-slate-600">
            Generate a key for your AI agent. Select Full Authorization to let the agent deploy{' '}
            <code className="text-xs">public_html</code> and build new backend modules.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {latestRawKey && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-4 space-y-2">
            <div className="flex items-center justify-between gap-4">
              <span className="text-sm font-semibold text-emerald-900">
                API key created — copy it now (shown once)
              </span>
              <button
                type="button"
                onClick={handleCopyKey}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0"
              >
                {copiedKey ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copy Key
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded bg-slate-900 px-3 py-2 text-xs text-slate-100">
              <code>{latestRawKey}</code>
            </pre>
          </div>
        )}

        <form onSubmit={handleCreate} className="grid grid-cols-1 gap-4 md:grid-cols-12 items-end">
          <div className="md:col-span-5 space-y-1.5">
            <label htmlFor="api-key-name" className="block text-sm font-medium text-slate-700">
              Key Label
            </label>
            <input
              id="api-key-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Cursor Agent"
              required
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
            />
          </div>

          <div className="md:col-span-5 space-y-1.5">
            <label htmlFor="api-key-auth" className="block text-sm font-medium text-slate-700">
              Authorization
            </label>
            <select
              id="api-key-auth"
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
            >
              {AUTH_PRESETS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {submitting ? 'Creating...' : 'Create API'}
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">Issued API Keys</h3>
          <span className="text-xs text-slate-500 tabular-nums">
            {keys.filter((k) => !k.revokedAt).length} active · {keys.length} total
          </span>
        </div>

        {keys.length === 0 ? (
          <div className="px-6 py-10 text-center space-y-2">
            <KeyRound className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-900">No API keys created yet</p>
            <p className="text-sm text-slate-500">
              Create a Full Authorization key above, then open the MCP tab to connect your AI agent.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-6 py-3 font-semibold">Name</th>
                  <th className="px-6 py-3 font-semibold">Prefix</th>
                  <th className="px-6 py-3 font-semibold">Authorization</th>
                  <th className="px-6 py-3 font-semibold">Status</th>
                  <th className="px-6 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {keys.map((item) => {
                  const isFull = item.scopes.includes('full_access');
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/60">
                      <td className="px-6 py-3.5 font-medium text-slate-900">{item.name}</td>
                      <td className="px-6 py-3.5 font-mono text-xs text-slate-700 tabular-nums">
                        {item.prefix}…
                      </td>
                      <td className="px-6 py-3.5 text-slate-700">
                        {isFull ? 'Full Authorization' : item.scopes.join(', ')}
                      </td>
                      <td className="px-6 py-3.5">
                        {item.revokedAt ? (
                          <span className="text-xs font-medium text-red-700">Revoked</span>
                        ) : (
                          <span className="text-xs font-medium text-emerald-700">Active</span>
                        )}
                      </td>
                      <td className="px-6 py-3.5 text-right">
                        {item.revokedAt ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleRevoke(item.id)}
                            disabled={revokingId === item.id}
                            aria-label={`Revoke ${item.name}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
