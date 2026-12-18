import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export type ApiScope =
  | 'full_access'
  | 'files:read'
  | 'files:write'
  | 'routes:manage'
  | 'db:query'
  | 'system:read';

export interface OwnerRecord {
  id: number;
  email: string;
  passwordHash: string;
  totpEnabled: boolean;
  totpSecret: string | null;
  totpPendingSecret: string | null;
  claimedAt: string;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiScope[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface McpExtensionRecord {
  id: string;
  name: string;
  kind: 'oauth' | 'object_storage' | 'function' | 'route';
  description: string;
  configJson: string;
  createdAt: string;
}

export interface PublicHtmlFileRecord {
  path: string;
  contentType: string;
  sizeBytes: number;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), '.wjf-lite');
const DB_PATH = path.join(DATA_DIR, 'wjf-lite.db');

const globalForDb = globalThis as unknown as {
  __wjfLiteDb?: DatabaseSync;
};

function initSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS owner (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      totp_secret TEXT,
      totp_pending_secret TEXT,
      claimed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      jti TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      scopes_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS mcp_extensions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      description TEXT NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS public_html_files (
      path TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

export function getDb(): DatabaseSync {
  if (!globalForDb.__wjfLiteDb) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const db = new DatabaseSync(DB_PATH);
    initSchema(db);
    globalForDb.__wjfLiteDb = db;
  }
  return globalForDb.__wjfLiteDb;
}

export function getOwner(): OwnerRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, email, password_hash, totp_enabled, totp_secret, totp_pending_secret, claimed_at FROM owner WHERE id = 1'
    )
    .get() as
    | {
        id: number;
        email: string;
        password_hash: string;
        totp_enabled: number;
        totp_secret: string | null;
        totp_pending_secret: string | null;
        claimed_at: string;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    totpEnabled: Boolean(row.totp_enabled),
    totpSecret: row.totp_secret,
    totpPendingSecret: row.totp_pending_secret,
    claimedAt: row.claimed_at,
  };
}

export function claimOwnerOnce(email: string, passwordHash: string): OwnerRecord {
  const db = getDb();
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT id FROM owner WHERE id = 1').get();
    if (existing) {
      throw new Error('OWNERSHIP_ALREADY_CLAIMED');
    }
    db.prepare(
      'INSERT INTO owner (id, email, password_hash, totp_enabled, claimed_at) VALUES (1, ?, ?, 0, ?)'
    ).run(email, passwordHash, now);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  const created = getOwner();
  if (!created) throw new Error('Failed to persist owner.');
  return created;
}

export function setPendingTotpSecret(secret: string): void {
  const db = getDb();
  db.prepare('UPDATE owner SET totp_pending_secret = ? WHERE id = 1').run(secret);
}

export function enableTotp(secret: string): void {
  const db = getDb();
  db.prepare(
    'UPDATE owner SET totp_enabled = 1, totp_secret = ?, totp_pending_secret = NULL WHERE id = 1'
  ).run(secret);
}

export function disableTotp(): void {
  const db = getDb();
  db.prepare(
    'UPDATE owner SET totp_enabled = 0, totp_secret = NULL, totp_pending_secret = NULL WHERE id = 1'
  ).run();
}

export function createSessionRecord(jti: string, email: string, expiresAt: number): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Math.floor(Date.now() / 1000));
  db.prepare('INSERT INTO sessions (jti, email, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    jti,
    email,
    now,
    expiresAt
  );
}

export function isSessionActive(jti: string): boolean {
  const db = getDb();
  const nowSec = Math.floor(Date.now() / 1000);
  const row = db
    .prepare('SELECT jti FROM sessions WHERE jti = ? AND expires_at > ?')
    .get(jti, nowSec);
  return Boolean(row);
}

export function revokeSession(jti: string): void {
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE jti = ?').run(jti);
}

