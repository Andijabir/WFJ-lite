import { NextRequest, NextResponse } from 'next/server';
import { findActiveApiKeyByHash } from '@/lib/db';
import { extractBearerToken } from '@/lib/auth-guard';
import { handleMcpRequest, type JsonRpcRequest } from '@/lib/mcp';
import { hashApiKey } from '@/lib/security';

export async function POST(req: NextRequest) {
  const rawKey = extractBearerToken(req);
  if (!rawKey) {
    return NextResponse.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Missing Authorization: Bearer <API_KEY> header.' },
      },
      { status: 401 }
    );
  }

  const keyHash = hashApiKey(rawKey);
  const apiKey = findActiveApiKeyByHash(keyHash);
  if (!apiKey) {
    return NextResponse.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Invalid or revoked WJF-lite API key.' },
      },
      { status: 401 }
    );
  }

  try {
    const rpc = (await req.json()) as JsonRpcRequest;
    const response = handleMcpRequest(rpc, apiKey);
    return NextResponse.json(response);
  } catch {
    return NextResponse.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON-RPC payload.' },
      },
      { status: 400 }
    );
  }
}
