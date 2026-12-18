import { NextRequest, NextResponse } from 'next/server';
import { readBundleFile } from '@/lib/rust-bundle';

export async function GET(req: NextRequest) {
  const script = readBundleFile('install.sh');
  if (!script) {
    return new NextResponse('Installer script not found', { status: 404 });
  }

  const configuredUrl = process.env.APP_URL?.trim();
  const origin =
    configuredUrl && configuredUrl !== 'MY_APP_URL'
      ? configuredUrl.replace(/\/+$/, '')
      : req.nextUrl.origin;

  const rendered = script.content.replace(
    'BUNDLE_URL="${WJF_BUNDLE_URL:-http://localhost:3000/api/bundle}"',
    `BUNDLE_URL="\${WJF_BUNDLE_URL:-${origin}/api/bundle}"`
  );

  return new NextResponse(rendered, {
    status: 200,
    headers: {
      'Content-Type': 'text/x-shellscript; charset=utf-8',
      'Content-Disposition': 'inline; filename="install.sh"',
      'Cache-Control': 'no-store',
    },
  });
}
