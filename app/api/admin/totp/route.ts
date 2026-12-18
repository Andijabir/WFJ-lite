import { NextRequest, NextResponse } from 'next/server';
import {
  disableTotp,
  enableTotp,
  getOwner,
  setPendingTotpSecret,
} from '@/lib/db';
import { requireOwnerSession } from '@/lib/auth-guard';
import {
  buildOtpAuthUri,
  generateTotpSecret,
  verifyPassword,
  verifyTotpCode,
} from '@/lib/security';

export async function GET(req: NextRequest) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const owner = getOwner();
  if (!owner) {
    return NextResponse.json({ error: 'Owner not found.' }, { status: 404 });
  }
  return NextResponse.json({
    totpEnabled: owner.totpEnabled,
    hasPendingSecret: Boolean(owner.totpPendingSecret),
  });
}

export async function POST(req: NextRequest) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const owner = getOwner();
  if (!owner) {
    return NextResponse.json({ error: 'Owner not found.' }, { status: 404 });
  }

  try {
    const body = (await req.json()) as {
      action?: unknown;
      code?: unknown;
    };

    if (body.action === 'setup') {
      const secret = generateTotpSecret();
      setPendingTotpSecret(secret);
      const otpauthUri = buildOtpAuthUri(owner.email, secret, 'WJF-lite');
      return NextResponse.json({ secret, otpauthUri });
    }

    if (body.action === 'verify') {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!owner.totpPendingSecret) {
        return NextResponse.json(
          { error: 'Start TOTP setup before verifying a code.' },
          { status: 400 }
        );
      }
      if (!verifyTotpCode(owner.totpPendingSecret, code)) {
        return NextResponse.json(
          { error: 'Invalid 6-digit TOTP code.' },
          { status: 400 }
        );
      }
      enableTotp(owner.totpPendingSecret);
      return NextResponse.json({ totpEnabled: true });
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Invalid TOTP request.' }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const owner = getOwner();
  if (!owner) {
    return NextResponse.json({ error: 'Owner not found.' }, { status: 404 });
  }

  try {
    const body = (await req.json()) as { password?: unknown };
    const password = typeof body.password === 'string' ? body.password : '';
    if (!verifyPassword(password, owner.passwordHash)) {
      return NextResponse.json(
        { error: 'Password verification failed.' },
        { status: 401 }
      );
    }
    disableTotp();
    return NextResponse.json({ totpEnabled: false });
  } catch {
    return NextResponse.json({ error: 'Invalid request payload.' }, { status: 400 });
  }
}
