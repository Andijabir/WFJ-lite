import { NextRequest, NextResponse } from 'next/server';
import {
  type ApiScope,
  createApiKeyRecord,
  listApiKeys,
  revokeApiKey,
} from '@/lib/db';
import { requireOwnerSession } from '@/lib/auth-guard';
import { generateApiKey } from '@/lib/security';

const ALLOWED_SCOPES: ApiScope[] = [
  'full_access',
  'files:read',
  'files:write',
  'routes:manage',
  'db:query',
  'system:read',
];

export async function GET(req: NextRequest) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const keys = listApiKeys();
  return NextResponse.json({ keys });
}

export async function POST(req: NextRequest) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const body = (await req.json()) as {
      name?: unknown;
      scopes?: unknown;
    };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 1 || name.length > 80) {
      return NextResponse.json(
        { error: 'API key name must be 1-80 characters.' },
        { status: 400 }
      );
    }

    const rawScopes = Array.isArray(body.scopes) ? body.scopes : ['full_access'];
    const scopes = rawScopes.filter(
      (s): s is ApiScope => typeof s === 'string' && ALLOWED_SCOPES.includes(s as ApiScope)
    );
    if (scopes.length === 0) {
      return NextResponse.json(
        { error: 'Select at least one authorization scope.' },
        { status: 400 }
      );
    }

    const { rawKey, prefix, keyHash } = generateApiKey();
    const record = createApiKeyRecord(name, prefix, keyHash, scopes);

    return NextResponse.json(
      {
        rawKey,
        key: record,
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ error: 'Invalid API key payload.' }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const body = (await req.json()) as { id?: unknown };
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) {
      return NextResponse.json({ error: 'Key ID is required.' }, { status: 400 });
    }
    const revoked = revokeApiKey(id);
    if (!revoked) {
      return NextResponse.json({ error: 'Active key not found.' }, { status: 404 });
    }
    return NextResponse.json({ revoked: true });
  } catch {
    return NextResponse.json({ error: 'Invalid request payload.' }, { status: 400 });
  }
}
