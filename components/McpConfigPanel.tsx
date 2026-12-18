'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Check, Copy, Play, Trash2 } from 'lucide-react';
import type { McpExtensionRecord, PublicHtmlFileRecord } from '@/lib/db';
import { copyTextToClipboard } from '@/lib/clipboard';

interface McpConfigPanelProps {
  sessionToken: string;
  latestRawKey: string | null;
}

type ClientPreset = 'claude' | 'cursor' | 'generic';

const subscribeNoop = () => () => {};

export default function McpConfigPanel({
  sessionToken,
  latestRawKey,
}: McpConfigPanelProps) {
  const origin = useSyncExternalStore(
    subscribeNoop,
    () => window.location.origin,
    () => 'http://localhost:3000'
  );
  const [preset, setPreset] = useState<ClientPreset>('claude');
  const [copied, setCopied] = useState(false);
  const [testKey, setTestKey] = useState(latestRawKey ?? '');
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [modules, setModules] = useState<McpExtensionRecord[]>([]);
  const [files, setFiles] = useState<PublicHtmlFileRecord[]>([]);

  const loadExtensions = async () => {
    try {
      const res = await fetch('/api/admin/extensions', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        modules: McpExtensionRecord[];
        publicHtmlFiles: PublicHtmlFileRecord[];
      };
      setModules(data.modules || []);
      setFiles(data.publicHtmlFiles || []);
    } catch {
      // Ignore background fetch error
    }
  };

  useEffect(() => {
    let active = true;
    fetch('/api/admin/extensions', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            modules?: McpExtensionRecord[];
            publicHtmlFiles?: PublicHtmlFileRecord[];
          } | null
        ) => {
          if (!active || !data) return;
          setModules(data.modules || []);
          setFiles(data.publicHtmlFiles || []);
        }
      )
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [sessionToken]);

  const endpoint = `${origin}/api/mcp`;
  const keyPlaceholder = latestRawKey || '<PASTE_YOUR_API_KEY>';

  const configObject =
    preset === 'cursor'
      ? {
          mcpServers: {
            'wjf-lite': {
              url: endpoint,
              headers: {
                Authorization: `Bearer ${keyPlaceholder}`,
              },
            },
          },
        }
      : preset === 'claude'
        ? {
            mcpServers: {
              'wjf-lite': {
                transport: 'streamable-http',
                url: endpoint,
                headers: {
                  Authorization: `Bearer ${keyPlaceholder}`,
                },
              },
            },
          }
        : {
            endpoint,
            protocol: 'jsonrpc-2.0',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${keyPlaceholder}`,
            },
          };

  const configText = JSON.stringify(configObject, null, 2);

  const handleCopyConfig = async () => {
    const ok = await copyTextToClipboard(configText);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleTestConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestError(null);
    setTestOutput(null);
    const trimmed = testKey.trim();
    if (!trimmed) {
      setTestError('Paste an active API key to run a live MCP check.');
      return;
    }

    setTesting(true);
    try {
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${trimmed}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTestError(data?.error?.message || 'MCP request rejected.');
        return;
      }
      setTestOutput(JSON.stringify(data, null, 2));
      await loadExtensions();
    } catch {
      setTestError('Network error while contacting /api/mcp.');
    } finally {
      setTesting(false);
    }
  };

  const handleDeleteModule = async (id: string) => {
    try {
      const res = await fetch('/api/admin/extensions', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setModules((prev) => prev.filter((m) => m.id !== id));
      }
    } catch {
      // Ignore error
    }
  };

  return (
    <div className="space-y-8">
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-lg font-semibold text-slate-900">MCP Configuration</h2>
            <p className="text-sm text-slate-600">
              Copy this configuration into your AI agent along with your API key so it can
              manage <code className="text-xs">public_html</code> and install new backend modules.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyConfig}
            className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                Copied Config
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy Config
              </>
            )}
          </button>
        </div>

        <div
          role="tablist"
          aria-label="MCP client config format"
          className="inline-flex items-center gap-1 rounded-md bg-slate-100 p-1"
        >
          {(
            [
              { id: 'claude', label: 'Claude Desktop' },
              { id: 'cursor', label: 'Cursor' },
              { id: 'generic', label: 'Generic HTTP' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={preset === item.id}
              onClick={() => setPreset(item.id)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                preset === item.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <pre
          aria-label="MCP configuration JSON"
          className="overflow-x-auto rounded-md bg-slate-950 p-4 text-xs leading-relaxed text-slate-100"
        >
          <code>{configText}</code>
        </pre>

        <form onSubmit={handleTestConnection} className="border-t border-slate-200 pt-5 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
            <div className="flex-1 space-y-1.5">
              <label htmlFor="mcp-test-key" className="block text-sm font-medium text-slate-700">
                Verify Live MCP Endpoint (<code className="text-xs">/api/mcp</code>)
              </label>
              <input
                id="mcp-test-key"
                type="text"
                value={testKey}
                onChange={(e) => setTestKey(e.target.value)}
                placeholder="wjfl_..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <button
              type="submit"
              disabled={testing}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {testing ? 'Testing...' : 'Test tools/list'}
            </button>
          </div>

          {testError && (
            <p role="alert" className="text-sm text-red-700">
              {testError}
            </p>
          )}
          {testOutput && (
            <pre className="max-h-56 overflow-auto rounded-md bg-slate-900 p-3 text-xs text-emerald-300">
              <code>{testOutput}</code>
            </pre>
          )}
        </form>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">
            Agent-Installed Modules &amp; public_html
          </h3>
          <span className="text-xs text-slate-500 tabular-nums">
            {modules.length} modules · {files.length} files
          </span>
        </div>

        {modules.length === 0 && files.length === 0 ? (
          <div className="px-6 py-8 text-sm text-slate-600">
            No modules registered by an AI agent yet. Once connected, your agent can invoke{' '}
            <code className="text-xs">register_module</code> (OAuth, Object Storage, Functions) or{' '}
            <code className="text-xs">deploy_public_html</code>.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {modules.map((mod) => (
              <div
                key={mod.id}
                className="flex items-center justify-between gap-4 px-6 py-3.5 text-sm"
              >
                <div>
                  <p className="font-medium text-slate-900">
                    {mod.name}{' '}
                    <span className="text-xs font-normal text-slate-500">· {mod.kind}</span>
                  </p>
                  <p className="text-xs text-slate-600">{mod.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteModule(mod.id)}
                  aria-label={`Remove ${mod.name}`}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </button>
              </div>
            ))}
            {files.map((file) => (
              <div
                key={file.path}
                className="flex items-center justify-between gap-4 px-6 py-3 text-sm"
              >
                <span className="font-mono text-xs text-slate-900">
                  public_html/{file.path}
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  {file.contentType} · {file.sizeBytes} bytes
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