export function createApiKeyRecord(
  name: string,
  prefix: string,
  keyHash: string,
  scopes: ApiScope[]
): ApiKeyRecord {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO api_keys (id, name, prefix, key_hash, scopes_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, name, prefix, keyHash, JSON.stringify(scopes), now);

  return {
    id,
    name,
    prefix,
    scopes,
    createdAt: now,
    lastUsedAt: null,
    revokedAt: null,
  };
}

export function listApiKeys(): ApiKeyRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT id, name, prefix, scopes_json, created_at, last_used_at, revoked_at FROM api_keys ORDER BY created_at DESC'
    )
    .all() as Array<{
    id: string;
    name: string;
    prefix: string;
    scopes_json: string;
    created_at: string;
    last_used_at: string | null;
    revoked_at: string | null;
  }>;

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: JSON.parse(row.scopes_json) as ApiScope[],
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  }));
}

export function findActiveApiKeyByHash(keyHash: string): ApiKeyRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, name, prefix, scopes_json, created_at, last_used_at, revoked_at FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL'
    )
    .get(keyHash) as
    | {
        id: string;
        name: string;
        prefix: string;
        scopes_json: string;
        created_at: string;
        last_used_at: string | null;
        revoked_at: string | null;
      }
    | undefined;

  if (!row) return null;
  const now = new Date().toISOString();
  db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(now, row.id);

  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: JSON.parse(row.scopes_json) as ApiScope[],
    createdAt: row.created_at,
    lastUsedAt: now,
    revokedAt: row.revoked_at,
  };
}

export function revokeApiKey(id: string): boolean {
  const db = getDb();
  const now = new Date().toISOString();
  const result = db
    .prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .run(now, id);
  return Number(result.changes) > 0;
}

export function upsertMcpExtension(
  name: string,
  kind: McpExtensionRecord['kind'],
  description: string,
  config: Record<string, unknown>
): McpExtensionRecord {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const configJson = JSON.stringify(config);

  db.prepare(
    `INSERT INTO mcp_extensions (id, name, kind, description, config_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET
       kind = excluded.kind,
       description = excluded.description,
       config_json = excluded.config_json`
  ).run(id, name, kind, description, configJson, now);

  const saved = db
    .prepare(
      'SELECT id, name, kind, description, config_json, created_at FROM mcp_extensions WHERE name = ?'
    )
    .get(name) as {
    id: string;
    name: string;
    kind: McpExtensionRecord['kind'];
    description: string;
    config_json: string;
    created_at: string;
  };

  return {
    id: saved.id,
    name: saved.name,
    kind: saved.kind,
    description: saved.description,
    configJson: saved.config_json,
    createdAt: saved.created_at,
  };
}

export function listMcpExtensions(): McpExtensionRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT id, name, kind, description, config_json, created_at FROM mcp_extensions ORDER BY created_at DESC'
    )
    .all() as Array<{
    id: string;
    name: string;
    kind: McpExtensionRecord['kind'];
    description: string;
    config_json: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    description: r.description,
    configJson: r.config_json,
    createdAt: r.created_at,
  }));
}

export function deleteMcpExtension(id: string): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM mcp_extensions WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function upsertPublicHtmlFile(
  filePath: string,
  content: string,
  contentType: string
): PublicHtmlFileRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const sizeBytes = Buffer.byteLength(content, 'utf8');
  db.prepare(
    `INSERT INTO public_html_files (path, content, content_type, size_bytes, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET
       content = excluded.content,
       content_type = excluded.content_type,
       size_bytes = excluded.size_bytes,
       updated_at = excluded.updated_at`
  ).run(filePath, content, contentType, sizeBytes, now);

  return {
    path: filePath,
    contentType,
    sizeBytes,
    updatedAt: now,
  };
}

export function listPublicHtmlFiles(): PublicHtmlFileRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT path, content_type, size_bytes, updated_at FROM public_html_files ORDER BY path ASC'
    )
    .all() as Array<{
    path: string;
    content_type: string;
    size_bytes: number;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    path: r.path,
    contentType: r.content_type,
    sizeBytes: r.size_bytes,
    updatedAt: r.updated_at,
  }));
}
