import fs from 'node:fs';
import path from 'node:path';

export interface BundleFile {
  path: string;
  language: string;
  description: string;
  content: string;
}

const ALLOWED_BUNDLE_FILES: Array<{ path: string; language: string; description: string }> = [
  {
    path: 'install.sh',
    language: 'bash',
    description: 'One-line cPanel & Linux VPS installer script',
  },
  {
    path: 'Cargo.toml',
    language: 'toml',
    description: 'Minimal Rust dependency manifest (~8 MB RSS release binary)',
  },
  {
    path: 'src/main.rs',
    language: 'rust',
    description: 'Standalone Rust HTTP server, SQLite store, scrypt auth, TOTP, and MCP endpoint',
  },
  {
    path: 'static/admin123.html',
    language: 'html',
    description: 'Vanilla HTML control plane shell embedded via include_str!',
  },
  {
    path: 'static/admin123.css',
    language: 'css',
    description: 'Zero-dependency Vanilla CSS stylesheet',
  },
  {
    path: 'static/admin123.js',
    language: 'javascript',
    description: 'Zero-framework Vanilla JS admin portal (Claim, Login, API Keys, MCP)',
  },
];

const BUNDLE_ROOT = path.resolve(process.cwd(), 'wjf-lite');

export function getAllowedBundlePaths(): string[] {
  return ALLOWED_BUNDLE_FILES.map((f) => f.path);
}

export function readBundleFile(requestedPath: string): BundleFile | null {
  const entry = ALLOWED_BUNDLE_FILES.find((f) => f.path === requestedPath);
  if (!entry) return null;
  const resolved = path.resolve(BUNDLE_ROOT, entry.path);
  if (!resolved.startsWith(BUNDLE_ROOT + path.sep)) {
    return null;
  }
  const content = fs.readFileSync(resolved, 'utf8');
  return {
    path: entry.path,
    language: entry.language,
    description: entry.description,
    content,
  };
}

export function readAllBundleFiles(): BundleFile[] {
  return ALLOWED_BUNDLE_FILES.map((entry) => readBundleFile(entry.path)).filter(
    (item): item is BundleFile => item !== null
  );
}
