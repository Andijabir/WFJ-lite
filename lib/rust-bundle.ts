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
    description: 'Zero-dependency Rust package manifest (compiles completely offline from crates.io)',
  },
  {
    path: 'build.rs',
    language: 'rust',
    description: 'Cargo build script linking system libsqlite3',
  },
  {
    path: 'src/main.rs',
    language: 'rust',
    description: 'Zero-crate Rust HTTP/1.1 server, auth routes, and MCP JSON-RPC endpoint',
  },
  {
    path: 'src/crypto.rs',
    language: 'rust',
    description: 'Pure-Rust CSPRNG, SHA-256, HMAC-SHA256, PBKDF2, Base64url, Base32, and RFC 6238 TOTP',
  },
  {
    path: 'src/json.rs',
    language: 'rust',
    description: 'Pure-Rust RFC 8259 JSON parser and serializer',
  },
  {
    path: 'src/sqlite.rs',
    language: 'rust',
    description: 'Parameterized SQLite3 FFI wrapper bound to system libsqlite3',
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
