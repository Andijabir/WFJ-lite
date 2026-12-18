import {
  type ApiKeyRecord,
  type ApiScope,
  listMcpExtensions,
  listPublicHtmlFiles,
  upsertMcpExtension,
  upsertPublicHtmlFile,
} from './db';
import { confinePublicHtmlPath } from './security';

export interface JsonRpcRequest {
  jsonrpc: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
  };
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  requiredScope: ApiScope;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: McpToolDescriptor[] = [
  {
    name: 'system_status',
    description:
      'Inspect WJF-lite runtime status, active modules, and deployed public_html file count.',
    requiredScope: 'system:read',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'deploy_public_html',
    description:
      'Upload or update a static frontend asset inside the confined public_html directory.',
    requiredScope: 'files:write',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path inside public_html (e.g. index.html)' },
        content: { type: 'string', description: 'UTF-8 file content' },
        contentType: { type: 'string', description: 'MIME content type (e.g. text/html)' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'register_module',
    description:
      'Extend WJF-lite with a new backend capability such as oauth, object_storage, function, or route.',
    requiredScope: 'routes:manage',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Unique module identifier (e.g. github_oauth)' },
        kind: {
          type: 'string',
          enum: ['oauth', 'object_storage', 'function', 'route'],
        },
        description: { type: 'string' },
        config: { type: 'object' },
      },
      required: ['name', 'kind', 'description'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_modules',
    description: 'List all agent-installed WJF-lite modules and deployed public_html files.',
    requiredScope: 'db:query',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

export function hasRequiredScope(key: ApiKeyRecord, required: ApiScope): boolean {
  if (key.scopes.includes('full_access')) return true;
  return key.scopes.includes(required);
}

export function handleMcpRequest(
  rpc: JsonRpcRequest,
  apiKey: ApiKeyRecord
): JsonRpcResponse {
  const id = rpc.id ?? null;

  if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' },
    };
  }

  if (rpc.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: {
          name: 'wjf-lite-mcp',
          version: '1.0.0',
        },
      },
    };
  }

  if (rpc.method === 'notifications/initialized' || rpc.method === 'ping') {
    return {
      jsonrpc: '2.0',
      id,
      result: {},
    };
  }

  if (rpc.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: MCP_TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      },
    };
  }

  if (rpc.method === 'tools/call') {
    const params = rpc.params ?? {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args = (
      params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
    ) as Record<string, unknown>;

    const descriptor = MCP_TOOLS.find((t) => t.name === toolName);
    if (!descriptor) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
      };
    }

    if (!hasRequiredScope(apiKey, descriptor.requiredScope)) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32003,
          message: `API key "${apiKey.name}" lacks required scope "${descriptor.requiredScope}".`,
        },
      };
    }

    try {
      if (toolName === 'system_status') {
        const modules = listMcpExtensions();
        const files = listPublicHtmlFiles();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    engine: 'WJF-lite',
                    stack: 'Rust + Vanilla JS/HTML/CSS (Control Plane)',
                    authorizedKey: apiKey.name,
                    scopes: apiKey.scopes,
                    installedModules: modules.length,
                    publicHtmlFiles: files.length,
                  },
                  null,
                  2
                ),
              },
            ],
          },
        };
      }

      if (toolName === 'deploy_public_html') {
        const rawPath = typeof args.path === 'string' ? args.path.trim() : '';
        const content = typeof args.content === 'string' ? args.content : '';
        const contentType =
          typeof args.contentType === 'string' && args.contentType.trim()
            ? args.contentType.trim()
            : 'text/html; charset=utf-8';

        // Enforce strict path confinement before persisting
        const confined = confinePublicHtmlPath('/public_html', rawPath);
        const normalizedRel = confined.replace(/^\/public_html\//, '');
        const saved = upsertPublicHtmlFile(normalizedRel, content, contentType);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ deployed: saved }, null, 2),
              },
            ],
          },
        };
      }

      if (toolName === 'register_module') {
        const name = typeof args.name === 'string' ? args.name.trim() : '';
        const kind = args.kind as 'oauth' | 'object_storage' | 'function' | 'route';
        const description =
          typeof args.description === 'string' ? args.description.trim() : '';
        const config =
          args.config && typeof args.config === 'object'
            ? (args.config as Record<string, unknown>)
            : {};

        if (!/^[a-zA-Z0-9_-]{2,64}$/.test(name)) {
          throw new Error('Module name must be 2-64 alphanumeric, dash, or underscore characters.');
        }
        if (!['oauth', 'object_storage', 'function', 'route'].includes(kind)) {
          throw new Error('Invalid module kind.');
        }

        const saved = upsertMcpExtension(name, kind, description, config);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ registered: saved }, null, 2),
              },
            ],
          },
        };
      }

      if (toolName === 'list_modules') {
        const modules = listMcpExtensions();
        const files = listPublicHtmlFiles();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ modules, publicHtmlFiles: files }, null, 2),
              },
            ],
          },
        };
      }
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32602,
          message: err instanceof Error ? err.message : 'Tool execution error.',
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${rpc.method}` },
  };
}
