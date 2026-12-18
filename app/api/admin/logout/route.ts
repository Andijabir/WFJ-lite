import { NextRequest, NextResponse } from 'next/server';
import { revokeSession } from '@/lib/db';
import { extractBearerToken } from '@/lib/auth-guard';
import { verifySessionToken } from '@/lib/security';

export async function POST(req: NextRequest) {
  const token = extractBearerToken(req);
  if (token) {
    const payload = verifySessionToken(token);
    if (payload) {
      revokeSession(payload.jti);
    }
  }
  return NextResponse.json({ ok: true });
}
