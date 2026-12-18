import { NextRequest, NextResponse } from 'next/server';
import { claimOwnerOnce, getOwner } from '@/lib/db';
import { hashPassword, isValidEmail } from '@/lib/security';

export async function POST(req: NextRequest) {
  try {
    if (getOwner()) {
      return NextResponse.json(
        { error: 'Ownership has already been claimed.' },
        { status: 409 }
      );
    }

    const body = (await req.json()) as {
      email?: unknown;
      password?: unknown;
      confirmPassword?: unknown;
    };

    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword =
      typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!isValidEmail(email)) {
      return NextResponse.json(
        { error: 'Please enter an email address containing "@".' },
        { status: 400 }
      );
    }
    if (password.length < 6) {
      return NextResponse.json(
        { error: 'Password must be at least 6 characters.' },
        { status: 400 }
      );
    }
    if (password !== confirmPassword) {
      return NextResponse.json(
        { error: 'Passwords do not match.' },
        { status: 400 }
      );
    }

    const passwordHash = hashPassword(password);
    claimOwnerOnce(email, passwordHash);

    return NextResponse.json({ claimed: true }, { status: 201 });
  } catch (err) {
    if (err instanceof Error && err.message === 'OWNERSHIP_ALREADY_CLAIMED') {
      return NextResponse.json(
        { error: 'Ownership has already been claimed.' },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: 'Invalid request payload.' },
      { status: 400 }
    );
  }
}
