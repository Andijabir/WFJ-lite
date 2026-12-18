import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpRequest, hasRequiredScope } from './mcp';
import type { ApiKeyRecord } from './db';

const fullKey: ApiKeyRecord = {
  id: 'k1',
  name: 'Full Agent Key',
  prefix: 'wjfl_test123',
  scopes: ['full_access'],
  createdAt: '2026-12-18T00:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
};

const readOnlyKey: ApiKeyRecord = {
  id: 'k2',
  name: 'Read Only Key',
  prefix: 'wjfl_read456',
  scopes: ['system:read'],
  createdAt: '2026-12-18T00:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
};

test('scope authorization checks full_access and granular scopes', () => {
  assert.equal(hasRequiredScope(fullKey, 'files:write'), true);
  assert.equal(hasRequiredScope(fullKey, 'routes:manage'), true);
  assert.equal(hasRequiredScope(readOnlyKey, 'system:read'), true);
  assert.equal(hasRequiredScope(readOnlyKey, 'files:write'), false);
});

test('MCP initialize and tools/list respond with valid JSON-RPC 2.0 payloads', () => {
  const init = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, fullKey);
  assert.equal(init.jsonrpc, '2.0');
  assert.equal(init.id, 1);
  assert.ok(init.result && typeof init.result === 'object');

  const list = handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, fullKey);
  assert.equal(list.id, 2);
  const tools = (list.result as { tools: Array<{ name: string }> }).tools;
  assert.ok(tools.some((t) => t.name === 'deploy_public_html'));
  assert.ok(tools.some((t) => t.name === 'register_module'));
});

test('MCP tools/call enforces scopes and path confinement', () => {
  const denied = handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'deploy_public_html',
        arguments: { path: 'index.html', content: '<h1>hi</h1>' },
      },
    },
    readOnlyKey
  );
  assert.equal(denied.error?.code, -32003);

  const traversal = handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'deploy_public_html',
        arguments: { path: '../../.env', content: 'HACK=1' },
      },
    },
    fullKey
  );
  assert.equal(traversal.error?.code, -32602);
});
