// Stdio MCP server for tests: one tool, "echo". With --hang it never answers, so a client times out.
// With --env-exit it prints its environment to stderr and exits 1.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

if (process.argv.includes('--env-exit')) {
  process.stderr.write(`${JSON.stringify(process.env)}\n`);
  process.exit(1);
} else if (process.argv.includes('--hang')) {
  process.stdin.resume();
  setInterval(() => {}, 1 << 30);
} else {
  const server = new Server({ name: 'echo', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: 'echo', description: 'Echoes its input', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }],
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => ({
    content: [{ type: 'text', text: String(req.params.arguments?.text ?? '') }],
  }));
  await server.connect(new StdioServerTransport());
}
