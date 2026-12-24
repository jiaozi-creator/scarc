import readline from 'node:readline';
import { loadConfig, ScarcStore } from '../../core/src/index.js';
import { runDoctor } from '../../doctor/src/index.js';
import { renderSkillMarkdown } from './skill-md.js';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const MCP_TOOLS = [
  {
    name: 'scarc_list_skills',
    description: 'List active compiled project skills (L0 compact metadata index) managed by scarc.',
    inputSchema: {
      type: 'object',
      properties: {
        includeDeprecated: { type: 'boolean', description: 'Include deprecated skills (default false)' },
      },
    },
  },
  {
    name: 'scarc_get_skill',
    description: 'Fetch the full L2 SKILL.md content and AST anchors for a specific skill slug.',
    inputSchema: {
      type: 'object',
      required: ['slug'],
      properties: {
        slug: { type: 'string', description: 'Skill slug name' },
      },
    },
  },
  {
    name: 'scarc_search_skills',
    description: 'Search compiled project skills by keyword, file path, or error message.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Search query (file path, library name, or error term)' },
      },
    },
  },
  {
    name: 'scarc_doctor_status',
    description: 'Run live TypeScript AST / file / dependency staleness verification on all project skills.',
    inputSchema: { type: 'object', properties: {} },
  },
];

export function handleMcpRequest(
  projectRoot: string,
  req: JsonRpcRequest,
): JsonRpcResponse | null {
  const id = req.id ?? null;

  if (req.method === 'notifications/initialized' || req.method === 'notifications/cancelled') {
    return null;
  }

  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'scarc', version: '0.4.3' },
      },
    };
  }

  if (req.method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (req.method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }

  if (req.method === 'tools/call') {
    const params = req.params ?? {};
    const toolName = String(params.name ?? '');
    const args = (params.arguments ?? {}) as Record<string, unknown>;
    const config = loadConfig(projectRoot);
    const store = new ScarcStore(projectRoot);

    try {
      if (toolName === 'scarc_list_skills') {
        const includeDep = Boolean(args.includeDeprecated);
        const skills = store
          .listSkills()
          .filter((s) => includeDep || s.status !== 'deprecated')
          .map((s) => ({
            slug: s.slug,
            status: s.status,
            category: s.category,
            confidence: s.confidence,
            intent: s.trigger.intent,
            keywords: s.trigger.keywords,
            fileGlobs: s.trigger.fileGlobs,
          }));
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ project: config.projectName, skills }, null, 2) }],
          },
        };
      }

      if (toolName === 'scarc_get_skill') {
        const slug = String(args.slug ?? '');
        const skill = store.getSkillBySlug(slug);
        if (!skill) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: `Skill "${slug}" not found.` }],
            },
          };
        }
        const rendered = renderSkillMarkdown(skill, config.maxSkillLines);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: rendered.markdown }],
          },
        };
      }

      if (toolName === 'scarc_search_skills') {
        const q = String(args.query ?? '').toLowerCase().trim();
        const matches = store
          .listSkills(['verified', 'candidate'])
          .filter((s) => {
            const hay = [
              s.slug,
              s.trigger.intent,
              ...s.trigger.keywords,
              ...s.trigger.fileGlobs,
              s.antiPattern,
              s.resolution,
            ]
              .join(' ')
              .toLowerCase();
            return q.split(/\s+/).some((tok) => tok && hay.includes(tok));
          })
          .map((s) => ({
            slug: s.slug,
            confidence: s.confidence,
            antiPattern: s.antiPattern,
            resolution: s.resolution,
            verificationCmd: s.verificationCmd,
          }));
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ query: q, matches }, null, 2) }],
          },
        };
      }

      if (toolName === 'scarc_doctor_status') {
        const summary = runDoctor(projectRoot, store.listSkills(), config.skillsDir);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
      };
    } finally {
      store.close();
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unsupported MCP method: ${req.method}` },
  };
}

export function startMcpStdioServer(projectRoot: string): void {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const resp = handleMcpRequest(projectRoot, req);
      if (resp) {
        process.stdout.write(JSON.stringify(resp) + '\n');
      }
    } catch (err) {
      const errResp: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: `Parse error: ${err instanceof Error ? err.message : String(err)}` },
      };
      process.stdout.write(JSON.stringify(errResp) + '\n');
    }
  });
}
