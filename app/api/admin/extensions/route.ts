import { NextRequest, NextResponse } from 'next/server';
import {
  deleteMcpExtension,
  listMcpExtensions,
  listPublicHtmlFiles,
} from '@/lib/db';
import { requireOwnerSession } from '@/lib/auth-guard';

export async function GET(req: NextRequest) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({
    modules: listMcpExtensions(),
    publicHtmlFiles: listPublicHtmlFiles(),
  });
}

export async function DELETE(req: NextRequest) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const body = (await req.json()) as { id?: unknown };
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) {
      return NextResponse.json({ error: 'Module ID is required.' }, { status: 400 });
    }
    const deleted = deleteMcpExtension(id);
    if (!deleted) {
      return NextResponse.json({ error: 'Module not found.' }, { status: 404 });
    }
    return NextResponse.json({ deleted: true });
  } catch {
    return NextResponse.json({ error: 'Invalid request payload.' }, { status: 400 });
  }
}
