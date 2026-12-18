import { NextRequest, NextResponse } from 'next/server';
import { getOwner } from '@/lib/db';
import { requireOwnerSession } from '@/lib/auth-guard';

export async function GET(req: NextRequest) {
  const owner = getOwner();
  if (!owner) {
    return NextResponse.json({
      claimed: false,
      authenticated: false,
      totpEnabled: false,
    });
  }

  const session = requireOwnerSession(req);
  return NextResponse.json({
    claimed: true,
    authenticated: Boolean(session),
    email: session ? owner.email : null,
    totpEnabled: owner.totpEnabled,
  });
}
