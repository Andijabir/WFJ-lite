import { NextRequest, NextResponse } from 'next/server';
import { createSessionRecord, getOwner } from '@/lib/db';
import { signSessionToken, verifyPassword, verifyTotpCode } from '@/lib/security';

export async function POST(req: NextRequest) {
  try {
    const owner = getOwner();
    if (!owner) {
      return NextResponse.json(
        { error: 'Ownership has not been claimed yet.' },
        { status: 400 }
      );
    }

    const body = (await req.json()) as {
      email?: unknown;
      password?: unknown;
      totpCode?: unknown;
    };

    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const totpCode = typeof body.totpCode === 'string' ? body.totpCode.trim() : '';

    if (
      email.toLowerCase() !== owner.email.toLowerCase() ||
      !verifyPassword(password, owner.passwordHash)
    ) {
      return NextResponse.json(
        { error: 'Invalid email or password.' },
        { status: 401 }
      );
    }

    if (owner.totpEnabled && owner.totpSecret) {
      if (!totpCode) {
        return NextResponse.json(
          { error: 'Enter your 6-digit TOTP authenticator code.', totpRequired: true },
          { status: 401 }
        );
      }
      if (!verifyTotpCode(owner.totpSecret, totpCode)) {
        return NextResponse.json(
          { error: 'Invalid TOTP authenticator code.', totpRequired: true },
          { status: 401 }
        );
      }
    }

    const { token, payload } = signSessionToken(owner.email);
    createSessionRecord(payload.jti, owner.email, payload.exp);

    return NextResponse.json({
      token,
      email: owner.email,
      totpEnabled: owner.totpEnabled,
    });
  } catch {
    return NextResponse.json({ error: 'Invalid login payload.' }, { status: 400 });
  }
}
