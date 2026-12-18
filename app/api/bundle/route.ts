import { NextRequest, NextResponse } from 'next/server';
import { readAllBundleFiles, readBundleFile } from '@/lib/rust-bundle';

export async function GET(req: NextRequest) {
  const requested = req.nextUrl.searchParams.get('file');
  if (requested) {
    const file = readBundleFile(requested);
    if (!file) {
      return NextResponse.json({ error: 'File not found in bundle.' }, { status: 404 });
    }
    return new NextResponse(file.content, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  return NextResponse.json({ files: readAllBundleFiles() });
}
