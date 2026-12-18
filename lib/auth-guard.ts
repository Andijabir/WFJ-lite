import { NextRequest } from 'next/server';
import { isSessionActive } from './db';
import { verifySessionToken, type SessionPayload } from './security';

export function extractBearerToken(req: NextRequest): string | null {
  const auth = req.headers.get('authorization');
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function requireOwnerSession(req: NextRequest): SessionPayload | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const payload = verifySessionToken(token);
  if (!payload) return null;
  if (!isSessionActive(payload.jti)) return null;
  return payload;
}
