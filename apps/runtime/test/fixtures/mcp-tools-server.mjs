// Minimal stdio MCP server for tests: tools `echo` and `boom`. Run with process.execPath.
// Flags: --many=N adds N tools t0..tN-1 (listed 10 per page), --extras adds one tool with a very long
// description (emoji) and one with an oversized input schema. Other args (--marker=...) are ignored.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const args = process.argv.slice(2);
const many = Number((args.find((a) => a.startsWith('--many=')) ?? '--many=0').slice(7));
const extras = args.includes('--extras');

const tools = [
  {
    name: 'echo',
    description: 'Echoes the text back',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  { name: 'boom', description: 'Always fails', inputSchema: { type: 'object', properties: {} } },
];
for (let i = 0; i < many; i++) tools.push({ name: `t${i}`, description: `tool ${i}`, inputSchema: { type: 'object', properties: {} } });
if (extras) {
  tools.push({ name: 'wordy', description: '😀'.repeat(300), inputSchema: { type: 'object', properties: {} } });
  tools.push({ name: 'huge', description: 'big schema', inputSchema: { type: 'object', properties: { x: { type: 'string', description: 'y'.repeat(5000) } } } });
}

const server = new Server({ name: 'mcp-tools-test', version: '1.0.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async (req) => {
  const PAGE = 10;
  const start = Number(req.params?.cursor ?? 0);
  const end = many > 0 ? start + PAGE : tools.length;
  return { tools: tools.slice(start, end), ...(end < tools.length ? { nextCursor: String(end) } : {}) };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name === 'echo') {
    return { content: [{ type: 'text', text: `echo: ${String(req.params.arguments?.text ?? '')}` }] };
  }
  if (req.params.name === 'boom') {
    return { isError: true, content: [{ type: 'text', text: 'it broke' }] };
  }
  return { isError: true, content: [{ type: 'text', text: `unknown tool ${req.params.name}` }] };
});

await server.connect(new StdioServerTransport());
