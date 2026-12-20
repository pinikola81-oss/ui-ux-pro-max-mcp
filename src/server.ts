import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { createServer, IncomingMessage, ServerResponse } from 'http';
import { UIPattern } from './types';
import { searchPatterns } from './tools/search';
import { getPattern, listCategories } from './tools/getPattern';
import { generateUISuggestions } from './tools/suggest';
import fs from 'fs';
import path from 'path';

export class UIUXProServer {
  private server: Server;
  private patterns: UIPattern[] = [];

  constructor() {
    this.server = new Server(
      { name: 'ui-ux-pro', version: '1.0.0' },
      { capabilities: { tools: {} } }
    );

    this.loadData();
    this.setupHandlers();
    this.server.onerror = (error) => console.error('[MCP Error]', error);
  }

  private loadData() {
    const dataPath = path.join(process.cwd(), 'data', 'index.json');
    if (fs.existsSync(dataPath)) {
      this.patterns = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));
      console.error(`Loaded ${this.patterns.length} patterns into memory.`);
    } else {
      console.error('Warning: data/index.json not found.');
    }
  }

  private setupHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'search_patterns',
          description: 'Search for UI/UX patterns and design guidelines based on keywords',
          inputSchema: {
            type: 'object',
            properties: { query: { type: 'string', description: 'Search query (e.g., dashboard layout, color contrast)' } },
            required: ['query'],
          },
        },
        {
          name: 'get_pattern',
          description: 'Get detailed information about a specific UI/UX pattern by ID',
          inputSchema: {
            type: 'object',
            properties: { id: { type: 'string', description: 'Pattern ID' } },
            required: ['id'],
          },
        },
        {
          name: 'list_categories',
          description: 'List all available UI/UX pattern categories',
          inputSchema: { type: 'object', properties: {} },
        },
        {
          name: 'generate_ui_suggestions',
          description: 'Generate UI/UX design suggestions based on project context',
          inputSchema: {
            type: 'object',
            properties: { context: { type: 'string', description: 'Project context or requirements' } },
            required: ['context'],
          },
        },
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      switch (request.params.name) {
        case 'search_patterns': {
          const query = request.params.arguments?.query as string;
          if (!query) throw new McpError(ErrorCode.InvalidParams, 'Query is required');
          return { content: [{ type: 'text', text: JSON.stringify(searchPatterns(this.patterns, query), null, 2) }] };
        }
        case 'get_pattern': {
          const id = request.params.arguments?.id as string;
          if (!id) throw new McpError(ErrorCode.InvalidParams, 'ID is required');
          const pattern = getPattern(this.patterns, id);
          if (!pattern) throw new McpError(ErrorCode.InvalidParams, `Pattern with ID ${id} not found`);
          return { content: [{ type: 'text', text: JSON.stringify(pattern, null, 2) }] };
        }
        case 'list_categories': {
          return { content: [{ type: 'text', text: JSON.stringify(listCategories(this.patterns), null, 2) }] };
        }
        case 'generate_ui_suggestions': {
          const context = request.params.arguments?.context as string;
          if (!context) throw new McpError(ErrorCode.InvalidParams, 'Context is required');
          return { content: [{ type: 'text', text: JSON.stringify(generateUISuggestions(this.patterns, context), null, 2) }] };
        }
        default:
          throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`);
      }
    });
  }

  private async readBody(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (chunks.length === 0) return undefined;
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  }

  async run() {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    await this.server.connect(transport);

    const httpServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url || '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', service: 'ui-ux-pro-mcp' }));
        return;
      }
      if (url.pathname !== '/mcp') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found. MCP endpoint is /mcp.' }));
        return;
      }
      try {
        const body = req.method === 'POST' ? await this.readBody(req) : undefined;
        await transport.handleRequest(req, res, body);
      } catch (error) {
        console.error('[HTTP Error]', error);
        if (!res.headersSent) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid request' }));
        }
      }
    });

    const port = Number(process.env.PORT || 3000);
    httpServer.listen(port, '0.0.0.0', () => {
      console.error(`UI/UX Pro MCP server listening on port ${port} (Streamable HTTP at /mcp)`);
    });

    process.on('SIGINT', async () => {
      httpServer.close();
      await this.server.close();
      process.exit(0);
    });
    process.on('SIGTERM', async () => {
      httpServer.close();
      await this.server.close();
      process.exit(0);
    });
  }
}
