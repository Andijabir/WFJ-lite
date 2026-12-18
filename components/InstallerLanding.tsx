'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Copy, Download, Terminal, ShieldCheck, Cpu } from 'lucide-react';
import type { BundleFile } from '@/lib/rust-bundle';
import { copyTextToClipboard } from '@/lib/clipboard';

interface InstallerLandingProps {
  bundleFiles: BundleFile[];
  initialOrigin: string;
}

const subscribeNoop = () => () => {};

export default function InstallerLanding({
  bundleFiles,
  initialOrigin,
}: InstallerLandingProps) {
  const origin = useSyncExternalStore(
    subscribeNoop,
    () => window.location.origin,
    () => initialOrigin
  );
  const [sourceMode, setSourceMode] = useState<'github' | 'preview'>('github');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedFile, setCopiedFile] = useState(false);
  const [selectedFile, setSelectedFile] = useState(bundleFiles[0]?.path ?? 'install.sh');

  const githubInstallCmd =
    'curl -fsSL https://raw.githubusercontent.com/Andijabir/WFJ-lite/main/wjf-lite/install.sh | bash';
  const previewInstallCmd = `curl -fsSL ${origin}/api/install.sh | bash`;
  const installCommand = sourceMode === 'github' ? githubInstallCmd : previewInstallCmd;
  const activeBundle =
    bundleFiles.find((f) => f.path === selectedFile) ?? bundleFiles[0];

  const handleCopyCommand = async () => {
    const ok = await copyTextToClipboard(installCommand);
    if (ok) {
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    }
  };

  const handleCopyFile = async () => {
    if (!activeBundle) return;
    const ok = await copyTextToClipboard(activeBundle.content);
    if (ok) {
      setCopiedFile(true);
      setTimeout(() => setCopiedFile(false), 1800);
    }
  };

  const handleDownloadFile = () => {
    if (!activeBundle) return;
    const blob = new Blob([activeBundle.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeBundle.path.split('/').pop() || 'file.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <Link
            href="/"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            WJF-lite
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <a
              href="#installer"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Installer
            </a>
            <a
              href="#footprint"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Footprint
            </a>
            <a
              href="#security"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Security
            </a>
            <a
              href="#source"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Rust Source
            </a>
          </nav>

          <div className="shrink-0">
            <Link
              href="/admin123"
              className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Open /admin123
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-12 space-y-16">
        <section id="installer" className="space-y-8">
          <div className="max-w-3xl space-y-4">
            <p className="text-sm font-medium text-slate-600">
              Rust + Vanilla JS/HTML/CSS · cPanel &amp; Linux VPS · MCP Control Plane
            </p>
            <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl [text-wrap:balance]">
              One-line backend installer built for AI-driven hosting
            </h1>
            <p className="text-base leading-relaxed text-slate-600 max-w-2xl">
              Paste one command into your hosting terminal, open{' '}
              <code className="rounded bg-slate-200/70 px-1.5 py-0.5 text-sm text-slate-900">
                /admin123
              </code>
              , claim ownership, and hand your AI agent a full-authorization API key and
              MCP config. Zero cPanel wrestling—your agent deploys to{' '}
              <code className="rounded bg-slate-200/70 px-1.5 py-0.5 text-sm text-slate-900">
                public_html
              </code>{' '}
              and adds OAuth, object storage, or custom routes on demand.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Terminal className="h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
                <span>One-Line Terminal Installer</span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href="https://github.com/Andijabir/WFJ-lite"
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-medium text-slate-700 underline underline-offset-4 hover:text-slate-900 whitespace-nowrap"
                >
                  github.com/Andijabir/WFJ-lite
                </a>
                <div
                  role="tablist"
                  aria-label="Installer source"
                  className="inline-flex items-center gap-1 rounded-md bg-slate-100 p-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sourceMode === 'github'}
                    onClick={() => setSourceMode('github')}
                    className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      sourceMode === 'github'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    GitHub
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sourceMode === 'preview'}
                    onClick={() => setSourceMode('preview')}
                    className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      sourceMode === 'preview'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    This Server
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <pre
                aria-label="One-line installer command"
                className="flex-1 overflow-x-auto rounded-md bg-slate-900 px-4 py-3 text-sm text-slate-100 select-all"
              >
                <code>{installCommand}</code>
              </pre>
              <button
                type="button"
                onClick={handleCopyCommand}
                className="inline-flex items-center justify-center gap-2 rounded-md bg-slate-900 px-5 py-3 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                {copiedCmd ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    Copy Command
                  </>
                )}
              </button>
            </div>

            <p className="text-xs text-slate-500">
              Ubuntu &amp; cPanel compatible · Auto-installs build-essential &amp; Rust · Click
              the command above to select all if copying manually
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 border-t border-slate-200 pt-8 md:grid-cols-4">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-500 tabular-nums">01. Install</p>
              <h2 className="text-sm font-semibold text-slate-900">Paste in terminal</h2>
              <p className="text-sm text-slate-600">
                Run the single command in cPanel SSH or terminal to build and start WJF-lite.
              </p>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-500 tabular-nums">02. Claim</p>
              <h2 className="text-sm font-semibold text-slate-900">Visit /admin123</h2>
              <p className="text-sm text-slate-600">
                Enter any email with @ and a password, click Claim Ownership, then sign in.
              </p>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-500 tabular-nums">03. Authorize</p>
              <h2 className="text-sm font-semibold text-slate-900">Create API &amp; copy MCP</h2>
              <p className="text-sm text-slate-600">
                Create a Full Authorization key in API and copy the JSON config from MCP.
              </p>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-500 tabular-nums">04. Extend</p>
              <h2 className="text-sm font-semibold text-slate-900">Let your AI build</h2>
              <p className="text-sm text-slate-600">
                Ask your agent to add OAuth, object storage, backend functions, or deploy public_html.
              </p>
            </div>
          </div>
        </section>

        <section id="footprint" className="space-y-6">
          <div className="flex items-center gap-2">
            <Cpu className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              Runtime footprint comparison
            </h2>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-5 py-3 font-semibold">Dimension</th>
                  <th className="px-5 py-3 font-semibold">Legacy WJF Stack</th>
                  <th className="px-5 py-3 font-semibold text-slate-900">WJF-lite</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="px-5 py-3.5 font-medium text-slate-900">Idle memory usage</td>
                  <td className="px-5 py-3.5 text-slate-600 tabular-nums">
                    2,048 MB (4,096 MB recommended)
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-emerald-700 tabular-nums">
                    ~8 MB RSS
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-3.5 font-medium text-slate-900">Backend &amp; UI stack</td>
                  <td className="px-5 py-3.5 text-slate-600">Heavy runtime + bundled SPA</td>
                  <td className="px-5 py-3.5 text-slate-900">
                    Compiled Rust + embedded Vanilla JS/HTML/CSS
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-3.5 font-medium text-slate-900">Admin surface</td>
                  <td className="px-5 py-3.5 text-slate-600">Multi-panel manual configuration</td>
                  <td className="px-5 py-3.5 text-slate-900">
                    Only 2 tabs: API &amp; MCP (plus optional TOTP)
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-3.5 font-medium text-slate-900">Extensibility</td>
                  <td className="px-5 py-3.5 text-slate-600">Manual server &amp; cPanel edits</td>
                  <td className="px-5 py-3.5 text-slate-900">
                    AI agent registers OAuth, storage, routes via MCP
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="security" className="space-y-6">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              Built-in security architecture
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-1.5">
              <h3 className="text-base font-semibold text-slate-900">
                Parameterized SQLite queries
              </h3>
              <p className="text-sm text-slate-600">
                Every database read and write uses bound SQL parameters, preventing SQL injection
                across ownership, session, API key, and module records.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-1.5">
              <h3 className="text-base font-semibold text-slate-900">
                Scrypt hashing &amp; constant-time checks
              </h3>
              <p className="text-sm text-slate-600">
                Owner passwords are salted and hashed with scrypt, verified with timing-safe
                comparisons, and locked after the single initial Claim Ownership step.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-1.5">
              <h3 className="text-base font-semibold text-slate-900">
                Optional RFC 6238 TOTP &amp; revocable sessions
              </h3>
              <p className="text-sm text-slate-600">
                Enable 6-digit authenticator 2FA whenever you want. Admin sessions use
                HMAC-SHA256 Bearer tokens backed by a server-side revocation table.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-1.5">
              <h3 className="text-base font-semibold text-slate-900">
                SHA-256 API keys &amp; path confinement
              </h3>
              <p className="text-sm text-slate-600">
                API keys are shown once and stored strictly as SHA-256 hashes. MCP uploads to{' '}
                <code className="text-xs">public_html</code> reject traversal paths outside the
                web root.
              </p>
            </div>
          </div>
        </section>

        <section id="source" className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-slate-900">
                Inspect Rust &amp; Vanilla JS source bundle
              </h2>
              <p className="text-sm text-slate-600">
                Upload these files to{' '}
                <code className="text-xs">github.com/Andijabir/WFJ-lite</code> (or serve via{' '}
                <code className="text-xs">/api/bundle</code>).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadFile}
                className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Download File
              </button>
              <button
                type="button"
                onClick={handleCopyFile}
                className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                {copiedFile ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Copied File
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    Copy Current File
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div
              role="tablist"
              aria-label="Rust source files"
              className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 p-2"
            >
              {bundleFiles.map((file) => {
                const active = file.path === activeBundle?.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedFile(file.path)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-200/60 hover:text-slate-900'
                    }`}
                  >
                    {file.path}
                  </button>
                );
              })}
            </div>

            {activeBundle && (
              <div>
                <div className="border-b border-slate-200 px-4 py-2.5 text-xs text-slate-600">
                  {activeBundle.description}
                </div>
                <pre className="max-h-96 overflow-auto bg-slate-950 p-5 text-xs leading-relaxed text-slate-100">
                  <code>{activeBundle.content}</code>
                </pre>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
