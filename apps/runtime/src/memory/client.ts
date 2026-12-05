import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export interface McpToolInfo {
  name: string;
  inputSchema?: { properties?: Record<string, unknown> };
}

export interface McpCallResult {
  text: string;
  isError: boolean;
}

/** Narrow interface so MemoryService can be tested without an MCP server. */
export interface MemoryTransport {
  listTools(): Promise<McpToolInfo[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult>;
  close(): Promise<void>;
}

/** Streamable-HTTP MCP client for ai-memory (`http://127.0.0.1:<port>/mcp`, bearer token). */
export class AiMemoryMcpClient implements MemoryTransport {
  private client: Client | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string | undefined,
    private readonly timeoutMs = 15_000,
  ) {}

  private async ensure(): Promise<Client> {
    if (this.client) return this.client;
    const client = new Client({ name: 'tarry-runtime', version: '0.0.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', this.baseUrl), {
      requestInit: this.token ? { headers: { Authorization: `Bearer ${this.token}` } } : undefined,
    });
    await client.connect(transport);
    this.client = client;
    return client;
  }

  private async withClient<T>(fn: (c: Client) => Promise<T>): Promise<T> {
    try {
      return await fn(await this.ensure());
    } catch (e) {
      // Drop the connection so the next call reconnects (server restarted, etc.).
      await this.close();
      throw e;
    }
  }

  async listTools(): Promise<McpToolInfo[]> {
    return this.withClient(async (c) => (await c.listTools(undefined, { timeout: this.timeoutMs })).tools as McpToolInfo[]);
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    return this.withClient(async (c) => {
      const r = await c.callTool({ name, arguments: args }, undefined, { timeout: this.timeoutMs });
      const content = Array.isArray(r.content) ? (r.content as Array<{ type: string; text?: string }>) : [];
      const text = content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n');
      return { text, isError: r.isError === true };
    });
  }

  async close(): Promise<void> {
    const c = this.client;
    this.client = null;
    if (c) await c.close().catch(() => undefined);
  }
}
